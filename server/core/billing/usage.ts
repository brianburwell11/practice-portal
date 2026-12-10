/**
 * Usage pricing (docs: usage-based-pricing-research): one paid plan, priced
 * by the hours of music a band keeps.
 *
 *   $5.99 a month includes 1 hour; each additional hour is $2.99, and $1.99 past 4.
 *
 * "Hours of music" is the sum of each song's length (`config.durationSeconds`),
 * whatever its number of stems, rounded up to whole hours. In Stripe it's one
 * graduated, licensed Price (`band_hours_monthly`), and the subscription item's
 * quantity is the band's whole hours. We set the quantity whenever the library
 * changes, with no proration, so each renewal bills the hours kept on that day,
 * in advance. Our database is the source of truth for the hours; Stripe's
 * quantity follows it.
 */
import { and, eq, isNull, sql } from 'drizzle-orm';
import type Stripe from 'stripe';
import { db } from '../../db/client';
import * as schema from '../../db/schema';
import { emailLinkOrigin, escapeHtml, htmlEmail, sendEmailLater } from '../email';
import { billingEnabled, stripe } from './stripe';
import { USAGE_TIER } from './tiers';

const GB = 1024 * 1024 * 1024;

/** The rates. Change them with the Stripe Price (a new Price, same lookup_key). */
export const USAGE = {
  baseCents: 599,
  includedHours: 1,
  perHourCents: 299,
  /** Hours past this one cost `afterCents`. */
  breakAtHours: 4,
  afterCents: 199,
  /**
   * Bytes a band may keep per hour of music, so 200 stems on a 1-minute song
   * can't turn into gigabytes. A 32-stem stereo hour is ~1.8 GB.
   */
  backstopBytesPerHour: 2 * GB,
} as const;

/** Whole hours billed for this much music: at least 1, the hour the base includes. */
export function billedHours(seconds: number): number {
  return Math.max(1, Math.ceil(seconds / 3600 - 1e-9));
}

/** The monthly price, before discounts and tax, for a number of whole hours. */
export function usagePriceCents(hours: number): number {
  const h = Math.max(USAGE.includedHours, Math.ceil(hours));
  const extra = h - USAGE.includedHours;
  const atFirstRate = Math.min(extra, USAGE.breakAtHours - USAGE.includedHours);
  return USAGE.baseCents + atFirstRate * USAGE.perHourCents + (extra - atFirstRate) * USAGE.afterCents;
}

/** The Stripe Price's tiers that give `usagePriceCents`, graduated. */
export function usageStripeTiers(): Stripe.PriceCreateParams.Tier[] {
  return [
    { up_to: USAGE.includedHours, flat_amount: USAGE.baseCents, unit_amount: 0 },
    { up_to: USAGE.breakAtHours, unit_amount: USAGE.perHourCents },
    { up_to: 'inf', unit_amount: USAGE.afterCents },
  ];
}

/**
 * Whether a Stripe Price charges what `usagePriceCents` says (its tiers must
 * be expanded). A Price edited by hand to other rates would make the page
 * and the consent sentence state a price Stripe doesn't charge, so the
 * catalog leaves it out and checkout refuses until it's fixed.
 */
export function priceMatchesUsage(price: Pick<Stripe.Price, 'billing_scheme' | 'tiers_mode' | 'tiers' | 'recurring'>): boolean {
  if (price.billing_scheme !== 'tiered' || price.tiers_mode !== 'graduated' || !price.tiers) return false;
  if (price.recurring?.interval !== 'month' || price.recurring.interval_count !== 1 || price.recurring.usage_type !== 'licensed') return false;
  const want = usageStripeTiers();
  if (price.tiers.length !== want.length) return false;
  return want.every((w, i) => {
    const t = price.tiers![i];
    const upTo = w.up_to === 'inf' ? null : w.up_to;
    return t.up_to === upTo && (t.flat_amount ?? 0) === (w.flat_amount ?? 0) && (t.unit_amount ?? 0) === (w.unit_amount ?? 0);
  });
}

const usd = (cents: number) => `$${(cents / 100).toFixed(2)}`;

/** The rates in one sentence: "$5.99 a month for 1 hour of music, plus …". */
export function rateSentence(): string {
  const hour = (n: number) => (n === 1 ? '1 hour' : `${n} hours`);
  return `${usd(USAGE.baseCents)} a month for ${hour(USAGE.includedHours)} of music, plus ${usd(USAGE.perHourCents)} a month `
    + `for each additional hour up to ${hour(USAGE.breakAtHours)}, and ${usd(USAGE.afterCents)} for each hour past that`;
}

// --------------------------------------------------------------- measuring

/** Seconds of music a band keeps: every live song's length, stems not multiplied. */
export async function audioSeconds(bandId: string): Promise<number> {
  const [r] = await db().select({
    s: sql<string | null>`coalesce(sum(case when jsonb_typeof(${schema.song.config}->'durationSeconds') = 'number'
      then (${schema.song.config}->>'durationSeconds')::numeric else 0 end), 0)`,
  }).from(schema.song).where(and(eq(schema.song.bandId, bandId), isNull(schema.song.deletedAt)));
  return Number(r?.s ?? 0);
}

/** The storage backstop for a usage band: per hour kept, plus an hour of headroom for the next song. */
export function usageStorageLimit(seconds: number): number {
  return (billedHours(seconds) + 1) * USAGE.backstopBytesPerHour;
}

// --------------------------------------------------------------- syncing to Stripe

type SubscriptionRow = typeof schema.bandSubscription.$inferSelect;

const LIVE = new Set(['active', 'trialing', 'past_due']);

/** Whether a row is a usage plan whose quantity we keep up to date. */
export function isLiveUsage(row: Pick<SubscriptionRow, 'tierId' | 'status' | 'stripeSubscriptionId'> | undefined): boolean {
  return !!row?.stripeSubscriptionId && row.tierId === USAGE_TIER && LIVE.has(row.status);
}

export interface QuantityChange {
  from: number;
  to: number;
}

/**
 * Set the band's Stripe quantity to its whole hours now, if it differs. No
 * proration: the next renewal bills the new quantity. Records it on our row,
 * and when it went up, emails the Owner the new monthly price.
 */
export async function syncUsageQuantity(bandId: string): Promise<QuantityChange | null> {
  if (!billingEnabled()) return null;
  const [row] = await db().select().from(schema.bandSubscription).where(eq(schema.bandSubscription.bandId, bandId));
  if (!row || !isLiveUsage(row)) return null;
  const hours = billedHours(await audioSeconds(bandId));
  const sub = await stripe().subscriptions.retrieve(row.stripeSubscriptionId!);
  const item = sub.items.data[0];
  if (!item) return null;
  const from = item.quantity ?? 1;
  if (from !== hours) {
    await stripe().subscriptionItems.update(item.id, { quantity: hours, proration_behavior: 'none' });
  }
  await db().update(schema.bandSubscription)
    .set({ billedHours: hours, amountCents: discounted(row, usagePriceCents(hours)), updatedAt: new Date() })
    .where(eq(schema.bandSubscription.bandId, bandId));
  if (from === hours) return null;
  if (hours > from) await emailHoursUp(bandId, row, from, hours);
  return { from, to: hours };
}

/** Keep a discount's share when the price changes: the same fraction off. */
function discounted(row: SubscriptionRow, fullCents: number): number {
  const before = row.billedHours ? usagePriceCents(row.billedHours) : null;
  if (!before || row.amountCents === null || row.amountCents >= before) return fullCents;
  return Math.round(fullCents * (row.amountCents / before));
}

async function emailHoursUp(bandId: string, row: SubscriptionRow, from: number, to: number): Promise<void> {
  const [b] = await db().select({ name: schema.band.name, slug: schema.band.slug, email: schema.appUser.email })
    .from(schema.band).innerJoin(schema.appUser, eq(schema.appUser.id, schema.band.ownerUserId))
    .where(eq(schema.band.id, bandId));
  if (!b) return;
  const link = `${emailLinkOrigin('https://practiceportal.app')}/${b.slug}/billing`;
  const when = row.currentPeriodEnd
    ? row.currentPeriodEnd.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
    : 'the next renewal';
  const price = usd(usagePriceCents(to));
  const lines = [
    `${b.name} now keeps ${to} hours of music (it was ${from}), so its plan renews on ${when} at ${price} a month, plus any sales tax.`,
    `Deleting songs before then lowers it again. You can also set a limit on hours in Plan & Billing.`,
  ];
  sendEmailLater({
    to: b.email,
    subject: `${b.name}’s plan goes up to ${price} a month`,
    text: `${lines.join(' ')} ${link}`,
    html: htmlEmail(lines.map(escapeHtml), { label: 'Open Plan & Billing', url: link }),
  });
}

const DEBOUNCE_MS = 60 * 1000;
const pending = new Map<string, ReturnType<typeof setTimeout>>();

/**
 * After songs are added, changed or deleted: sync the band's quantity a
 * minute later, so a batch of uploads makes one Stripe call. Best effort;
 * `invoice.upcoming` syncs again a few days before each renewal.
 */
export function scheduleUsageSync(bandId: string): void {
  if (!billingEnabled()) return;
  clearTimeout(pending.get(bandId));
  const timer = setTimeout(() => {
    pending.delete(bandId);
    syncUsageQuantity(bandId).catch((err) => console.error(`[billing] usage sync for ${bandId} failed:`, err));
  }, DEBOUNCE_MS);
  timer.unref?.();
  pending.set(bandId, timer);
}

/** Sync now, by legacy id (the one most routes use). */
export async function scheduleUsageSyncByLegacyId(legacyId: string): Promise<void> {
  if (!billingEnabled()) return;
  const [b] = await db().select({ id: schema.band.id }).from(schema.band).where(eq(schema.band.legacyId, legacyId));
  if (b) scheduleUsageSync(b.id);
}

/** For tests and shutdown: run every pending sync now. */
export async function flushUsageSyncs(): Promise<void> {
  const ids = [...pending.keys()];
  for (const id of ids) {
    clearTimeout(pending.get(id));
    pending.delete(id);
  }
  await Promise.all(ids.map((id) => syncUsageQuantity(id).catch((err) => console.error(`[billing] usage sync for ${id} failed:`, err))));
}
