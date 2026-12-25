/**
 * What a band may hold, and the checks that stop it adding past that.
 *
 * A band's plan, best first:
 *   paid    a subscription Stripe says is active (or trialing)
 *   grace   a failed renewal (`past_due`): the paid tier's limits for 14 days
 *           past the period end, while Stripe retries the card
 *   comp    a plan a site admin granted (`band_comp`), until its end date.
 *           With a subscription too, the better of the two by rank wins;
 *           both on the Paid plan, the one giving more hours (the comp on a tie)
 *   free    the Owner's Free Band Portal, or no Free Band Portal yet (the
 *           band claims the slot on its first write)
 *   unpaid  anything else: everyone can still play everything, nothing new
 *           can be added until it has a plan
 *
 * Nothing here ever deletes or hides content. Limits stop *adding*: songs,
 * uploads and members. Everything is skipped while BILLING is off.
 */
import { and, count, eq, gt, inArray, isNull, lte, sql } from 'drizzle-orm';
import { db } from '../../db/client';
import * as schema from '../../db/schema';
import { can, type BandRef } from '../auth/can';
import { memoOnRead } from '../cache';
import { HttpError } from '../http';
import { r2StorageBytes } from '../r2';
import type { Actor } from '../types';
import { billingEnabled } from './stripe';
import { FREE_TIER, TIERS, USAGE_TIER, type TierId } from './tiers';
import { audioSeconds, audioSecondsOf, planHours, usageStorageLimit } from './usage';

export type PlanState = 'paid' | 'grace' | 'comp' | 'free' | 'unpaid';

export const GRACE_MS = 14 * 24 * 60 * 60 * 1000;
export const FREE_BAND_SWITCH_MS = 30 * 24 * 60 * 60 * 1000;

const PAID_STATUSES = new Set(['active', 'trialing']);

export interface Entitlement {
  state: PlanState;
  tierId: TierId;
  /** When a failed renewal's grace ends (state 'grace'). */
  graceEndsAt: Date | null;
  /** The comp in effect, if any, even when a better subscription wins. */
  comp: ActiveComp | null;
  /** The Owner's Free Band Portal, if it's a real, live, unpaid band they own. */
  freeBandId: string | null;
}

type BandLike = Pick<BandRef, 'id' | 'ownerUserId'>;

/** The paid tier a subscription row gives, now, or null. */
function paidTier(row: typeof schema.bandSubscription.$inferSelect | undefined, now: number):
  { tierId: TierId; state: 'paid' | 'grace'; graceEndsAt: Date | null } | null {
  if (!row) return null;
  const tierId = row.tierId as TierId;
  if (!(tierId in TIERS) || tierId === FREE_TIER) return null;
  if (PAID_STATUSES.has(row.status)) return { tierId, state: 'paid', graceEndsAt: null };
  if (row.status === 'past_due' && row.currentPeriodEnd) {
    const ends = new Date(row.currentPeriodEnd.getTime() + GRACE_MS);
    if (now < ends.getTime()) return { tierId, state: 'grace', graceEndsAt: ends };
  }
  return null;
}

/**
 * A comp in effect. On the Paid plan (every comp since migration 0025) it
 * gives `hours` of music; the older sized-tier comps have `hours: null` and
 * their tier's own limits.
 */
export interface ActiveComp {
  tierId: TierId;
  endsAt: Date;
  hours: number | null;
}

type SubscriptionRow = typeof schema.bandSubscription.$inferSelect;

/** The best of a band's comps in effect: by rank, then the most hours, then the latest end. */
function bestComp(rows: ActiveComp[]): ActiveComp | null {
  const valid = rows.filter((r) => r.tierId in TIERS && r.tierId !== FREE_TIER);
  valid.sort((a, b) => TIERS[b.tierId].rank - TIERS[a.tierId].rank || (b.hours ?? 0) - (a.hours ?? 0) || b.endsAt.getTime() - a.endsAt.getTime());
  return valid[0] ?? null;
}

/** Each band's comp in effect now (`activeComp`), in one query. Bands without one are left out. */
async function activeComps(bandIds: string[], now: number): Promise<Map<string, ActiveComp>> {
  const out = new Map<string, ActiveComp>();
  if (!bandIds.length) return out;
  const at = new Date(now);
  const rows = await db().select({
    bandId: schema.bandComp.bandId, tierId: schema.bandComp.tierId, endsAt: schema.bandComp.endsAt, hours: schema.bandComp.hours,
  }).from(schema.bandComp).where(and(
    inArray(schema.bandComp.bandId, bandIds), isNull(schema.bandComp.endedAt),
    lte(schema.bandComp.startsAt, at), gt(schema.bandComp.endsAt, at),
  ));
  const byBand = new Map<string, ActiveComp[]>();
  for (const { bandId, ...c } of rows) byBand.set(bandId, [...(byBand.get(bandId) ?? []), c as ActiveComp]);
  for (const [bandId, comps] of byBand) {
    const best = bestComp(comps);
    if (best) out.set(bandId, best);
  }
  return out;
}

/** The comp in effect now: the best by rank, then the most hours, if several overlap. */
export async function activeComp(bandId: string, now: number): Promise<ActiveComp | null> {
  return (await activeComps([bandId], now)).get(bandId) ?? null;
}

/** Each band's subscription row, in one query. */
async function subscriptions(bandIds: string[]): Promise<Map<string, SubscriptionRow>> {
  if (!bandIds.length) return new Map();
  const rows = await db().select().from(schema.bandSubscription).where(inArray(schema.bandSubscription.bandId, bandIds));
  return new Map(rows.map((r) => [r.bandId, r]));
}

/** A paid subscription or a comp: the band doesn't need (or hold) the Free slot. */
async function hasPlan(bandId: string, now: number): Promise<boolean> {
  const [subs, comps] = await Promise.all([subscriptions([bandId]), activeComps([bandId], now)]);
  return paidTier(subs.get(bandId), now) !== null || comps.has(bandId);
}

/**
 * What deciding plans for a set of bands needs, read for all of them at once:
 * their subscriptions and comps, and each Owner's Free Band Portal slot (with
 * the subscription and comp of the band in it, which can be another band).
 */
async function planFacts(bandIds: string[], ownerIds: string[], now: number) {
  const users = ownerIds.length
    ? await db().select({ id: schema.appUser.id, freeBandId: schema.appUser.freeBandId }).from(schema.appUser)
      .where(inArray(schema.appUser.id, ownerIds))
    : [];
  const slots = new Map(users.filter((u) => u.freeBandId).map((u) => [u.id, u.freeBandId!]));
  const slotIds = [...new Set(slots.values())];
  // A slot only holds a live band its Owner still owns.
  const owned = slotIds.length
    ? await db().select({ id: schema.band.id, ownerUserId: schema.band.ownerUserId }).from(schema.band)
      .where(and(inArray(schema.band.id, slotIds), isNull(schema.band.deletedAt)))
    : [];
  const ids = [...new Set([...bandIds, ...owned.map((b) => b.id)])];
  const [subs, comps] = await Promise.all([subscriptions(ids), activeComps(ids, now)]);
  const freeBand = new Map<string, string | null>();
  for (const ownerId of ownerIds) {
    const id = slots.get(ownerId);
    const live = !!id && owned.some((b) => b.id === id && b.ownerUserId === ownerId);
    // A slot band that has since bought a plan (or been comped) counts as empty.
    freeBand.set(ownerId, live && paidTier(subs.get(id), now) === null && !comps.has(id) ? id : null);
  }
  return { subs, comps, freeBand };
}

/**
 * The owner's Free Band Portal, if the slot really holds one: a live band
 * they still own, with no paid plan. A slot pointing at a deleted band, one
 * handed to someone else, or one that has since bought a plan counts as empty.
 */
export async function freeBandOf(ownerUserId: string, now = Date.now()): Promise<string | null> {
  const { freeBand } = await planFacts([], [ownerUserId], now);
  return freeBand.get(ownerUserId) ?? null;
}

/** The plan a band is on, from what `planFacts` read. */
function decide(band: BandLike, facts: Awaited<ReturnType<typeof planFacts>>, now: number, compBeatsPaid: (bandId: string) => boolean): Entitlement {
  const row = facts.subs.get(band.id);
  const paid = paidTier(row, now);
  const comp = facts.comps.get(band.id) ?? null;
  const freeBandId = facts.freeBand.get(band.ownerUserId) ?? null;
  if (comp && (!paid || TIERS[comp.tierId].rank > TIERS[paid.tierId].rank || compBeatsPaid(band.id))) {
    return { state: 'comp', tierId: comp.tierId, graceEndsAt: null, comp, freeBandId };
  }
  if (paid) return { ...paid, comp, freeBandId };
  const free = freeBandId === null || freeBandId === band.id;
  return { state: free ? 'free' : 'unpaid', tierId: FREE_TIER, graceEndsAt: null, comp: null, freeBandId };
}

/**
 * Whether a Paid-plan comp beside a Paid-plan subscription (a paying band
 * comped, its subscription set to end) wins: if it gives at least the hours
 * the band pays for, so it's never cut short by the plan it's replacing.
 * Needs the band's music only then.
 */
function needsHours(comp: ActiveComp | undefined, row: SubscriptionRow | undefined, now: number): boolean {
  const paid = paidTier(row, now);
  return !!comp && !!paid && comp.tierId === USAGE_TIER && paid.tierId === USAGE_TIER
    && comp.hours !== null && !(TIERS[comp.tierId].rank > TIERS[paid.tierId].rank);
}

/**
 * Each band's plan (`entitlementFor`), reading what it needs for all of them at once.
 *
 * Read requests take it from the cache (`memoOnRead`): pages ask for the same
 * bands' plans several times per load. A plan changes on a write (a Stripe
 * webhook, a checkout, a comp), which clears the cache, or with the clock (a
 * grace period or comp ending), which a cached answer shows up to 30 s late.
 * Writes, plan-limit checks and jobs always decide afresh, as does a caller
 * that passes its own `now`.
 */
export async function entitlementsFor(bands: BandLike[], now?: number): Promise<Map<string, Entitlement>> {
  if (now !== undefined) return decidePlans(bands, now);
  const key = `plans:${bands.map((b) => `${b.id}/${b.ownerUserId}`).sort().join(',')}`;
  return memoOnRead(key, () => decidePlans(bands, Date.now()));
}

async function decidePlans(bands: BandLike[], now: number): Promise<Map<string, Entitlement>> {
  const facts = await planFacts(bands.map((b) => b.id), [...new Set(bands.map((b) => b.ownerUserId))], now);
  const timed = bands.filter((b) => needsHours(facts.comps.get(b.id), facts.subs.get(b.id), now)).map((b) => b.id);
  const seconds = timed.length ? await audioSecondsOf(timed) : new Map<string, number>();
  const compBeatsPaid = (bandId: string) => {
    const comp = facts.comps.get(bandId)!;
    if (comp.tierId !== USAGE_TIER || paidTier(facts.subs.get(bandId), now)?.tierId !== USAGE_TIER) return false;
    if (comp.hours === null) return true;
    return comp.hours >= planHours(facts.subs.get(bandId)!, seconds.get(bandId) ?? 0).limit;
  };
  return new Map(bands.map((b) => [b.id, decide(b, facts, now, compBeatsPaid)]));
}

export async function entitlementFor(band: BandLike, now?: number): Promise<Entitlement> {
  return (await entitlementsFor([band], now)).get(band.id)!;
}

/**
 * Make this band the Owner's Free Band Portal if the slot is empty. Returns
 * whether the band holds the slot afterwards. Compare-and-set, so two bands
 * claiming at once can't both win.
 */
export async function claimFreeBand(band: BandLike, now = Date.now()): Promise<boolean> {
  const current = await freeBandOf(band.ownerUserId, now);
  if (current === band.id) return true;
  if (current !== null) return false;
  const [user] = await db().select({ freeBandId: schema.appUser.freeBandId }).from(schema.appUser)
    .where(eq(schema.appUser.id, band.ownerUserId));
  const stale = user?.freeBandId ?? null;
  const updated = await db().update(schema.appUser)
    .set({ freeBandId: band.id })
    .where(and(
      eq(schema.appUser.id, band.ownerUserId),
      stale === null ? isNull(schema.appUser.freeBandId) : eq(schema.appUser.freeBandId, stale),
    ))
    .returning({ id: schema.appUser.id });
  return updated.length > 0;
}

/**
 * Move the Owner's Free Band Portal to this band. At most once every 30 days,
 * so a Free plan's songs can't be rotated through a stack of bands. Taking an
 * empty slot doesn't count as a move.
 */
export async function makeFreeBand(band: BandLike, now = Date.now()): Promise<void> {
  if (await hasPlan(band.id, now)) throw new HttpError(409, 'This band already has a plan');
  const current = await freeBandOf(band.ownerUserId, now);
  if (current === band.id) return;
  if (current === null) {
    await claimFreeBand(band, now);
    return;
  }
  const [user] = await db().select({ changedAt: schema.appUser.freeBandChangedAt }).from(schema.appUser)
    .where(eq(schema.appUser.id, band.ownerUserId));
  const next = user?.changedAt ? user.changedAt.getTime() + FREE_BAND_SWITCH_MS : 0;
  if (now < next) {
    throw new HttpError(429, `You can move your Free Band Portal again on ${new Date(next).toLocaleDateString('en-US', { month: 'long', day: 'numeric' })}.`);
  }
  await db().update(schema.appUser)
    .set({ freeBandId: band.id, freeBandChangedAt: new Date(now) })
    .where(eq(schema.appUser.id, band.ownerUserId));
}

// ------------------------------------------------------------------ usage

/** The band's live songs. Locked songs (docs: locked-songs-plan) are left out unless `includeLocked`. */
export async function songCount(bandId: string, { includeLocked = false } = {}): Promise<number> {
  const [r] = await db().select({ n: count() }).from(schema.song)
    .where(and(eq(schema.song.bandId, bandId), isNull(schema.song.deletedAt), includeLocked ? undefined : isNull(schema.song.lockedAt)));
  return r.n;
}

/** `songCount` for each of these bands, in one query. Every band is in the result. */
export async function songCounts(bandIds: string[], { includeLocked = false } = {}): Promise<Map<string, number>> {
  const out = new Map(bandIds.map((id) => [id, 0]));
  if (!bandIds.length) return out;
  const rows = await db().select({ bandId: schema.song.bandId, n: count() }).from(schema.song)
    .where(and(inArray(schema.song.bandId, bandIds), isNull(schema.song.deletedAt), includeLocked ? undefined : isNull(schema.song.lockedAt)))
    .groupBy(schema.song.bandId);
  for (const r of rows) out.set(r.bandId, r.n);
  return out;
}

/** `memberCount` for each of these bands, in one query. Every band is in the result. */
export async function memberCounts(bandIds: string[]): Promise<Map<string, number>> {
  const out = new Map(bandIds.map((id) => [id, 1]));
  if (!bandIds.length) return out;
  const rows = await db().select({ bandId: schema.membership.bandId, n: count() }).from(schema.membership)
    .where(inArray(schema.membership.bandId, bandIds)).groupBy(schema.membership.bandId);
  for (const r of rows) out.set(r.bandId, r.n + 1);
  return out;
}

/** The Owner plus every membership row. Guests never count. */
export async function memberCount(bandId: string): Promise<number> {
  const [r] = await db().select({ n: count() }).from(schema.membership).where(eq(schema.membership.bandId, bandId));
  return r.n + 1;
}

async function pendingInviteCount(bandId: string, now: number): Promise<number> {
  const rows = await db().select({ expiresAt: schema.invite.expiresAt, acceptedAt: schema.invite.acceptedAt, revokedAt: schema.invite.revokedAt })
    .from(schema.invite).where(eq(schema.invite.bandId, bandId));
  // No expiry: it holds the seat until it's accepted or revoked.
  return rows.filter((i) => !i.acceptedAt && !i.revokedAt && (i.expiresAt === null || i.expiresAt.getTime() > now)).length;
}

async function storageBytes(bandId: string): Promise<number> {
  const [r] = await db().select({ bytes: schema.band.storageBytes }).from(schema.band).where(eq(schema.band.id, bandId));
  return r?.bytes ?? 0;
}

// ------------------------------------------------------------------ checks

export type LimitKind = 'song' | 'storage' | 'member' | 'invite';

const hoursText = (h: number) => (h === 1 ? '1 hour' : `${h} hours`);

/** 402: the band is at a limit. The message says what to do, to the Owner or to everyone else. */
export class LimitReached extends HttpError {
  constructor(message: string, extra: { code: string; limit?: number; used?: number; owner?: boolean }) {
    super(402, message, extra);
  }
}

const NOUN: Record<LimitKind, string> = { song: 'songs', storage: 'storage', member: 'members', invite: 'members' };

/**
 * Throw a 402 unless the band has room for one more of `kind`. Does nothing
 * while BILLING is off. A Free band with no Free Band Portal claims it here.
 */
export async function requireRoom(band: BandRef, actor: Actor | undefined, kind: LimitKind, now = Date.now()): Promise<void> {
  if (!billingEnabled()) return;
  const ent = await entitlementFor(band, now);
  const isOwner = !!actor && (await can(actor, 'band.billing', band));
  const ask = 'Ask the band’s Owner to pick a plan.';

  if (ent.state === 'unpaid' || (ent.state === 'free' && !(await claimFreeBand(band, now)))) {
    throw new LimitReached(isOwner
      ? 'This band needs a plan before anything new can be added. Your other band is your Free Band Portal. Open Plan & billing to pick a plan, or make this band your Free Band Portal instead.'
      : `This band needs a plan before anything new can be added. ${ask}`, { code: 'unpaid' });
  }

  const tier = TIERS[ent.tierId];
  const planName = `the ${tier.name} plan`;

  // The usage plan is sized by the hours the Owner bought (or lets it grow
  // to), or the hours a comp gives, plus a storage backstop per hour.
  if (ent.tierId === USAGE_TIER) {
    if (kind !== 'song' && kind !== 'storage') return requireMembers(band, kind, tier.members, planName, isOwner ? 'Remove a member or an open invite to add someone new.' : ask, now);
    const seconds = await audioSeconds(band.id);
    const comped = ent.state === 'comp';
    let limit: number | null = null;
    if (comped) {
      limit = ent.comp?.hours ?? null;
    } else {
      const [row] = await db().select().from(schema.bandSubscription)
        .where(eq(schema.bandSubscription.bandId, band.id));
      limit = row ? planHours(row, seconds).limit : null;
    }
    // A new song needs room under the limit; stems for songs already kept
    // are only refused once the band is over it, so it can finish what's there.
    if (limit !== null && (kind === 'song' ? seconds >= limit * 3600 : seconds > limit * 3600)) {
      throw new LimitReached(isOwner
        ? comped
          ? `This band has used all ${hoursText(limit)} of music its free plan gives. Choose the Paid plan in Plan & billing for more room, or delete a song.`
          : `This band has used all ${hoursText(limit)} of music on its plan. Add hours in Plan & billing, or delete a song, to add more.`
        : 'This band is out of room for music. Request an upgraded plan from the band’s Owner.',
      { code: 'hours', limit, used: Math.round(seconds / 36) / 100, owner: isOwner });
    }
    if (kind === 'storage') {
      const used = await storageBytes(band.id);
      const limit = usageStorageLimit(seconds);
      if (used >= limit) {
        throw new LimitReached(isOwner
          ? 'This band holds a lot of audio for the length of its songs. Delete stems you no longer need to add more, or contact us if you need more room.'
          : `This band holds a lot of audio for the length of its songs. ${ask.replace('pick a plan', 'make room')}`,
        { code: 'storage', limit, used });
      }
    }
    return;
  }
  const fix = isOwner
    ? (ent.tierId === FREE_TIER ? 'Pick a plan in Plan & billing to add more.' : 'Choose a bigger plan in Plan & billing to add more.')
    : ask;

  if (kind === 'song' && tier.songs !== null) {
    const used = await songCount(band.id);
    if (used >= tier.songs) {
      const songFix = isOwner ? `Delete a song, or ${fix.charAt(0).toLowerCase()}${fix.slice(1)}` : fix;
      throw new LimitReached(`This band has ${used} of the ${tier.songs} songs ${planName} holds. ${songFix}`, { code: 'songs', limit: tier.songs, used });
    }
  }
  if (kind === 'storage') {
    const used = await storageBytes(band.id);
    if (used >= tier.storageBytes) {
      throw new LimitReached(`This band has used all the storage on ${planName}. ${fix}`, { code: 'storage', limit: tier.storageBytes, used });
    }
  }
  if (kind === 'member' || kind === 'invite') await requireMembers(band, kind, tier.members, planName, fix, now);
}

async function requireMembers(band: BandRef, kind: 'member' | 'invite', limit: number, planName: string, fix: string, now: number): Promise<void> {
  // An invite holds a seat until it's accepted, revoked or expires.
  const used = (await memberCount(band.id)) + (kind === 'invite' ? await pendingInviteCount(band.id, now) : 0);
  if (used >= limit) {
    throw new LimitReached(`This band has room for ${limit} ${NOUN[kind]} on ${planName}${kind === 'invite' ? ', counting open invites' : ''}. ${fix}`, { code: 'members', limit, used });
  }
}

/** Add bytes to a band's storage counter (an upload finished). */
export async function addStorage(bandId: string, bytes: number): Promise<void> {
  if (!(bytes > 0)) return;
  await db().update(schema.band).set({ storageBytes: sql`${schema.band.storageBytes} + ${Math.round(bytes)}` })
    .where(eq(schema.band.id, bandId));
}

/** Add bytes by the band's legacy id, the one R2 keys and most routes use. */
export async function addStorageByLegacyId(legacyId: string, bytes: number): Promise<void> {
  if (!(bytes > 0)) return;
  await db().update(schema.band).set({ storageBytes: sql`${schema.band.storageBytes} + ${Math.round(bytes)}` })
    .where(eq(schema.band.legacyId, legacyId));
}

/** Set a band's storage counter from a real R2 listing of its prefix. */
export async function setStorageByLegacyId(legacyId: string, bytes: number): Promise<void> {
  await db().update(schema.band).set({ storageBytes: Math.max(0, Math.round(bytes)) })
    .where(eq(schema.band.legacyId, legacyId));
}

/** `setStorageByLegacyId` for many bands, as one statement. */
export async function setStorageByLegacyIds(bytesByLegacyId: Map<string, number>): Promise<void> {
  if (!bytesByLegacyId.size) return;
  const whens = [...bytesByLegacyId].map(([id, bytes]) => sql`when ${id} then ${Math.max(0, Math.round(bytes))}::bigint`);
  await db().update(schema.band)
    .set({ storageBytes: sql`case ${schema.band.legacyId} ${sql.join(whens, sql` `)} end` })
    .where(inArray(schema.band.legacyId, [...bytesByLegacyId.keys()]));
}

/** Recount a band's storage from R2. Best effort: a failure keeps the old count. */
export async function recountStorage(legacyId: string): Promise<void> {
  try {
    const { totalBytes } = await r2StorageBytes(`${legacyId}/`);
    await setStorageByLegacyId(legacyId, totalBytes);
  } catch (err) {
    console.error(`[billing] storage recount for ${legacyId} failed:`, err);
  }
}
