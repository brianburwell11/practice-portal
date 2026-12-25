/**
 * Locked songs (docs: locked-songs-plan, Phase 5): a song locked for 12
 * months is deleted, through the same `song.delete` route an Owner's own
 * delete takes (its R2 files, setlists and audit row all go the normal way),
 * audited as the system.
 *
 * The clock counts from the lock, not from the band's last use. Before the
 * delete the Owner is emailed 60, 30 and 7 days ahead, once each, in one
 * email per band listing the songs. The date is set with the first email
 * and is never sooner than 60 days after it. Unlocking a song (the band pays
 * for it again, or the Owner keeps it instead) clears its date and warnings.
 *
 * Runs only with locked songs on and band deletion on (`lapseDeletionEnabled`),
 * at most MAX_LOCKED_DELETES_PER_SWEEP songs a sweep, and never for a band
 * that's gone or whose Owner's account is.
 */
import { and, eq, inArray, isNotNull, isNull, lte, or } from 'drizzle-orm';
import { db } from '../../db/client';
import * as schema from '../../db/schema';
import { emailLinkOrigin, escapeHtml, htmlEmail, sendEmailLater } from '../email';
import { inRequestTransaction } from '../store';
import type { CoreRequest } from '../types';
import { lockedSongsMode } from './allowance';
import { addMonths } from './comps';
import { LAPSE_WARNINGS, lapseDeletionEnabled } from './lapse';

const DAY = 24 * 60 * 60 * 1000;
/** Locked this long, a song is deleted. */
export const LOCKED_DELETE_MONTHS = 12;
export const MAX_LOCKED_DELETES_PER_SWEEP = 25;

type BandRow = typeof schema.band.$inferSelect;
type SongRow = typeof schema.song.$inferSelect;

const longDate = (d: Date) => d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

/** What's next for a locked song: a warning (its days), deletion, or nothing yet. Mirrors `lapse.ts`. */
export function nextSongStep(deleteAt: Date, notified: number | null, now: number): number | 'delete' | null {
  const daysLeft = (deleteAt.getTime() - now) / DAY;
  if (daysLeft > LAPSE_WARNINGS[0]) return null;
  const due = [...LAPSE_WARNINGS].reverse().find((d) => daysLeft <= d) ?? LAPSE_WARNINGS[0];
  if (notified === null || notified > due) return due;
  // Only once the last warning has gone, and the date it gave has come.
  if (notified === LAPSE_WARNINGS[LAPSE_WARNINGS.length - 1] && daysLeft <= 0) return 'delete';
  return null;
}

/** When a locked song would be deleted, before any email: 12 months after it locked, and 60 days off at least. */
function deletionDate(song: Pick<SongRow, 'lockedAt' | 'deleteAt'>, now: number): Date {
  if (song.deleteAt) return song.deleteAt;
  const natural = addMonths(song.lockedAt!, LOCKED_DELETE_MONTHS).getTime();
  return new Date(Math.max(natural, now + LAPSE_WARNINGS[0] * DAY));
}

/** The media folder segment the song routes use as `songId`. */
const songSegment = (song: Pick<SongRow, 'mediaPrefix'>) => song.mediaPrefix?.split('/')[2] ?? null;

export function warningEmail(band: Pick<BandRow, 'name' | 'slug'>, songs: { title: string; deleteAt: Date }[]) {
  const link = `${emailLinkOrigin('https://practiceportal.app')}/${band.slug}/billing`;
  const dates = [...new Set(songs.map((s) => longDate(s.deleteAt)))];
  const one = songs.length === 1;
  const subject = one
    ? `“${songs[0].title}” in ${band.name} will be deleted on ${dates[0]}`
    : dates.length === 1
      ? `${songs.length} locked songs in ${band.name} will be deleted on ${dates[0]}`
      : `${songs.length} locked songs in ${band.name} will be deleted soon`;
  const lead = one
    ? `“${songs[0].title}” has been locked for almost a year, so it will be deleted on ${dates[0]}, with its recordings.`
    : `These songs in ${band.name} have been locked for almost a year, so they will be deleted with their recordings:`;
  const list = songs.map((s) => `${s.title}, on ${longDate(s.deleteAt)}`);
  const keep = 'To keep them, add hours to the band’s plan, or choose them as songs that stay playable, before then. You can also download any locked song from the Plan & billing page, one song at a time.';
  return {
    subject,
    text: [lead, ...(one ? [] : list.map((l) => `- ${l}`)), keep, `Plan & billing: ${link}`].join('\n\n'),
    html: htmlEmail([
      escapeHtml(lead),
      ...(one ? [] : [list.map((l) => escapeHtml(l)).join('<br>')]),
      escapeHtml(keep),
    ], { label: 'Plan & billing', url: link }),
  };
}

/**
 * Delete a song the way `DELETE /api/bands/:bandId/songs/:songId` does: the
 * route's handler in one transaction with its audit row, here by the system.
 */
async function deleteThroughRoute(legacyId: string, songId: string): Promise<void> {
  const { routes } = await import('../routes');
  const route = routes.find((r) => r.name === 'song.delete');
  if (!route) throw new Error('No song.delete route');
  const req = {
    params: { bandId: legacyId, songId, reason: 'locked' },
    query: new URLSearchParams(), cookies: {}, origin: 'https://practiceportal.app', actor: undefined,
  } as unknown as CoreRequest;
  await inRequestTransaction(route, req.params, undefined, () => route.handler(req));
}

export interface LockedSongSweep { emailed: number; deleted: number; waiting: number }

/** For the hourly sweep: email the warnings due, and delete songs whose date has come. */
export async function sweepLockedSongs(now = Date.now(), maxDeletes = MAX_LOCKED_DELETES_PER_SWEEP): Promise<LockedSongSweep> {
  const result: LockedSongSweep = { emailed: 0, deleted: 0, waiting: 0 };
  if (!lapseDeletionEnabled() || lockedSongsMode() !== 'on') return result;
  // Locked long enough to need a first warning, or already scheduled.
  const nearly = addMonths(new Date(now + LAPSE_WARNINGS[0] * DAY), -LOCKED_DELETE_MONTHS);
  const songs = await db().select().from(schema.song).where(and(
    isNull(schema.song.deletedAt),
    isNotNull(schema.song.lockedAt),
    or(lte(schema.song.lockedAt, nearly), isNotNull(schema.song.deleteAt)),
  ));
  if (!songs.length) return result;
  const bandIds = [...new Set(songs.map((s) => s.bandId))];
  const bands = await db().select({ band: schema.band, owner: { email: schema.appUser.email, deletedAt: schema.appUser.deletedAt } })
    .from(schema.band).leftJoin(schema.appUser, eq(schema.appUser.id, schema.band.ownerUserId))
    .where(inArray(schema.band.id, bandIds));

  for (const { band, owner } of bands) {
    try {
      if (band.deletedAt || !band.legacyId) continue;
      if (!owner || owner.deletedAt) continue;

      const warn: { title: string; deleteAt: Date }[] = [];
      for (const song of songs.filter((s) => s.bandId === band.id)) {
        let deleteAt = deletionDate(song, now);
        const step = nextSongStep(deleteAt, song.deleteNotified, now);
        if (typeof step === 'number') {
          // A late warning (the sweep was off) never gives less notice than it says.
          if (deleteAt.getTime() - now < (step - 1) * DAY) deleteAt = new Date(now + step * DAY);
          await db().update(schema.song).set({ deleteAt, deleteNotified: step }).where(eq(schema.song.id, song.id));
          warn.push({ title: song.title, deleteAt });
        } else if (step === 'delete') {
          const segment = songSegment(song);
          if (!segment) continue;
          if (result.deleted >= maxDeletes) {
            result.waiting++;
            continue;
          }
          await deleteThroughRoute(band.legacyId, segment);
          const [still] = await db().select({ deletedAt: schema.song.deletedAt }).from(schema.song).where(eq(schema.song.id, song.id));
          if (still && !still.deletedAt) {
            console.error(`[locked-songs] ${band.slug}/${segment} is still here after its delete`);
            continue;
          }
          console.log(`[locked-songs] deleted ${band.slug}/${segment}: locked since ${song.lockedAt!.toISOString()}`);
          result.deleted++;
        }
      }
      if (warn.length) {
        sendEmailLater({ to: owner.email, ...warningEmail(band, warn.sort((a, b) => a.deleteAt.getTime() - b.deleteAt.getTime())) });
        result.emailed++;
      }
    } catch (err) {
      console.error(`[locked-songs] ${band.slug} (${band.id}) failed:`, err);
    }
  }
  if (result.waiting) console.log(`[locked-songs] ${result.waiting} song(s) wait for the next sweep (at most ${maxDeletes} deleted per sweep)`);
  return result;
}
