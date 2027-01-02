/**
 * Deleting lapsed bands (Decision 4, Phase 5b). A band with no plan and no
 * comp, unused for 12 months, is deleted, through
 * the same `band.delete` route the Owner's own delete takes (its R2 files,
 * its subscription and its audit row all go the normal way), audited as the
 * system.
 *
 * Before that, the Owner is emailed 60, 30 and 7 days ahead, once each. The
 * date is set with the first email and is never sooner than 60 days after
 * it. Activity (see `activity.ts`), a plan, a comp, or getting back within
 * the Free limits clears the date and the emails sent, and the clock starts
 * again. Until then the band keeps everything and stays playable.
 *
 * Conservative on purpose: a band with any live subscription (even one past
 * due or in grace), any comp that hasn't ended, or an Owner whose account is
 * gone is never touched; at most MAX_LAPSE_DELETES_PER_SWEEP go per sweep;
 * and it all runs only while BILLING is on, unless LAPSED_BAND_DELETION=off.
 */
import { and, eq, gt, inArray, isNotNull, isNull, lte, or } from 'drizzle-orm';
import { db } from '../../db/client';
import * as schema from '../../db/schema';
import { emailLinkOrigin, escapeHtml, htmlEmail, sendEmailLater } from '../email';
import { deleteObject, inRequestTransaction } from '../store';
import type { CoreRequest } from '../types';
import { lastActivity } from './activity';
import { addMonths } from './comps';
import { entitlementsFor, memberCount, memberCounts, recountStorage, songCount, songCounts } from './entitlements';
import { LIVE_STATUSES } from './handlers';
import { billingEnabled } from './stripe';
import { FREE_TIER, TIERS } from './tiers';

const DAY = 24 * 60 * 60 * 1000;
/** Unused this long, a band over the Free limits with no plan is deleted. */
export const LAPSE_MONTHS = 12;
/** The warnings, in days before deletion. The first sets the date. */
export const LAPSE_WARNINGS = [60, 30, 7] as const;
export const MAX_LAPSE_DELETES_PER_SWEEP = 5;

/** On with BILLING (nobody can pick a plan without it); `LAPSED_BAND_DELETION=off` turns it off. */
export function lapseDeletionEnabled(): boolean {
  return billingEnabled() && process.env.LAPSED_BAND_DELETION !== 'off';
}

export type OverKind = 'songs' | 'members' | 'storage';

export interface DeletionSchedule {
  /** When it will be deleted: the date in the emails once the first has gone. */
  deletesAt: Date;
  /** The band's last activity. */
  lastActiveAt: Date;
  /** What's over the Free limits. */
  over: OverKind[];
  /** The last warning emailed (60, 30, 7), or null before the first. */
  notified: number | null;
}

type BandRow = typeof schema.band.$inferSelect;

const free = TIERS[FREE_TIER];

/** Whether an unused band within the Free limits is deleted too: once locked songs are on. */
function fitsFreeCounts(): boolean {
  return process.env.LOCKED_SONGS === 'on';
}

/** What a band with these counts holds beyond the Free limits. */
function overFreeBy(band: Pick<BandRow, 'storageBytes'>, { songs, members }: { songs: number; members: number }): OverKind[] {
  const over: OverKind[] = [];
  if (free.songs !== null && songs > free.songs) over.push('songs');
  if (members > free.members) over.push('members');
  if (band.storageBytes > free.storageBytes) over.push('storage');
  return over;
}

/** What a band holds beyond the Free limits, with the counts. */
export async function overFree(band: Pick<BandRow, 'id' | 'storageBytes'>): Promise<{ over: OverKind[]; songs: number; members: number }> {
  const [songs, members] = await Promise.all([songCount(band.id, { includeLocked: true }), memberCount(band.id)]);
  return { over: overFreeBy(band, { songs, members }), songs, members };
}

/**
 * Which of these bands have no plan of any kind: no live subscription, no
 * comp that hasn't ended, no grace. Read for all of them at once.
 */
async function withoutPlan(bands: Pick<BandRow, 'id' | 'ownerUserId'>[], now: number): Promise<Set<string>> {
  const ids = bands.map((b) => b.id);
  if (!ids.length) return new Set();
  const [subs, comps, ents] = await Promise.all([
    db().select({ bandId: schema.bandSubscription.bandId, status: schema.bandSubscription.status }).from(schema.bandSubscription)
      .where(inArray(schema.bandSubscription.bandId, ids)),
    db().select({ bandId: schema.bandComp.bandId }).from(schema.bandComp).where(and(
      inArray(schema.bandComp.bandId, ids), isNull(schema.bandComp.endedAt), gt(schema.bandComp.endsAt, new Date(now)),
    )),
    entitlementsFor(bands, now),
  ]);
  const planned = new Set([
    ...subs.filter((s) => LIVE_STATUSES.has(s.status)).map((s) => s.bandId),
    ...comps.map((c) => c.bandId),
  ]);
  return new Set(ids.filter((id) => {
    const state = ents.get(id)?.state;
    return !planned.has(id) && (state === 'free' || state === 'unpaid');
  }));
}

interface Evaluation {
  schedule: DeletionSchedule | null;
  counts: { songs: number; members: number };
}

const NONE: Evaluation = { schedule: null, counts: { songs: 0, members: 0 } };

/** When an unused band would be deleted, if that's close enough to look at (60 days or less), from its dates alone. */
function nearDeletion(band: BandRow, lastActiveAt: Date, now: number): Date | null {
  if (band.deletedAt || !band.legacyId) return null;
  const natural = addMonths(lastActiveAt, LAPSE_MONTHS);
  if (natural.getTime() - now > LAPSE_WARNINGS[0] * DAY) return null;
  // Used since the date was set: the clock starts again.
  if (band.lapseDeletesAt && natural > band.lapseDeletesAt) return null;
  return natural;
}

/**
 * Whether each band is on its way to deletion, and when. Null schedule: it
 * isn't (in use, has a plan, within the limits, or more than 60 days off).
 * What the bands near deletion need is read for all of them at once.
 */
async function evaluateAll(bands: { band: BandRow; lastActiveAt: Date }[], now: number): Promise<Map<string, Evaluation>> {
  const out = new Map<string, Evaluation>(bands.map(({ band }) => [band.id, NONE]));
  const near = bands.flatMap(({ band, lastActiveAt }) => {
    const natural = nearDeletion(band, lastActiveAt, now);
    return natural ? [{ band, lastActiveAt, natural }] : [];
  });
  if (!near.length) return out;
  const ids = near.map(({ band }) => band.id);
  const ownerIds = [...new Set(near.map(({ band }) => band.ownerUserId))];
  const [owners, noPlan, songs, members] = await Promise.all([
    db().select({ id: schema.appUser.id, deletedAt: schema.appUser.deletedAt }).from(schema.appUser)
      .where(inArray(schema.appUser.id, ownerIds)),
    withoutPlan(near.map(({ band }) => band), now),
    songCounts(ids, { includeLocked: true }),
    memberCounts(ids),
  ]);
  const liveOwners = new Set(owners.filter((o) => !o.deletedAt).map((o) => o.id));
  for (const { band, lastActiveAt, natural } of near) {
    if (!liveOwners.has(band.ownerUserId) || !noPlan.has(band.id)) continue;
    const counts = { songs: songs.get(band.id) ?? 0, members: members.get(band.id) ?? 1 };
    const over = overFreeBy(band, counts);
    // With locked songs on (docs: locked-songs-plan), fitting the Free plan no
    // longer saves an unused band; before that, only a band over it goes.
    if (!over.length && !fitsFreeCounts()) continue;
    const deletesAt = band.lapseDeletesAt ?? new Date(Math.max(natural.getTime(), now + LAPSE_WARNINGS[0] * DAY));
    out.set(band.id, { schedule: { deletesAt, lastActiveAt, over, notified: band.lapseNotified }, counts });
  }
  return out;
}

async function evaluate(band: BandRow, lastActiveAt: Date, now: number): Promise<Evaluation> {
  return (await evaluateAll([{ band, lastActiveAt }], now)).get(band.id)!;
}

/** Bands that might be due: unused for nearly a year, or already scheduled. */
async function candidates(now: number): Promise<BandRow[]> {
  const nearly = addMonths(new Date(now + LAPSE_WARNINGS[0] * DAY), -LAPSE_MONTHS);
  return db().select().from(schema.band).where(and(
    isNull(schema.band.deletedAt),
    or(lte(schema.band.lastActiveAt, nearly), isNotNull(schema.band.lapseDeletesAt)),
  ));
}

/**
 * A band's scheduled deletion, for the Owner's billing page: when, and
 * what's over the Free limits. Null when it isn't scheduled (or the sweep
 * is off).
 */
export async function deletionScheduleFor(bandId: string, now = Date.now()): Promise<DeletionSchedule | null> {
  if (!lapseDeletionEnabled()) return null;
  const [band] = await db().select().from(schema.band).where(eq(schema.band.id, bandId));
  if (!band) return null;
  const last = (await lastActivity([band.id])).get(band.id) ?? band.lastActiveAt;
  return (await evaluate(band, last, now)).schedule;
}

/** For /admin: every band scheduled for deletion, soonest first. */
export async function scheduledDeletions(now = Date.now()): Promise<(DeletionSchedule & { bandId: string; band: string; slug: string })[]> {
  if (!lapseDeletionEnabled()) return [];
  const bands = await candidates(now);
  const last = await lastActivity(bands.map((b) => b.id));
  const evaluations = await evaluateAll(bands.map((band) => ({ band, lastActiveAt: last.get(band.id) ?? band.lastActiveAt })), now);
  const out: (DeletionSchedule & { bandId: string; band: string; slug: string })[] = [];
  for (const b of bands) {
    const { schedule } = evaluations.get(b.id)!;
    if (schedule) out.push({ ...schedule, bandId: b.id, band: b.name, slug: b.slug });
  }
  return out.sort((a, b) => a.deletesAt.getTime() - b.deletesAt.getTime());
}

// ------------------------------------------------------------------ the sweep

const longDate = (d: Date) => d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const MB = 1024 * 1024;

function warningEmail(band: BandRow, s: DeletionSchedule, counts: { songs: number; members: number }) {
  const link = `${emailLinkOrigin('https://practiceportal.app')}/${band.slug}/billing`;
  const when = longDate(s.deletesAt);
  const since = longDate(s.lastActiveAt);
  const holds: string[] = [];
  const fixes: string[] = [];
  if (s.over.includes('songs')) {
    holds.push(`${counts.songs} songs, and the Free plan holds ${free.songs}`);
    fixes.push(`delete songs until it has ${free.songs} or fewer`);
  }
  if (s.over.includes('members')) {
    holds.push(`${counts.members} members, and the Free plan holds ${free.members}`);
    fixes.push(`remove members until it has ${free.members} or fewer`);
  }
  if (s.over.includes('storage')) {
    holds.push(`more audio than the Free plan’s ${Math.round(free.storageBytes / MB)} MB`);
    fixes.push(`delete recordings until it uses ${Math.round(free.storageBytes / MB)} MB or less`);
  }
  // Once fitting the Free plan no longer saves it, only a plan or using the band does.
  const why = fitsFreeCounts() || !holds.length
    ? `It has no paid plan, and nobody has opened it since ${since}.`
    : `It has no plan, it has ${holds.join('; it has ')}, and nobody has opened it since ${since}.`;
  const keep = fitsFreeCounts() || !fixes.length
    ? 'To keep it, pick a plan or just open the band before then. Opening it, or anyone in it playing a song, counts as using it and starts the year over.'
    : `To keep it, do any one of these before then: pick a plan, ${fixes.join(', or ')}, or just open the band. Opening it, or anyone in it playing a song, counts as using it and starts the year over.`;
  const until = 'Until then, nothing changes: the band keeps everything and can still play all of it.';
  return {
    subject: `${band.name} will be deleted on ${when}`,
    text: `${band.name} will be deleted on ${when}, with its songs, setlists and recordings. ${why} ${keep} ${until} Plan & billing: ${link}`,
    html: htmlEmail([
      `<strong>${escapeHtml(band.name)}</strong> will be deleted on ${escapeHtml(when)}, with its songs, setlists and recordings.`,
      escapeHtml(why),
      escapeHtml(keep),
      until,
    ], { label: 'Keep this band', url: link }),
  };
}

/**
 * Delete a band the way `DELETE /api/bands/:bandId` does: the route's
 * `prepare` (cancel any plan), then its handler in one transaction with the
 * route's audit row, here by the system. `band.json` is deleted explicitly
 * too, so the band's row goes even if R2's listing missed it.
 */
async function deleteThroughRoute(band: BandRow): Promise<void> {
  const { routes } = await import('../routes');
  const route = routes.find((r) => r.name === 'band.delete');
  if (!route) throw new Error('No band.delete route');
  const legacyId = band.legacyId!;
  const req = {
    params: { bandId: legacyId, reason: 'lapsed' },
    query: new URLSearchParams(), cookies: {}, origin: 'https://practiceportal.app', actor: undefined,
  } as unknown as CoreRequest;
  await route.prepare?.(req);
  await inRequestTransaction(route, req.params, undefined, async () => {
    const res = await route.handler(req);
    await deleteObject(`${legacyId}/band.json`);
    return res;
  });
}

/** What's next for a scheduled band: a warning (its days), deletion, or nothing yet. */
function nextStep(s: DeletionSchedule, now: number): number | 'delete' | null {
  const daysLeft = (s.deletesAt.getTime() - now) / DAY;
  const due = [...LAPSE_WARNINGS].reverse().find((d) => daysLeft <= d) ?? LAPSE_WARNINGS[0];
  if (s.notified === null || s.notified > due) return due;
  // Only once the last warning has gone, and the date it gave has come.
  if (s.notified === LAPSE_WARNINGS[LAPSE_WARNINGS.length - 1] && daysLeft <= 0) return 'delete';
  return null;
}

export interface LapseSweep { emailed: number; deleted: number; reset: number; waiting: number }

/**
 * For the hourly sweep: clear schedules that no longer apply, email the
 * warnings due, and delete bands whose date has come (at most `maxDeletes`).
 */
export async function sweepLapsedBands(now = Date.now(), maxDeletes = MAX_LAPSE_DELETES_PER_SWEEP): Promise<LapseSweep> {
  const result: LapseSweep = { emailed: 0, deleted: 0, reset: 0, waiting: 0 };
  if (!lapseDeletionEnabled()) return result;
  const bands = await candidates(now);
  const last = await lastActivity(bands.map((b) => b.id));
  // Evaluated together up front: one band's turn never changes another's evaluation.
  const evaluations = await evaluateAll(bands.map((band) => ({ band, lastActiveAt: last.get(band.id) ?? band.lastActiveAt })), now);
  for (let band of bands) {
    try {
      let lastActiveAt = last.get(band.id) ?? band.lastActiveAt;
      let { schedule, counts } = evaluations.get(band.id)!;
      // About to act on a band over only on storage: count its R2 files for real first.
      if (schedule && nextStep(schedule, now) && schedule.over.length === 1 && schedule.over[0] === 'storage') {
        await recountStorage(band.legacyId!);
        [band] = await db().select().from(schema.band).where(eq(schema.band.id, band.id));
        lastActiveAt = (await lastActivity([band.id])).get(band.id) ?? band.lastActiveAt;
        ({ schedule, counts } = await evaluate(band, lastActiveAt, now));
      }

      if (!schedule) {
        if (band.lapseDeletesAt || band.lapseNotified !== null) {
          await db().update(schema.band).set({ lapseDeletesAt: null, lapseNotified: null }).where(eq(schema.band.id, band.id));
          result.reset++;
        }
        continue;
      }

      const step = nextStep(schedule, now);
      if (typeof step === 'number') {
        // A late warning (the sweep was off) never gives less notice than it says.
        if (schedule.deletesAt.getTime() - now < (step - 1) * DAY) schedule.deletesAt = new Date(now + step * DAY);
        const [owner] = await db().select({ email: schema.appUser.email }).from(schema.appUser)
          .where(eq(schema.appUser.id, band.ownerUserId));
        await db().update(schema.band).set({ lapseDeletesAt: schedule.deletesAt, lapseNotified: step })
          .where(eq(schema.band.id, band.id));
        sendEmailLater({ to: owner.email, ...warningEmail(band, schedule, counts) });
        result.emailed++;
      } else if (step === 'delete') {
        if (result.deleted >= maxDeletes) {
          result.waiting++;
          continue;
        }
        await deleteThroughRoute(band);
        const [still] = await db().select({ id: schema.band.id }).from(schema.band).where(eq(schema.band.id, band.id));
        if (still) {
          console.error(`[lapse] ${band.slug} (${band.id}) is still here after its delete`);
          continue;
        }
        console.log(`[lapse] deleted ${band.slug} (${band.id}): no plan${schedule.over.length ? `, over the Free limits (${schedule.over.join(', ')})` : ''}, unused since ${lastActiveAt.toISOString()}`);
        result.deleted++;
      }
    } catch (err) {
      console.error(`[lapse] ${band.slug} (${band.id}) failed:`, err);
    }
  }
  if (result.waiting) {
    console.log(`[lapse] ${result.waiting} lapsed band(s) wait for the next sweep (at most ${maxDeletes} deleted per sweep)`);
  }
  return result;
}
