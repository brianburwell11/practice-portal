/**
 * Locked songs (docs: locked-songs-plan, Phase 3): which songs stay playable
 * when a band keeps more than its allowance.
 *
 * The Owner picks them, up to what the band will be allowed once any lock
 * happens (its "target"). Until the lock they can change the picks freely;
 * after it, once every 30 days, or a band could reach its whole library a few
 * songs at a time. If the Owner never picks, the most recently edited songs
 * that fit stay playable.
 *
 * Fitting is by hours on the Paid plan and by song count on Free. Free's
 * 250 MB isn't checked per song: it still stops new uploads, and 5 songs is
 * already the limit that matters.
 */
import { and, desc, eq, gt, isNotNull, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/client';
import * as schema from '../../db/schema';
import { bandByLegacyId } from '../auth/can';
import { clearCache } from '../cache';
import { publicUrl } from '../documents';
import { HttpError, json } from '../http';
import { auditActorKind } from '../store';
import type { CoreRequest, CoreResponse } from '../types';
import {
  allowanceAndDrop, decideLock, factsFor, lockedSongsMode, lockedSongsSince, overBy, type Allowance, type BandFacts,
} from './allowance';
import { addMonths } from './comps';
import { paidPeriodsFor } from './paidPeriods';
import { FREE_TIER, TIERS, USAGE_TIER } from './tiers';
import { planHours } from './usage';

const DAY = 24 * 60 * 60 * 1000;
const longDate = (d: Date) => d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
/** After the lock, the picks can change once in this many days. */
export const PICKS_EVERY_DAYS = 30;

type BandRow = typeof schema.band.$inferSelect;

/**
 * What the band will be allowed once any lock happens. A usage plan that
 * renews is held to its limit from the next renewal; one that's ending drops
 * to Free, or to a comp that outlasts it. Anything else is its allowance now.
 */
export function targetAllowance(f: BandFacts): Allowance {
  const { allowance } = allowanceAndDrop(f);
  if ((f.ent.state === 'paid' || f.ent.state === 'grace') && f.ent.tierId === USAGE_TIER && f.sub) {
    if (f.sub.cancelAtPeriodEnd) {
      // A comp that outlasts the plan takes over from it (a paying band comped).
      const comp = f.ent.comp;
      if (comp && comp.tierId === USAGE_TIER && (!f.sub.currentPeriodEnd || comp.endsAt > f.sub.currentPeriodEnd)) {
        return { hours: comp.hours, songs: null, bytes: null, source: 'comp' };
      }
      return { hours: null, songs: TIERS[FREE_TIER].songs, bytes: TIERS[FREE_TIER].storageBytes, source: 'free' };
    }
    return { hours: planHours(f.sub, f.holdings.seconds).limit, songs: null, bytes: null, source: 'paid' };
  }
  return allowance;
}

export interface SongLength {
  id: string;
  seconds: number;
}

/** Whether these songs fit the allowance: by hours, and by song count. */
export function fits(target: Allowance, songs: SongLength[]): boolean {
  if (target.hours !== null && songs.reduce((s, x) => s + x.seconds, 0) > target.hours * 3600) return false;
  if (target.songs !== null && songs.length > target.songs) return false;
  return true;
}

/** The default picks: the most recently edited songs that fit, in that order, skipping any that don't. */
export function defaultPicks(target: Allowance, newestFirst: SongLength[]): string[] {
  const picked: SongLength[] = [];
  for (const song of newestFirst) {
    if (fits(target, [...picked, song])) picked.push(song);
  }
  return picked.map((s) => s.id);
}

const seconds = sql<number>`case when jsonb_typeof(${schema.song.config}->'durationSeconds') = 'number'
  then (${schema.song.config}->>'durationSeconds')::numeric else 0 end`;

/** The band's live songs, most recently edited first. */
export async function bandSongs(bandId: string) {
  const rows = await db().select({
    id: schema.song.id, title: schema.song.title, artist: schema.song.artist, seconds,
    kept: schema.song.kept, lockedAt: schema.song.lockedAt, deleteAt: schema.song.deleteAt, updatedAt: schema.song.updatedAt,
  }).from(schema.song)
    .where(and(eq(schema.song.bandId, bandId), isNull(schema.song.deletedAt)))
    .orderBy(desc(schema.song.updatedAt));
  return rows.map((r) => ({ ...r, seconds: Number(r.seconds) }));
}

/** Set the band's picks: these songs kept, every other live song not. */
export async function writePicks(bandId: string, songIds: string[]): Promise<void> {
  const keep = new Set(songIds);
  const songs = await bandSongs(bandId);
  const on = songs.filter((s) => keep.has(s.id) && !s.kept).map((s) => s.id);
  const off = songs.filter((s) => !keep.has(s.id) && s.kept).map((s) => s.id);
  for (const id of on) await db().update(schema.song).set({ kept: true }).where(eq(schema.song.id, id));
  for (const id of off) await db().update(schema.song).set({ kept: false }).where(eq(schema.song.id, id));
}

/** Fill the default picks if the Owner hasn't chosen any. Called when a band goes over. */
export async function fillDefaultPicks(band: BandRow, facts: BandFacts): Promise<number> {
  const songs = await bandSongs(band.id);
  if (songs.some((s) => s.kept)) return 0;
  const ids = defaultPicks(targetAllowance(facts), songs);
  await writePicks(band.id, ids);
  return ids.length;
}

/** Forget the picks once a band is back within its allowance, so a later drop starts fresh. */
export async function clearPicks(bandId: string): Promise<void> {
  await db().update(schema.song).set({ kept: false }).where(and(eq(schema.song.bandId, bandId), eq(schema.song.kept, true)));
}

/**
 * Lock and unlock the band's songs to match its schedule and picks. Before
 * the lock date (or with none), nothing is locked. From it, every song not
 * kept is locked and every kept one playable. With no picks at all, the
 * default picks are filled first, so a band never locks everything because
 * the Owner cleared the list. A song added after the lock date is kept: the
 * band could only add it if it fit.
 */
export async function applyLocks(
  band: BandRow,
  facts: BandFacts,
  now = new Date(),
): Promise<{ locked: number; unlocked: number }> {
  const songs = and(eq(schema.song.bandId, band.id), isNull(schema.song.deletedAt));
  if (!band.lockAt || band.lockAt.getTime() > now.getTime()) {
    const unlocked = await db().update(schema.song).set({ lockedAt: null, deleteAt: null, deleteNotified: null })
      .where(and(songs, isNotNull(schema.song.lockedAt))).returning({ id: schema.song.id });
    if (unlocked.length) clearCache();
    return { locked: 0, unlocked: unlocked.length };
  }
  await db().update(schema.song).set({ kept: true })
    .where(and(songs, eq(schema.song.kept, false), isNull(schema.song.lockedAt), gt(schema.song.createdAt, band.lockAt)));
  const [anyKept] = await db().select({ id: schema.song.id }).from(schema.song).where(and(songs, eq(schema.song.kept, true))).limit(1);
  if (!anyKept) await fillDefaultPicks(band, facts);
  const locked = await db().update(schema.song).set({ lockedAt: now })
    .where(and(songs, eq(schema.song.kept, false), isNull(schema.song.lockedAt))).returning({ id: schema.song.id });
  const unlocked = await db().update(schema.song).set({ lockedAt: null, deleteAt: null, deleteNotified: null })
    .where(and(songs, eq(schema.song.kept, true), isNotNull(schema.song.lockedAt))).returning({ id: schema.song.id });
  // The song lists and the media gate are cached for 30 seconds: show the change now.
  if (locked.length || unlocked.length) clearCache();
  return { locked: locked.length, unlocked: unlocked.length };
}

/** When the Owner may next change the picks, or null for now. */
export function picksChangeableAt(band: Pick<BandRow, 'lockAt' | 'picksChangedAt'>, now: Date): Date | null {
  if (!band.lockAt || band.lockAt.getTime() > now.getTime() || !band.picksChangedAt) return null;
  const next = new Date(band.picksChangedAt.getTime() + PICKS_EVERY_DAYS * DAY);
  return next.getTime() > now.getTime() ? next : null;
}

// ------------------------------------------------------------------ lowering hours

/**
 * What lowering a usage plan to `limit` hours would do, or null if the band's
 * music fits it. The lower amount is billed from the next renewal, and the
 * music over it plays for one more period, if the band is due grace.
 */
export async function lockPreview(band: BandRow, limit: number, keptSeconds: number, now = new Date()): Promise<{ lockAt: Date; grace: boolean } | null> {
  if (keptSeconds <= limit * 3600) return null;
  const [sub] = await db().select().from(schema.bandSubscription).where(eq(schema.bandSubscription.bandId, band.id));
  const renewal = sub?.currentPeriodEnd ?? now;
  const [last] = await paidPeriodsFor(band.id, 1);
  const billed = last?.hours ?? sub?.billedHours ?? 0;
  const state = decideLock({
    now, over: true,
    drop: { at: renewal, graceUntil: addMonths(renewal, 1), paidFor: keptSeconds <= billed * 3600 },
    current: { overSince: null, lockAt: null, graceUsedAt: band.graceUsedAt },
    since: lockedSongsSince(),
  });
  return { lockAt: state.lockAt!, grace: state.graceUsedAt !== band.graceUsedAt };
}

// ------------------------------------------------------------------ the billing page

export interface LocksView {
  overSince: Date | null;
  lockAt: Date | null;
  locked: boolean;
  /** What the band will be allowed: hours on the Paid plan, songs on Free. */
  target: { hours: number | null; songs: number | null };
  /** When the picks may next change, or null for now. */
  picksChangeableAt: Date | null;
  songs: { id: string; title: string; artist: string; seconds: number; kept: boolean; locked: boolean; files?: string[]; deleteAt?: Date | null }[];
}

/**
 * For the Owner's billing page, with LOCKED_SONGS=on: the schedule and the
 * songs to pick from, when the band keeps more than its target. Null otherwise.
 */
export async function locksView(bandId: string, now = new Date()): Promise<LocksView | null> {
  if (lockedSongsMode() !== 'on') return null;
  const [band] = await db().select().from(schema.band).where(eq(schema.band.id, bandId));
  if (!band) return null;
  const facts = await factsFor(band, now);
  const target = targetAllowance(facts);
  if (!band.lockAt && overBy(target, facts.holdings).length === 0) return null;
  const songs = await bandSongs(band.id);
  return {
    overSince: band.overSince,
    lockAt: band.lockAt,
    locked: !!band.lockAt && band.lockAt.getTime() <= now.getTime(),
    target: { hours: target.hours, songs: target.songs },
    picksChangeableAt: picksChangeableAt(band, now),
    songs: await Promise.all(songs.map(async (s) => ({
      id: s.id, title: s.title, artist: s.artist, seconds: s.seconds, kept: s.kept, locked: !!s.lockedAt,
      ...(s.lockedAt ? { files: await downloadUrls(s.id), deleteAt: s.deleteAt } : {}),
    }))),
  };
}

/**
 * A locked song's audio and score, for its Owner to download one song at a
 * time (`?download=1`, which `/api/media` allows only them).
 */
async function downloadUrls(songId: string): Promise<string[]> {
  const [row] = await db().select({ config: schema.song.config, mediaPrefix: schema.song.mediaPrefix })
    .from(schema.song).where(eq(schema.song.id, songId));
  if (!row?.mediaPrefix) return [];
  const c = row.config as { stems?: { file?: string }[]; sheetMusicUrl?: string; sheetMusicMsczUrl?: string };
  const files = [...(c.stems ?? []).map((s) => s.file), c.sheetMusicUrl, c.sheetMusicMsczUrl]
    .filter((f): f is string => typeof f === 'string' && f.length > 0 && !f.includes('/'));
  try {
    return files.map((f) => `${publicUrl(`${row.mediaPrefix}/${encodeURIComponent(f)}`)}?download=1`);
  } catch {
    return []; // No R2_PUBLIC_URL (a local scratch run): nothing to download.
  }
}

const KeptBody = z.object({ songIds: z.array(z.string().uuid()).max(2000) }).strict();

/**
 * `POST …/billing/kept`: the Owner picks the songs that stay playable. They
 * must be the band's live songs and fit what the band will be allowed. After
 * the lock, once every 30 days.
 */
export async function setKeptSongs(req: CoreRequest): Promise<CoreResponse> {
  if (lockedSongsMode() !== 'on') throw new HttpError(404, 'Not found');
  const body = KeptBody.parse(req.body ?? {});
  const ref = await bandByLegacyId(req.params.bandId);
  const [band] = await db().select().from(schema.band).where(eq(schema.band.id, ref.id));
  const now = new Date();
  const facts = await factsFor(band, now);
  const target = targetAllowance(facts);
  if (!band.lockAt && overBy(target, facts.holdings).length === 0) {
    throw new HttpError(409, 'The band’s plan covers all its music, so there’s nothing to choose.');
  }
  const next = picksChangeableAt(band, now);
  if (next) {
    throw new HttpError(409, `You can change which songs stay playable once every ${PICKS_EVERY_DAYS} days. You can change them again on ${longDate(next)}.`, { code: 'picks-wait', next });
  }
  const songs = await bandSongs(band.id);
  const byId = new Map(songs.map((s) => [s.id, s]));
  const ids = [...new Set(body.songIds)];
  if (ids.some((id) => !byId.has(id))) throw new HttpError(400, 'One of those songs isn’t in this band');
  if (!fits(target, ids.map((id) => byId.get(id)!))) {
    const room = target.hours !== null ? `${target.hours} ${target.hours === 1 ? 'hour' : 'hours'} of music` : `${target.songs} songs`;
    throw new HttpError(400, `Those songs don’t fit: the band will have room for ${room}.`);
  }
  const locked = !!band.lockAt && band.lockAt.getTime() <= now.getTime();
  await writePicks(band.id, ids);
  if (locked) {
    await db().update(schema.band).set({ picksChangedAt: now }).where(eq(schema.band.id, band.id));
    // After the lock the new picks take effect now: newly kept songs unlock, the rest lock.
    await applyLocks(band, facts, now);
  }
  await db().insert(schema.auditLog).values({
    bandId: band.id,
    actorId: req.actor?.userId ?? null,
    actorKind: await auditActorKind(db() as never, req.actor, band.id),
    action: 'billing.kept',
    target: band.legacyId,
    diff: { songs: ids.length, afterLock: locked },
  });
  return json({ locks: await locksView(band.id, now) });
}
