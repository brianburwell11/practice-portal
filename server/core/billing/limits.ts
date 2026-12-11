/**
 * Each route's plan-limit check (`RouteDef.limit`): which band the request
 * adds to, and what it adds. The rules themselves are in entitlements.ts.
 * Every check is a no-op while BILLING is off.
 */
import { and, eq, isNull } from 'drizzle-orm';
import { db } from '../../db/client';
import * as schema from '../../db/schema';
import { storedConfig } from '../access';
import { bandByLegacyId } from '../auth/can';
import { hashToken } from '../auth/sessions';
import { HttpError } from '../http';
import type { CoreRequest } from '../types';
import { requireRoom } from './entitlements';
import { billingEnabled } from './stripe';

/** A config save for a song the band doesn't have yet adds a song. */
export async function limitNewSongConfig(req: CoreRequest): Promise<void> {
  if (!billingEnabled()) return;
  const band = await bandByLegacyId(req.params.bandId);
  if ((await storedConfig(band, req.params.songId)) === null) await requireRoom(band, req.actor, 'song');
}

/** A discography entry for a song the band doesn't have yet adds a song. */
export async function limitNewDiscographySong(req: CoreRequest): Promise<void> {
  if (!billingEnabled()) return;
  const band = await bandByLegacyId(req.params.bandId);
  const id = String((req.body as { id?: unknown } | undefined)?.id ?? '');
  if (id === '' || (await storedConfig(band, id)) === null) await requireRoom(band, req.actor, 'song');
}

/** Uploads to the band in the path: stems, scores, a logo. */
export async function limitStorage(req: Pick<CoreRequest, 'params' | 'actor'>): Promise<void> {
  if (!billingEnabled()) return;
  // A new band's logo goes up before the band exists: nothing to limit yet.
  const [exists] = await db().select({ id: schema.band.id }).from(schema.band)
    .where(and(eq(schema.band.legacyId, req.params.bandId), isNull(schema.band.deletedAt)));
  if (!exists) return;
  const band = await bandByLegacyId(req.params.bandId);
  // Stems for a song not saved yet (the Add Song wizard uploads them first)
  // are for a new song: refuse them before they upload, not after.
  if (req.params.songId && (await storedConfig(band, req.params.songId)) === null) {
    await requireRoom(band, req.actor, 'song');
  }
  await requireRoom(band, req.actor, 'storage');
}

/** `POST /api/r2/presign` names its band in the body. */
export async function limitPresign(req: CoreRequest): Promise<void> {
  if (!billingEnabled()) return;
  const bandId = (req.body as { bandId?: unknown } | undefined)?.bandId;
  if (typeof bandId !== 'string') return; // authorizePresign has already refused it
  await requireRoom(await bandByLegacyId(bandId), req.actor, 'storage');
}

/** A new invite holds a seat. */
export async function limitInvite(req: CoreRequest): Promise<void> {
  if (!billingEnabled()) return;
  await requireRoom(await bandByLegacyId(req.params.bandId), req.actor, 'invite');
}

/** Accepting an invite adds a member to the invite's band. */
export async function limitInviteAccept(req: Pick<CoreRequest, 'params' | 'actor'>): Promise<void> {
  if (!billingEnabled()) return;
  const [row] = await db().select({ legacyId: schema.band.legacyId, bandId: schema.band.id }).from(schema.invite)
    .innerJoin(schema.band, eq(schema.band.id, schema.invite.bandId))
    .where(and(eq(schema.invite.tokenHash, hashToken(req.params.token)), isNull(schema.band.deletedAt)));
  if (!row?.legacyId) return; // the handler answers a bad token
  // Already in the band (accepting twice): adds no one.
  if (req.actor) {
    const [m] = await db().select({ u: schema.membership.userId }).from(schema.membership)
      .where(and(eq(schema.membership.bandId, row.bandId), eq(schema.membership.userId, req.actor.userId)));
    if (m) return;
  }
  await requireRoom(await bandByLegacyId(row.legacyId), req.actor, 'member');
}

/** Approving a request to join adds a member; declining adds nothing. */
export async function limitApprove(req: Pick<CoreRequest, 'params' | 'actor'>): Promise<void> {
  if (!billingEnabled() || req.params.decision !== 'approve') return;
  await requireRoom(await bandByLegacyId(req.params.bandId), req.actor, 'member');
}

/**
 * Routes that change a song, refused while it's locked (docs: locked-songs-plan):
 * a locked song keeps its settings as they were until the band pays for it
 * again. Deleting it is allowed.
 */
const SONG_EDITS = new Set([
  'song.stems.create', 'song.stems.queue', 'song.stems.upload', 'song.stems.retry',
  'song.config.write', 'song.lyrics.write', 'song.chords.write',
  'note.create', 'note.update', 'note.delete',
  'song.rename', 'song.score.convert', 'song.file.delete',
]);

/** 403 `code: 'locked'` for a change to a locked song. Runs for every route; a no-op for all but SONG_EDITS. */
export async function refuseLockedSong(routeName: string, params: Record<string, string>): Promise<void> {
  if (!billingEnabled() || !SONG_EDITS.has(routeName) || !params.bandId || !params.songId) return;
  const [row] = await db().select({ lockedAt: schema.song.lockedAt }).from(schema.song)
    .innerJoin(schema.band, eq(schema.band.id, schema.song.bandId))
    .where(and(
      eq(schema.band.legacyId, params.bandId),
      eq(schema.song.mediaPrefix, `${params.bandId}/songs/${params.songId}`),
      isNull(schema.song.deletedAt),
    ));
  if (row?.lockedAt) {
    throw new HttpError(403, 'This song is locked, so it can’t be changed. The band’s plan doesn’t cover it.', { code: 'locked' });
  }
}
