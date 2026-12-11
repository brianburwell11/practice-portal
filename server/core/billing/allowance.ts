/**
 * Locked songs (docs: locked-songs-plan, Phase 2): what a band may play, and
 * when the songs over that lock.
 *
 * The allowance is what the band was billed for (`band_paid_period`), a
 * comp, or Free. While a usage plan renews, it's also the plan's current
 * limit: raising hours takes effect at once and is billed at the renewal.
 *
 * When the allowance drops below the music the band keeps, it gets one
 * billing period of full playback, then the songs over the allowance lock.
 * Grace is given once every 6 months, and only for music the band actually
 * paid for: a band that raised its hours, uploaded, and lowered them (or
 * cancelled) before the renewal billed them gets none.
 *
 * `decideLock` is the rule, pure. The rest reads its inputs. Nothing here
 * locks a song yet: with `LOCKED_SONGS=dry-run` the schedule is only
 * computed, for /admin; with `on` the sweep writes it to the band.
 */
import { and, eq, isNull, sql } from 'drizzle-orm';
import { db } from '../../db/client';
import * as schema from '../../db/schema';
import { addMonths } from './comps';
import { entitlementFor, songCount, type Entitlement } from './entitlements';
import { paidPeriodsFor, type PaidPeriod } from './paidPeriods';
import { billingEnabled } from './stripe';
import { FREE_TIER, TIERS, USAGE_TIER, type TierId } from './tiers';
import { audioSeconds, planHours } from './usage';

const DAY = 24 * 60 * 60 * 1000;

/** Grace is given at most once in this many months. */
export const GRACE_EVERY_MONTHS = 6;

export type LockedSongsMode = 'off' | 'dry-run' | 'on';

/** `LOCKED_SONGS`: off (default), dry-run (computed for /admin only) or on. Only with BILLING on. */
export function lockedSongsMode(): LockedSongsMode {
  if (!billingEnabled()) return 'off';
  const v = process.env.LOCKED_SONGS;
  return v === 'on' || v === 'dry-run' ? v : 'off';
}

// ------------------------------------------------------------------ the rule

/** What a band may play. Null in a field: no limit of that kind. */
export interface Allowance {
  hours: number | null;
  songs: number | null;
  bytes: number | null;
  /** Where it comes from, for /admin and the emails. */
  source: 'paid' | 'comp' | 'free';
}

export interface Holdings {
  seconds: number;
  songs: number;
  bytes: number;
}

export type OverKind = 'hours' | 'songs' | 'storage';

/** What the band keeps beyond its allowance. Empty: it's within it. */
export function overBy(a: Allowance, h: Holdings): OverKind[] {
  const over: OverKind[] = [];
  if (a.hours !== null && h.seconds > a.hours * 3600) over.push('hours');
  if (a.songs !== null && h.songs > a.songs) over.push('songs');
  if (a.bytes !== null && h.bytes > a.bytes) over.push('storage');
  return over;
}

/** When the allowance dropped, and what that drop allows. */
export interface Drop {
  /** When the band stopped being covered for what it keeps. */
  at: Date;
  /** The end of one billing period of full playback after `at`. */
  graceUntil: Date;
  /** Whether the band was billed for everything it keeps before the drop. No grace if not. */
  paidFor: boolean;
}

export interface LockState {
  overSince: Date | null;
  lockAt: Date | null;
  graceUsedAt: Date | null;
}

/** A band given grace always has at least this long between being noticed and locking, for the 7-day email. */
export const MIN_NOTICE_MS = 7 * DAY;

/**
 * `LOCKED_SONGS_SINCE`: the day locking was turned on. A drop before it
 * counts from it, so bands that lapsed long ago get their full period.
 */
export function lockedSongsSince(): Date | null {
  const v = process.env.LOCKED_SONGS_SINCE;
  const t = v ? Date.parse(v) : NaN;
  return Number.isFinite(t) ? new Date(t) : null;
}

/**
 * The band's lock schedule. Within its allowance: cleared, keeping
 * `graceUsedAt` for the 6-month rule. Already scheduled: unchanged. Newly
 * over: locks after one period of grace, if it's due one, or at the drop.
 */
export function decideLock(input: {
  now: Date;
  over: boolean;
  drop: Drop;
  current: LockState;
  /** Drops before this count from it (`LOCKED_SONGS_SINCE`). */
  since?: Date | null;
}): LockState {
  const { now, over, current, since } = input;
  if (!over) return { overSince: null, lockAt: null, graceUsedAt: current.graceUsedAt };
  if (current.overSince && current.lockAt) return current;

  let drop = input.drop;
  if (since && drop.at.getTime() < since.getTime()) {
    drop = { ...drop, at: since, graceUntil: new Date(Math.max(drop.graceUntil.getTime(), addMonths(since, 1).getTime())) };
  }
  const graceFree = !current.graceUsedAt || current.graceUsedAt.getTime() <= addMonths(drop.at, -GRACE_EVERY_MONTHS).getTime();
  if (!drop.paidFor || !graceFree) return { overSince: drop.at, lockAt: drop.at, graceUsedAt: current.graceUsedAt };
  const lockAt = new Date(Math.max(drop.graceUntil.getTime(), now.getTime() + MIN_NOTICE_MS));
  return { overSince: drop.at, lockAt, graceUsedAt: drop.at };
}

/** The allowance a tier gives, for a comp or a retired paid tier. */
function tierAllowance(tierId: TierId, source: Allowance['source']): Allowance {
  const t = TIERS[tierId];
  if (tierId === FREE_TIER) return { hours: null, songs: t.songs, bytes: t.storageBytes, source: 'free' };
  // A comp of the usage plan has no hours of its own yet (comp hours come with 0025).
  if (tierId === USAGE_TIER) return { hours: null, songs: null, bytes: null, source };
  return { hours: null, songs: t.songs, bytes: t.storageBytes, source };
}

type SubRow = typeof schema.bandSubscription.$inferSelect;

/** Everything `allowanceAndDrop` needs, read from the database. */
export interface BandFacts {
  now: Date;
  ent: Pick<Entitlement, 'state' | 'tierId'>;
  sub: SubRow | undefined;
  /** Newest first. */
  paid: PaidPeriod[];
  /** When the band's latest comp ended, if one has. */
  compEndedAt: Date | null;
  holdings: Holdings;
}

/** The paid period covering `now`, and the one before it. */
function periodsAt(paid: PaidPeriod[], now: Date): { current: PaidPeriod | null; previous: PaidPeriod | null } {
  const i = paid.findIndex((p) => p.periodStart.getTime() <= now.getTime());
  if (i < 0) return { current: null, previous: null };
  return { current: paid[i], previous: paid[i + 1] ?? null };
}

/** What the band may play now, and the drop that would start a lock. */
export function allowanceAndDrop(f: BandFacts): { allowance: Allowance; drop: Drop } {
  const { now, ent, sub, paid, holdings } = f;
  const month = (d: Date) => addMonths(d, 1);
  const keeps = (hours: number) => holdings.seconds <= hours * 3600;

  if (ent.state === 'paid' || ent.state === 'grace') {
    if (ent.tierId !== USAGE_TIER) {
      return { allowance: tierAllowance(ent.tierId, 'paid'), drop: { at: now, graceUntil: month(now), paidFor: true } };
    }
    const limit = planHours(sub, holdings.seconds).limit;
    const { current, previous } = periodsAt(paid, now);
    if (!current) {
      // No renewal recorded yet (before the backfill): what Stripe bills.
      const hours = Math.max(sub?.billedHours ?? 1, limit);
      return { allowance: { hours, songs: null, bytes: null, source: 'paid' }, drop: { at: now, graceUntil: month(now), paidFor: true } };
    }
    return {
      // The plan's limit too: raising hours counts at once and is billed at the renewal.
      allowance: { hours: Math.max(current.hours, limit), songs: null, bytes: null, source: 'paid' },
      drop: { at: current.periodStart, graceUntil: current.periodEnd, paidFor: !!previous && keeps(previous.hours) },
    };
  }

  if (ent.state === 'comp') {
    return { allowance: tierAllowance(ent.tierId, 'comp'), drop: { at: now, graceUntil: month(now), paidFor: true } };
  }

  // No plan: Free, from when the last plan or comp ended.
  const allowance = tierAllowance(FREE_TIER, 'free');
  const ends: { at: Date; paidFor: boolean }[] = [];
  if (sub && sub.tierId !== FREE_TIER && sub.status !== 'none') {
    const last = paid[0];
    const at = last?.periodEnd ?? sub.currentPeriodEnd;
    // A usage plan grace covers only what was billed: hours added after the last renewal weren't.
    if (at) ends.push({ at, paidFor: sub.tierId !== USAGE_TIER || !last || keeps(last.hours) });
  }
  if (f.compEndedAt) ends.push({ at: f.compEndedAt, paidFor: true });
  const latest = ends.filter((e) => e.at.getTime() <= now.getTime()).sort((a, b) => b.at.getTime() - a.at.getTime())[0];
  if (!latest) return { allowance, drop: { at: now, graceUntil: month(now), paidFor: true } };
  return { allowance, drop: { at: latest.at, graceUntil: month(latest.at), paidFor: latest.paidFor } };
}

// ------------------------------------------------------------------ reading a band

type BandRow = typeof schema.band.$inferSelect;

/** When the band's latest comp ended (its end date, or earlier if a site admin ended it), if one has. */
async function compEndedAt(bandId: string, now: Date): Promise<Date | null> {
  // Compared here, not in SQL: the production driver won't take a Date inside a raw `sql` fragment.
  const rows = await db().select({ endsAt: schema.bandComp.endsAt, endedAt: schema.bandComp.endedAt })
    .from(schema.bandComp).where(eq(schema.bandComp.bandId, bandId));
  const ends = rows
    .map((r) => (r.endedAt && r.endedAt.getTime() < r.endsAt.getTime() ? r.endedAt : r.endsAt))
    .filter((d) => d.getTime() <= now.getTime())
    .sort((a, b) => b.getTime() - a.getTime());
  return ends[0] ?? null;
}

export async function factsFor(band: BandRow, now: Date): Promise<BandFacts> {
  const [ent, [sub], paid, ended, seconds, songs] = await Promise.all([
    entitlementFor(band, now.getTime()),
    db().select().from(schema.bandSubscription).where(eq(schema.bandSubscription.bandId, band.id)),
    paidPeriodsFor(band.id, 3),
    compEndedAt(band.id, now),
    audioSeconds(band.id),
    songCount(band.id),
  ]);
  return { now, ent, sub, paid, compEndedAt: ended, holdings: { seconds, songs, bytes: band.storageBytes } };
}

export interface LockSchedule extends LockState {
  allowance: Allowance;
  holdings: Holdings;
  over: OverKind[];
}

/** A band's allowance, what it keeps beyond it, and its lock schedule as the rule decides it now. */
export async function lockScheduleFor(band: BandRow, now = new Date()): Promise<LockSchedule> {
  return scheduleFrom(band, await factsFor(band, now), now);
}

function scheduleFrom(band: BandRow, facts: BandFacts, now: Date): LockSchedule {
  const { allowance, drop } = allowanceAndDrop(facts);
  const over = overBy(allowance, facts.holdings);
  const state = decideLock({
    now, over: over.length > 0, drop,
    current: { overSince: band.overSince, lockAt: band.lockAt, graceUsedAt: band.graceUsedAt },
    since: lockedSongsSince(),
  });
  return { ...state, allowance, holdings: facts.holdings, over };
}

const live = () => and(isNull(schema.band.deletedAt), sql`${schema.band.legacyId} is not null`);

/** For /admin: every band over its allowance, soonest lock first. Works in dry-run too. */
export async function scheduledLocks(now = new Date()): Promise<(LockSchedule & { bandId: string; band: string; slug: string })[]> {
  if (lockedSongsMode() === 'off') return [];
  const bands = await db().select().from(schema.band).where(live());
  const out: (LockSchedule & { bandId: string; band: string; slug: string })[] = [];
  for (const b of bands) {
    const s = await lockScheduleFor(b, now);
    if (s.lockAt) out.push({ ...s, bandId: b.id, band: b.name, slug: b.slug });
  }
  return out.sort((a, b) => a.lockAt!.getTime() - b.lockAt!.getTime());
}

export interface LockSweep { scheduled: number; cleared: number; unchanged: number }

/**
 * For the hourly sweep, with `LOCKED_SONGS=on`: write each band's schedule.
 * A band newly over gets the default picks (the most recently edited songs
 * that fit) unless the Owner has chosen; one back within its allowance has
 * its picks cleared. Locks nothing yet (Phase 4).
 */
export async function sweepLockSchedules(now = new Date()): Promise<LockSweep> {
  const result: LockSweep = { scheduled: 0, cleared: 0, unchanged: 0 };
  if (lockedSongsMode() !== 'on') return result;
  const { clearPicks, fillDefaultPicks } = await import('./picks');
  const bands = await db().select().from(schema.band).where(live());
  for (const b of bands) {
    try {
      const facts = await factsFor(b, now);
      const s = scheduleFrom(b, facts, now);
      const same = s.overSince?.getTime() === b.overSince?.getTime() && s.lockAt?.getTime() === b.lockAt?.getTime()
        && s.graceUsedAt?.getTime() === b.graceUsedAt?.getTime();
      if (same) {
        result.unchanged++;
        continue;
      }
      await db().update(schema.band).set({ overSince: s.overSince, lockAt: s.lockAt, graceUsedAt: s.graceUsedAt })
        .where(eq(schema.band.id, b.id));
      if (s.lockAt && !b.lockAt) await fillDefaultPicks(b, facts);
      if (!s.lockAt && b.lockAt) await clearPicks(b.id);
      if (s.lockAt) {
        result.scheduled++;
        console.log(`[locks] ${b.slug}: over its ${s.allowance.source} allowance (${s.over.join(', ')}), locks ${s.lockAt.toISOString()}`);
      } else {
        result.cleared++;
      }
    } catch (err) {
      console.error(`[locks] ${b.slug} (${b.id}) failed:`, err);
    }
  }
  return result;
}
