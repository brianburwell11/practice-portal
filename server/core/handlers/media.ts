import { isPlatformAdmin } from '../access';
import { memo, viewerKey } from '../cache';
import { noteBandActivityLater } from '../billing/activity';
import { canReadBandMedia } from '../documents';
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
  const viewer = folder === 'assets'
    ? { siteAdmin: true }
    : { userId: req.actor?.userId, guestBandIds: req.guests?.map((g) => g.bandId), siteAdmin: isPlatformAdmin(req.actor) };
  // Cached briefly per band and viewer (server/core/cache.ts): a song asks
  // for every stem at once.
  const allowed = await memo(`media:${viewerKey(viewer)}:${band}`, () => canReadBandMedia(band, viewer));
  if (!allowed) throw new HttpError(404, 'Not found');
  // A song's audio or score: someone is playing this band (lapsed-band clock).
  if (folder === 'songs') noteBandActivityLater(band, viewer);

  return {
    status: 302,
    body: null,
    headers: {
      // A new version of a file gets a new URL (see r2PresignGet).
      Location: await r2PresignGet(key, Date.now(), req.query.get('v') ?? undefined),
      // Reuse the redirect for an hour; its target is good for at least six.
      'Cache-Control': 'private, max-age=3600',
    },
  };
}
