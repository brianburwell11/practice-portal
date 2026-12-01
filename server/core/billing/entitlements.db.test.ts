// @vitest-environment node
/**
 * Plan limits against a migrated in-process Postgres (PGlite): every state in
 * the plan's limits table, the Free Band Portal rules, and that limits only
 * ever stop adding, never reading.
 */
import { PGlite } from '@electric-sql/pglite';
import { citext } from '@electric-sql/pglite/contrib/citext';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as schema from '../../db/schema';
import type { Actor } from '../types';

const pg = await PGlite.create({ extensions: { citext } });
const testDb = drizzle(pg, { schema });
vi.mock('../../db/client', () => ({ db: () => testDb }));

const { entitlementFor, requireRoom, makeFreeBand, GRACE_MS, FREE_BAND_SWITCH_MS } = await import('./entitlements');
const { matchRoute, runRoute } = await import('../router');
const { routes } = await import('../routes');
const { authorizeBandPut, MAX_OWNED_BANDS } = await import('../access');
const { bandByLegacyId } = await import('../auth/can');
const { TIERS } = await import('./tiers');

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2027, 0, 15);
const people: Record<string, Actor> = {};
let seq = 0;

async function user(name: string): Promise<Actor> {
  const [u] = await testDb.insert(schema.appUser).values({ email: `${name}-${++seq}@example.com` }).returning();
  return { kind: 'user', userId: u.id, email: u.email, sessionHash: 'h' };
}

async function band(owner: Actor, opts: { createdAt?: Date } = {}) {
  const legacyId = `b${++seq}`;
  await testDb.insert(schema.band).values({
    slug: legacyId, legacyId, name: `Band ${legacyId}`, colors: {} as never, ownerUserId: owner.userId, ...opts,
  });
  return bandByLegacyId(legacyId);
}

async function subscribe(bandId: string, status: string, tierId = 2, periodEnd = new Date(NOW + 10 * DAY)) {
  await testDb.insert(schema.bandSubscription).values({
    bandId, stripeCustomerId: `cus_${++seq}`, status, tierId, currentPeriodEnd: periodEnd,
  });
}

async function addSongs(bandId: string, legacyId: string, n: number) {
  for (let i = 0; i < n; i++) {
    const id = `s${++seq}`;
    await testDb.insert(schema.song).values({
      bandId, slug: id, title: id, artist: 'X', config: {}, mediaPrefix: `${legacyId}/songs/${id}`,
    });
  }
}

const code = async (p: Promise<unknown>) => {
  try { await p; return 'ok'; } catch (e) { return (e as { status?: number; extra?: { code?: string } }).extra?.code ?? String((e as { status?: number }).status); }
};

beforeAll(async () => {
  await migrate(testDb, { migrationsFolder: './server/db/migrations' });
  people.owner = await user('owner');
  people.member = await user('member');
  process.env.BILLING = 'on';
});

afterAll(() => { delete process.env.BILLING; });

beforeEach(async () => {
  // Each test starts the owner with an empty Free Band Portal slot.
  await testDb.update(schema.appUser).set({ freeBandId: null, freeBandChangedAt: null });
});

describe('which plan a band is on', () => {
  it('an active subscription is its paid tier', async () => {
    const b = await band(people.owner);
    await subscribe(b.id, 'active', 3);
    expect(await entitlementFor(b, NOW)).toMatchObject({ state: 'paid', tierId: 3 });
  });

  it('past_due keeps the paid tier for 14 days past the period end, then drops to Free on day 15', async () => {
    const b = await band(people.owner);
    const periodEnd = new Date(NOW);
    await subscribe(b.id, 'past_due', 2, periodEnd);
    expect(await entitlementFor(b, NOW + 13 * DAY)).toMatchObject({ state: 'grace', tierId: 2 });
    expect((await entitlementFor(b, NOW + 13 * DAY)).graceEndsAt?.getTime()).toBe(NOW + GRACE_MS);
    expect(await entitlementFor(b, NOW + 15 * DAY)).toMatchObject({ state: 'free', tierId: 0 });
  });

  it('canceled or no subscription is Free while the Free Band Portal slot is empty', async () => {
    const a = await band(people.owner);
    await subscribe(a.id, 'canceled');
    expect(await entitlementFor(a, NOW)).toMatchObject({ state: 'free', tierId: 0 });
  });

  it('a second band without a plan is Unpaid once the first holds the slot', async () => {
    const first = await band(people.owner);
    const second = await band(people.owner);
    await requireRoom(first, people.owner, 'song', NOW); // the first write claims the slot
    expect(await entitlementFor(first, NOW)).toMatchObject({ state: 'free' });
    expect(await entitlementFor(second, NOW)).toMatchObject({ state: 'unpaid' });
    expect(await code(requireRoom(second, people.owner, 'song', NOW))).toBe('unpaid');
    expect(await code(requireRoom(second, people.owner, 'storage', NOW))).toBe('unpaid');
    expect(await code(requireRoom(second, people.owner, 'member', NOW))).toBe('unpaid');
  });

  it('a lapsed paid band takes the slot only if it’s empty', async () => {
    const free = await band(people.owner);
    const lapsed = await band(people.owner);
    await subscribe(lapsed.id, 'canceled');
    await requireRoom(free, people.owner, 'song', NOW);
    expect(await entitlementFor(lapsed, NOW)).toMatchObject({ state: 'unpaid' });
    // The Free band buys a plan: its slot is empty again, and the lapsed band takes it.
    await subscribe(free.id, 'active');
    expect(await code(requireRoom(lapsed, people.owner, 'song', NOW))).toBe('ok');
    expect(await entitlementFor(lapsed, NOW)).toMatchObject({ state: 'free' });
  });

  it('a band handed to someone who already has a Free Band Portal is Unpaid for them', async () => {
    const newOwner = await user('new-owner');
    const theirs = await band(newOwner);
    await requireRoom(theirs, newOwner, 'song', NOW);
    const handed = await band(people.owner);
    await requireRoom(handed, people.owner, 'song', NOW);
    await testDb.update(schema.band).set({ ownerUserId: newOwner.userId }).where(eq(schema.band.id, handed.id));
    const after = await bandByLegacyId(handed.legacyId!);
    expect(await entitlementFor(after, NOW)).toMatchObject({ state: 'unpaid' });
    // And the old owner's slot is free again.
    const next = await band(people.owner);
    expect(await entitlementFor(next, NOW)).toMatchObject({ state: 'free' });
  });

  it('a deleted Free Band Portal frees the slot', async () => {
    const gone = await band(people.owner);
    await requireRoom(gone, people.owner, 'song', NOW);
    await testDb.update(schema.band).set({ deletedAt: new Date(NOW) }).where(eq(schema.band.id, gone.id));
    const other = await band(people.owner);
    expect(await entitlementFor(other, NOW)).toMatchObject({ state: 'free' });
  });
});

describe('moving the Free Band Portal', () => {
  it('works once, then not again within 30 days', async () => {
    const a = await band(people.owner);
    const b = await band(people.owner);
    await requireRoom(a, people.owner, 'song', NOW);
    await makeFreeBand(b, NOW);
    expect(await entitlementFor(b, NOW)).toMatchObject({ state: 'free' });
    expect(await entitlementFor(a, NOW)).toMatchObject({ state: 'unpaid' });
    expect(await code(makeFreeBand(a, NOW + 29 * DAY))).toBe('429');
    await makeFreeBand(a, NOW + FREE_BAND_SWITCH_MS + 1);
    expect(await entitlementFor(a, NOW + 31 * DAY)).toMatchObject({ state: 'free' });
  });

  it('a band with a paid plan can’t be made the Free Band Portal', async () => {
    const paid = await band(people.owner);
    await subscribe(paid.id, 'active');
    expect(await code(makeFreeBand(paid, NOW))).toBe('409');
  });
});

describe('limits', () => {
  it('a Free band at 5 songs can’t add a 6th; deleting one frees the slot', async () => {
    const b = await band(people.owner);
    await addSongs(b.id, b.legacyId!, 5);
    const err = await requireRoom(b, people.owner, 'song', NOW).catch((e) => e);
    expect(err.status).toBe(402);
    expect(err.extra).toMatchObject({ code: 'songs', limit: 5, used: 5 });
    expect(err.message).toMatch(/Plan & Billing/);
    expect(err.message).not.toMatch(/—/);
    const [one] = await testDb.select().from(schema.song).where(eq(schema.song.bandId, b.id)).limit(1);
    await testDb.update(schema.song).set({ deletedAt: new Date() }).where(eq(schema.song.id, one.id));
    expect(await code(requireRoom(b, people.owner, 'song', NOW))).toBe('ok');
  });

  it('tells someone who isn’t the Owner to ask the Owner', async () => {
    const b = await band(people.owner);
    await testDb.insert(schema.membership).values({ userId: people.member.userId, bandId: b.id, role: 'editor' });
    await addSongs(b.id, b.legacyId!, 5);
    const err = await requireRoom(b, people.member, 'song', NOW).catch((e) => e);
    expect(err.message).toMatch(/Ask the band’s Owner/);
  });

  it('paid tiers have no song limit, only storage', async () => {
    const b = await band(people.owner);
    await subscribe(b.id, 'active', 1);
    await addSongs(b.id, b.legacyId!, 30);
    expect(await code(requireRoom(b, people.owner, 'song', NOW))).toBe('ok');
    await testDb.update(schema.band).set({ storageBytes: TIERS[1].storageBytes }).where(eq(schema.band.id, b.id));
    expect(await code(requireRoom(b, people.owner, 'storage', NOW))).toBe('storage');
    await testDb.update(schema.band).set({ storageBytes: TIERS[1].storageBytes - 1 }).where(eq(schema.band.id, b.id));
    expect(await code(requireRoom(b, people.owner, 'storage', NOW))).toBe('ok');
  });

  it('members: Free holds 6 including the Owner; invites hold a seat until used', async () => {
    const b = await band(people.owner);
    for (let i = 0; i < 4; i++) {
      const m = await user(`m${i}`);
      await testDb.insert(schema.membership).values({ userId: m.userId, bandId: b.id, role: 'member' });
    }
    expect(await code(requireRoom(b, people.owner, 'member', NOW))).toBe('ok'); // 5 of 6
    await testDb.insert(schema.invite).values({
      bandId: b.id, role: 'member', tokenHash: `t${++seq}`, createdBy: people.owner.userId, expiresAt: new Date(NOW + DAY),
    });
    expect(await code(requireRoom(b, people.owner, 'invite', NOW))).toBe('members'); // 5 + 1 open invite
    expect(await code(requireRoom(b, people.owner, 'member', NOW))).toBe('ok'); // accepting that invite is fine
  });

  it('a cancelled band over Free limits can still read everything: reads have no limit', () => {
    for (const path of ['/api/data/b1/band.json', '/api/media/b1/songs/s/a.opus']) {
      const m = matchRoute('GET', path);
      if (m) expect(m.route.limit).toBeUndefined();
    }
  });

  it('every route that adds a song, upload or member has a limit', () => {
    const limited = ['invite.create', 'invite.accept', 'access_request.decide', 'song.config.write', 'song.discography.write',
      'song.stems.create', 'song.stems.queue', 'song.stems.upload', 'song.audio.presign', 'song.score.convert', 'band.logo.write'];
    for (const name of limited) expect(routes.find((r) => r.name === name)?.limit, name).toBeTypeOf('function');
  });

  it('does nothing while billing is off', async () => {
    const b = await band(people.owner);
    await addSongs(b.id, b.legacyId!, 9);
    process.env.BILLING = 'off';
    try {
      expect(await code(requireRoom(b, people.owner, 'song', NOW))).toBe('ok');
    } finally {
      process.env.BILLING = 'on';
    }
  });
});

describe('through the router', () => {
  it('a new song on a full Free band is a 402 with the limit, and saving an existing song still works', async () => {
    const b = await band(people.owner);
    await addSongs(b.id, b.legacyId!, 5);
    const [existing] = await testDb.select().from(schema.song).where(eq(schema.song.bandId, b.id)).limit(1);
    const songId = existing.mediaPrefix!.split('/').pop()!;
    const save = async (id: string) => {
      const m = matchRoute('POST', `/api/bands/${b.legacyId}/songs/${id}/config`)!;
      return runRoute({ ...m.route, handler: async () => ({ status: 200, body: { ok: true } }) }, {
        params: m.params, query: new URLSearchParams(), cookies: {}, origin: 'https://x', actor: people.owner,
      }, async () => ({ body: { title: 'T' } }));
    };
    const res = await save('brand-new');
    expect(res.status).toBe(402);
    expect(res.body).toMatchObject({ code: 'songs', limit: 5, used: 5 });
    expect((await save(songId)).status).toBe(200);
  });
});

describe('creating bands', () => {
  const create = (actor: Actor) => code(authorizeBandPut({ params: { bandId: `new${++seq}` }, actor }));

  it('with billing on: no owned-band cap, but at most 5 new bands a day, deleted ones included', async () => {
    const someone = await user('maker');
    for (let i = 0; i < 4; i++) await band(someone, { createdAt: new Date(Date.now() - 5 * DAY) });
    expect(await create(someone)).toBe('ok'); // owns 4, past the old cap of 3
    for (let i = 0; i < 5; i++) await band(someone);
    const [last] = await testDb.select().from(schema.band).where(eq(schema.band.ownerUserId, someone.userId)).limit(1);
    await testDb.update(schema.band).set({ deletedAt: new Date() }).where(eq(schema.band.id, last.id));
    expect(await create(someone)).toBe('429');
  });

  it('with billing off: the old cap of 3 owned bands', async () => {
    const someone = await user('maker-off');
    for (let i = 0; i < MAX_OWNED_BANDS; i++) await band(someone);
    process.env.BILLING = 'off';
    try {
      expect(await create(someone)).toBe('403');
    } finally {
      process.env.BILLING = 'on';
    }
  });
});
