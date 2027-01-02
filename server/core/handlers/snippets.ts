/**
 * Personal practice snippets: stretches of a song one person is working on,
 * with the speed they can play each at. Private to that person and song.
 *
 *   GET    /api/bands/:bandId/songs/:songId/snippets               yours, oldest first
 *   POST   /api/bands/:bandId/songs/:songId/snippets               add one
 *   PUT    /api/bands/:bandId/songs/:songId/snippets/:snippetId    change one
 *   DELETE /api/bands/:bandId/songs/:songId/snippets/:snippetId    delete one
 *
 * Anyone with a role in the band (guests too) keeps their own; nobody sees
 * anyone else's. They live in `user_song_state.state.snippets`, which the
 * account export and account deletion already cover. A write locks the row,
 * so two devices saving at once don't lose each other's change, and leaves
 * the rest of `state` alone.
 */
import { randomBytes } from 'node:crypto';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { SNIPPETS_MAX, snippetCreateSchema, snippetSchema, snippetUpdateSchema } from '../../../src/config/schema';
import type { Snippet } from '../../../src/audio/types';
import { db } from '../../db/client';
import * as schema from '../../db/schema';
import { bandByLegacyId, effectiveRole } from '../auth/can';
import { HttpError, json, ok } from '../http';
import type { Actor, CoreRequest, CoreResponse } from '../types';

/** The song's row id, once the caller is known to be in its band. */
async function songFor(req: CoreRequest): Promise<{ actor: Actor; songId: string }> {
  const actor = req.actor;
  if (!actor) throw new HttpError(401, 'Sign in required');
  const { bandId, songId } = req.params;
  const band = await bandByLegacyId(bandId);
  if ((await effectiveRole(actor, band)) === null) throw new HttpError(403, 'You’re not in this band');
  const [song] = await db().select({ id: schema.song.id }).from(schema.song)
    .where(and(
      eq(schema.song.bandId, band.id),
      eq(schema.song.mediaPrefix, `${bandId}/songs/${songId}`),
      isNull(schema.song.deletedAt),
    ));
  if (!song) throw new HttpError(404, 'Song not found');
  return { actor, songId: song.id };
}

/** Stored snippets, leaving out anything that doesn't read as one. */
function snippetsOf(state: unknown): Snippet[] {
  const list = (state as { snippets?: unknown } | null)?.snippets;
  if (!Array.isArray(list)) return [];
  return list.flatMap((s) => {
    const parsed = snippetSchema.safeParse(s);
    return parsed.success ? [parsed.data] : [];
  });
}

/** Read, change and write back the caller's snippets on the song, the row locked throughout. */
async function changeSnippets<T>(req: CoreRequest, change: (snippets: Snippet[]) => { snippets: Snippet[]; result: T }): Promise<T> {
  const { actor, songId } = await songFor(req);
  return db().transaction(async (tx) => {
    const key = and(eq(schema.userSongState.userId, actor.userId), eq(schema.userSongState.songId, songId));
    await tx.insert(schema.userSongState).values({ userId: actor.userId, songId, state: {} }).onConflictDoNothing();
    const [row] = await tx.select({ state: schema.userSongState.state }).from(schema.userSongState).where(key).for('update');
    const { snippets, result } = change(snippetsOf(row?.state));
    await tx.update(schema.userSongState)
      .set({ state: sql`${schema.userSongState.state} || ${JSON.stringify({ snippets })}::jsonb` })
      .where(key);
    return result;
  });
}

function findIndex(snippets: Snippet[], id: string): number {
  const i = snippets.findIndex((s) => s.id === id);
  if (i < 0) throw new HttpError(404, 'That passage is gone. It may have been removed on another device.');
  return i;
}

export async function listSnippets(req: CoreRequest): Promise<CoreResponse> {
  const { actor, songId } = await songFor(req);
  const [row] = await db().select({ state: schema.userSongState.state }).from(schema.userSongState)
    .where(and(eq(schema.userSongState.userId, actor.userId), eq(schema.userSongState.songId, songId)));
  return json({ snippets: snippetsOf(row?.state) });
}

export async function createSnippet(req: CoreRequest): Promise<CoreResponse> {
  const fields = snippetCreateSchema.parse(req.body);
  const snippet = await changeSnippets(req, (snippets) => {
    if (snippets.length >= SNIPPETS_MAX) throw new HttpError(400, `You can save up to ${SNIPPETS_MAX} passages in a song`);
    const added: Snippet = { id: `s_${randomBytes(6).toString('hex')}`, ...fields, updatedAt: new Date().toISOString() };
    return { snippets: [...snippets, added], result: added };
  });
  return json({ snippet });
}

export async function updateSnippet(req: CoreRequest): Promise<CoreResponse> {
  const patch = snippetUpdateSchema.parse(req.body);
  const snippet = await changeSnippets(req, (snippets) => {
    const i = findIndex(snippets, req.params.snippetId);
    const changed: Snippet = { ...snippets[i], ...patch, updatedAt: new Date().toISOString() };
    if (changed.end <= changed.start) throw new HttpError(400, 'The end has to come after the start');
    const next = [...snippets];
    next[i] = changed;
    return { snippets: next, result: changed };
  });
  return json({ snippet });
}

export async function deleteSnippet(req: CoreRequest): Promise<CoreResponse> {
  await changeSnippets(req, (snippets) => {
    const i = findIndex(snippets, req.params.snippetId);
    return { snippets: snippets.filter((_, j) => j !== i), result: null };
  });
  return ok();
}
