/**
 * Guest links for subs (Phase 10). Each band has at most one "anyone with the
 * link" link, `/<band>?guest=<token>`; Owners and Managers turn it on, reset
 * it, or turn it off. The SPA sees `guest=` and calls `POST /api/guest/<token>`,
 * which adds the token to the `pp_guest` cookie — it can hold links from
 * several bands at once — and every request resolves that cookie back to the
 * links that are still live.
 *
 * A guest is not an `Actor`. A live band link reads its band the way a Member
 * does — every song and setlist — and nothing more: write routes all require
 * a signed-in user, so they refuse a guest without knowing guests exist.
 *
 * A song or setlist link (docs: song-setlist-guest-links-plan) reads less: the
 * band's look, and that song, or that setlist and its songs. It doesn't list
 * the band in `registry.json`, so the band never joins the holder's home screen.
 */
import { randomBytes } from 'node:crypto';
import { and, eq, gt, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import { db } from '../../db/client';
import * as schema from '../../db/schema';
import { hashToken } from './sessions';

export const GUEST_COOKIE = 'pp_guest';
/** A link may never expire, so neither does the cookie, practically: a year, renewed on each open. */
export const GUEST_COOKIE_MAX_AGE = 365 * 24 * 60 * 60;
/** Links one device keeps; opening another drops the oldest. */
const MAX_TOKENS = 10;

/** Don't write `last_used_at` on every request. */
const TOUCH_INTERVAL_MS = 5 * 60 * 1000;

export type GuestScope = 'band' | 'song' | 'setlist';

/** What a song or setlist link opens, as the app names it: the legacy id, slug, and title. */
export interface GuestTarget {
  /** The song's or setlist's `config.id`. */
  id: string;
  slug: string | null;
  name: string;
}

export interface GuestGrant {
  linkId: string;
  /** `band.id` — the uuid, not the legacy id. */
  bandId: string;
  band: { id: string; slug: string; name: string };
  scope: GuestScope;
  /** The song's or setlist's row id; the band's id for a band link. */
  targetId: string;
  /** Null for a band link. */
  target: GuestTarget | null;
  /** Null: no expiry. */
  expiresAt: Date | null;
}

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const TOKEN_LENGTH = 16;

/**
 * A guest link's secret: 16 letters and digits, about 95 bits — far past
 * guessing, and short enough to read out or paste without a chat app
 * clipping punctuation off the end. Sessions and invites keep 32 bytes;
 * nobody types those.
 */
export function newGuestToken(): string {
  let out = '';
  while (out.length < TOKEN_LENGTH) {
    for (const byte of randomBytes(TOKEN_LENGTH * 2)) {
      // 248 = 4 × 62: rejecting the rest keeps every character equally likely.
      if (byte < 248 && out.length < TOKEN_LENGTH) out += ALPHABET[byte % 62];
    }
  }
  return out;
}

/** Anything a guest cookie might hold: today's 16-character tokens up to 64, for slack. */
const TOKEN = /^[A-Za-z0-9_-]{16,64}$/;

/** The tokens in a `pp_guest` value, malformed ones dropped. */
export function guestTokens(cookie: string | undefined): string[] {
  return (cookie ?? '').split('.').filter((t) => TOKEN.test(t));
}

/** A `pp_guest` value holding `token` plus the newest of `existing`. */
export function addGuestToken(existing: string[], token: string): string {
  return [...existing.filter((t) => t !== token), token].slice(-MAX_TOKENS).join('.');
}

/** A link, of any scope, that hasn't been turned off, reset, or reached its expiry. */
export const liveLink = () => and(
  isNull(schema.grantLink.revokedAt),
  or(isNull(schema.grantLink.expiresAt), gt(schema.grantLink.expiresAt, new Date())),
);

/**
 * The live songs and setlists among `ids` (row ids), by row id. A link whose
 * song or setlist is deleted opens nothing, so it's left out like a dead one.
 */
export async function liveTargets(songIds: string[], setlistIds: string[]): Promise<Map<string, GuestTarget>> {
  const out = new Map<string, GuestTarget>();
  if (songIds.length) {
    const rows = await db().select({
      id: schema.song.id, legacyId: sql<string>`${schema.song.config}->>'id'`, slug: sql<string | null>`${schema.song.config}->>'slug'`, name: schema.song.title,
    }).from(schema.song).where(and(inArray(schema.song.id, songIds), isNull(schema.song.deletedAt)));
    for (const r of rows) out.set(r.id, { id: r.legacyId, slug: r.slug, name: r.name });
  }
  if (setlistIds.length) {
    const rows = await db().select({
      id: schema.setlist.id, legacyId: sql<string>`${schema.setlist.config}->>'id'`, slug: sql<string | null>`${schema.setlist.config}->>'slug'`, name: schema.setlist.name,
    }).from(schema.setlist).where(and(inArray(schema.setlist.id, setlistIds), isNull(schema.setlist.deletedAt)));
    for (const r of rows) out.set(r.id, { id: r.legacyId, slug: r.slug, name: r.name });
  }
  return out;
}

/** The live links among `tokens`, bands (and songs and setlists) not deleted. Unknown and dead tokens are simply absent. */
export async function resolveGuests(tokens: string[]): Promise<GuestGrant[]> {
  if (tokens.length === 0) return [];
  const rows = await db().select({
    link: schema.grantLink,
    band: { id: schema.band.legacyId, slug: schema.band.slug, name: schema.band.name },
  }).from(schema.grantLink)
    .innerJoin(schema.band, eq(schema.band.id, schema.grantLink.bandId))
    .where(and(
      inArray(schema.grantLink.tokenHash, tokens.map(hashToken)),
      liveLink(),
      isNull(schema.band.deletedAt),
    ));

  const stale = rows
    .filter((r) => !r.link.lastUsedAt || Date.now() - r.link.lastUsedAt.getTime() > TOUCH_INTERVAL_MS)
    .map((r) => r.link.id);
  if (stale.length) {
    await db().update(schema.grantLink).set({ lastUsedAt: new Date() }).where(and(
      inArray(schema.grantLink.id, stale),
      // Another request may have just touched it.
      or(isNull(schema.grantLink.lastUsedAt), lt(schema.grantLink.lastUsedAt, new Date(Date.now() - TOUCH_INTERVAL_MS))),
    ));
  }

  const targets = await liveTargets(
    rows.filter((r) => r.link.scope === 'song').map((r) => r.link.targetId),
    rows.filter((r) => r.link.scope === 'setlist').map((r) => r.link.targetId),
  );

  return rows.flatMap(({ link, band }): GuestGrant[] => {
    const scope = link.scope as GuestScope;
    const target = scope === 'band' ? null : targets.get(link.targetId);
    if (target === undefined) return [];
    return [{
      linkId: link.id,
      bandId: link.bandId,
      band: { id: band.id ?? '', slug: band.slug, name: band.name },
      scope,
      targetId: link.targetId,
      target,
      expiresAt: link.expiresAt,
    }];
  });
}

/** What the SPA is told about a guest link it holds — never the token or its hash. */
export function guestView(g: GuestGrant) {
  return { band: g.band, expiresAt: g.expiresAt, scope: g.scope, ...(g.target ? { target: g.target } : {}) };
}

/** The bands this device may read in full: its band links. */
export const fullGuestBandIds = (grants: GuestGrant[] | undefined) =>
  (grants ?? []).filter((g) => g.scope === 'band').map((g) => g.bandId);

/** Its song and setlist links, which read only part of a band. */
export const scopedGuestItems = (grants: GuestGrant[] | undefined) =>
  (grants ?? []).filter((g) => g.scope !== 'band').map((g) => ({ bandId: g.bandId, scope: g.scope as 'song' | 'setlist', targetId: g.targetId }));
