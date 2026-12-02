/**
 * The billing page's API, all behind `band.billing` (the Owner, or a site
 * admin on support access):
 *
 *   GET  /api/bands/:bandId/billing           plan, usage vs limits, the plans on offer
 *   POST /api/bands/:bandId/billing/checkout  { tierId, interval, agreeRenewal, confirmAdult } → { url }
 *   POST /api/bands/:bandId/billing/portal    → { url } (Stripe's Customer Portal)
 *   POST /api/bands/:bandId/billing/sync      re-fetch from Stripe, after Checkout or the Portal
 *   POST /api/bands/:bandId/billing/cancel    { confirm } a yearly plan: ends this month, the rest refunded
 *
 * The client never names a price, an amount or a Stripe ID: it sends a tier
 * and an interval, and the server looks up the Price by its `lookup_key`.
 * Card details only ever go to Stripe's own pages.
 */
import { and, count, eq, isNull } from 'drizzle-orm';
import type Stripe from 'stripe';
import { z } from 'zod';
import { db } from '../../db/client';
import * as schema from '../../db/schema';
import { TERMS_VERSION } from '../../../src/config/legal';
import { bandByLegacyId, type BandRef } from '../auth/can';
import { emailLinkOrigin } from '../email';
import { HttpError, json } from '../http';
import { auditActorKind } from '../store';
import type { CoreRequest, CoreResponse } from '../types';
import { billingEnabled, stripe } from './stripe';
import { syncSubscription } from './sync';
import { cancelYearly, planRefund, recordedRefund } from './refunds';
import { deletionScheduleFor } from './lapse';
import { cancelTerms, dealApplies, dealConsentText, dealPrice, dealSummary, lookupDeal, type Deal } from './promotions';
import { entitlementFor, FREE_BAND_SWITCH_MS, makeFreeBand } from './entitlements';
import {
  isPaidTierId, lookupKey, paidTierIds, parseLookupKey, TIERS,
  type BillingInterval, type TierId,
} from './tiers';

/** Statuses where the band has a subscription to manage, not one to start. */
export const LIVE_STATUSES = new Set(['active', 'trialing', 'past_due', 'incomplete', 'unpaid', 'paused']);

/** A synced row older than this, for a live plan past its period end, is re-fetched. */
const STALE_MS = 24 * 60 * 60 * 1000;

/**
 * Tags every Checkout Session from this page, so Checkout flows can be told
 * apart in the Stripe Dashboard. Stripe asks for an 8-letter random suffix.
 */
const INTEGRATION_ID = 'practice-portal-billing-page-qkvtrmzh';

/** Billing routes don't exist while billing is off. */
export function billingPrecheck(): void {
  if (!billingEnabled()) throw new HttpError(404, 'Not found');
}

// --------------------------------------------------------------- prices

export interface PriceInfo {
  priceId: string;
  tierId: Exclude<TierId, 0>;
  interval: BillingInterval;
  amountCents: number;
  currency: string;
  productId: string;
}

const CATALOG_MS = 10 * 60 * 1000;
let catalog: { at: number; prices: PriceInfo[] } | undefined;

/** The live Prices for every paid tier, by lookup_key. Cached for 10 minutes. */
export async function loadCatalog(now = Date.now()): Promise<PriceInfo[]> {
  if (catalog && now - catalog.at < CATALOG_MS) return catalog.prices;
  const keys = paidTierIds().flatMap((id) => [lookupKey(id, 'month'), lookupKey(id, 'year')]);
  const res = await stripe().prices.list({ lookup_keys: keys, active: true, limit: 100 });
  const prices: PriceInfo[] = [];
  for (const p of res.data) {
    const parsed = parseLookupKey(p.lookup_key);
    if (!parsed || p.unit_amount === null) continue;
    prices.push({
      priceId: p.id, ...parsed, amountCents: p.unit_amount, currency: p.currency,
      productId: typeof p.product === 'string' ? p.product : p.product.id,
    });
  }
  catalog = { at: now, prices };
  return prices;
}

/** For tests. */
export function clearCatalog(): void {
  catalog = undefined;
}

// --------------------------------------------------------------- consent

export function formatUsd(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

/**
 * The auto-renewal sentence the Owner ticks, built here and only here: the
 * page shows this exact text, and `billing_consent` records it, so what was
 * agreed to is what was shown.
 */
export function renewalConsentText(tierId: TierId, interval: BillingInterval, amountCents: number): string {
  const every = interval === 'month' ? 'every month' : 'every year';
  return `I agree that the ${TIERS[tierId].name} plan renews ${every} at ${formatUsd(amountCents)}, plus any sales tax, `
    + `until I cancel. ${cancelTerms(interval)}`;
}

export const ADULT_CONSENT_TEXT = 'I’m 18 or older.';

// --------------------------------------------------------------- helpers

type SubscriptionRow = typeof schema.bandSubscription.$inferSelect;

async function subscriptionRow(bandId: string): Promise<SubscriptionRow | undefined> {
  const [row] = await db().select().from(schema.bandSubscription).where(eq(schema.bandSubscription.bandId, bandId));
  return row;
}

/** A live plan whose period ended more than a day ago probably missed an event. */
export function isStale(row: SubscriptionRow, now = Date.now()): boolean {
  return LIVE_STATUSES.has(row.status) && !!row.currentPeriodEnd && row.currentPeriodEnd.getTime() < now - STALE_MS;
}

async function audit(req: CoreRequest, band: BandRef, action: string, diff?: Record<string, unknown>): Promise<void> {
  await db().insert(schema.auditLog).values({
    bandId: band.id,
    actorId: req.actor?.userId ?? null,
    actorKind: await auditActorKind(db() as never, req.actor, band.id),
    action,
    target: band.legacyId,
    diff: diff ?? null,
  });
}

/** Where Stripe sends the Owner back: the band's billing page, on our one public address. */
function billingUrl(req: CoreRequest, band: BandRef, query = ''): string {
  return `${emailLinkOrigin(req.origin)}/${band.slug}/billing${query}`;
}

async function usageOf(bandId: string) {
  const [[songs], [members], [band]] = await Promise.all([
    db().select({ n: count() }).from(schema.song).where(and(eq(schema.song.bandId, bandId), isNull(schema.song.deletedAt))),
    db().select({ n: count() }).from(schema.membership).where(eq(schema.membership.bandId, bandId)),
    db().select({ bytes: schema.band.storageBytes }).from(schema.band).where(eq(schema.band.id, bandId)),
  ]);
  // The Owner isn't a membership row.
  return { songs: songs.n, members: members.n + 1, storageBytes: band?.bytes ?? 0 };
}

function tierView(tierId: TierId) {
  const t = TIERS[tierId];
  return {
    tierId, name: t.name, members: t.members, songs: t.songs, hours: t.hours,
    songsApprox: t.songsApprox, stemsPerSong: t.stemsPerSong, storageBytes: t.storageBytes, lossless: t.lossless,
  };
}

/** The sentence the Owner ticks for a plan: with a deal when one applies to it. */
function consentFor(price: PriceInfo, deal: Deal | null): string {
  return deal && dealApplies(deal, price.productId)
    ? dealConsentText(price.tierId, price.interval, price.amountCents, deal)
    : renewalConsentText(price.tierId, price.interval, price.amountCents);
}

/**
 * A canceled yearly plan's refund, as the subscription records it in Stripe.
 * Only fetched for a yearly plan that's ending; the page still loads without it.
 */
async function endingRefund(row: SubscriptionRow | undefined) {
  if (!row?.stripeSubscriptionId || row.interval !== 'year' || !row.cancelAtPeriodEnd || !LIVE_STATUSES.has(row.status)) return null;
  try {
    const r = await recordedRefund(row.stripeSubscriptionId);
    return r && r.cents > 0 ? { amountCents: r.cents, months: r.months } : null;
  } catch (err) {
    console.error(`[billing] couldn't read the refund on ${row.stripeSubscriptionId}:`, err);
    return null;
  }
}

async function billingView(band: BandRef, row: SubscriptionRow | undefined, deal: Deal | null = null) {
  const prices = await loadCatalog();
  const ent = await entitlementFor(band);
  const tierId: TierId = ent.tierId;
  // The Owner's Free Band Portal, when it's another band: named on this page.
  let freeBand: { name: string; slug: string } | null = null;
  if (ent.freeBandId && ent.freeBandId !== band.id) {
    const [b] = await db().select({ name: schema.band.name, slug: schema.band.slug }).from(schema.band)
      .where(eq(schema.band.id, ent.freeBandId));
    freeBand = b ?? null;
  }
  const [owner] = await db().select({ changedAt: schema.appUser.freeBandChangedAt }).from(schema.appUser)
    .where(eq(schema.appUser.id, band.ownerUserId));
  const switchAt = freeBand && owner?.changedAt ? owner.changedAt.getTime() + FREE_BAND_SWITCH_MS : null;
  const plans = paidTierIds().map((id) => ({
    ...tierView(id),
    prices: (['month', 'year'] as const).flatMap((interval) => {
      const p = prices.find((x) => x.tierId === id && x.interval === interval);
      if (!p) return [];
      const withDeal = deal && dealApplies(deal, p.productId);
      return [{
        interval,
        amountCents: p.amountCents,
        // What the first period costs with a promotion link's deal, if it applies here.
        dealAmountCents: withDeal ? dealPrice(deal, p.amountCents) : null,
        consentText: consentFor(p, deal),
      }];
    }),
  }));
  return {
    tier: tierView(tierId),
    subscription: row && row.status !== 'none' ? {
      status: row.status,
      tierId: row.tierId,
      interval: row.interval,
      currentPeriodEnd: row.currentPeriodEnd,
      cancelAtPeriodEnd: row.cancelAtPeriodEnd,
      amountCents: row.amountCents,
      discountEndsAt: row.discountEndsAt,
      // The plan's full price, for "…until March 3, then $14.99 a month".
      fullAmountCents: prices.find((p) => p.tierId === row.tierId && p.interval === row.interval)?.amountCents ?? null,
      // A canceled yearly plan: what's coming back for the months after it ends.
      refund: await endingRefund(row),
      // A yearly plan is canceled here, so the Owner sees the end date and refund before confirming.
      cancelHere: row.interval === 'year' && !row.cancelAtPeriodEnd && (row.status === 'active' || row.status === 'trialing'),
    } : null,
    // A comp in effect, even when a better subscription wins.
    comp: ent.comp ? { name: TIERS[ent.comp.tierId].name, endsAt: ent.comp.endsAt } : null,
    // A promotion link's deal, if the code is live. Never says why one isn't.
    deal: deal ? {
      code: deal.code, month: dealSummary(deal, 'month'), year: dealSummary(deal, 'year'), forever: deal.duration === 'forever',
    } : null,
    canManage: !!row,
    plan: {
      state: ent.state,
      graceEndsAt: ent.graceEndsAt,
      freeBand,
      // When an unpaid band may become the Free Band Portal (null: now).
      freeBandSwitchAt: switchAt && switchAt > Date.now() ? new Date(switchAt) : null,
    },
    usage: await usageOf(band.id),
    // A lapsed band over the Free limits, inside the 60 days before it's deleted.
    deletion: await deletionScheduleFor(band.id),
    plans,
    adultConsentText: ADULT_CONSENT_TEXT,
  };
}

// --------------------------------------------------------------- routes

export async function getBilling(req: CoreRequest): Promise<CoreResponse> {
  const band = await bandByLegacyId(req.params.bandId);
  let row = await subscriptionRow(band.id);
  if (row && isStale(row)) {
    await syncSubscription(row.stripeCustomerId);
    row = await subscriptionRow(band.id);
  }
  const deal = await lookupDeal(req.query.get('code'), req.ip ?? 'unknown');
  return json(await billingView(band, row, deal));
}

const CheckoutBody = z.object({
  tierId: z.number().int(),
  interval: z.enum(['month', 'year']),
  agreeRenewal: z.literal(true),
  confirmAdult: z.literal(true),
  /** From a promotion link. Looked up again here; an unknown one is just no deal. */
  promotionCode: z.string().max(64).optional(),
}).strict();

export async function startCheckout(req: CoreRequest): Promise<CoreResponse> {
  const body = CheckoutBody.parse(req.body);
  if (!isPaidTierId(body.tierId)) throw new HttpError(400, 'Pick one of the paid plans');
  const band = await bandByLegacyId(req.params.bandId);

  // Never a second subscription: check Stripe itself, not only our copy.
  let row = await subscriptionRow(band.id);
  if (row) {
    await syncSubscription(row.stripeCustomerId);
    row = await subscriptionRow(band.id);
    if (row && LIVE_STATUSES.has(row.status)) {
      throw new HttpError(409, 'This band already has a plan. Use Manage billing to change it.');
    }
  }

  const price = (await loadCatalog()).find((p) => p.tierId === body.tierId && p.interval === body.interval);
  if (!price) throw new HttpError(503, 'That plan isn’t available right now. Try again in a moment.');

  if (!row) {
    // One Stripe Customer per band: the Owner's email for receipts, and the
    // band's name (description, Dashboard only) and IDs, nothing else. The
    // idempotency key stops a double click from making two.
    const [owner] = await db().select({ email: schema.appUser.email }).from(schema.appUser)
      .where(eq(schema.appUser.id, band.ownerUserId));
    const customer = await stripe().customers.create(
      { email: owner?.email, description: band.name, metadata: { band_id: band.id, band_slug: band.slug } },
      { idempotencyKey: `band-customer-${band.id}` },
    );
    await db().insert(schema.bandSubscription).values({ bandId: band.id, stripeCustomerId: customer.id })
      .onConflictDoNothing();
    row = await subscriptionRow(band.id);
    if (!row) throw new HttpError(500, 'Couldn’t set up billing for this band');
  }

  const found = await lookupDeal(body.promotionCode, req.ip ?? 'unknown');
  const deal = found && dealApplies(found, price.productId) ? found : null;
  const consentText = consentFor(price, deal);
  await db().insert(schema.billingConsent).values({
    bandId: band.id,
    userId: req.actor!.userId,
    tierId: body.tierId,
    tierName: TIERS[body.tierId].name,
    consentText: `${consentText} ${ADULT_CONSENT_TEXT}`,
    priceCents: price.amountCents,
    interval: body.interval,
    termsVersion: TERMS_VERSION,
  });

  const params: Stripe.Checkout.SessionCreateParams = {
    mode: 'subscription',
    customer: row.stripeCustomerId,
    client_reference_id: band.id,
    line_items: [{ price: price.priceId, quantity: 1 }],
    // The description shows on the Owner's invoices and receipts, so someone
    // paying for two bands can tell them apart.
    subscription_data: {
      description: band.name,
      metadata: { band_id: band.id, band_slug: band.slug },
      billing_mode: { type: 'flexible' },
    },
    // A link's code goes in applied; otherwise the Owner can type one. Stripe
    // takes one or the other, never both.
    ...(deal ? { discounts: [{ promotion_code: deal.promotionCodeId }] } : { allow_promotion_codes: true }),
    success_url: billingUrl(req, band, '?checkout=done'),
    cancel_url: billingUrl(req, band, '?checkout=canceled'),
    integration_identifier: INTEGRATION_ID,
    // Sales are US-only (Decision 2). Checkout can't limit billing countries,
    // so: always ask for the address, say so by the pay button, block other
    // countries with a Radar rule, and refund any that get through (webhook).
    billing_address_collection: 'required',
    custom_text: { submit: { message: 'Plans are available with a US billing address only.' } },
  };
  // Stripe Tax collects nothing without an active registration, and says
  // nothing either. STRIPE_TAX=on only once one exists (docs: Decision 2).
  if (process.env.STRIPE_TAX === 'on') {
    params.automatic_tax = { enabled: true };
    params.customer_update = { address: 'auto' };
    params.billing_address_collection = 'required';
  }
  const session = await stripe().checkout.sessions.create(params);
  await audit(req, band, 'billing.checkout', { tierId: body.tierId, interval: body.interval, ...(deal ? { code: deal.code } : {}) });
  if (!session.url) throw new HttpError(502, 'Stripe didn’t return a checkout page');
  return json({ url: session.url });
}

export async function openPortal(req: CoreRequest): Promise<CoreResponse> {
  const band = await bandByLegacyId(req.params.bandId);
  const row = await subscriptionRow(band.id);
  if (!row) throw new HttpError(409, 'This band doesn’t have a plan to manage yet');
  // A yearly plan is canceled on our billing page (ends this month, the rest
  // refunded), so its Portal can use a configuration without Stripe's cancel,
  // whose screen would show the end of the year. Without one, a Portal cancel
  // is converted by the webhook instead.
  const yearlyConfig = process.env.STRIPE_PORTAL_CONFIG_YEARLY?.trim();
  const session = await stripe().billingPortal.sessions.create({
    customer: row.stripeCustomerId,
    return_url: billingUrl(req, band, '?portal=done'),
    ...(yearlyConfig && row.interval === 'year' && LIVE_STATUSES.has(row.status) ? { configuration: yearlyConfig } : {}),
  });
  await audit(req, band, 'billing.portal');
  return json({ url: session.url });
}

/** `POST …/billing/free-band`: make this band the Owner's Free Band Portal (at most once every 30 days). */
export async function makeFreeBandPortal(req: CoreRequest): Promise<CoreResponse> {
  const band = await bandByLegacyId(req.params.bandId);
  await makeFreeBand(band);
  await audit(req, band, 'billing.free_band');
  return json(await billingView(band, await subscriptionRow(band.id)));
}

export async function syncBilling(req: CoreRequest): Promise<CoreResponse> {
  const band = await bandByLegacyId(req.params.bandId);
  let row = await subscriptionRow(band.id);
  if (row) {
    await syncSubscription(row.stripeCustomerId);
    row = await subscriptionRow(band.id);
  }
  return json(await billingView(band, row));
}

const CancelBody = z.object({ confirm: z.boolean() }).strict();

/**
 * `POST …/billing/cancel`: cancel a yearly plan. With `confirm: false` it only
 * says what would happen (when the plan ends, and what comes back); with
 * `confirm: true` it does it. Monthly plans are canceled in the Portal.
 */
export async function cancelPlan(req: CoreRequest): Promise<CoreResponse> {
  const body = CancelBody.parse(req.body ?? {});
  const band = await bandByLegacyId(req.params.bandId);
  let row = await subscriptionRow(band.id);
  if (row) {
    await syncSubscription(row.stripeCustomerId);
    row = await subscriptionRow(band.id);
  }
  if (!row?.stripeSubscriptionId || !LIVE_STATUSES.has(row.status)) throw new HttpError(409, 'This band doesn’t have a plan to cancel');
  if (row.interval !== 'year') throw new HttpError(409, 'Monthly plans are canceled in Manage billing');

  if (!body.confirm) {
    let preview;
    try {
      const sub = await stripe().subscriptions.retrieve(row.stripeSubscriptionId);
      preview = await planRefund(sub, new Date());
    } catch (err) {
      console.error(`[billing] cancel preview for ${band.id} failed:`, err);
      throw new HttpError(503, 'Can’t reach our payment provider right now. Try again in a few minutes.');
    }
    if (!preview) throw new HttpError(409, 'Monthly plans are canceled in Manage billing');
    return json({ endsAt: preview.split.endsAt, monthsLeft: preview.split.monthsLeft, refundCents: preview.totalCents });
  }

  let outcome;
  try {
    outcome = await cancelYearly(row.stripeSubscriptionId);
  } catch (err) {
    console.error(`[billing] cancel for ${band.id} failed:`, err);
    throw new HttpError(503, 'Can’t reach our payment provider right now, so nothing was changed. Try again in a few minutes.');
  }
  await audit(req, band, 'billing.cancel', outcome
    ? { endsAt: outcome.endsAt.toISOString(), monthsLeft: outcome.monthsLeft, refundCents: outcome.refundCents }
    : undefined);
  await syncSubscription(row.stripeCustomerId);
  return json(await billingView(band, await subscriptionRow(band.id)));
}
