/**
 * When a band was last used, for deleting lapsed bands (Decision 4, see
 * `lapse.ts`). A band counts as used when someone in it opens it:
 *
 *   - reads its songs, setlists or audio (`/api/data`, `/api/media`), as a
 *     member, the Owner or a guest-link holder: playing a song fetches its
 *     audio, so this is the closest signal to playing the server sees.
 *     Written to `band.last_active_at` at most hourly.
 *   - any write by a user or a guest (`audit_log`, actor `user` or `grant`).
 *   - its guest link being opened (`grant_link.last_used_at`).
 *
 * Signed-out visitors to a public band, site admins helping out in a band
 * they aren't in, and the system itself never count.
 */
import { and, eq, inArray, isNull, max, sql } from 'drizzle-orm';
import { db } from '../../db/client';
import * as schema from '../../db/schema';

/** Don't write `last_active_at` more often than this. */
export const ACTIVITY_TOUCH_MS = 60 * 60 * 1000;

const touched = new Map<string, number>();

/** For tests: forget the in-memory throttle. */
export function resetActivityThrottle(): void {
  touched.clear();
}

/**
 * Note that someone opened a band (by its legacy id, the first segment of an
 * R2 key). Counts only for the band's Owner, its members, and holders of its
 * guest link. Throttled per band and person, so it's nearly free on reads.
 * Returns whether it wrote.
 */
export async function noteBandActivity(
  legacyId: string,
  who: { userId?: string; guestBandIds?: string[] },
  now = Date.now(),
): Promise<boolean> {
  const viewer = who.userId ?? (who.guestBandIds?.length ? 'guest' : null);
  if (!viewer || !legacyId) return false;
  const key = `${legacyId}:${viewer}`;
  if (now - (touched.get(key) ?? 0) < ACTIVITY_TOUCH_MS) return false;
  if (touched.size > 10_000) touched.clear();
  touched.set(key, now);

  const [band] = await db().select({ id: schema.band.id, ownerUserId: schema.band.ownerUserId, lastActiveAt: schema.band.lastActiveAt })
    .from(schema.band).where(and(eq(schema.band.legacyId, legacyId), isNull(schema.band.deletedAt)));
  if (!band || now - band.lastActiveAt.getTime() < ACTIVITY_TOUCH_MS) return false;
  let counts = !!who.guestBandIds?.includes(band.id) || (!!who.userId && band.ownerUserId === who.userId);
  if (!counts && who.userId) {
    const [m] = await db().select({ userId: schema.membership.userId }).from(schema.membership)
      .where(and(eq(schema.membership.bandId, band.id), eq(schema.membership.userId, who.userId)));
    counts = !!m;
  }
  if (!counts) return false;
  await db().update(schema.band).set({ lastActiveAt: new Date(now) }).where(eq(schema.band.id, band.id));
  return true;
}

/** Fire and forget from a read: never slows or fails it. */
export function noteBandActivityLater(legacyId: string, who: { userId?: string; guestBandIds?: string[] }): void {
  noteBandActivity(legacyId, who).catch((err) => console.error('[activity] write failed:', err));
}

/** Each band's last activity: the latest of opening it, a write by a person, and its guest link being opened. */
export async function lastActivity(bandIds: string[]): Promise<Map<string, Date>> {
  const out = new Map<string, Date>();
  if (!bandIds.length) return out;
  const later = (id: string, at: Date | string | null) => {
    if (!at) return;
    const d = at instanceof Date ? at : new Date(at);
    const prev = out.get(id);
    if (!prev || d > prev) out.set(id, d);
  };
  const bands = await db().select({ id: schema.band.id, at: schema.band.lastActiveAt }).from(schema.band)
    .where(inArray(schema.band.id, bandIds));
  for (const b of bands) later(b.id, b.at);
  const writes = await db().select({ id: schema.auditLog.bandId, at: max(schema.auditLog.at) }).from(schema.auditLog)
    .where(and(inArray(schema.auditLog.bandId, bandIds), sql`${schema.auditLog.actorKind} in ('user','grant')`))
    .groupBy(schema.auditLog.bandId);
  for (const w of writes) if (w.id) later(w.id, w.at);
  const links = await db().select({ id: schema.grantLink.bandId, at: max(schema.grantLink.lastUsedAt) }).from(schema.grantLink)
    .where(inArray(schema.grantLink.bandId, bandIds)).groupBy(schema.grantLink.bandId);
  for (const l of links) later(l.id, l.at);
  return out;
}
