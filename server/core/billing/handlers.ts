/**
 * The billing page's API, all behind `band.billing` (the Owner, or a site
 * admin on support access):
 *
 *   GET  /api/bands/:bandId/billing           plan, usage vs limits, the plans on offer
 *   POST /api/bands/:bandId/billing/checkout  { tierId, interval, agreeRenewal, confirmAdult } → { url }
 *   POST /api/bands/:bandId/billing/portal    → { url } (Stripe's Customer Portal)
 *   POST /api/bands/:bandId/billing/sync      re-fetch from Stripe, after Checkout or the Portal
 *   POST /api/bands/:bandId/billing/cancel    { confirm } a yearly plan: ends this month, the rest refunded
 *   POST /api/bands/:bandId/billing/hours     { hours, growTo } the usage plan's hours, and how far it may grow (null: it doesn't)
 *   POST /api/bands/:bandId/billing/ask-owner a member out of hours asks the Owner to add some (any member who can add music)
 *
 * The client never names a price, an amount or a Stripe ID: it sends a tier
 * and an interval, and the server looks up the Price by its `lookup_key`.
 * Card details only ever go to Stripe's own pages.
 */
import { and, count, eq, gt, isNull } from 'drizzle-orm';
import type Stripe from 'stripe';
import { z } from 'zod';
import { db } from '../../db/client';
import * as schema from '../../db/schema';
import { TERMS_VERSION } from '../../../src/config/legal';
import { bandByLegacyId, type BandRef } from '../auth/can';
import { emailLinkOrigin, emailText, escapeHtml, htmlEmail, sendEmailLater } from '../email';
import { HttpError, json } from '../http';
import { auditActorKind } from '../store';
import type { CoreRequest, CoreResponse } from '../types';
import { billingEnabled, stripe } from './stripe';
import { syncSubscription } from './sync';
import { cancelYearly, planRefund, recordedRefund } from './refunds';
import { deletionScheduleFor } from './lapse';
import { lockedSongsMode, refreshLocksFor } from './allowance';
import { lockPreview, locksView } from './picks';
import { cancelTerms, dealApplies, dealConsentText, dealPrice, dealSummary, lookupDeal, type Deal } from './promotions';
import { entitlementFor, FREE_BAND_SWITCH_MS, makeFreeBand } from './entitlements';
import {
  intervalsFor, lookupKey, paidTierIds, parseLookupKey, TIERS, USAGE_TIER,
  type BillingInterval, type TierId,
} from './tiers';
import {
  audioSeconds, billedHours, musicLength, planHours, priceMatchesUsage, rateSentence, syncUsageQuantity, USAGE, usagePriceCents, usageStorageLimit,
} from './usage';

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

/**
 * The live Prices for every paid tier on sale, by lookup_key. Cached for 10
 * minutes. The usage plan's Price is graduated: its `amountCents` is the base
 * (1 hour), and it's left out unless its tiers match our rates.
 */
export async function loadCatalog(now = Date.now()): Promise<PriceInfo[]> {
  if (catalog && now - catalog.at < CATALOG_MS) return catalog.prices;
  const keys = paidTierIds().flatMap((id) => intervalsFor(id).map((i) => lookupKey(id, i)));
  const res = await stripe().prices.list({ lookup_keys: keys, active: true, limit: 100, expand: ['data.tiers'] });
  const prices: PriceInfo[] = [];
  for (const p of res.data) {
    const parsed = parseLookupKey(p.lookup_key);
    if (!parsed) continue;
    let amountCents = p.unit_amount;
    if (parsed.tierId === USAGE_TIER) {
      if (!priceMatchesUsage(p)) {
        console.error(`[billing] ALERT: Price ${p.id} (${p.lookup_key}) doesn't match the usage rates in usage.ts; not offered`);
        continue;
      }
      amountCents = USAGE.baseCents;
    }
    if (amountCents === null) continue;
    prices.push({
      priceId: p.id, ...parsed, amountCents, currency: p.currency,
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

/**
 * The usage plan's sentence: the hours chosen and their price, and the rates,
 * since hours added later change what each renewal charges (the auto-renewal
 * laws treat the amount of each charge, and how it can change, as material
 * terms).
 */
export function usageConsentText(bandName: string, hours: number, deal: Deal | null = null): string {
  const now = usagePriceCents(hours);
  const first = deal ? dealPrice(deal, now) : now;
  const size = hours === 1 ? '1 hour' : `${hours} hours`;
  return `I agree that the ${TIERS[USAGE_TIER].name} plan for ${bandName} renews every month until I cancel, at ${formatUsd(now)} a month `
    + `for ${size} of music, plus any sales tax${deal ? `, with ${dealSummary(deal, 'month')}` : ''}, so the first charge is ${formatUsd(first)}. `
    + `If hours are added later, each renewal charges for the hours on the plan that day, at ${rateSentence()}. ${cancelTerms('month')}`;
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

/** `seconds`: the band's music now, for the usage plan's storage backstop. */
function tierView(tierId: TierId, seconds = 0) {
  const t = TIERS[tierId];
  return {
    tierId, name: t.name, members: t.members, songs: t.songs, hours: t.hours,
    songsApprox: t.songsApprox, stemsPerSong: t.stemsPerSong,
    storageBytes: tierId === USAGE_TIER ? usageStorageLimit(seconds) : t.storageBytes,
    lossless: t.lossless, usage: tierId === USAGE_TIER,
  };
}

/** What a plan costs a month for this band now: the usage plan at its current hours. */
function priceNow(price: PriceInfo, hours: number): number {
  return price.tierId === USAGE_TIER ? usagePriceCents(hours) : price.amountCents;
}

/** The sentence the Owner ticks for a plan: with a deal when one applies to it. */
function consentFor(bandName: string, price: PriceInfo, deal: Deal | null, hours: number): string {
  const withDeal = deal && dealApplies(deal, price.productId) ? deal : null;
  if (price.tierId === USAGE_TIER) return usageConsentText(bandName, hours, withDeal);
  return withDeal
    ? dealConsentText(price.tierId, price.interval, price.amountCents, withDeal)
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
  const seconds = await audioSeconds(band.id);
  const hours = billedHours(seconds);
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
  const offer = offerHours(hours);
  const plans = paidTierIds().map((id) => ({
    ...tierView(id, seconds),
    prices: intervalsFor(id).flatMap((interval) => {
      const p = prices.find((x) => x.tierId === id && x.interval === interval);
      if (!p) return [];
      const withDeal = deal && dealApplies(deal, p.productId);
      const at = (h: number) => {
        const amount = priceNow(p, h);
        return {
          amountCents: amount,
          // What the first period costs with a promotion link's deal, if it applies here.
          dealAmountCents: withDeal ? dealPrice(deal, amount) : null,
          consentText: consentFor(band.name, p, deal, h),
        };
      };
      return [{
        interval,
        ...at(offer.suggested),
        // The usage plan: each number of hours the Owner can start with, and its exact sentence.
        hourOptions: p.tierId === USAGE_TIER
          ? Array.from({ length: offer.max - offer.min + 1 }, (_, i) => ({ hours: offer.min + i, ...at(offer.min + i) }))
          : null,
      }];
    }),
  }));
  // The hours the band may keep: what the Owner bought, or what a comp gives.
  const compHours = ent.state === 'comp' ? ent.comp?.hours ?? null : null;
  const chosen = compHours !== null
    ? { plan: compHours, limit: compHours, growing: false, quantity: 0 }
    : row?.tierId === USAGE_TIER && LIVE_STATUSES.has(row.status) ? planHours(row, seconds) : null;
  return {
    tier: tierView(tierId, seconds),
    // The hours of music the band keeps, and what the usage plan charges for them.
    hours: {
      seconds,
      billed: hours,
      priceCents: usagePriceCents(hours),
      // What Stripe has, on a usage plan: what the next renewal charges for.
      subscribed: row?.tierId === USAGE_TIER ? row.billedHours : null,
      // The hours the Owner chose, and how far the band may keep music.
      plan: chosen?.plan ?? null,
      limit: chosen?.limit ?? null,
      // "Grow automatically, up to": null when it doesn't grow.
      growTo: chosen?.growing ? chosen.limit : null,
      // The hours a band can start with, from what it keeps now.
      offer,
      maxHours: MAX_HOURS_CAP,
      rates: {
        baseCents: USAGE.baseCents, includedHours: USAGE.includedHours, perHourCents: USAGE.perHourCents,
        breakAtHours: USAGE.breakAtHours, afterCents: USAGE.afterCents,
      },
      rateText: rateSentence(),
    },
    subscription: row && row.status !== 'none' ? {
      status: row.status,
      tierId: row.tierId,
      interval: row.interval,
      currentPeriodEnd: row.currentPeriodEnd,
      cancelAtPeriodEnd: row.cancelAtPeriodEnd,
      amountCents: row.amountCents,
      discountEndsAt: row.discountEndsAt,
      // The plan's full price, for "…until March 3, then $14.99 a month".
      fullAmountCents: row.tierId === USAGE_TIER
        ? usagePriceCents(row.billedHours ?? hours)
        : prices.find((p) => p.tierId === row.tierId && p.interval === row.interval)?.amountCents ?? null,
      // A canceled yearly plan: what's coming back for the months after it ends.
      refund: await endingRefund(row),
      // A yearly plan is canceled here, so the Owner sees the end date and refund before confirming.
      cancelHere: row.interval === 'year' && !row.cancelAtPeriodEnd && (row.status === 'active' || row.status === 'trialing'),
    } : null,
    // A comp in effect, even when a better subscription wins.
    comp: ent.comp ? { name: TIERS[ent.comp.tierId].name, endsAt: ent.comp.endsAt, hours: ent.comp.hours } : null,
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
    // Locked songs: on, the plan's hours can go below the music kept, and the songs over the allowance lock.
    locking: lockedSongsMode() === 'on',
    locks: await locksView(band.id),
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
  /** The usage plan: the hours to start with, at least what the band keeps. */
  hours: z.number().int().min(1).optional(),
}).strict();

export async function startCheckout(req: CoreRequest): Promise<CoreResponse> {
  const body = CheckoutBody.parse(req.body);
  const forSale = paidTierIds().find((id) => id === body.tierId);
  if (!forSale) throw new HttpError(400, 'Pick one of the paid plans');
  if (!intervalsFor(forSale).includes(body.interval)) throw new HttpError(400, 'That plan is monthly only');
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
  // The usage plan starts at the hours the Owner chose: at least what the band keeps now.
  const kept = billedHours(await audioSeconds(band.id));
  const offer = offerHours(kept);
  const hours = body.hours ?? offer.suggested;
  if (price.tierId === USAGE_TIER && (hours < offer.min || hours > offer.max)) {
    throw new HttpError(400, `Pick between ${offer.min} and ${offer.max} hours. You can add more once the plan starts.`);
  }
  const quantity = price.tierId === USAGE_TIER ? hours : 1;
  if (price.tierId === USAGE_TIER) {
    // The Owner's choice, ready for when the subscription arrives: no growing until they turn it on.
    await db().update(schema.bandSubscription).set({ planHours: hours, hoursCap: null, hoursWarnedLimit: null, updatedAt: new Date() })
      .where(eq(schema.bandSubscription.bandId, band.id));
  }
  const consentText = consentFor(band.name, price, deal, hours);
  await db().insert(schema.billingConsent).values({
    bandId: band.id,
    userId: req.actor!.userId,
    tierId: forSale,
    tierName: TIERS[forSale].name,
    consentText: `${consentText} ${ADULT_CONSENT_TEXT}`,
    priceCents: priceNow(price, hours),
    interval: body.interval,
    termsVersion: TERMS_VERSION,
  });

  const params: Stripe.Checkout.SessionCreateParams = {
    mode: 'subscription',
    customer: row.stripeCustomerId,
    client_reference_id: band.id,
    line_items: [{ price: price.priceId, quantity }],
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
  await audit(req, band, 'billing.checkout', {
    tierId: forSale, interval: body.interval, ...(price.tierId === USAGE_TIER ? { hours } : {}), ...(deal ? { code: deal.code } : {}),
  });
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
    // Back from Checkout: the band may have added songs since it started.
    if (await syncUsageQuantity(band.id)) await syncSubscription(row.stripeCustomerId);
    row = await subscriptionRow(band.id);
  }
  return json(await billingView(band, row));
}

/** The most hours an Owner can choose: far past any real library, small enough for a smallint. */
export const MAX_HOURS_CAP = 1000;

/** How many hours past what it keeps a band can start with at checkout. More can be added after. */
const OFFER_SPAN = 19;

/** The hours a band can start the usage plan with: what it keeps, up to a few more. Suggests one spare. */
export function offerHours(kept: number): { min: number; max: number; suggested: number } {
  const min = Math.max(1, kept);
  const max = Math.min(MAX_HOURS_CAP, min + OFFER_SPAN);
  return { min, max, suggested: Math.min(max, min + 1) };
}

const PlanHoursBody = z.object({
  /** The hours each renewal charges for, and the most the band keeps unless it grows. */
  hours: z.number().int().min(1).max(MAX_HOURS_CAP),
  /** "Grow automatically, up to": more than `hours`, or null to stay at `hours`. */
  growTo: z.number().int().min(2).max(MAX_HOURS_CAP).nullable(),
  /** The Owner has seen which songs will lock and when, for a plan smaller than the band's music. */
  confirmLock: z.boolean().optional(),
}).strict();

/**
 * `POST …/billing/hours`: the Owner adds or removes hours, or turns growing
 * on or off. Never prorated: access changes now, the next renewal charges the
 * new amount. With locked songs on, it can go below the music the band
 * keeps once the Owner confirms when the songs over it lock; without, it
 * can't (delete songs first).
 */
export async function setPlanHours(req: CoreRequest): Promise<CoreResponse> {
  const body = PlanHoursBody.parse(req.body ?? {});
  const band = await bandByLegacyId(req.params.bandId);
  const row = await subscriptionRow(band.id);
  if (!row || row.tierId !== USAGE_TIER || !LIVE_STATUSES.has(row.status)) {
    throw new HttpError(409, 'Hours are only for bands on the paid plan');
  }
  // Everything the band keeps, locked songs too: the plan has to cover them all to unlock them.
  const seconds = await audioSeconds(band.id, { includeLocked: true });
  const kept = billedHours(seconds);
  if (body.growTo !== null && body.growTo <= body.hours) {
    throw new HttpError(400, 'To grow automatically, pick more hours than the plan has');
  }
  const limit = body.growTo ?? body.hours;
  if (limit < kept) {
    if (lockedSongsMode() !== 'on') {
      throw new HttpError(409, `The band keeps ${kept === 1 ? '1 hour' : `${kept} hours`} of music, so the plan can’t be smaller than that. Delete songs first to go lower.`);
    }
    if (!body.confirmLock) {
      const [full] = await db().select().from(schema.band).where(eq(schema.band.id, band.id));
      const preview = await lockPreview(full, limit, seconds);
      throw new HttpError(409, `The band keeps ${musicLength(seconds)} of music, more than ${limit === 1 ? '1 hour' : `${limit} hours`}. Confirm to lock the songs over it.`, {
        code: 'confirm-lock', limit, keptSeconds: Math.round(seconds), lockAt: preview?.lockAt ?? null, grace: preview?.grace ?? false,
      });
    }
  }
  const before = { hours: row.planHours, growTo: row.hoursCap };
  await db().update(schema.bandSubscription).set({ planHours: body.hours, hoursCap: body.growTo, updatedAt: new Date() })
    .where(eq(schema.bandSubscription.bandId, band.id));
  try {
    await syncUsageQuantity(band.id, { notify: false });
  } catch (err) {
    console.error(`[billing] hours change for ${band.id} failed:`, err);
    await db().update(schema.bandSubscription).set({ planHours: before.hours, hoursCap: before.growTo, updatedAt: new Date() })
      .where(eq(schema.bandSubscription.bandId, band.id));
    throw new HttpError(503, 'Can’t reach our payment provider right now, so nothing was changed. Try again in a few minutes.');
  }
  await audit(req, band, 'billing.hours', { from: before, to: { hours: body.hours, growTo: body.growTo } });
  // More hours can unlock songs at once; fewer only lock at a renewal, which the schedule handles.
  await refreshLocksFor(band.id);
  return json(await billingView(band, await subscriptionRow(band.id)));
}

/** A member may ask the Owner for more hours once a day per band. */
const ASK_EVERY_MS = 24 * 60 * 60 * 1000;

/**
 * `POST …/billing/ask-owner`: a member who can add music, stopped because
 * the band is out of hours, asks the Owner to add some. Emails the Owner,
 * naming who asked. Once a day per member and band; a repeat is a quiet
 * success, so the member sees the same "we let them know".
 */
export async function askOwnerForHours(req: CoreRequest): Promise<CoreResponse> {
  const band = await bandByLegacyId(req.params.bandId);
  const actor = req.actor!;
  if (actor.userId === band.ownerUserId) throw new HttpError(400, 'You’re the Owner: add hours in Plan & Billing');
  const row = await subscriptionRow(band.id);
  const ent = await entitlementFor(band);
  const compHours = ent.state === 'comp' ? ent.comp?.hours ?? null : null;
  const paying = !!row && row.tierId === USAGE_TIER && LIVE_STATUSES.has(row.status);
  if (!paying && compHours === null) {
    throw new HttpError(409, 'This band isn’t on a plan with hours');
  }
  const [recent] = await db().select({ at: schema.auditLog.at }).from(schema.auditLog)
    .where(and(
      eq(schema.auditLog.bandId, band.id),
      eq(schema.auditLog.actorId, actor.userId),
      eq(schema.auditLog.action, 'billing.ask_owner'),
      gt(schema.auditLog.at, new Date(Date.now() - ASK_EVERY_MS)),
    )).limit(1);
  if (recent) return json({ ok: true, emailed: false, alreadyAsked: true });

  const seconds = await audioSeconds(band.id);
  const limit = compHours ?? planHours(row!, seconds).limit;
  const [asker] = await db().select({ name: schema.appUser.displayName, email: schema.appUser.email })
    .from(schema.appUser).where(eq(schema.appUser.id, actor.userId));
  const [owner] = await db().select({ email: schema.appUser.email }).from(schema.appUser)
    .where(eq(schema.appUser.id, band.ownerUserId));
  if (!asker || !owner) throw new HttpError(404, 'Not found');
  // Names are user input: no links, at most 100 characters (emailText).
  const name = emailText(asker.name);
  const who = name ? `${name} (${asker.email})` : asker.email;
  const bandName = emailText(band.name, 'your band');
  const size = limit === 1 ? '1 hour' : `${limit} hours`;
  const url = billingUrl(req, band);
  // On a free plan there's nothing to add to: the Owner chooses the Paid plan.
  const next = paying
    ? `They requested an upgraded plan. You can add hours in Plan & Billing: each one is ${formatUsd(USAGE.perHourCents)} a month (${formatUsd(USAGE.afterCents)} past ${USAGE.breakAtHours} hours), starting at your next renewal.`
    : `They requested an upgraded plan. Your free plan gives ${size}; for more room, choose the Paid plan in Plan & Billing.`;
  await audit(req, band, 'billing.ask_owner', { limit, seconds: Math.round(seconds) });
  const emailed = sendEmailLater({
    to: owner.email,
    replyTo: asker.email,
    subject: `${name || asker.email} requested an upgraded plan for ${bandName}`,
    text: [
      `${who} tried to add music to ${bandName}, but the band has used all ${size} of music on its plan, so nothing new can be added.`,
      `${next} ${url}`,
      'Reply to this email to write back to them.',
    ].join('\n\n'),
    html: htmlEmail([
      `<strong>${escapeHtml(who)}</strong> tried to add music to <strong>${escapeHtml(bandName)}</strong>, but the band has used all ${size} of music on its plan, so nothing new can be added.`,
      escapeHtml(next),
      'Reply to this email to write back to them.',
    ], { label: 'Add hours', url }),
  });
  return json({ ok: true, emailed, alreadyAsked: false });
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
