import { and, eq, isNull } from 'drizzle-orm';
import { db } from '../../db/client';
import * as schema from '../../db/schema';
import { memo, viewerKey } from '../cache';
import { noteBandActivityLater } from '../billing/activity';
import { canReadBandMedia } from '../documents';
import { activityOf, viewerOf } from './data';
import { HttpError } from '../http';
import { r2PresignGet } from '../r2';
import type { CoreRequest, CoreResponse } from '../types';

/**
 * `GET /api/media/<R2 key>` — a band's audio, scores and logo (Phase 7).
 * The bucket is private: this checks the viewer may read the band, as
 * `/api/data` does, then redirects to a presigned R2 URL. `R2_PUBLIC_URL`
 * points here, so every media URL the app builds comes through this gate.
 *
 * A logo is shown to anyone who has the band's address (the sign-in and
 * request-to-join pages, emails), so `<band>/assets/` skips the check.
 * JSON documents aren't media: they're served by `/api/data`.
 *
 * A locked song's audio and scores (docs: locked-songs-plan) are refused
 * with `code: 'locked'`, for members, guests and public bands alike. The
 * band's Owner can still download them, with `?download=1`, to keep a copy.
 */
export async function readMedia(req: CoreRequest): Promise<CoreResponse> {
  let key: string;
  try {
    key = decodeURIComponent(req.params.key);
  } catch {
    throw new HttpError(404, 'Not found');
  }
  const [band, folder] = key.split('/');
  if (!folder || key.endsWith('.json') || key.split('/').some((s) => s === '' || s === '.' || s === '..')) {
    throw new HttpError(404, 'Not found');
  }
  const viewer = folder === 'assets' ? { siteAdmin: true } : viewerOf(req);
  // The song a file belongs to: a song or setlist guest link reads only its own songs' media.
  const songPrefix = folder === 'songs' ? key.split('/').slice(0, 3).join('/') : undefined;
  // Cached briefly per song (or band folder) and viewer (server/core/cache.ts):
  // a song asks for every stem at once.
  const allowed = await memo(`media:${viewerKey(viewer)}:${songPrefix ?? `${band}/${folder}`}`, () => canReadBandMedia(band, viewer, songPrefix));
  if (!allowed) throw new HttpError(404, 'Not found');
  // A song's audio or score: someone is playing this band (lapsed-band clock).
  let downloadAs: string | undefined;
  if (folder === 'songs') {
    const prefix = songPrefix!;
    const lock = await memo(`media-lock:${prefix}`, () => songLock(band, prefix));
    const ownerDownload = req.query.get('download') === '1' && !!req.actor && req.actor.userId === lock?.ownerUserId;
    if (lock?.locked && !ownerDownload) {
      throw new HttpError(403, 'This song is locked: the band’s plan doesn’t cover it.', { code: 'locked' });
    }
    if (ownerDownload) downloadAs = `${lock!.title} - ${key.split('/').pop()}`;
    noteBandActivityLater(band, activityOf(req));
  }

  return {
    status: 302,
    body: null,
    headers: {
      // A new version of a file gets a new URL (see r2PresignGet).
      Location: await r2PresignGet(key, Date.now(), req.query.get('v') ?? undefined, downloadAs),
      // Reuse the redirect for an hour; its target is good for at least six.
      // A locked song's download isn't reused: each one is checked afresh.
      'Cache-Control': downloadAs ? 'no-store' : 'private, max-age=3600',
    },
  };
}

/** Whether the song at this media prefix is locked, and its band's Owner. Null if no live song has it. */
async function songLock(legacyId: string, prefix: string): Promise<{ locked: boolean; ownerUserId: string; title: string } | null> {
  const [row] = await db().select({ lockedAt: schema.song.lockedAt, ownerUserId: schema.band.ownerUserId, title: schema.song.title })
    .from(schema.song).innerJoin(schema.band, eq(schema.band.id, schema.song.bandId))
    .where(and(eq(schema.band.legacyId, legacyId), eq(schema.song.mediaPrefix, prefix), isNull(schema.song.deletedAt)));
  return row ? { locked: row.lockedAt !== null, ownerUserId: row.ownerUserId, title: row.title } : null;
}
