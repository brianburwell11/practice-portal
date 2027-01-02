/**
 * The band's guest link (Phase 10) — see `auth/guests.ts` for how a link is
 * resolved on each request.
 *
 * Owners and Managers (`member.invite`) see and copy the link, turn it on,
 * reset it (a new token, so everyone holding the old one is cut off), change
 * when it expires, and turn it off. Every change is audited.
 */
import { and, desc, eq, isNull, ne, sql } from 'drizzle-orm';
import { db } from '../../db/client';
import * as schema from '../../db/schema';
import { bandByLegacyId, requireCan, type BandRef } from '../auth/can';
import { clearCookie, setCookie } from '../auth/cookies';
import {
  addGuestToken,
  GUEST_COOKIE,
  GUEST_COOKIE_MAX_AGE,
  guestTokens,
  guestView,
  liveTargets,
  newGuestToken,
  resolveGuests,
} from '../auth/guests';
import { hashToken } from '../auth/sessions';
import { HttpError, json, ok } from '../http';
import type { CoreRequest, CoreResponse } from '../types';
import { audit, rateLimitInvites, type Tx } from './members';

/** The band's current link — on, or expired but not turned off. */
const currentLink = (band: BandRef) => and(
  eq(schema.grantLink.bandId, band.id),
  eq(schema.grantLink.scope, 'band'),
  isNull(schema.grantLink.revokedAt),
);

/** `{ expiresAt }` from a request body: absent or null for no expiry, else a future date. */
function parseExpiry(body: unknown): Date | null {
  const raw = (body as { expiresAt?: unknown } | undefined)?.expiresAt;
  if (raw === undefined || raw === null) return null;
  const at = typeof raw === 'string' ? new Date(raw) : null;
  if (!at || Number.isNaN(at.getTime())) throw new HttpError(400, 'expiresAt must be a date, or null for no expiry');
  if (at.getTime() <= Date.now()) throw new HttpError(400, 'Pick an expiry date in the future');
  return at;
}

async function revokeCurrent(tx: Tx, band: BandRef): Promise<string | null> {
  const [row] = await tx.update(schema.grantLink).set({ revokedAt: new Date(), token: null })
    .where(currentLink(band)).returning({ id: schema.grantLink.id });
  return row?.id ?? null;
}

/** `GET /api/bands/:bandId/guest-link` — `{ link: null }` when it's off. */
export async function getGuestLink(req: CoreRequest): Promise<CoreResponse> {
  const band = await bandByLegacyId(req.params.bandId);
  await requireCan(req.actor, 'member.invite', band);
  const [row] = await db().select().from(schema.grantLink).where(currentLink(band));
  if (!row?.token) return json({ link: null });
  return json({
    link: {
      // The band's own address. Opening it with `guest=` sets the cookie; the
      // token, not the route, is what's checked, so a renamed route still works.
      url: `${req.origin}/${encodeURIComponent(band.slug)}?guest=${row.token}`,
      expiresAt: row.expiresAt,
      expired: !!row.expiresAt && row.expiresAt.getTime() <= Date.now(),
      createdAt: row.createdAt,
      lastUsedAt: row.lastUsedAt,
    },
  });
}

/**
 * `POST /api/bands/:bandId/guest-link` `{ expiresAt? }` — turn the link on,
 * or reset it: the old link stops working and a new one replaces it.
 */
export async function resetGuestLink(req: CoreRequest): Promise<CoreResponse> {
  const band = await bandByLegacyId(req.params.bandId);
  const actor = await requireCan(req.actor, 'member.invite', band);
  const expiresAt = parseExpiry(req.body);
  rateLimitInvites(actor.userId);

  const token = newGuestToken();
  try {
    await db().transaction(async (tx) => {
      const old = await revokeCurrent(tx, band);
      const [row] = await tx.insert(schema.grantLink).values({
        bandId: band.id, scope: 'band', targetId: band.id,
        token, tokenHash: hashToken(token), expiresAt, createdBy: actor.userId,
      }).returning({ id: schema.grantLink.id });
      await audit(tx, band, actor, old ? 'guest_link.reset' : 'guest_link.create', row.id, { replaced: old, expiresAt });
    });
  } catch (err) {
    // Two resets at once: the one-live-link index lets only one through.
    if (/grant_link_one_live_band_link/.test(String((err as { cause?: unknown })?.cause ?? err))) {
      throw new HttpError(409, 'Someone else just changed the link. Reopen this window.');
    }
    throw err;
  }
  return getGuestLink(req);
}

/** `PUT /api/bands/:bandId/guest-link` `{ expiresAt }` — change the expiry, same link. */
export async function setGuestLinkExpiry(req: CoreRequest): Promise<CoreResponse> {
  const band = await bandByLegacyId(req.params.bandId);
  const actor = await requireCan(req.actor, 'member.invite', band);
  const expiresAt = parseExpiry(req.body);
  await db().transaction(async (tx) => {
    const [row] = await tx.update(schema.grantLink).set({ expiresAt })
      .where(currentLink(band)).returning({ id: schema.grantLink.id });
    if (!row) throw new HttpError(404, 'The guest link is off');
    await audit(tx, band, actor, 'guest_link.expiry', row.id, { expiresAt });
  });
  return getGuestLink(req);
}

/** `DELETE /api/bands/:bandId/guest-link` — turn it off; takes effect on each guest's next request. */
export async function turnOffGuestLink(req: CoreRequest): Promise<CoreResponse> {
  const band = await bandByLegacyId(req.params.bandId);
  const actor = await requireCan(req.actor, 'member.invite', band);
  await db().transaction(async (tx) => {
    const id = await revokeCurrent(tx, band);
    if (!id) throw new HttpError(404, 'The guest link is already off');
    await audit(tx, band, actor, 'guest_link.revoke', id);
  });
  return ok();
}

/**
 * `POST /api/guest/:token` — open a link on this device. Public: holding the
 * token is the authorization. Adds it to `pp_guest` and says which band.
 */
export async function openGuestLink(req: CoreRequest): Promise<CoreResponse> {
  const { token } = req.params;
  const [row] = await db().select({ link: schema.grantLink, bandDeletedAt: schema.band.deletedAt })
    .from(schema.grantLink)
    .innerJoin(schema.band, eq(schema.band.id, schema.grantLink.bandId))
    .where(eq(schema.grantLink.tokenHash, hashToken(token)));
  if (!row || row.bandDeletedAt) throw new HttpError(404, 'This link isn’t valid');
  if (row.link.revokedAt) throw new HttpError(410, 'This link was turned off. Ask the band for the new one.');
  if (row.link.expiresAt && row.link.expiresAt.getTime() <= Date.now()) {
    throw new HttpError(410, 'This link has expired. Ask the band for a new one.');
  }

  // Resolve through the same path every later request takes.
  const [grant] = await resolveGuests([token]);
  if (!grant) throw new HttpError(410, 'This link isn’t valid any more');

  const value = addGuestToken(guestTokens(req.cookies[GUEST_COOKIE]), token);
  return {
    status: 200,
    body: guestView(grant),
    headers: { 'Set-Cookie': [setCookie(GUEST_COOKIE, value, { maxAge: GUEST_COOKIE_MAX_AGE })] },
  };
}

// ------------------------------------------------ song and setlist links
// docs: song-setlist-guest-links-plan. One live link per song or setlist, no
// expiry. Copying makes it the first time and gives the same one after.

type ItemScope = 'song' | 'setlist';

interface Item { scope: ItemScope; id: string; name: string; slug: string | null; legacyId: string }

/** The band's song or setlist with this `config.id` (`:itemId`), or a 404. */
async function findItem(band: BandRef, scope: string, itemId: string): Promise<Item> {
  if (scope === 'song') {
    const [row] = await db().select({
      id: schema.song.id, name: schema.song.title, slug: sql<string | null>`${schema.song.config}->>'slug'`, legacyId: sql<string>`${schema.song.config}->>'id'`,
    }).from(schema.song).where(and(
      eq(schema.song.bandId, band.id), isNull(schema.song.deletedAt), sql`${schema.song.config}->>'id' = ${itemId}`,
    ));
    if (row) return { scope, ...row };
  } else if (scope === 'setlist') {
    const [row] = await db().select({
      id: schema.setlist.id, name: schema.setlist.name, slug: sql<string | null>`${schema.setlist.config}->>'slug'`, legacyId: sql<string>`${schema.setlist.config}->>'id'`,
    }).from(schema.setlist).where(and(
      eq(schema.setlist.bandId, band.id), isNull(schema.setlist.deletedAt), sql`${schema.setlist.config}->>'id' = ${itemId}`,
    ));
    if (row) return { scope, ...row };
  }
  throw new HttpError(404, scope === 'setlist' ? 'No such setlist' : 'No such song');
}

const currentItemLink = (band: BandRef, scope: ItemScope, targetId: string) => and(
  eq(schema.grantLink.bandId, band.id),
  eq(schema.grantLink.scope, scope),
  eq(schema.grantLink.targetId, targetId),
  isNull(schema.grantLink.revokedAt),
);

/**
 * The band's address with the token, and the song or setlist the app opens
 * on. Only the token decides what's opened (the app lands on the link's own
 * song or setlist whatever the address says); the name is there for the
 * link's preview in a chat app, which titles the page with it.
 */
const itemLinkUrl = (req: CoreRequest, band: BandRef, token: string, scope: ItemScope, target: { id: string; slug: string | null }) =>
  `${req.origin}/${encodeURIComponent(band.slug)}?${scope}=${encodeURIComponent(target.slug ?? target.id)}&guest=${token}`;

/**
 * `GET /api/bands/:bandId/guest-links` — the band's live song and setlist
 * links, newest first. Links to deleted songs and setlists are left out: they
 * open nothing.
 */
export async function listItemGuestLinks(req: CoreRequest): Promise<CoreResponse> {
  const band = await bandByLegacyId(req.params.bandId);
  await requireCan(req.actor, 'member.invite', band);
  const rows = await db().select().from(schema.grantLink).where(and(
    eq(schema.grantLink.bandId, band.id),
    ne(schema.grantLink.scope, 'band'),
    isNull(schema.grantLink.revokedAt),
  )).orderBy(desc(schema.grantLink.createdAt));
  const targets = await liveTargets(
    rows.filter((r) => r.scope === 'song').map((r) => r.targetId),
    rows.filter((r) => r.scope === 'setlist').map((r) => r.targetId),
  );
  return json({
    links: rows.flatMap((r) => {
      const target = targets.get(r.targetId);
      if (!target || !r.token) return [];
      return [{
        scope: r.scope, id: target.id, name: target.name,
        url: itemLinkUrl(req, band, r.token, r.scope as ItemScope, target), createdAt: r.createdAt, lastUsedAt: r.lastUsedAt,
      }];
    }),
  });
}

/**
 * `POST /api/bands/:bandId/guest-links/:scope/:itemId` `{ reset? }` — the
 * song's or setlist's link, made if it has none. With `reset`, the old link
 * stops working and a new one replaces it.
 */
export async function ensureItemGuestLink(req: CoreRequest): Promise<CoreResponse> {
  const band = await bandByLegacyId(req.params.bandId);
  const actor = await requireCan(req.actor, 'member.invite', band);
  const item = await findItem(band, req.params.scope, req.params.itemId);
  const reset = (req.body as { reset?: unknown } | undefined)?.reset === true;
  const where = currentItemLink(band, item.scope, item.id);

  if (!reset) {
    const [row] = await db().select().from(schema.grantLink).where(where);
    if (row?.token) return json({ link: { url: itemLinkUrl(req, band, row.token, item.scope, { id: item.legacyId, slug: item.slug }), created: false } });
  }

  rateLimitInvites(actor.userId);
  const token = newGuestToken();
  try {
    await db().transaction(async (tx) => {
      const [old] = await tx.update(schema.grantLink).set({ revokedAt: new Date(), token: null })
        .where(where).returning({ id: schema.grantLink.id });
      const [row] = await tx.insert(schema.grantLink).values({
        bandId: band.id, scope: item.scope, targetId: item.id,
        token, tokenHash: hashToken(token), expiresAt: null, createdBy: actor.userId,
      }).returning({ id: schema.grantLink.id });
      await audit(tx, band, actor, old ? 'guest_link.reset' : 'guest_link.create', row.id, { scope: item.scope, target: item.id, replaced: old?.id ?? null });
    });
  } catch (err) {
    if (/grant_link_one_live_item_link/.test(String((err as { cause?: unknown })?.cause ?? err))) {
      // Two copies at once: the other one made it. Hand that one back.
      const [row] = await db().select().from(schema.grantLink).where(where);
      if (row?.token && !reset) return json({ link: { url: itemLinkUrl(req, band, row.token, item.scope, { id: item.legacyId, slug: item.slug }), created: false } });
      throw new HttpError(409, 'Someone else just changed this link. Try again.');
    }
    throw err;
  }
  return json({ link: { url: itemLinkUrl(req, band, token, item.scope, { id: item.legacyId, slug: item.slug }), created: true } });
}

/** `DELETE /api/bands/:bandId/guest-links/:scope/:itemId` — turn the song's or setlist's link off. */
export async function turnOffItemGuestLink(req: CoreRequest): Promise<CoreResponse> {
  const band = await bandByLegacyId(req.params.bandId);
  const actor = await requireCan(req.actor, 'member.invite', band);
  const item = await findItem(band, req.params.scope, req.params.itemId);
  await db().transaction(async (tx) => {
    const [row] = await tx.update(schema.grantLink).set({ revokedAt: new Date(), token: null })
      .where(currentItemLink(band, item.scope, item.id)).returning({ id: schema.grantLink.id });
    if (!row) throw new HttpError(404, `This ${item.scope} has no guest link`);
    await audit(tx, band, actor, 'guest_link.revoke', row.id, { scope: item.scope, target: item.id });
  });
  return ok();
}

/** `DELETE /api/guest` — forget every guest link on this device. */
export async function leaveGuest(): Promise<CoreResponse> {
  return { ...ok(), headers: { 'Set-Cookie': [clearCookie(GUEST_COOKIE)] } };
}
