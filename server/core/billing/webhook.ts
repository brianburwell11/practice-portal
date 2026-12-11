/**
 * POST /api/stripe/webhook: Stripe tells us something changed.
 *
 * Public, with no session: the `Stripe-Signature` header is its
 * authentication. The signature covers the exact request bytes, so the route
 * reads the body raw (`body: 'raw'`) and nothing parses it until the
 * signature checks out.
 *
 * Nothing in the payload is trusted beyond the event's ID, type and the
 * Stripe Customer it's about: `syncSubscription` fetches that customer's
 * subscription fresh and overwrites the band's row with what Stripe returns.
 */
import { eq, lt } from 'drizzle-orm';
import Stripe from 'stripe';
import { db } from '../../db/client';
import * as schema from '../../db/schema';
import { HttpError } from '../http';
import { hit, isLimited } from '../rateLimit';
import type { CoreRequest, CoreResponse } from '../types';
import { billingEnabled, webhookSecrets } from './stripe';
import { syncSubscription } from './sync';
import { syncUsageQuantity } from './usage';
import { alertSiteAdmins } from './lifecycle';
import { sendDealEndingEmail } from './comps';
import { applyYearlyRules, refuseNonUsCheckout } from './refunds';
import { emailNonUsRefusal } from './lifecycle';
import { recordPaidPeriod } from './paidPeriods';

/** Stripe's events are a few KB; anything near this isn't from Stripe. */
export const MAX_WEBHOOK_BYTES = 1024 * 1024;

/** How long a handled event's ID is kept for dedupe. Stripe keeps events 30 days too. */
const KEEP_EVENTS_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * The events the endpoint is subscribed to that re-sync the customer's
 * subscription. Anything not here or in ALERT_EVENTS is acknowledged and
 * ignored.
 */
export const HANDLED_EVENTS = new Set([
  'checkout.session.completed',
  // A bank debit at checkout settles days later.
  'checkout.session.async_payment_succeeded',
  'checkout.session.async_payment_failed',
  'customer.subscription.created',
  'customer.subscription.updated',
  'customer.subscription.deleted',
  'invoice.paid',
  'invoice.payment_failed',
  'invoice.payment_action_required',
  'invoice.upcoming',
  'customer.discount.created',
  'customer.discount.updated',
  'customer.discount.deleted',
]);

/**
 * Money at risk: a chargeback, a refund, a fraud warning. Never acted on
 * automatically; logged, and emailed to every site admin.
 */
export const ALERT_EVENTS = new Set([
  'charge.dispute.created',
  'charge.refunded',
  'radar.early_fraud_warning.created',
]);

/** With billing off, the route doesn't exist. */
export function webhookPrecheck(): void {
  if (!billingEnabled()) throw new HttpError(404, 'Not found');
}

/**
 * The verified event, or null if no current secret signs these bytes. Uses
 * Stripe's default 5-minute tolerance, so an old captured request can't be
 * replayed. Tries each secret, for the days a rolled secret overlaps.
 */
export function verifyEvent(raw: Buffer, signature: string, secrets: string[]): Stripe.Event | null {
  for (const secret of secrets) {
    try {
      return Stripe.webhooks.constructEvent(raw, signature, secret);
    } catch {
      // Wrong secret, tampered bytes, stale timestamp: try the next secret.
    }
  }
  return null;
}

/** The Stripe Customer an event is about, from the object's `customer` field. */
export function customerOf(event: Stripe.Event): string | null {
  const obj = event.data.object as { customer?: unknown };
  const c = obj.customer;
  if (typeof c === 'string') return c;
  if (c && typeof c === 'object' && typeof (c as { id?: unknown }).id === 'string') return (c as { id: string }).id;
  return null;
}

const refuse = (status: number): CoreResponse => ({ status, body: {} });

/** The ID of the event's object (a subscription, a Checkout Session). The only other field trusted. */
function objectId(event: Stripe.Event): string | null {
  const id = (event.data.object as { id?: unknown }).id;
  return typeof id === 'string' ? id : null;
}

/**
 * Refund rules, before the sync so the row shows their result. Each step
 * re-fetches from Stripe and is safe to repeat (see refunds.ts); a Stripe
 * error throws, the delivery fails, and Stripe sends it again.
 *
 *   checkout finished      a billing address outside the US: canceled, refunded in full
 *   subscription changed   a yearly plan's cancel: ends this month, rest refunded;
 *                          a refunded plan that was resumed ends again
 */
async function applyRefundRules(event: Stripe.Event, customer: string): Promise<void> {
  const id = objectId(event);
  if (!id) return;
  if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') {
    const out = await refuseNonUsCheckout(id);
    if (out.result === 'refused') {
      console.warn(`[billing] ${event.id}: checkout from ${out.country} refused and refunded`);
      await emailNonUsRefusal(customer);
    }
  } else if (event.type === 'customer.subscription.created' || event.type === 'customer.subscription.updated') {
    const result = await applyYearlyRules(id, customer);
    if (result === 'converted') console.log(`[billing] ${event.id}: yearly cancel set to month end and refunded`);
  }
}

export async function stripeWebhook(req: CoreRequest): Promise<CoreResponse> {
  const ip = req.ip ?? 'unknown';
  if (isLimited('webhookBad', 'webhookBad', ip)) return refuse(429);

  const header = req.headers?.['stripe-signature'];
  const event = typeof header === 'string' && req.rawBody
    ? verifyEvent(req.rawBody, header, webhookSecrets())
    : null;
  if (!event) {
    hit('webhookBad', 'webhookBad', ip);
    console.warn(`[billing] webhook refused: ${typeof header === 'string' ? 'signature did not verify' : 'no signature header'}`);
    return refuse(400);
  }

  const [seen] = await db().select({ id: schema.stripeEvent.id }).from(schema.stripeEvent)
    .where(eq(schema.stripeEvent.id, event.id));
  if (seen) return { status: 200, body: { received: true } };

  if (ALERT_EVENTS.has(event.type)) {
    console.error(`[billing] ALERT: ${event.type} (${event.id})`);
    alertSiteAdmins(event.type, event.id, event.livemode);
  } else if (HANDLED_EVENTS.has(event.type)) {
    const customer = customerOf(event);
    if (customer) {
      await applyRefundRules(event, customer);
      const result = await syncSubscription(customer);
      console.log(`[billing] ${event.type} ${event.id}: ${result}`);
      // What a start or renewal billed, for locked songs (`paidPeriods.ts`).
      if (event.type === 'invoice.paid') {
        const invoiceId = objectId(event);
        const recorded = invoiceId ? await recordPaidPeriod(invoiceId) : 'skipped';
        if (recorded === 'recorded') console.log(`[billing] ${event.id}: paid period recorded for ${invoiceId}`);
      }
      // The first full-price renewal after a deal: say so before it's charged.
      if (event.type === 'invoice.upcoming' && result === 'synced') {
        // A few days before renewal: make sure the usage plan's quantity is the
        // hours the band keeps now, in case a sync after an upload was missed.
        const [row] = await db().select({ bandId: schema.bandSubscription.bandId }).from(schema.bandSubscription)
          .where(eq(schema.bandSubscription.stripeCustomerId, customer));
        if (row && (await syncUsageQuantity(row.bandId))) await syncSubscription(customer);
        await sendDealEndingEmail(customer);
      }
    } else {
      console.warn(`[billing] ${event.type} ${event.id}: no customer on the event`);
    }
  }

  // Recorded only once it's handled: if the sync throws, the 500 makes
  // Stripe retry, and the retry isn't skipped as already seen.
  await db().insert(schema.stripeEvent).values({ id: event.id, type: event.type }).onConflictDoNothing();
  return { status: 200, body: { received: true } };
}

/** For the hourly sweep: forget handled event IDs older than 30 days. */
export async function sweepStripeEvents(now = Date.now()): Promise<number> {
  const gone = await db().delete(schema.stripeEvent)
    .where(lt(schema.stripeEvent.receivedAt, new Date(now - KEEP_EVENTS_MS)))
    .returning({ id: schema.stripeEvent.id });
  return gone.length;
}
