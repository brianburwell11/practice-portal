import { isPlatformAdmin } from '../access';
import { fullGuestBandIds, scopedGuestItems } from '../auth/guests';
import { noteBandActivityLater } from '../billing/activity';
import { memo, viewerKey } from '../cache';
import { documentRev, readDocument } from '../documents';
import { db } from '../../db/client';
import type { Db, Viewer } from '../documents';
import { HttpError, json } from '../http';
import type { CoreRequest, CoreResponse } from '../types';

/**
 * `GET /api/data/<R2 key>` — the JSON document R2 holds at that key, served
 * from Postgres. Same shape, same 404s, so the SPA only changes its base URL.
 * Members-only bands answer only their members and guest-link holders (401
 * signed out, 403 not a member).
 */
export async function readData(req: CoreRequest): Promise<CoreResponse> {
  const viewer = viewerOf(req);
  // Cached briefly per document and viewer (server/core/cache.ts).
  const key = req.params.key;
  const doc = await memo(`doc:${viewerKey(viewer)}:${key}`, () => readDocument(key, undefined, viewer));
  if (doc === null) throw new HttpError(404, 'Not found');
  // Someone opened a band's songs or setlists (the lapsed-band clock). Not registry.json, which lists every band.
  if (key.includes('/')) noteBandActivityLater(key.split('/')[0], activityOf(req));
  // The revision a save should be based on (`?baseRev=`), for the documents
  // that have one. Read only once the viewer is known to be allowed the doc.
  const rev = await memo(`rev:${key}`, () => documentRev(key, db() as unknown as Db));
  return rev === null ? json(doc) : { ...json(doc), headers: { 'X-Doc-Rev': String(rev) } };
}

/** Who is reading: the signed-in user, their site-admin access, and this device's guest links. */
export function viewerOf(req: Pick<CoreRequest, 'actor' | 'guests'>): Viewer {
  return {
    userId: req.actor?.userId,
    guestBandIds: fullGuestBandIds(req.guests),
    guestItems: scopedGuestItems(req.guests),
    siteAdmin: isPlatformAdmin(req.actor),
  };
}

/** Whose use keeps a band active (the lapsed-band clock): any guest link to it counts, song and setlist links too. */
export function activityOf(req: Pick<CoreRequest, 'actor' | 'guests'>) {
  return { userId: req.actor?.userId, guestBandIds: req.guests?.map((g) => g.bandId) };
}
