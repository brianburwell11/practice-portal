/**
 * The R2 JSON layout, served from and mirrored into Postgres (Phase 4).
 *
 * Every JSON document the SPA reads has an R2 key. This module answers each
 * key from Postgres with the same document R2 holds, and applies each R2
 * write, delete and copy to Postgres so the two stay in step while R2 is
 * still where the admin writes.
 *
 * Two kinds of document:
 *
 *   item  — band.json, a song's config/lyrics/chords/notes, a setlist. Stored as-is
 *           in a row (jsonb), so a read returns exactly what was written.
 *   index — registry.json, discography.json, setlists/index.json. Never
 *           stored: built from the item rows on read. Checked against the
 *           real data before relying on it — every index entry is a pure
 *           function of its item (registry ← band.json, discography ←
 *           config.json, setlist index ← setlist). Writes to an index only
 *           carry *order*, which the band picker and setlist menu show as-is.
 *
 * Bands are addressed by `band.legacy_id` and songs by `song.media_prefix`,
 * because every R2 key is built from those ids and media doesn't move.
 */
import { and, asc, eq, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { db as defaultDb } from '../db/client';
import * as schema from '../db/schema';
import { HttpError } from './http';
import { getR2Client, r2HeadEtag, r2PublicUrl } from './r2';
import { memo } from './cache';
import { normalizeTags } from '../../src/utils/collections';

export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

type Key =
  | { kind: 'registry' }
  | { kind: 'band'; band: string }
  | { kind: 'discography'; band: string }
  | { kind: 'song'; band: string; song: string; file: SongFile }
  | { kind: 'setlistIndex'; band: string }
  | { kind: 'setlist'; band: string; setlist: string };

const SEG = '[^/]+';

type SongFile = 'config' | 'lyrics' | 'chords' | 'notes';

/** Parse an R2 key into the document it names, or null if it isn't one. */
export function parseKey(key: string): Key | null {
  let m: RegExpMatchArray | null;
  if (key === 'registry.json') return { kind: 'registry' };
  if ((m = key.match(new RegExp(`^(${SEG})/band\\.json$`)))) return { kind: 'band', band: m[1] };
  if ((m = key.match(new RegExp(`^(${SEG})/songs/discography\\.json$`)))) return { kind: 'discography', band: m[1] };
  if ((m = key.match(new RegExp(`^(${SEG})/songs/(${SEG})/(config|lyrics|chords|notes)\\.json$`)))) {
    return { kind: 'song', band: m[1], song: m[2], file: m[3] as SongFile };
  }
  if ((m = key.match(new RegExp(`^(${SEG})/setlists/index\\.json$`)))) return { kind: 'setlistIndex', band: m[1] };
  if ((m = key.match(new RegExp(`^(${SEG})/setlists/(${SEG})\\.json$`)))) return { kind: 'setlist', band: m[1], setlist: m[2] };
  return null;
}

export function publicUrl(key: string): string {
  const base = r2PublicUrl();
  if (!base) throw new Error('R2_PUBLIC_URL is not set');
  return `${base.replace(/\/$/, '')}/${key}`;
}

function toKey(url: string): string {
  const base = r2PublicUrl();
  if (!base) throw new Error('R2_PUBLIC_URL is not set');
  const prefix = `${base.replace(/\/$/, '')}/`;
  if (!url.startsWith(prefix)) throw new Error(`Not an R2 public URL: ${url}`);
  return url.slice(prefix.length);
}

// ------------------------------------------------------------------- read

type BandRow = typeof schema.band.$inferSelect;

/** A song or setlist guest link this device holds (docs: song-setlist-guest-links-plan). */
export interface GuestItem {
  /** `band.id` uuid. */
  bandId: string;
  scope: 'song' | 'setlist';
  /** The song's or setlist's row id. */
  targetId: string;
}

/**
 * Who is reading: the signed-in user, if any, the bands this device holds
 * live band guest links to (`band.id` uuids), and its song and setlist links.
 */
export interface Viewer {
  userId?: string;
  guestBandIds?: string[];
  guestItems?: GuestItem[];
  /** A site admin reads every band, as its Owner would (support access). */
  siteAdmin?: boolean;
}

/** Skip the visibility check: the caller is already authorized for the band. */
const UNCHECKED = Symbol('unchecked');

/**
 * How much of a band the viewer reads: all of it, or (through song and
 * setlist links alone) only these songs and setlists, by row id.
 */
type Access = { full: true } | { full: false; songs: Set<string>; setlists: Set<string> };
const FULL: Access = { full: true };

/**
 * A live band the viewer may read: any Public band, or a Members-only band
 * they own, belong to, or hold a guest link for. A Members-only band refuses
 * everyone else — 401 when signed out, so the SPA can offer sign-in; 403 when
 * signed in but not a member. Unknown bands are null (404), as in R2.
 *
 * Holding only song or setlist links reads part of the band. Anything that
 * gives the whole band (Public, a member, a band link) wins over them.
 */
async function findBand(d: Db, legacyId: string, viewer: Viewer | typeof UNCHECKED): Promise<{ row: BandRow; access: Access } | null> {
  const [row] = await d.select().from(schema.band).where(and(
    eq(schema.band.legacyId, legacyId),
    isNull(schema.band.deletedAt),
  ));
  if (!row) return null;
  if (row.visibility === 'public' || viewer === UNCHECKED || viewer.siteAdmin) return { row, access: FULL };
  if (viewer.guestBandIds?.includes(row.id)) return { row, access: FULL };
  const viewerId = viewer.userId;
  if (viewerId) {
    if (row.ownerUserId === viewerId) return { row, access: FULL };
    const [m] = await d.select({ role: schema.membership.role }).from(schema.membership)
      .where(and(eq(schema.membership.bandId, row.id), eq(schema.membership.userId, viewerId)));
    if (m) return { row, access: FULL };
  }
  const items = viewer.guestItems?.filter((i) => i.bandId === row.id) ?? [];
  if (items.length) return { row, access: await itemAccess(d, row.id, items) };
  if (!viewerId) throw new HttpError(401, 'Sign in to view this band');
  throw new HttpError(403, "You're not a member of this band");
}

/** What song and setlist links open: their songs, their setlists, and every song in those setlists. */
async function itemAccess(d: Db, bandId: string, items: GuestItem[]): Promise<Access> {
  const setlistIds = items.filter((i) => i.scope === 'setlist').map((i) => i.targetId);
  const setlists = setlistIds.length
    ? await d.select({ id: schema.setlist.id, config: schema.setlist.config }).from(schema.setlist)
      .where(and(liveSetlists(bandId), inArray(schema.setlist.id, setlistIds)))
    : [];
  // Setlist entries name songs by `config.id`.
  const listed = setlists.flatMap(({ config }) => ((config as { entries?: { type: string; songId?: string }[] }).entries ?? [])
    .flatMap((e) => (e.type === 'song' && e.songId ? [e.songId] : [])));
  const inSetlists = listed.length
    ? await d.select({ id: schema.song.id }).from(schema.song)
      .where(and(liveSongs(bandId), inArray(sql<string>`${schema.song.config}->>'id'`, listed)))
    : [];
  return {
    full: false,
    songs: new Set([...items.filter((i) => i.scope === 'song').map((i) => i.targetId), ...inSetlists.map((r) => r.id)]),
    setlists: new Set(setlists.map((r) => r.id)),
  };
}

/** Rows whose `column` is among `ids`, for a viewer who reads only part of a band; no filter when they read it all. */
function within(column: typeof schema.song.id | typeof schema.setlist.id, ids: Set<string> | undefined): SQL | undefined {
  if (!ids) return undefined;
  return ids.size ? inArray(column, [...ids]) : sql`false`;
}

function bandJson(b: BandRow): Record<string, unknown> {
  const doc: Record<string, unknown> = { id: b.legacyId, name: b.name, route: b.slug, colors: b.colors };
  if (b.logoKey) doc.logo = publicUrl(b.logoKey);
  if (b.website !== null) doc.website = b.website;
  if (b.palette !== null) doc.palette = b.palette;
  return doc;
}

const liveSongs = (bandId: string) => and(eq(schema.song.bandId, bandId), isNull(schema.song.deletedAt));
const liveSetlists = (bandId: string) => and(eq(schema.setlist.bandId, bandId), isNull(schema.setlist.deletedAt));
const setlistById = (bandId: string, id: string) => and(liveSetlists(bandId), sql`${schema.setlist.config}->>'id' = ${id}`);
/** A non-empty JSON array (a missing key, a JSON null or a non-array is false, never an error). */
const hasItems = (value: SQL) =>
  sql<boolean>`case when jsonb_typeof(${value}) = 'array' then jsonb_array_length(${value}) > 0 else false end`;

/**
 * Whether the viewer may read the band's media: true for a live band they may
 * read, false for no such band. Throws 401/403 as `readDocument` does.
 * `songPrefix` (`<band>/songs/<song>`) is the song the file belongs to, if
 * any: a song or setlist link reads only its own songs' media.
 */
export async function canReadBandMedia(
  legacyId: string,
  viewer: Viewer,
  songPrefix?: string,
  d: Db = defaultDb() as unknown as Db,
): Promise<boolean> {
  const found = await findBand(d, legacyId, viewer);
  if (!found) return false;
  if (found.access.full) return true;
  if (!songPrefix) return false;
  const [song] = await d.select({ id: schema.song.id }).from(schema.song)
    .where(and(liveSongs(found.row.id), eq(schema.song.mediaPrefix, songPrefix)));
  return !!song && found.access.songs.has(song.id);
}

/**
 * The document at `key`, built from Postgres — or null where R2 would 404.
 * An unknown or malformed key is a 404 too. Members-only bands are visible
 * to their members and to guest-link holders alone.
 */
export async function readDocument(
  key: string,
  d: Db = defaultDb() as unknown as Db,
  viewer: Viewer = {},
): Promise<unknown | null> {
  return read(key, d, viewer);
}

/**
 * `readDocument` without the Members-only check, for write handlers that
 * read-modify-write documents of a band they're already authorized in.
 * Never expose its result to a route that hasn't checked access.
 */
export async function readDocumentUnchecked(key: string, d: Db): Promise<unknown | null> {
  return read(key, d, UNCHECKED);
}

/**
 * Every live setlist document of a band, in the setlist index's order, in
 * one query: for write handlers that rewrite all of them (a song renamed or
 * deleted). Unchecked, like `readDocumentUnchecked`. Empty for no such band.
 */
export async function readSetlistDocumentsUnchecked(bandLegacyId: string, d: Db): Promise<{ id: string; config: unknown }[]> {
  const rows = await d.select({ config: schema.setlist.config }).from(schema.setlist)
    .innerJoin(schema.band, eq(schema.band.id, schema.setlist.bandId))
    .where(and(eq(schema.band.legacyId, bandLegacyId), isNull(schema.band.deletedAt), isNull(schema.setlist.deletedAt)))
    .orderBy(asc(schema.setlist.position), asc(schema.setlist.createdAt));
  return rows.map(({ config }) => ({ id: (config as { id: string }).id, config }));
}

/**
 * A song's notes as the app shows them: deleted ones left out (they're kept
 * a while for Undo), and each note's author by name and picture.
 */
async function notesForViewers(stored: unknown, d: Db): Promise<unknown | null> {
  if (!stored) return null;
  const notes = ((stored as { notes?: { id: string; time: number; text: string; authorId?: string; deletedAt?: string }[] }).notes ?? [])
    .filter((n) => !n.deletedAt);
  const ids = [...new Set(notes.map((n) => n.authorId).filter((id): id is string => !!id))];
  const users = ids.length
    ? await d.select({ id: schema.appUser.id, name: schema.appUser.displayName, avatarUrl: schema.appUser.avatarUrl })
      .from(schema.appUser).where(inArray(schema.appUser.id, ids))
    : [];
  // Never the email address: anyone who can see the song sees its notes.
  const byId = new Map(users.map((u) => [u.id, { id: u.id, name: u.name ?? 'Band member', avatarUrl: u.avatarUrl }]));
  return {
    notes: notes.map(({ id, time, text, authorId }) => ({
      id, time, text, ...(authorId && byId.has(authorId) ? { author: byId.get(authorId) } : {}),
    })),
  };
}

async function read(key: string, d: Db, viewer: Viewer | typeof UNCHECKED): Promise<unknown | null> {
  const k = parseKey(key);
  if (!k) return null;

  if (k.kind === 'registry') {
    // Public bands, plus Members-only bands the viewer owns, belongs to, or
    // holds a guest link for.
    const visible = viewer === UNCHECKED || viewer.siteAdmin
      ? undefined
      : or(
        eq(schema.band.visibility, 'public'),
        ...(viewer.userId ? [
          eq(schema.band.ownerUserId, viewer.userId),
          sql`exists (select 1 from ${schema.membership} where ${schema.membership.bandId} = ${schema.band.id}
                      and ${schema.membership.userId} = ${viewer.userId})`,
        ] : []),
        ...(viewer.guestBandIds?.length ? [inArray(schema.band.id, viewer.guestBandIds)] : []),
      );
    const bands = await d.select().from(schema.band)
      .where(and(visible, isNull(schema.band.deletedAt), sql`${schema.band.legacyId} is not null`))
      .orderBy(asc(schema.band.position), asc(schema.band.createdAt));
    return {
      bands: bands.map((b) => {
        const entry: Record<string, unknown> = {
          id: b.legacyId, name: b.name, route: b.slug, background: b.colors.background, text: b.colors.text,
        };
        if (b.logoKey) entry.logo = publicUrl(b.logoKey);
        return entry;
      }),
    };
  }

  const found = await findBand(d, k.band, viewer);
  if (!found) return null;
  const band = found.row;
  const part = found.access.full ? undefined : found.access;

  switch (k.kind) {
    case 'band':
      return bandJson(band);

    case 'discography': {
      // What each song has, worked out here so the lyrics and chords
      // documents never leave the database (the owner's setup checklist).
      const songs = await d.select({
        config: schema.song.config,
        mediaPrefix: schema.song.mediaPrefix,
        lockedAt: schema.song.lockedAt,
        hasTapMap: hasItems(sql`${schema.song.config}->'tapMap'`),
        hasLyrics: hasItems(sql`${schema.song.lyrics}->'lines'`),
        hasChords: hasItems(sql`${schema.song.chords}->'chords'`),
      })
        .from(schema.song).where(and(liveSongs(band.id), within(schema.song.id, part?.songs)))
        .orderBy(asc(schema.song.createdAt), asc(schema.song.title));
      return {
        songs: songs.map(({ config, mediaPrefix, lockedAt, hasTapMap, hasLyrics, hasChords }) => {
          const c = config as {
            id: string; slug?: string; title: string; artist: string; tags?: string[]; key?: string; durationSeconds?: number;
          };
          const entry: Record<string, unknown> = { id: c.id };
          if (c.slug) entry.slug = c.slug;
          entry.title = c.title;
          entry.artist = c.artist;
          entry.audioBasePath = publicUrl(mediaPrefix!);
          // Tags are the band's collections in the player.
          const tags = normalizeTags(c.tags ?? []);
          if (tags.length) entry.tags = tags;
          // Key and length, so song and setlist lists don't fetch every config.
          if (c.key) entry.key = c.key;
          if (c.durationSeconds) entry.durationSeconds = c.durationSeconds;
          if (hasTapMap) entry.hasTapMap = true;
          if (hasLyrics) entry.hasLyrics = true;
          if (hasChords) entry.hasChords = true;
          // Locked songs (docs: locked-songs-plan): listed, but their audio is refused.
          if (lockedAt) entry.locked = true;
          return entry;
        }),
      };
    }

    case 'song': {
      const [row] = await d.select({
        config: schema.song.config, lyrics: schema.song.lyrics, chords: schema.song.chords, notes: schema.song.notes, lockedAt: schema.song.lockedAt,
      })
        .from(schema.song)
        .where(and(liveSongs(band.id), eq(schema.song.mediaPrefix, `${k.band}/songs/${k.song}`), within(schema.song.id, part?.songs)));
      if (!row) return null;
      if (k.file === 'notes' && viewer !== UNCHECKED) return notesForViewers(row.notes, d);
      // Served configs say which version of each media file they point at.
      // A locked song's config has none: its media is refused, so there's nothing to cache.
      if (k.file === 'config' && viewer !== UNCHECKED && row.config && !row.lockedAt) {
        return withMediaVersions(row.config, `${k.band}/songs/${k.song}`);
      }
      return row[k.file] ?? null;
    }

    case 'setlistIndex': {
      const rows = await d.select({ config: schema.setlist.config }).from(schema.setlist)
        .where(and(liveSetlists(band.id), within(schema.setlist.id, part?.setlists)))
        .orderBy(asc(schema.setlist.position), asc(schema.setlist.createdAt));
      return {
        setlists: rows.map(({ config }) => {
          const c = config as { id: string; slug?: string; name: string };
          return { id: c.id, ...(c.slug ? { slug: c.slug } : {}), name: c.name };
        }),
      };
    }

    case 'setlist': {
      const [row] = await d.select({ config: schema.setlist.config }).from(schema.setlist)
        .where(and(setlistById(band.id, k.setlist), within(schema.setlist.id, part?.setlists)));
      return row?.config ?? null;
    }
  }
}

/** How long an object's ETag is trusted. Any write, and a finished transcode, clears it sooner. */
const ETAG_TTL_MS = 60 * 60 * 1000;

/**
 * The config with `mediaVersions`: a short content version (from R2's ETag)
 * for each stem and score file it names, so the app can cache them offline
 * and know exactly when one changes. Files R2 doesn't have, or no R2 at all
 * (local scratch runs), simply have none.
 */
async function withMediaVersions(config: unknown, prefix: string): Promise<unknown> {
  if (!getR2Client()) return config;
  const c = config as { stems?: { file?: string }[]; sheetMusicUrl?: string; sheetMusicMsczUrl?: string };
  const files = [
    ...(c.stems ?? []).map((s) => s.file),
    c.sheetMusicUrl,
    c.sheetMusicMsczUrl,
  ].filter((f): f is string => typeof f === 'string' && f.length > 0 && !f.includes('/'));
  const versions: Record<string, string> = {};
  await Promise.all([...new Set(files)].map(async (file) => {
    try {
      const etag = await memo(`etag:${prefix}/${file}`, () => r2HeadEtag(`${prefix}/${file}`), ETAG_TTL_MS);
      if (etag) versions[file] = etag.replace(/[^A-Za-z0-9-]/g, '').slice(0, 16);
    } catch (err) {
      console.error(`[documents] media version of ${prefix}/${file} failed:`, err);
    }
  }));
  return Object.keys(versions).length ? { ...(config as object), mediaVersions: versions } : config;
}

// ----------------------------------------------------------------- mirror

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/**
 * Make `slug` free for `keepId` within its band. R2 has no uniqueness rule,
 * and the admin leans on that: a rename writes the new song (or setlist)
 * before deleting the old one, so for a moment both carry the same slug. The
 * last writer takes it — as in R2 — and any other holder falls back to a slug
 * built from its own id, as its URL does. Reads build slugs from the stored
 * documents, never from this column, so nothing the SPA sees changes.
 */
async function freeSlug(
  tx: Tx,
  table: typeof schema.song | typeof schema.setlist,
  bandId: string,
  slug: string,
  keepId: string | undefined,
  legacyIdOf: (row: { id: string; mediaPrefix?: string | null; config: unknown }) => string,
): Promise<void> {
  const rows = await tx.select().from(table).where(eq(table.bandId, bandId));
  const taken = new Set(rows.map((r) => r.slug));
  for (const h of rows) {
    if (h.slug !== slug || h.id === keepId) continue;
    const legacy = legacyIdOf(h as never);
    // URL form first, then the raw id, then something certainly unused.
    const candidates = [legacy.replace(/^setlist-/, ''), legacy, `${legacy}-${h.id.slice(0, 8)}`];
    const fallback = candidates.find((c) => c !== slug && !taken.has(c))!;
    console.warn(`[r2 → postgres] slug "${slug}" moves to the latest write; ${legacy} falls back to "${fallback}"`);
    await tx.update(table).set({ slug: fallback }).where(eq(table.id, h.id));
    taken.add(fallback);
  }
}

/**
 * `position` for every row whose `key` is listed, by its place in the list,
 * as one CASE: a reorder is one statement, not one per row. An id listed
 * twice takes its last place, as writing them one by one did.
 */
function positionsByKey(key: SQL | typeof schema.band.legacyId, ids: string[]): { position: SQL; ids: string[] } | null {
  const last = new Map<string, number>();
  ids.forEach((id, position) => last.set(id, position));
  if (!last.size) return null;
  const whens = [...last].map(([id, position]) => sql`when ${id} then ${position}::integer`);
  return { position: sql`case ${key} ${sql.join(whens, sql` `)} end`, ids: [...last.keys()] };
}

const songLegacyId = (r: { mediaPrefix?: string | null }) => r.mediaPrefix!.split('/').pop()!;
const setlistLegacyId = (r: { config: unknown }) => (r.config as { id: string }).id;

/**
 * Apply a JSON document write to Postgres — the write itself since Phase 6b
 * (`store.ts`), with R2 getting a copy after commit. Keys outside the
 * document layout are ignored. `actorId` owns a band it creates and is
 * recorded as a new song's uploader.
 */
export async function mirrorWrite(
  key: string,
  data: unknown,
  d: Db = defaultDb() as unknown as Db,
  opts: { actorId?: string } = {},
): Promise<void> {
  const k = parseKey(key);
  if (!k) return;

  await d.transaction(async (tx) => {
    if (k.kind === 'registry') {
      const entries = (data as { bands?: { id: string }[] }).bands ?? [];
      const order = positionsByKey(schema.band.legacyId, entries.map((e) => e.id));
      if (order) await tx.update(schema.band).set({ position: order.position }).where(inArray(schema.band.legacyId, order.ids));
      return;
    }

    if (k.kind === 'band') {
      const b = data as { id: string; name: string; route: string; colors: schema.BandColors; logo?: string; website?: string; palette?: string[] };
      const values = {
        name: b.name,
        slug: b.route,
        colors: b.colors,
        logoKey: b.logo ? toKey(b.logo) : null,
        website: b.website ?? null,
        palette: b.palette ?? null,
      };
      const [existing] = await tx.select({ id: schema.band.id }).from(schema.band).where(eq(schema.band.legacyId, k.band));
      if (existing) {
        await tx.update(schema.band).set(values).where(eq(schema.band.id, existing.id));
        return;
      }
      // A new band belongs to whoever created it, and starts Members only.
      // Without one — a script — it falls back to the oldest band's owner, and
      // starts Public, as the bands imported from R2 did.
      const [fallback] = opts.actorId ? [] : await tx.select({ id: schema.band.ownerUserId }).from(schema.band)
        .orderBy(asc(schema.band.createdAt)).limit(1);
      const owner = opts.actorId ? { id: opts.actorId } : fallback;
      if (!owner) throw new Error(`Can't create band ${k.band}: no owner`);
      const [{ next }] = await tx.select({ next: sql<number>`coalesce(max(${schema.band.position}) + 1, 0)` }).from(schema.band);
      await tx.insert(schema.band).values({
        ...values, legacyId: k.band, ownerUserId: owner.id, visibility: opts.actorId ? 'private' : 'public', position: next,
      });
      return;
    }

    // Every other document belongs to a band that must already be mirrored.
    const [band] = await tx.select({ id: schema.band.id, ownerUserId: schema.band.ownerUserId })
      .from(schema.band).where(eq(schema.band.legacyId, k.band));
    if (!band) throw new Error(`Can't mirror ${key}: band ${k.band} isn't in Postgres`);

    switch (k.kind) {
      case 'discography':
        // Derived from the configs on read. Song membership follows the
        // config files, and the UI sorts songs by title.
        return;

      case 'song': {
        const mediaPrefix = `${k.band}/songs/${k.song}`;
        const [row] = await tx.select({ id: schema.song.id }).from(schema.song)
          .where(and(eq(schema.song.bandId, band.id), eq(schema.song.mediaPrefix, mediaPrefix)));
        if (k.file === 'config') {
          const c = data as { slug?: string; title: string; artist: string };
          const slug = c.slug ?? (row ? undefined : k.song);
          if (slug) await freeSlug(tx, schema.song, band.id, slug, row?.id, songLegacyId);
          if (row) {
            await tx.update(schema.song).set({
              config: data, title: c.title, artist: c.artist, updatedAt: new Date(),
              configRev: sql`${schema.song.configRev} + 1`,
              ...(c.slug ? { slug: c.slug } : {}),
            }).where(eq(schema.song.id, row.id));
          } else {
            await tx.insert(schema.song).values({
              bandId: band.id, slug: c.slug ?? k.song, title: c.title, artist: c.artist,
              config: data, mediaPrefix, uploadedBy: opts.actorId ?? band.ownerUserId,
            });
          }
          return;
        }
        if (!row) throw new Error(`Can't mirror ${key}: song has no config in Postgres`);
        await tx.update(schema.song).set({
          [k.file]: data, updatedAt: new Date(),
          ...(k.file === 'lyrics' ? { lyricsRev: sql`${schema.song.lyricsRev} + 1` } : {}),
          ...(k.file === 'chords' ? { chordsRev: sql`${schema.song.chordsRev} + 1` } : {}),
        }).where(eq(schema.song.id, row.id));
        return;
      }

      case 'setlistIndex': {
        const entries = (data as { setlists?: { id: string }[] }).setlists ?? [];
        const configId = sql<string>`${schema.setlist.config}->>'id'`;
        const order = positionsByKey(configId, entries.map((e) => e.id));
        if (order) {
          await tx.update(schema.setlist).set({ position: order.position })
            .where(and(liveSetlists(band.id), inArray(configId, order.ids)));
        }
        return;
      }

      case 'setlist': {
        const c = data as { id: string; slug?: string; name: string };
        const [row] = await tx.select({ id: schema.setlist.id }).from(schema.setlist).where(setlistById(band.id, k.setlist));
        const slug = c.slug ?? (row ? undefined : k.setlist.replace(/^setlist-/, ''));
        if (slug) await freeSlug(tx, schema.setlist, band.id, slug, row?.id, setlistLegacyId);
        if (row) {
          await tx.update(schema.setlist).set({ config: data, name: c.name, rev: sql`${schema.setlist.rev} + 1`, ...(c.slug ? { slug: c.slug } : {}) })
            .where(eq(schema.setlist.id, row.id));
          return;
        }
        // New setlists go last; the index write that follows sets the real order.
        const [{ next }] = await tx.select({ next: sql<number>`coalesce(max(${schema.setlist.position}) + 1, 0)` })
          .from(schema.setlist).where(eq(schema.setlist.bandId, band.id));
        await tx.insert(schema.setlist).values({
          bandId: band.id, slug: c.slug ?? k.setlist.replace(/^setlist-/, ''), name: c.name, position: next, config: data,
        });
        return;
      }
    }
  });
}

/**
 * The revision of a document that has one: a song's config, lyrics or
 * chords, or a setlist. Null for any other key, or a document that isn't
 * there. `lock` holds the row until the transaction ends, so a check and
 * the write after it can't interleave with another save.
 */
export async function documentRev(key: string, d: Db, lock = false): Promise<number | null> {
  const k = parseKey(key);
  if (!k || (k.kind !== 'song' && k.kind !== 'setlist')) return null;
  if (k.kind === 'song' && k.file === 'notes') return null;
  const [band] = await d.select({ id: schema.band.id }).from(schema.band).where(eq(schema.band.legacyId, k.band));
  if (!band) return null;

  if (k.kind === 'setlist') {
    const q = d.select({ rev: schema.setlist.rev }).from(schema.setlist).where(setlistById(band.id, k.setlist));
    const [row] = lock ? await q.for('update') : await q;
    return row?.rev ?? null;
  }
  const column = k.file === 'config' ? schema.song.configRev : k.file === 'lyrics' ? schema.song.lyricsRev : schema.song.chordsRev;
  const q = d.select({ rev: column, doc: schema.song[k.file] }).from(schema.song)
    .where(and(liveSongs(band.id), eq(schema.song.mediaPrefix, `${k.band}/songs/${k.song}`)));
  const [row] = lock ? await q.for('update') : await q;
  // Lyrics and chords that were never written don't exist yet.
  if (!row || row.doc === null) return null;
  return row.rev;
}

/** Apply a document delete to Postgres. Deleting what isn't there is a no-op, as in R2. */
export async function mirrorDelete(key: string, d: Db = defaultDb() as unknown as Db): Promise<void> {
  const k = parseKey(key);
  if (!k || k.kind === 'registry' || k.kind === 'discography' || k.kind === 'setlistIndex') return;

  if (k.kind === 'band') {
    // Cascades to the band's songs and setlists, as deleting its prefix does.
    await d.delete(schema.band).where(eq(schema.band.legacyId, k.band));
    return;
  }

  const [band] = await d.select({ id: schema.band.id }).from(schema.band).where(eq(schema.band.legacyId, k.band));
  if (!band) return;

  if (k.kind === 'song') {
    const where = and(eq(schema.song.bandId, band.id), eq(schema.song.mediaPrefix, `${k.band}/songs/${k.song}`));
    if (k.file === 'config') await d.delete(schema.song).where(where);
    else await d.update(schema.song).set({ [k.file]: null, updatedAt: new Date() }).where(where);
    return;
  }

  await d.delete(schema.setlist).where(setlistById(band.id, k.setlist));
}
