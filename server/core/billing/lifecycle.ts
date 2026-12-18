/**
 * What billing does when a band changes hands or goes away, and the site
 * admin alerts. Each Stripe step runs *before* our own change, and a Stripe
 * failure refuses the request (503): a band must never keep billing someone
 * who no longer owns it, or after it's gone.
 */
import { and, eq, gt, isNull, lte } from 'drizzle-orm';
import { db } from '../../db/client';
import * as schema from '../../db/schema';
import { bandByLegacyId, type BandRef } from '../auth/can';
import type { CoreRequest } from '../types';
import { emailLinkOrigin, escapeHtml, htmlEmail, sendEmailLater } from '../email';
import { HttpError } from '../http';
import { LIVE_STATUSES } from './handlers';
import { cancelNowWithRefund } from './refunds';
import { billingEnabled, stripe } from './stripe';
import { TIERS, USAGE_TIER, type TierId } from './tiers';
import { audioSecondsByBand, planHours } from './usage';

async function subscriptionRow(bandId: string) {
  const [row] = await db().select().from(schema.bandSubscription).where(eq(schema.bandSubscription.bandId, bandId));
  return row;
}

const stripeDown = (what: string, err: unknown): never => {
  console.error(`[billing] ${what} failed:`, err);
  throw new HttpError(503, 'Can’t reach our payment provider right now, so nothing was changed. Try again in a few minutes.');
};

// Stripe's period ends are instants; in UTC, so a date never shows a day early.
const longDate = (d: Date | null) =>
  d ? d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : 'its next renewal';

/**
 * Before ownership moves: the band's Stripe Customer gets the new Owner's
 * email (for receipts), and the old Owner's saved cards come off it, so they
 * can never be charged for a band they don't own. Then both are emailed.
 * Does nothing for a band that has never had a Stripe Customer.
 */
export async function prepareOwnershipTransfer(band: BandRef, newOwnerId: string, origin: string): Promise<void> {
  if (!billingEnabled()) return;
  const row = await subscriptionRow(band.id);
  if (!row) return;
  const [[oldOwner], [newOwner]] = await Promise.all([
    db().select({ email: schema.appUser.email, name: schema.appUser.displayName }).from(schema.appUser).where(eq(schema.appUser.id, band.ownerUserId)),
    db().select({ email: schema.appUser.email, name: schema.appUser.displayName }).from(schema.appUser).where(eq(schema.appUser.id, newOwnerId)),
  ]);
  if (!newOwner) throw new HttpError(400, 'No such user');

  try {
    await stripe().customers.update(row.stripeCustomerId, {
      email: newOwner.email,
      invoice_settings: { default_payment_method: '' },
    });
    const methods = await stripe().paymentMethods.list({ customer: row.stripeCustomerId, limit: 100 });
    for (const pm of methods.data) await stripe().paymentMethods.detach(pm.id);
  } catch (err) {
    stripeDown(`transfer of ${band.id}`, err);
  }

  if (!LIVE_STATUSES.has(row.status)) return;
  const plan = `${TIERS[row.tierId as TierId]?.name ?? 'paid'} plan`;
  const renews = longDate(row.currentPeriodEnd);
  const billingLink = `${emailLinkOrigin(origin)}/${band.slug}/billing`;
  const oldName = oldOwner?.name ?? oldOwner?.email ?? 'The previous Owner';
  if (oldOwner) {
    sendEmailLater({
      to: oldOwner.email,
      subject: `You handed ${band.name} to ${newOwner.name ?? newOwner.email}`,
      text: `${band.name} now belongs to ${newOwner.name ?? newOwner.email}. Your card has been removed from its ${plan}, so you won’t be charged for it again. You’re now a Manager of the band.`,
      html: htmlEmail([
        `<strong>${escapeHtml(band.name)}</strong> now belongs to ${escapeHtml(newOwner.name ?? newOwner.email)}.`,
        `Your card has been removed from its ${escapeHtml(plan)}, so you won’t be charged for it again. You’re now a Manager of the band.`,
      ]),
    });
  }
  sendEmailLater({
    to: newOwner.email,
    subject: `You now own ${band.name}`,
    text: `${oldName} handed ${band.name} to you. Its ${plan} carries on, but their card has been removed. Add yours in Plan & billing before ${renews}, or the band moves to the Free plan when the payment fails. ${billingLink}`,
    html: htmlEmail([
      `${escapeHtml(oldName)} handed <strong>${escapeHtml(band.name)}</strong> to you.`,
      `Its ${escapeHtml(plan)} carries on, but their card has been removed. Add yours before ${escapeHtml(renews)}, or the band moves to the Free plan when the payment fails. Nothing in the band is deleted either way.`,
    ], { label: 'Open Plan & billing', url: billingLink }),
  });
}

/**
 * Before a band is deleted: end its subscription now. A yearly plan gets its
 * whole months left back (the month in progress counts as used); a monthly
 * plan isn't refunded (Decision 3). A canceled or missing one needs nothing.
 * Safe to retry after a failure part way: Stripe is only asked to cancel a
 * live subscription, and a refund is never made twice (see refunds.ts).
 */
export async function cancelForDeletion(band: Pick<BandRef, 'id'>): Promise<void> {
  if (!billingEnabled()) return;
  const row = await subscriptionRow(band.id);
  if (!row?.stripeSubscriptionId || !LIVE_STATUSES.has(row.status)) return;
  try {
    const outcome = await cancelNowWithRefund(row.stripeSubscriptionId);
    if (outcome?.refundCents) console.log(`[billing] band ${band.id} deleted: refunded ${outcome.refundCents} cents for ${outcome.monthsLeft} months`);
  } catch (err) {
    stripeDown(`cancel for deletion of ${band.id}`, err);
  }
  await db().update(schema.bandSubscription).set({ status: 'canceled', updatedAt: new Date() })
    .where(eq(schema.bandSubscription.bandId, band.id));
}

/**
 * `band.delete`'s `prepare` step: a band never keeps billing after it's gone.
 * Runs before the delete's transaction; a Stripe outage refuses it (503).
 */
export async function cancelBeforeBandDelete(req: Pick<CoreRequest, 'params'>): Promise<void> {
  if (!billingEnabled()) return;
  await cancelForDeletion(await bandByLegacyId(req.params.bandId));
}

/**
 * A purchase with a billing address outside the US was canceled and refunded
 * (sales are US-only at launch): tell the band's Owner why.
 */
export async function emailNonUsRefusal(customerId: string): Promise<void> {
  const [row] = await db().select({ bandId: schema.bandSubscription.bandId }).from(schema.bandSubscription)
    .where(eq(schema.bandSubscription.stripeCustomerId, customerId));
  if (!row) return;
  const [band] = await db().select({ name: schema.band.name, email: schema.appUser.email }).from(schema.band)
    .innerJoin(schema.appUser, eq(schema.appUser.id, schema.band.ownerUserId))
    .where(eq(schema.band.id, row.bandId));
  if (!band) return;
  const text = `We couldn’t start a plan for ${band.name}. Paid plans are only available with a US billing address for now, so the plan was canceled and your payment was refunded in full. Refunds can take 5 to 10 days to show on your statement. Nothing in the band has changed.`;
  sendEmailLater({
    to: band.email,
    subject: `Your plan for ${band.name} was refunded`,
    text,
    html: htmlEmail([
      `We couldn’t start a plan for <strong>${escapeHtml(band.name)}</strong>.`,
      'Paid plans are only available with a US billing address for now, so the plan was canceled and your payment was refunded in full. Refunds can take 5 to 10 days to show on your statement.',
      'Nothing in the band has changed.',
    ]),
  });
}

/** Money at risk (a dispute, a refund, a fraud warning): email every site admin. Never acted on automatically. */
export function alertSiteAdmins(eventType: string, eventId: string, livemode: boolean): void {
  const admins = (process.env.ADMIN_EMAILS ?? '').split(',').map((e) => e.trim()).filter(Boolean);
  const what: Record<string, string> = {
    'charge.dispute.created': 'A customer disputed a charge',
    'charge.refunded': 'A charge was refunded',
    'radar.early_fraud_warning.created': 'Stripe raised an early fraud warning',
  };
  const title = `${what[eventType] ?? eventType}${livemode ? '' : ' (test mode)'}`;
  const dashboard = `https://dashboard.stripe.com/${livemode ? '' : 'test/'}events/${eventId}`;
  for (const to of admins) {
    sendEmailLater({
      to,
      subject: `Stripe: ${title}`,
      text: `${title}. Event ${eventId}. ${dashboard}`,
      html: htmlEmail([`${escapeHtml(title)}.`, `Event <code>${escapeHtml(eventId)}</code>.`], { label: 'Open in Stripe', url: dashboard }),
    });
  }
}

/** For the /admin bands table: each band's plan, and what it brings in a month. */
/** The Paid plan's hours on /admin: music kept against what the band bought. */
export interface AdminHours {
  /** Seconds of music the band keeps. */
  usedSeconds: number;
  /** Hours the Owner chose. */
  plan: number;
  /** The most it may keep: the plan, or "grow up to". */
  limit: number;
  /** "Grow automatically, up to", or null. */
  growTo: number | null;
  /** Hours the next renewal charges for (Stripe's quantity). */
  billed: number;
}

export interface AdminBandBilling {
  tier: string;
  status: string;
  mrrCents: number;
  /** On the Paid plan only. */
  hours: AdminHours | null;
}

/** The hours view of a usage-plan row. */
export function adminHours(r: typeof schema.bandSubscription.$inferSelect, seconds: number): AdminHours | null {
  if (r.tierId !== USAGE_TIER) return null;
  const h = planHours(r, seconds);
  return { usedSeconds: seconds, plan: h.plan, limit: h.limit, growTo: h.growing ? h.limit : null, billed: r.billedHours ?? h.quantity };
}

export async function billingByBand(): Promise<Map<string, AdminBandBilling>> {
  const rows = await db().select().from(schema.bandSubscription);
  const seconds = await audioSecondsByBand();
  const byBand = new Map<string, AdminBandBilling>(rows.filter((r) => r.status !== 'none').map((r) => {
    const live = r.status === 'active' || r.status === 'trialing' || r.status === 'past_due';
    const perMonth = r.amountCents === null ? 0 : r.interval === 'year' ? Math.round(r.amountCents / 12) : r.amountCents;
    return [r.bandId, {
      tier: TIERS[r.tierId as TierId]?.name ?? `Tier ${r.tierId}`, status: r.status, mrrCents: live ? perMonth : 0,
      hours: live ? adminHours(r, seconds.get(r.bandId) ?? 0) : null,
    }];
  }));
  // A comp shows where there's no live subscription: free, so no revenue.
  const now = new Date();
  const comps = await db().select({ bandId: schema.bandComp.bandId, tierId: schema.bandComp.tierId, hours: schema.bandComp.hours })
    .from(schema.bandComp)
    .where(and(isNull(schema.bandComp.endedAt), lte(schema.bandComp.startsAt, now), gt(schema.bandComp.endsAt, now)));
  for (const c of comps) {
    const sub = byBand.get(c.bandId);
    if (!sub || sub.mrrCents === 0) {
      byBand.set(c.bandId, {
        tier: TIERS[c.tierId as TierId]?.name ?? `Tier ${c.tierId}`, status: 'comp', mrrCents: 0,
        // Free: nothing billed.
        hours: c.hours === null ? null : { usedSeconds: seconds.get(c.bandId) ?? 0, plan: c.hours, limit: c.hours, growTo: null, billed: 0 },
      });
    }
  }
  return byBand;
}
