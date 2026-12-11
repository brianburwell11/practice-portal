// @vitest-environment node
/**
 * Locked songs, Phase 3, through the real routes against PGlite with Stripe
 * stubbed: lowering hours below the music kept asks first and says when the
 * songs lock; the Owner's picks must be the band's songs and fit; after the
 * lock they change once in 30 days; the sweep fills and clears the defaults.
 */
import { PGlite } from '@electric-sql/pglite';
import { citext } from '@electric-sql/pglite/contrib/citext';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import type Stripe from 'stripe';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as schema from '../../db/schema';
import type { Actor, RouteTarget } from '../types';

const pg = await PGlite.create({ extensions: { citext } });
const testDb = drizzle(pg, { schema });
vi.mock('../../db/client', () => ({ db: () => testDb }));
vi.mock('../email', async (original) => ({
  ...(await original<typeof import('../email')>()),
  sendEmailLater: () => true,
}));

const { matchRoute, runRoute } = await import('../router');
const { setStripeForTests } = await import('./stripe');
const { sweepLockSchedules } = await import('./allowance');
const { addMonths } = await import('./comps');

const LEGACY = 'pickband';
const DAY = 86_400_000;
let bandId = '';
const people: Record<string, Actor> = {};
const RENEWAL = new Date(Date.now() + 10 * DAY);

const stub = {
  prices: { list: vi.fn(async () => ({ data: [] })) },
  subscriptions: {
    list: vi.fn(async () => ({ data: [] })),
    retrieve: vi.fn(async () => ({ id: 'sub_p', items: { data: [{ id: 'si_p', quantity: 3 }] } })),
  },
  subscriptionItems: { update: vi.fn(async () => ({})) },
};

async function call(method: string, path: string, who: string, body?: unknown) {
  const matched = matchRoute(method, path);
  if (!matched) return { status: 404, body: null as unknown };
  return runRoute(matched.route, {
    params: matched.params, query: new URLSearchParams(), cookies: {}, origin: 'https://localhost:5173', actor: people[who],
  } as Partial<RouteTarget> as never, async () => ({ body }));
}

let seq = 0;
/** A song this many minutes long, edited `daysAgo` days ago. */
async function song(minutes: number, daysAgo = 0) {
  const slug = `p${++seq}`;
  const [s] = await testDb.insert(schema.song).values({
    bandId, slug, title: slug, artist: 'X', config: { durationSeconds: minutes * 60 }, updatedAt: new Date(Date.now() - daysAgo * DAY),
  }).returning();
  return s.id;
}

/** On the Paid plan at `planHours`, last billed `billed` hours. */
async function paid(planHours: number, billed: number) {
  await testDb.insert(schema.bandSubscription).values({
    bandId, stripeCustomerId: 'cus_p', stripeSubscriptionId: 'sub_p', status: 'active', tierId: 4,
    billedHours: billed, planHours, currentPeriodEnd: RENEWAL,
  });
  await testDb.insert(schema.bandPaidPeriod).values({
    bandId, stripeInvoiceId: 'in_p', periodStart: new Date(RENEWAL.getTime() - 30 * DAY), periodEnd: RENEWAL, hours: billed,
  });
}

const band = async () => (await testDb.select().from(schema.band).where(eq(schema.band.id, bandId)))[0];
const keptIds = async () => (await testDb.select().from(schema.song).where(eq(schema.song.kept, true))).map((s) => s.id).sort();

beforeAll(async () => {
  await migrate(testDb, { migrationsFolder: './server/db/migrations' });
  for (const name of ['owner', 'manager']) {
    const [u] = await testDb.insert(schema.appUser).values({ email: `${name}@pick.example` }).returning();
    people[name] = { kind: 'user', userId: u.id, email: u.email, sessionHash: 'h' };
  }
  const [b] = await testDb.insert(schema.band).values({
    slug: 'pickers', legacyId: LEGACY, name: 'Pickers', colors: {} as never, ownerUserId: people.owner.userId,
  }).returning();
  bandId = b.id;
  await testDb.insert(schema.membership).values({ userId: people.manager.userId, bandId, role: 'manager' });
  process.env.BILLING = 'on';
  setStripeForTests(stub as unknown as Stripe);
});

afterAll(() => {
  setStripeForTests(undefined);
  delete process.env.BILLING;
  delete process.env.LOCKED_SONGS;
});

beforeEach(async () => {
  process.env.LOCKED_SONGS = 'on';
  await testDb.delete(schema.song);
  await testDb.delete(schema.bandPaidPeriod);
  await testDb.delete(schema.bandSubscription);
  await testDb.update(schema.band).set({ overSince: null, lockAt: null, graceUsedAt: null, picksChangedAt: null });
});

describe('lowering hours below the music kept', () => {
  const set = (body: unknown) => call('POST', `/api/bands/${LEGACY}/billing/hours`, 'owner', body);

  it('asks first, saying the songs over it lock a month after the next renewal', async () => {
    await paid(3, 3);
    await song(150);
    const res = await set({ hours: 1, growTo: null });
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ code: 'confirm-lock', limit: 1, keptSeconds: 9000, grace: true });
    expect(new Date((res.body as { lockAt: string }).lockAt)).toEqual(addMonths(RENEWAL, 1));
    expect(stub.subscriptionItems.update).not.toHaveBeenCalled();
  });

  it('with no grace for music that was never billed, locks at the next renewal', async () => {
    await paid(3, 1); // raised to 3 this period, billed 1
    await song(150);
    const res = await set({ hours: 1, growTo: null });
    expect(res.body).toMatchObject({ code: 'confirm-lock', grace: false });
    expect(new Date((res.body as { lockAt: string }).lockAt)).toEqual(RENEWAL);
  });

  it('once confirmed, saves it and the page shows the songs to choose from', async () => {
    await paid(3, 3);
    await song(150);
    const res = await set({ hours: 1, growTo: null, confirmLock: true });
    expect(res.status).toBe(200);
    const body = res.body as { hours: { plan: number }; locks: { target: { hours: number }; songs: unknown[]; lockAt: null } };
    expect(body.hours.plan).toBe(1);
    expect(body.locks.target.hours).toBe(1);
    expect(body.locks.songs).toHaveLength(1);
    // Not over yet: the renewal hasn't billed the lower amount.
    expect(body.locks.lockAt).toBeNull();
  });

  it('is refused as before while locked songs are off', async () => {
    process.env.LOCKED_SONGS = 'dry-run';
    await paid(3, 3);
    await song(150);
    const res = await set({ hours: 1, growTo: null, confirmLock: true });
    expect(res.status).toBe(409);
    expect((res.body as { error: string }).error).toContain('Delete songs first');
  });
});

describe('choosing the songs that stay', () => {
  const pick = (songIds: string[], who = 'owner') => call('POST', `/api/bands/${LEGACY}/billing/kept`, who, { songIds });

  it('is for the Owner, and only when the band keeps more than it will be allowed', async () => {
    await paid(3, 3);
    const a = await song(30);
    expect((await pick([a], 'manager')).status).toBe(403);
    expect((await pick([a])).status).toBe(409);
  });

  it('takes the band’s songs that fit, and records it', async () => {
    await paid(1, 3); // lowered to 1, songs kept: 1.5 hours
    const a = await song(40);
    const b = await song(30);
    const c = await song(20);
    expect((await pick([a, b])).status).toBe(400); // 70 minutes
    expect((await pick([a, '00000000-0000-4000-8000-000000000000'])).status).toBe(400);
    const res = await pick([a, c]);
    expect(res.status).toBe(200);
    expect(await keptIds()).toEqual([a, c].sort());
    const [audit] = await testDb.select().from(schema.auditLog).where(eq(schema.auditLog.action, 'billing.kept'));
    expect(audit.diff).toEqual({ songs: 2, afterLock: false });
  });

  it('after the lock, changes once in 30 days', async () => {
    await paid(1, 3);
    const a = await song(40);
    const b = await song(30);
    await testDb.update(schema.band).set({ overSince: new Date(Date.now() - 40 * DAY), lockAt: new Date(Date.now() - DAY) });
    // Both songs were there before the lock (a song added after it is kept automatically).
    await testDb.update(schema.song).set({ createdAt: new Date(Date.now() - 50 * DAY) });
    expect((await pick([a])).status).toBe(200);
    expect((await band()).picksChangedAt).not.toBeNull();
    const again = await pick([b]);
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ code: 'picks-wait' });
    expect(await keptIds()).toEqual([a]);
  });

  it('is not there while locked songs are off', async () => {
    process.env.LOCKED_SONGS = 'off';
    expect((await pick([])).status).toBe(404);
  });
});

describe('the sweep', () => {
  it('fills the default picks when a band goes over, and clears them when it’s back within', async () => {
    // A cancelled band: Free holds 5 songs.
    await testDb.insert(schema.bandSubscription).values({
      bandId, stripeCustomerId: 'cus_p', stripeSubscriptionId: 'sub_p', status: 'canceled', tierId: 4, currentPeriodEnd: new Date(Date.now() - DAY),
    });
    const ids: string[] = [];
    for (let i = 0; i < 7; i++) ids.push(await song(3, i)); // ids[0] edited most recently
    expect((await sweepLockSchedules()).scheduled).toBe(1);
    expect(await keptIds()).toEqual(ids.slice(0, 5).sort());

    await testDb.update(schema.song).set({ deletedAt: new Date() }).where(eq(schema.song.id, ids[6]));
    await testDb.update(schema.song).set({ deletedAt: new Date() }).where(eq(schema.song.id, ids[5]));
    expect((await sweepLockSchedules()).cleared).toBe(1);
    expect(await keptIds()).toEqual([]);
  });

  it('leaves the Owner’s own picks alone', async () => {
    await testDb.insert(schema.bandSubscription).values({
      bandId, stripeCustomerId: 'cus_p', stripeSubscriptionId: 'sub_p', status: 'canceled', tierId: 4, currentPeriodEnd: new Date(Date.now() - DAY),
    });
    const ids: string[] = [];
    for (let i = 0; i < 7; i++) ids.push(await song(3, i));
    await testDb.update(schema.song).set({ kept: true }).where(eq(schema.song.id, ids[6]));
    await sweepLockSchedules();
    expect(await keptIds()).toEqual([ids[6]]);
  });
});
