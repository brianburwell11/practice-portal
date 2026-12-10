// @vitest-environment node
/**
 * Usage pricing against a migrated in-process Postgres (PGlite), with Stripe
 * and email stubbed: hours of music from song lengths, the quantity sync to
 * Stripe (no proration, an email when it goes up), and the limits a usage
 * band meets (the Owner's cap and the storage backstop).
 */
import { PGlite } from '@electric-sql/pglite';
import { citext } from '@electric-sql/pglite/contrib/citext';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import type Stripe from 'stripe';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as schema from '../../db/schema';
import type { Actor } from '../types';

const pg = await PGlite.create({ extensions: { citext } });
const testDb = drizzle(pg, { schema });
vi.mock('../../db/client', () => ({ db: () => testDb }));
const sent = vi.hoisted(() => [] as { to: string; subject: string; text: string }[]);
vi.mock('../email', async (original) => ({
  ...(await original<typeof import('../email')>()),
  sendEmailLater: (e: { to: string; subject: string; text: string }) => { sent.push(e); return true; },
}));

const { setStripeForTests } = await import('./stripe');
const { audioSeconds, flushUsageSyncs, scheduleUsageSync, syncUsageQuantity, USAGE } = await import('./usage');
const { requireRoom } = await import('./entitlements');
const { bandByLegacyId } = await import('../auth/can');

let quantity = 1;
const stub = {
  subscriptions: { retrieve: vi.fn(async () => ({ id: 'sub_u', items: { data: [{ id: 'si_u', quantity }] } })) },
  subscriptionItems: {
    update: vi.fn(async (_id: string, p: { quantity: number }) => { quantity = p.quantity; return {}; }),
  },
};

const people: Record<string, Actor> = {};
let seq = 0;

async function newBand(sub: Partial<typeof schema.bandSubscription.$inferInsert> | null = {}) {
  const legacyId = `u${++seq}`;
  const [b] = await testDb.insert(schema.band).values({
    slug: legacyId, legacyId, name: `Band ${legacyId}`, colors: {} as never, ownerUserId: people.owner.userId,
  }).returning();
  if (sub) {
    await testDb.insert(schema.bandSubscription).values({
      bandId: b.id, stripeCustomerId: `cus_${legacyId}`, stripeSubscriptionId: `sub_${legacyId}`,
      status: 'active', tierId: 4, interval: 'month', billedHours: 1, amountCents: 599,
      currentPeriodEnd: new Date(Date.UTC(2027, 3, 1)), ...sub,
    });
  }
  return b;
}

async function song(bandId: string, minutes: number, extra: Partial<typeof schema.song.$inferInsert> = {}) {
  const id = `s${++seq}`;
  await testDb.insert(schema.song).values({
    bandId, slug: id, title: id, artist: 'X', config: { durationSeconds: minutes * 60 }, mediaPrefix: `x/songs/${id}`, ...extra,
  });
}

const code = async (p: Promise<unknown>) => {
  try {
    await p;
    return 'ok';
  } catch (err) {
    return (err as { extra?: { code?: string } }).extra?.code ?? String(err);
  }
};

beforeAll(async () => {
  await migrate(testDb, { migrationsFolder: './server/db/migrations' });
  for (const name of ['owner', 'member']) {
    const [u] = await testDb.insert(schema.appUser).values({ email: `${name}@example.com` }).returning();
    people[name] = { kind: 'user', userId: u.id, email: u.email, sessionHash: 'h' };
  }
  process.env.BILLING = 'on';
  setStripeForTests(stub as unknown as Stripe);
});

afterAll(() => {
  setStripeForTests(undefined);
  delete process.env.BILLING;
});

beforeEach(() => {
  quantity = 1;
  sent.length = 0;
  stub.subscriptions.retrieve.mockClear();
  stub.subscriptionItems.update.mockClear();
});

describe('hours of music', () => {
  it('adds up live songs’ lengths, and ignores deleted songs and configs without one', async () => {
    const b = await newBand(null);
    await song(b.id, 30);
    await song(b.id, 4.5);
    await song(b.id, 60, { deletedAt: new Date() });
    await song(b.id, 0, { config: {} });
    await song(b.id, 0, { config: { durationSeconds: 'long' } });
    expect(await audioSeconds(b.id)).toBe(34.5 * 60);
  });
});

describe('quantity sync', () => {
  it('sets Stripe’s quantity to the whole hours, with no proration, and records it', async () => {
    const b = await newBand();
    for (let i = 0; i < 30; i++) await song(b.id, 5); // 2.5 hours
    expect(await syncUsageQuantity(b.id)).toEqual({ from: 1, to: 3 });
    expect(stub.subscriptionItems.update).toHaveBeenCalledWith('si_u', { quantity: 3, proration_behavior: 'none' });
    const [row] = await testDb.select().from(schema.bandSubscription).where(eq(schema.bandSubscription.bandId, b.id));
    expect(row).toMatchObject({ billedHours: 3, amountCents: 1197 });
  });

  it('emails the Owner when the bill goes up, and not when it goes down', async () => {
    const b = await newBand();
    for (let i = 0; i < 30; i++) await song(b.id, 5);
    await syncUsageQuantity(b.id);
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe('owner@example.com');
    expect(sent[0].subject).toBe(`Band ${b.legacyId}’s plan goes up to $11.97 a month`);
    expect(sent[0].text).toContain('renews on April 1, 2027 at $11.97 a month');
    expect(sent[0].text).not.toMatch(/—/);

    await testDb.update(schema.song).set({ deletedAt: new Date() }).where(eq(schema.song.bandId, b.id));
    expect(await syncUsageQuantity(b.id)).toEqual({ from: 3, to: 1 });
    expect(sent).toHaveLength(1);
  });

  it('calls Stripe only to read when nothing changed', async () => {
    const b = await newBand();
    expect(await syncUsageQuantity(b.id)).toBeNull();
    expect(stub.subscriptionItems.update).not.toHaveBeenCalled();
  });

  it('keeps a discount’s share when the price changes', async () => {
    const b = await newBand({ amountCents: 449 }); // 25% off $5.99
    for (let i = 0; i < 30; i++) await song(b.id, 5);
    await syncUsageQuantity(b.id);
    const [row] = await testDb.select().from(schema.bandSubscription).where(eq(schema.bandSubscription.bandId, b.id));
    expect(row.amountCents).toBe(Math.round(1197 * (449 / 599)));
  });

  it('leaves other plans, ended plans and Free bands alone', async () => {
    for (const sub of [{ tierId: 2 }, { status: 'canceled' }, null]) {
      const b = await newBand(sub);
      await song(b.id, 300);
      expect(await syncUsageQuantity(b.id)).toBeNull();
    }
    expect(stub.subscriptions.retrieve).not.toHaveBeenCalled();
  });

  it('batches changes: one sync per band, a minute after the last', async () => {
    vi.useFakeTimers();
    try {
      const b = await newBand();
      await song(b.id, 90);
      for (let i = 0; i < 5; i++) scheduleUsageSync(b.id);
      expect(stub.subscriptions.retrieve).not.toHaveBeenCalled();
      await flushUsageSyncs();
      expect(stub.subscriptions.retrieve).toHaveBeenCalledTimes(1);
      expect(quantity).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('limits on the usage plan', () => {
  it('has no hours limit of its own', async () => {
    const b = await newBand();
    await song(b.id, 600);
    const band = await bandByLegacyId(b.legacyId!);
    expect(await code(requireRoom(band, people.owner, 'song'))).toBe('ok');
    expect(await code(requireRoom(band, people.owner, 'storage'))).toBe('ok');
  });

  it('stops new songs at the Owner’s cap, and stems only once over it', async () => {
    const b = await newBand({ hoursCap: 2 });
    const band = await bandByLegacyId(b.legacyId!);
    await song(b.id, 119);
    expect(await code(requireRoom(band, people.owner, 'song'))).toBe('ok');
    await song(b.id, 1);
    expect(await code(requireRoom(band, people.owner, 'song'))).toBe('hours');
    expect(await code(requireRoom(band, people.member, 'song'))).toBe('hours');
    expect(await code(requireRoom(band, people.owner, 'storage'))).toBe('ok');
    await song(b.id, 5);
    expect(await code(requireRoom(band, people.owner, 'storage'))).toBe('hours');
  });

  it('holds storage to the backstop per hour, plus an hour of headroom', async () => {
    const b = await newBand();
    const band = await bandByLegacyId(b.legacyId!);
    await song(b.id, 60);
    await testDb.update(schema.band).set({ storageBytes: 2 * USAGE.backstopBytesPerHour - 1 }).where(eq(schema.band.id, b.id));
    expect(await code(requireRoom(band, people.owner, 'storage'))).toBe('ok');
    await testDb.update(schema.band).set({ storageBytes: 2 * USAGE.backstopBytesPerHour }).where(eq(schema.band.id, b.id));
    expect(await code(requireRoom(band, people.owner, 'storage'))).toBe('storage');
    expect(await code(requireRoom(band, people.owner, 'song'))).toBe('ok');
  });

  it('keeps the members fair-use cap', async () => {
    const b = await newBand();
    const band = await bandByLegacyId(b.legacyId!);
    expect(await code(requireRoom(band, people.owner, 'member'))).toBe('ok');
  });
});
