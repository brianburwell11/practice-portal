// @vitest-environment node
/**
 * Usage pricing against a migrated in-process Postgres (PGlite), with Stripe
 * and email stubbed: hours of music from song lengths, the quantity sync to
 * Stripe (the plan's hours, growing only when the Owner lets it, no
 * proration), the emails to the Owner, and the limits a usage band meets (its
 * hours and the storage backstop).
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
const { audioSeconds, flushUsageSyncs, planHours, scheduleUsageSync, syncUsageQuantity, USAGE } = await import('./usage');
const { requireRoom } = await import('./entitlements');
const { limitStorage } = await import('./limits');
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

describe('plan hours', () => {
  it('is the hours chosen, or what Stripe bills before one was chosen', () => {
    expect(planHours({ planHours: 3, hoursCap: null, billedHours: 2 }, 0)).toEqual({ plan: 3, limit: 3, quantity: 3, growing: false });
    expect(planHours({ planHours: null, hoursCap: null, billedHours: 2 }, 0)).toMatchObject({ plan: 2, limit: 2 });
    expect(planHours(undefined, 2.5 * 3600)).toMatchObject({ plan: 3, limit: 3 });
  });

  it('bills the plan’s hours however little music there is', () => {
    expect(planHours({ planHours: 4, hoursCap: null, billedHours: 4 }, 600).quantity).toBe(4);
  });

  it('grows between the plan and the ceiling when the Owner lets it', () => {
    const row = { planHours: 2, hoursCap: 5, billedHours: 2 };
    expect(planHours(row, 3600)).toEqual({ plan: 2, limit: 5, quantity: 2, growing: true });
    expect(planHours(row, 3.2 * 3600).quantity).toBe(4);
    expect(planHours(row, 9 * 3600).quantity).toBe(5);
    // A ceiling at or under the plan isn't growing.
    expect(planHours({ planHours: 3, hoursCap: 3, billedHours: 3 }, 0)).toMatchObject({ limit: 3, growing: false });
  });
});

describe('quantity sync', () => {
  it('sets Stripe’s quantity to the plan’s hours, with no proration, and records it', async () => {
    const b = await newBand({ planHours: 3 });
    await song(b.id, 20);
    expect(await syncUsageQuantity(b.id)).toEqual({ from: 1, to: 3 });
    expect(stub.subscriptionItems.update).toHaveBeenCalledWith('si_u', { quantity: 3, proration_behavior: 'none' });
    const [row] = await testDb.select().from(schema.bandSubscription).where(eq(schema.bandSubscription.bandId, b.id));
    expect(row).toMatchObject({ billedHours: 3, amountCents: 1197 });
  });

  it('doesn’t grow with the music unless the Owner turned growing on', async () => {
    const b = await newBand({ planHours: 1 });
    for (let i = 0; i < 30; i++) await song(b.id, 5); // 2.5 hours, over the plan
    expect(await syncUsageQuantity(b.id)).toBeNull();
    expect(quantity).toBe(1);
  });

  it('records the plan’s hours on a row from before they were chosen', async () => {
    const b = await newBand({ planHours: null, billedHours: 2 });
    quantity = 2;
    await syncUsageQuantity(b.id);
    const [row] = await testDb.select().from(schema.bandSubscription).where(eq(schema.bandSubscription.bandId, b.id));
    expect(row.planHours).toBe(2);
  });

  it('growing: emails the Owner when the bill goes up, and not when it goes down', async () => {
    const b = await newBand({ planHours: 1, hoursCap: 10, hoursWarnedLimit: 10 });
    for (let i = 0; i < 30; i++) await song(b.id, 5);
    expect(await syncUsageQuantity(b.id)).toEqual({ from: 1, to: 3 });
    const up = sent.filter((e) => e.subject.includes('goes up'));
    expect(up).toHaveLength(1);
    expect(up[0].to).toBe('owner@example.com');
    expect(up[0].subject).toBe(`Band ${b.legacyId}’s plan goes up to $11.97 a month`);
    expect(up[0].text).toContain('renews on April 1, 2027 at $11.97 a month');
    expect(up[0].text).not.toMatch(/—/);

    await testDb.update(schema.song).set({ deletedAt: new Date() }).where(eq(schema.song.bandId, b.id));
    expect(await syncUsageQuantity(b.id)).toEqual({ from: 3, to: 1 });
    expect(sent.filter((e) => e.subject.includes('goes up'))).toHaveLength(1);
  });

  it('sends no price email when the Owner changed the hours themselves', async () => {
    const b = await newBand({ planHours: 4 });
    expect(await syncUsageQuantity(b.id, { notify: false })).toEqual({ from: 1, to: 4 });
    expect(sent).toHaveLength(0);
  });

  it('calls Stripe only to read when nothing changed', async () => {
    const b = await newBand({ planHours: 1 });
    expect(await syncUsageQuantity(b.id)).toBeNull();
    expect(stub.subscriptionItems.update).not.toHaveBeenCalled();
  });

  it('keeps a discount’s share when the price changes', async () => {
    const b = await newBand({ amountCents: 449, planHours: 3 }); // 25% off $5.99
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
      const b = await newBand({ planHours: 1, hoursCap: 5 });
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

describe('the “almost out of room” email', () => {
  const warnings = () => sent.filter((e) => /out of room/.test(e.subject));

  it('goes to the Owner once at 80% of the plan’s hours, and again only for a new limit', async () => {
    const b = await newBand({ planHours: 2, billedHours: 2 });
    quantity = 2;
    await song(b.id, 90); // 75%
    await syncUsageQuantity(b.id);
    expect(warnings()).toHaveLength(0);

    await song(b.id, 6); // 80%
    await syncUsageQuantity(b.id);
    expect(warnings()).toHaveLength(1);
    expect(warnings()[0]).toMatchObject({ to: 'owner@example.com', subject: `Band ${b.legacyId} is almost out of room for music` });
    expect(warnings()[0].text).toContain('has used 1.6 hours of the 2 hours of music on its plan');
    expect(warnings()[0].text).not.toMatch(/—/);

    await song(b.id, 5);
    await syncUsageQuantity(b.id);
    expect(warnings()).toHaveLength(1);

    // More hours, nearly full again: a new warning.
    await testDb.update(schema.bandSubscription).set({ planHours: 3 }).where(eq(schema.bandSubscription.bandId, b.id));
    await song(b.id, 45);
    await syncUsageQuantity(b.id);
    expect(warnings()).toHaveLength(2);
  });

  it('says when the band is full, and warns again after it drops back under', async () => {
    const b = await newBand({ planHours: 1 });
    await song(b.id, 60);
    await syncUsageQuantity(b.id);
    expect(warnings()[0].subject).toBe(`Band ${b.legacyId} is out of room for music`);

    await testDb.update(schema.song).set({ deletedAt: new Date() }).where(eq(schema.song.bandId, b.id));
    await syncUsageQuantity(b.id);
    await song(b.id, 50);
    await syncUsageQuantity(b.id);
    expect(warnings()).toHaveLength(2);
  });

  it('measures against the ceiling when the plan grows', async () => {
    const b = await newBand({ planHours: 1, hoursCap: 4 });
    await song(b.id, 150); // past the plan, 62% of the ceiling
    await syncUsageQuantity(b.id);
    expect(warnings()).toHaveLength(0);
  });
});

describe('limits on the usage plan', () => {
  it('stops new songs once the plan’s hours are full, and stems only once over them', async () => {
    const b = await newBand({ planHours: 2 });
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

  it('tells the Owner to add hours, and anyone else to ask the Owner', async () => {
    const b = await newBand({ planHours: 1 });
    const band = await bandByLegacyId(b.legacyId!);
    await song(b.id, 60);
    const err = async (who: Actor) => {
      try {
        await requireRoom(band, who, 'song');
      } catch (e) {
        return e as { message: string; extra?: Record<string, unknown> };
      }
      throw new Error('not refused');
    };
    const owner = await err(people.owner);
    expect(owner.message).toContain('Add hours in Plan & Billing');
    expect(owner.extra).toMatchObject({ code: 'hours', limit: 1, owner: true });
    const member = await err(people.member);
    expect(member.message).toBe('This band is out of room for music. Request an upgraded plan from the band’s Owner.');
    expect(member.extra).toMatchObject({ code: 'hours', owner: false });
  });

  it('holds a comp to its hours, and tells its Owner to choose the Paid plan', async () => {
    const b = await newBand(null);
    await testDb.insert(schema.bandComp).values({
      bandId: b.id, tierId: 4, hours: 1, startsAt: new Date(Date.now() - 1000), endsAt: new Date(Date.now() + 30 * 86400000), reason: 'tester',
    });
    const band = await bandByLegacyId(b.legacyId!);
    await song(b.id, 59);
    expect(await code(requireRoom(band, people.owner, 'song'))).toBe('ok');
    await song(b.id, 1);
    try {
      await requireRoom(band, people.owner, 'song');
      throw new Error('not refused');
    } catch (e) {
      expect((e as Error).message).toBe('This band has used all 1 hour of music its free plan gives. Choose the Paid plan in Plan & Billing for more room, or delete a song.');
    }
    expect(await code(requireRoom(band, people.member, 'song'))).toBe('hours');
  });

  it('refuses uploads for a song not saved yet once full, before any stems go up', async () => {
    const b = await newBand({ planHours: 1 });
    await song(b.id, 60, { mediaPrefix: `${b.legacyId}/songs/kept` });
    const upload = (songId: string, who = people.owner) => limitStorage({ params: { bandId: b.legacyId!, songId }, actor: who });
    expect(await code(upload('kept'))).toBe('ok');
    expect(await code(upload('brand-new'))).toBe('hours');
    expect(await code(upload('brand-new', people.member))).toBe('hours');
  });

  it('lets a growing plan keep music up to its ceiling', async () => {
    const b = await newBand({ planHours: 1, hoursCap: 3 });
    const band = await bandByLegacyId(b.legacyId!);
    await song(b.id, 170);
    expect(await code(requireRoom(band, people.owner, 'song'))).toBe('ok');
    await song(b.id, 10);
    expect(await code(requireRoom(band, people.owner, 'song'))).toBe('hours');
  });

  it('holds storage to the backstop per hour, plus an hour of headroom', async () => {
    const b = await newBand({ planHours: 2 });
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

describe('the site admin’s billing view', () => {
  it('lists Paid bands with their hours, prices revenue at those hours, and shows requests for more', async () => {
    const { adminBilling } = await import('./comps');
    const { billingByBand } = await import('./lifecycle');
    const b = await newBand({ planHours: 2, billedHours: 2, amountCents: 898 });
    await song(b.id, 100); // 83% of 2 hours
    await testDb.insert(schema.auditLog).values({
      bandId: b.id, actorId: people.member.userId, actorKind: 'user', action: 'billing.ask_owner', diff: { limit: 2 },
    });
    const res = await adminBilling();
    const body = res.body as {
      paid: { slug: string; hours: { usedSeconds: number; plan: number; limit: number; growTo: number | null; billed: number }; full: boolean; near: boolean; nextChargeCents: number }[];
      requests: { slug: string; who: string; resolved: boolean | null }[];
      revenue: { beforeDiscountsCents: number };
    };
    const row = body.paid.find((p) => p.slug === b.slug)!;
    expect(row).toMatchObject({ hours: { usedSeconds: 6000, plan: 2, limit: 2, growTo: null, billed: 2 }, full: false, near: true, nextChargeCents: 898 });
    expect(body.revenue.beforeDiscountsCents).toBeGreaterThanOrEqual(898);
    expect(body.requests.find((r) => r.slug === b.slug)).toMatchObject({ who: 'member@example.com', resolved: true });
    expect((await billingByBand()).get(b.id)?.hours).toMatchObject({ plan: 2, limit: 2, usedSeconds: 6000 });
  });
});
