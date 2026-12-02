// @vitest-environment node
/**
 * Billing when a band changes hands or is deleted, through the real router
 * against PGlite with Stripe stubbed: Stripe goes first, and a Stripe outage
 * refuses the change instead of leaving someone billed.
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
const sent = vi.hoisted(() => [] as { to: string; subject: string; text: string }[]);
vi.mock('../email', async (original) => ({
  ...(await original<typeof import('../email')>()),
  sendEmailLater: (e: { to: string; subject: string; text: string }) => { sent.push(e); return true; },
}));

const { matchRoute, runRoute } = await import('../router');
const { setStripeForTests } = await import('./stripe');
const { alertSiteAdmins, billingByBand } = await import('./lifecycle');

let down = false;
/** A monthly plan as Stripe returns it: deleting the band never refunds one. */
const monthly = (id: string, status: string) => ({
  id, status, metadata: {}, canceled_at: null,
  items: { data: [{ current_period_start: 1_798_761_600, current_period_end: 1_801_440_000, price: { lookup_key: 'tier2_monthly' } }] },
});
const fail = () => { if (down) throw new Error('Stripe is down'); };
const stub = {
  customers: { update: vi.fn(async () => { fail(); return {}; }) },
  paymentMethods: {
    list: vi.fn(async () => { fail(); return { data: [{ id: 'pm_1' }, { id: 'pm_2' }] }; }),
    detach: vi.fn(async () => ({})),
  },
  subscriptions: {
    retrieve: vi.fn(async (id: string) => { fail(); return monthly(id, 'active'); }),
    cancel: vi.fn(async (id: string) => { fail(); return monthly(id, 'canceled'); }),
  },
};

const people: Record<string, Actor> = {};
let seq = 0;

async function bandWithPlan(status = 'active') {
  const legacyId = `lc${++seq}`;
  const [b] = await testDb.insert(schema.band).values({
    slug: legacyId, legacyId, name: `Band ${legacyId}`, colors: {} as never, ownerUserId: people.owner.userId,
  }).returning();
  await testDb.insert(schema.membership).values({ userId: people.next.userId, bandId: b.id, role: 'manager' });
  if (status !== 'none') {
    await testDb.insert(schema.bandSubscription).values({
      bandId: b.id, stripeCustomerId: `cus_${seq}`, stripeSubscriptionId: `sub_${seq}`, status, tierId: 2,
      currentPeriodEnd: new Date(Date.UTC(2027, 1, 1)), amountCents: 1499, interval: 'month',
    });
  }
  return b;
}

async function call(method: string, path: string, actor: Actor, body?: unknown) {
  const m = matchRoute(method, path)!;
  return runRoute(m.route, {
    params: m.params, query: new URLSearchParams(), cookies: {}, origin: 'https://localhost:5173', actor,
  } as RouteTarget, async () => ({ body }));
}

beforeAll(async () => {
  await migrate(testDb, { migrationsFolder: './server/db/migrations' });
  for (const name of ['owner', 'next']) {
    const [u] = await testDb.insert(schema.appUser).values({ email: `${name}@example.com`, displayName: name === 'owner' ? 'Olive' : 'Ned' }).returning();
    people[name] = { kind: 'user', userId: u.id, email: u.email, sessionHash: 'h' };
  }
  process.env.BILLING = 'on';
  process.env.ADMIN_EMAILS = 'admin@example.com, second@example.com';
  setStripeForTests(stub as unknown as Stripe);
});

afterAll(() => {
  setStripeForTests(undefined);
  delete process.env.BILLING;
  delete process.env.ADMIN_EMAILS;
});

beforeEach(async () => {
  down = false;
  sent.length = 0;
  for (const group of Object.values(stub)) for (const f of Object.values(group)) (f as ReturnType<typeof vi.fn>).mockClear();
  // Transfers move ownership: hand everything back to the owner between tests.
  await testDb.update(schema.band).set({ ownerUserId: people.owner.userId });
});

describe('ownership transfer', () => {
  it('moves the customer to the new Owner, takes the old Owner’s cards off, and emails both', async () => {
    const b = await bandWithPlan();
    const res = await call('POST', `/api/bands/${b.legacyId}/transfer`, people.owner, { userId: people.next.userId });
    expect(res.status).toBe(200);
    expect(stub.customers.update).toHaveBeenCalledWith(`cus_${seq}`, {
      email: 'next@example.com', invoice_settings: { default_payment_method: '' },
    });
    expect(stub.paymentMethods.detach.mock.calls.map((c) => (c as unknown[])[0])).toEqual(['pm_1', 'pm_2']);
    expect(sent.map((e) => e.to).sort()).toEqual(['next@example.com', 'owner@example.com']);
    const toNew = sent.find((e) => e.to === 'next@example.com')!;
    expect(toNew.text).toMatch(/Standard plan carries on/);
    expect(toNew.text).toMatch(/February 1, 2027/);
    expect(sent.find((e) => e.to === 'owner@example.com')!.text).toMatch(/won’t be charged for it again/);
    for (const e of sent) expect(e.text).not.toMatch(/—/);
    const [after] = await testDb.select().from(schema.band).where(eq(schema.band.id, b.id));
    expect(after.ownerUserId).toBe(people.next.userId);
  });

  it('is refused with 503, and nothing moves, when Stripe can’t be reached', async () => {
    const b = await bandWithPlan();
    down = true;
    const res = await call('POST', `/api/bands/${b.legacyId}/transfer`, people.owner, { userId: people.next.userId });
    expect(res.status).toBe(503);
    const [after] = await testDb.select().from(schema.band).where(eq(schema.band.id, b.id));
    expect(after.ownerUserId).toBe(people.owner.userId);
    expect(sent).toHaveLength(0);
  });

  it('a band that never had a Stripe customer transfers without calling Stripe', async () => {
    const b = await bandWithPlan('none');
    expect((await call('POST', `/api/bands/${b.legacyId}/transfer`, people.owner, { userId: people.next.userId })).status).toBe(200);
    expect(stub.customers.update).not.toHaveBeenCalled();
    expect(sent).toHaveLength(0);
  });

  it('a lapsed plan still gets its cards removed, but no emails', async () => {
    const b = await bandWithPlan('canceled');
    expect((await call('POST', `/api/bands/${b.legacyId}/transfer`, people.owner, { userId: people.next.userId })).status).toBe(200);
    expect(stub.paymentMethods.detach).toHaveBeenCalled();
    expect(sent).toHaveLength(0);
  });
});

describe('deleting a band', () => {
  it('cancels a live plan first, with no proration', async () => {
    const b = await bandWithPlan();
    const res = await call('DELETE', `/api/bands/${b.legacyId}`, people.owner);
    expect(res.status).toBe(200);
    expect(stub.subscriptions.cancel).toHaveBeenCalledWith(`sub_${seq}`, { prorate: false });
    const [row] = await testDb.select().from(schema.bandSubscription).where(eq(schema.bandSubscription.bandId, b.id));
    expect(row.status).toBe('canceled');
  });

  it('is refused with 503 when Stripe can’t be reached, and the band stays', async () => {
    const b = await bandWithPlan();
    down = true;
    const res = await call('DELETE', `/api/bands/${b.legacyId}`, people.owner);
    expect(res.status).toBe(503);
    const [after] = await testDb.select().from(schema.band).where(eq(schema.band.id, b.id));
    expect(after.deletedAt).toBeNull();
    const [row] = await testDb.select().from(schema.bandSubscription).where(eq(schema.bandSubscription.bandId, b.id));
    expect(row.status).toBe('active');
  });

  it('a band with no live plan needs nothing from Stripe', async () => {
    const b = await bandWithPlan('canceled');
    await call('DELETE', `/api/bands/${b.legacyId}`, people.owner);
    expect(stub.subscriptions.cancel).not.toHaveBeenCalled();
  });
});

describe('site admin', () => {
  it('a dispute emails every site admin', () => {
    alertSiteAdmins('charge.dispute.created', 'evt_9', false);
    expect(sent.map((e) => e.to)).toEqual(['admin@example.com', 'second@example.com']);
    expect(sent[0].subject).toBe('Stripe: A customer disputed a charge (test mode)');
    expect(sent[0].text).toContain('https://dashboard.stripe.com/test/events/evt_9');
  });

  it('revenue a month: yearly plans count a twelfth, ended plans nothing', async () => {
    const yearly = await bandWithPlan();
    await testDb.update(schema.bandSubscription).set({ interval: 'year', amountCents: 14990 })
      .where(eq(schema.bandSubscription.bandId, yearly.id));
    const ended = await bandWithPlan('canceled');
    const byBand = await billingByBand();
    expect(byBand.get(yearly.id)).toMatchObject({ tier: 'Standard', status: 'active', mrrCents: 1249 });
    expect(byBand.get(ended.id)?.mrrCents).toBe(0);
  });
});
