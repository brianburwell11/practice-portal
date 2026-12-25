/**
 * Usage pricing (docs: usage-based-pricing-research): one paid plan, priced
 * by the hours of music a band keeps.
 *
 *   $5.99 a month includes 1 hour; each additional hour is $2.99, and $1.99 past 4.
 *
 * "Hours of music" is the sum of each song's length (`config.durationSeconds`),
 * whatever its number of stems, rounded up to whole hours. In Stripe it's one
 * graduated, licensed Price (`band_hours_monthly`), and the subscription item's
 * quantity is the hours the Owner chose (`plan_hours`), bought ahead. The band
 * can keep up to that much music; when it's full, the Owner adds hours. If
 * the Owner turns on "grow automatically, up to N hours" (`hours_cap`), the
 * quantity follows the hours kept, between the two. Changes are never
 * prorated: each renewal bills the quantity on that day, in advance. Our
 * database is the source of truth; Stripe's quantity follows it.
 */
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import type Stripe from 'stripe';
import { db } from '../../db/client';
import * as schema from '../../db/schema';
import { emailLinkOrigin, emailText, escapeHtml, htmlEmail, sendEmailLater } from '../email';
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

/**
 * Seconds of music a band keeps: every live song's length, stems not
 * multiplied. Locked songs (docs: locked-songs-plan) don't count toward what
 * the band may add or pays for, so they're left out unless `includeLocked`:
 * whether the band is over its allowance counts everything it keeps.
 */
export async function audioSeconds(bandId: string, { includeLocked = false } = {}): Promise<number> {
  const [r] = await db().select({
    s: sql<string | null>`coalesce(sum(case when jsonb_typeof(${schema.song.config}->'durationSeconds') = 'number'
      then (${schema.song.config}->>'durationSeconds')::numeric else 0 end), 0)`,
  }).from(schema.song).where(and(
    eq(schema.song.bandId, bandId), isNull(schema.song.deletedAt), includeLocked ? undefined : isNull(schema.song.lockedAt),
  ));
  return Number(r?.s ?? 0);
}

/** `audioSeconds` for each of these bands, in one query. Every band is in the result, 0 with no songs. */
export async function audioSecondsOf(bandIds: string[], { includeLocked = false } = {}): Promise<Map<string, number>> {
  const out = new Map(bandIds.map((id) => [id, 0]));
  if (!bandIds.length) return out;
  const rows = await db().select({
    bandId: schema.song.bandId,
    s: sql<string | null>`coalesce(sum(case when jsonb_typeof(${schema.song.config}->'durationSeconds') = 'number'
      then (${schema.song.config}->>'durationSeconds')::numeric else 0 end), 0)`,
  }).from(schema.song).where(and(
    inArray(schema.song.bandId, bandIds), isNull(schema.song.deletedAt), includeLocked ? undefined : isNull(schema.song.lockedAt),
  )).groupBy(schema.song.bandId);
  for (const r of rows) out.set(r.bandId, Number(r.s ?? 0));
  return out;
}

/** Seconds of music for every band at once, for /admin. Bands with no songs are left out. */
export async function audioSecondsByBand(): Promise<Map<string, number>> {
  const rows = await db().select({
    bandId: schema.song.bandId,
    s: sql<string | null>`coalesce(sum(case when jsonb_typeof(${schema.song.config}->'durationSeconds') = 'number'
      then (${schema.song.config}->>'durationSeconds')::numeric else 0 end), 0)`,
  }).from(schema.song).where(isNull(schema.song.deletedAt)).groupBy(schema.song.bandId);
  return new Map(rows.map((r) => [r.bandId, Number(r.s ?? 0)]));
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

/** Share of the limit at which the Owner gets a warning email. */
export const WARN_AT = 0.8;

/**
 * The Owner's choices, as numbers. `plan`: the hours each renewal charges for
 * at least. `limit`: the most the band may keep (the plan, or the "grow up
 * to" ceiling). `quantity`: what Stripe should bill at the next renewal for
 * this much music.
 */
export interface PlanHours {
  plan: number;
  limit: number;
  quantity: number;
  growing: boolean;
}

export function planHours(row: Pick<SubscriptionRow, 'planHours' | 'hoursCap' | 'billedHours'> | undefined, seconds: number): PlanHours {
  const used = billedHours(seconds);
  // A row from before the Owner chose hours: what Stripe bills, or what it keeps.
  const plan = Math.max(1, row?.planHours ?? row?.billedHours ?? used);
  const growing = row?.hoursCap != null && row.hoursCap > plan;
  const limit = growing ? row!.hoursCap! : plan;
  const quantity = growing ? Math.min(limit, Math.max(plan, used)) : plan;
  return { plan, limit, quantity, growing };
}

export interface QuantityChange {
  from: number;
  to: number;
}

/**
 * Bring the band's Stripe quantity in line with the Owner's choices and the
 * music it keeps, if it differs. No proration: the next renewal bills the new
 * quantity. Records it on our row. When it grew on its own (the Owner chose
 * to grow automatically), emails the Owner the new monthly price. Also sends
 * the "close to the limit" email, once per limit.
 *
 * `notify: false` when the Owner changed it themselves on the billing page.
 */
export async function syncUsageQuantity(bandId: string, { notify = true } = {}): Promise<QuantityChange | null> {
  if (!billingEnabled()) return null;
  const [row] = await db().select().from(schema.bandSubscription).where(eq(schema.bandSubscription.bandId, bandId));
  if (!row || !isLiveUsage(row)) return null;
  const seconds = await audioSeconds(bandId);
  const hours = planHours(row, seconds);
  await warnNearLimit(bandId, row, seconds, hours.limit, notify);
  const sub = await stripe().subscriptions.retrieve(row.stripeSubscriptionId!);
  const item = sub.items.data[0];
  if (!item) return null;
  const from = item.quantity ?? 1;
  const to = hours.quantity;
  if (from !== to) {
    await stripe().subscriptionItems.update(item.id, { quantity: to, proration_behavior: 'none' });
  }
  await db().update(schema.bandSubscription)
    .set({
      billedHours: to, amountCents: discounted(row, usagePriceCents(to)), updatedAt: new Date(),
      ...(row.planHours === null ? { planHours: hours.plan } : {}),
    })
    .where(eq(schema.bandSubscription.bandId, bandId));
  if (from === to) return null;
  if (to > from && notify) await emailHoursUp(bandId, row, from, to);
  return { from, to };
}

/** Keep a discount's share when the price changes: the same fraction off. */
function discounted(row: SubscriptionRow, fullCents: number): number {
  const before = row.billedHours ? usagePriceCents(row.billedHours) : null;
  if (!before || row.amountCents === null || row.amountCents >= before) return fullCents;
  return Math.round(fullCents * (row.amountCents / before));
}

/** The Owner's email, and the band's name and billing link, for the emails below. */
export async function ownerContact(bandId: string): Promise<{ name: string; email: string; link: string } | null> {
  const [b] = await db().select({ name: schema.band.name, slug: schema.band.slug, email: schema.appUser.email })
    .from(schema.band).innerJoin(schema.appUser, eq(schema.appUser.id, schema.band.ownerUserId))
    .where(eq(schema.band.id, bandId));
  if (!b) return null;
  return {
    name: emailText(b.name, 'Your band'),
    email: b.email,
    link: `${emailLinkOrigin('https://practiceportal.app')}/${encodeURIComponent(b.slug)}/billing`,
  };
}

/** "45 minutes", "1 hour", "2.5 hours": music kept, for emails. */
export function musicLength(seconds: number): string {
  if (seconds < 3600) {
    const m = Math.max(1, Math.round(seconds / 60));
    return m === 1 ? '1 minute' : `${m} minutes`;
  }
  const h = Math.round((seconds / 3600) * 10) / 10;
  return h === 1 ? '1 hour' : `${h} hours`;
}

const hoursWord = (n: number) => (n === 1 ? '1 hour' : `${n} hours`);

/**
 * Email the Owner once when the band reaches `WARN_AT` of its limit. Sent
 * again only for a new limit, or after the band drops back under the mark.
 * Not for a limit the Owner just set themselves (`notify: false`).
 */
async function warnNearLimit(bandId: string, row: SubscriptionRow, seconds: number, limit: number, notify: boolean): Promise<void> {
  const near = seconds >= limit * 3600 * WARN_AT;
  if (!near) {
    if (row.hoursWarnedLimit !== null) {
      await db().update(schema.bandSubscription).set({ hoursWarnedLimit: null })
        .where(eq(schema.bandSubscription.bandId, bandId));
    }
    return;
  }
  if (row.hoursWarnedLimit === limit) return;
  await db().update(schema.bandSubscription).set({ hoursWarnedLimit: limit })
    .where(eq(schema.bandSubscription.bandId, bandId));
  // The Owner just chose this limit on the billing page, which shows how full it is.
  if (!notify) return;
  const o = await ownerContact(bandId);
  if (!o) return;
  const full = seconds >= limit * 3600;
  const lines = [
    full
      ? `${o.name} has used all ${hoursWord(limit)} of music on its plan, so no new songs can be added.`
      : `${o.name} has used ${musicLength(seconds)} of the ${hoursWord(limit)} of music on its plan.`
        + ' Once it’s full, no new songs can be added.',
    `To make room, add hours in Plan & billing (${usd(USAGE.perHourCents)} a month each, or ${usd(USAGE.afterCents)} past ${hoursWord(USAGE.breakAtHours)}), or delete songs the band no longer needs.`,
  ];
  sendEmailLater({
    to: o.email,
    subject: full ? `${o.name} is out of room for music` : `${o.name} is almost out of room for music`,
    text: `${lines.join('\n\n')}\n\n${o.link}`,
    html: htmlEmail(lines.map(escapeHtml), { label: 'Open Plan & billing', url: o.link }),
  });
}

async function emailHoursUp(bandId: string, row: SubscriptionRow, from: number, to: number): Promise<void> {
  const o = await ownerContact(bandId);
  if (!o) return;
  const when = row.currentPeriodEnd
    ? row.currentPeriodEnd.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
    : 'the next renewal';
  const price = usd(usagePriceCents(to));
  const lines = [
    `${o.name} grew to ${to} hours of music (it was ${from}), so its plan renews on ${when} at ${price} a month, plus any sales tax.`,
    'Deleting songs before then lowers it again. You can change how far it grows in Plan & billing.',
  ];
  sendEmailLater({
    to: o.email,
    subject: `${o.name}’s plan goes up to ${price} a month`,
    text: `${lines.join(' ')} ${o.link}`,
    html: htmlEmail(lines.map(escapeHtml), { label: 'Open Plan & billing', url: o.link }),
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
