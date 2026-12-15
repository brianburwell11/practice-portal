// @vitest-environment node
/**
 * The Stripe webhook against a migrated in-process Postgres (PGlite), through
 * the real router: signatures over the raw bytes, dedupe, re-fetching from
 * Stripe instead of trusting the payload, and the band-mismatch guard.
 * Stripe's API is a stub; signatures are real (Stripe's own test helper).
 */
import { PGlite } from '@electric-sql/pglite';
import { citext } from '@electric-sql/pglite/contrib/citext';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import Stripe from 'stripe';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as schema from '../../db/schema';

const pg = await PGlite.create({ extensions: { citext } });
const testDb = drizzle(pg, { schema });
vi.mock('../../db/client', () => ({ db: () => testDb }));

const { matchRoute, runRoute } = await import('../router');
const { resetRateLimits } = await import('../rateLimit');
const { setStripeForTests } = await import('./stripe');
const { sweepStripeEvents } = await import('./webhook');

const SECRET = 'whsec_test_current';
const OLD_SECRET = 'whsec_test_rolled';
const CUSTOMER = 'cus_A';
const OTHER_CUSTOMER = 'cus_B';

let bandA = '';
let bandB = '';

/** What the stub Stripe returns for `subscriptions.list`, per customer. */
let remote: Record<string, Stripe.Subscription[]> = {};
const list = vi.fn(async ({ customer }: { customer: string }) => ({ data: remote[customer] ?? [] }));
const updateSub = vi.fn(async () => ({}));
/** `subscriptions.retrieve`, for the refund rules: the subscription from `remote`, with its customer. */
const retrieve = vi.fn(async (id: string) => {
  for (const [customer, subs] of Object.entries(remote)) {
    const found = subs.find((x) => x.id === id);
    if (found) return { ...found, customer };
  }
  throw new Error(`No such subscription: ${id}`);
});
const updateCustomer = vi.fn(async () => ({}));

function subscription(over: {
  id?: string; status?: Stripe.Subscription.Status; lookupKey?: string; bandId?: string;
  periodEnd?: number; cancelAtPeriodEnd?: boolean; created?: number; percentOff?: number; discountEnd?: number;
  description?: string | null;
} = {}): Stripe.Subscription {
  return {
    id: over.id ?? 'sub_1',
    description: over.description === undefined ? 'A' : over.description,
    object: 'subscription',
    status: over.status ?? 'active',
    created: over.created ?? 1_700_000_000,
    cancel_at_period_end: over.cancelAtPeriodEnd ?? false,
    metadata: over.bandId ? { band_id: over.bandId } : {},
    discounts: over.percentOff ? [{
      id: 'di_1', object: 'discount', end: over.discountEnd ?? null,
      source: { type: 'coupon', coupon: { id: 'co_1', percent_off: over.percentOff, amount_off: null } },
    }] : [],
    items: { data: [{
      quantity: 1,
      current_period_end: over.periodEnd ?? 1_800_000_000,
      price: { lookup_key: over.lookupKey ?? 'tier2_monthly', unit_amount: 1499 },
    }] },
  } as unknown as Stripe.Subscription;
}

function event(type: string, customer: string, id = `evt_${Math.random().toString(36).slice(2)}`) {
  return JSON.stringify({
    id, object: 'event', type, api_version: '2026-11-18.endive', created: 1_800_000_000,
    data: { object: { id: 'sub_1', object: 'subscription', customer } },
  });
}

function sign(payload: string, opts: { secret?: string; timestamp?: number } = {}) {
  return Stripe.webhooks.generateTestHeaderString({
    payload,
    secret: opts.secret ?? SECRET,
    timestamp: opts.timestamp ?? Math.floor(Date.now() / 1000),
  });
}

async function post(payload: string | Buffer, signature: string | undefined, ip = '1.2.3.4') {
  const match = matchRoute('POST', '/api/stripe/webhook');
  if (!match) throw new Error('route not registered');
  const headers = signature === undefined ? {} : { 'stripe-signature': signature };
  return runRoute(match.route, {
    params: match.params, query: new URLSearchParams(), cookies: {}, origin: 'https://localhost', headers, ip,
  }, async () => ({ rawBody: Buffer.isBuffer(payload) ? payload : Buffer.from(payload) }));
}

const rowFor = async (bandId: string) =>
  (await testDb.select().from(schema.bandSubscription).where(eq(schema.bandSubscription.bandId, bandId)))[0];

beforeAll(async () => {
  await migrate(testDb, { migrationsFolder: './server/db/migrations' });
  const [owner] = await testDb.insert(schema.appUser).values({ email: 'owner@example.com' }).returning();
  const bands = await testDb.insert(schema.band).values([
    { slug: 'bill-a', name: 'A', colors: {} as never, ownerUserId: owner.id },
    { slug: 'bill-b', name: 'B', colors: {} as never, ownerUserId: owner.id },
  ]).returning();
  [bandA, bandB] = bands.map((b) => b.id);
  setStripeForTests({ subscriptions: { list, retrieve, update: updateSub }, customers: { update: updateCustomer } } as unknown as Stripe);
  process.env.BILLING = 'on';
  process.env.STRIPE_WEBHOOK_SECRET = `${SECRET}, ${OLD_SECRET}`;
});

afterAll(() => {
  setStripeForTests(undefined);
  delete process.env.BILLING;
  delete process.env.STRIPE_WEBHOOK_SECRET;
});

beforeEach(async () => {
  resetRateLimits();
  list.mockClear();
  updateSub.mockClear();
  updateCustomer.mockClear();
  remote = {};
  await testDb.delete(schema.stripeEvent);
  await testDb.delete(schema.bandSubscription);
  // Checkout (Phase 2) writes these before anyone reaches Stripe.
  await testDb.insert(schema.bandSubscription).values([
    { bandId: bandA, stripeCustomerId: CUSTOMER },
    { bandId: bandB, stripeCustomerId: OTHER_CUSTOMER },
  ]);
});

describe('signature', () => {
  it('accepts a validly signed event and syncs from Stripe', async () => {
    remote[CUSTOMER] = [subscription({ bandId: bandA, percentOff: 25, discountEnd: 1_750_000_000 })];
    const body = event('customer.subscription.created', CUSTOMER);
    const res = await post(body, sign(body));
    expect(res.status).toBe(200);
    const row = await rowFor(bandA);
    expect(row).toMatchObject({
      tierId: 2, status: 'active', stripeSubscriptionId: 'sub_1', interval: 'month', amountCents: 1124, cancelAtPeriodEnd: false,
    });
    expect(row.currentPeriodEnd?.getTime()).toBe(1_800_000_000_000);
    expect(row.discountEndsAt?.getTime()).toBe(1_750_000_000_000);
  });

  it('accepts the rolled secret while it overlaps', async () => {
    remote[CUSTOMER] = [subscription()];
    const body = event('invoice.paid', CUSTOMER);
    expect((await post(body, sign(body, { secret: OLD_SECRET }))).status).toBe(200);
  });

  const rejected: Array<[string, () => [string, string | undefined]]> = [
    ['a tampered body', () => {
      const body = event('customer.subscription.updated', CUSTOMER);
      return [body.replace(CUSTOMER, OTHER_CUSTOMER), sign(body)];
    }],
    ['the wrong secret', () => {
      const body = event('customer.subscription.updated', CUSTOMER);
      return [body, sign(body, { secret: 'whsec_someone_else' })];
    }],
    ['a timestamp 6 minutes old', () => {
      const body = event('customer.subscription.updated', CUSTOMER);
      return [body, sign(body, { timestamp: Math.floor(Date.now() / 1000) - 6 * 60 })];
    }],
    ['a missing header', () => [event('customer.subscription.updated', CUSTOMER), undefined]],
    ['JSON re-serialized so the bytes differ', () => {
      const body = event('customer.subscription.updated', CUSTOMER);
      return [JSON.stringify(JSON.parse(body), null, 2), sign(body)];
    }],
  ];

  for (const [what, make] of rejected) {
    it(`rejects ${what}, and writes nothing`, async () => {
      remote[CUSTOMER] = [subscription()];
      const [body, sig] = make();
      const res = await post(body, sig);
      expect(res.status).toBe(400);
      expect(res.body).toEqual({});
      expect(list).not.toHaveBeenCalled();
      expect((await rowFor(bandA)).status).toBe('none');
      expect(await testDb.select().from(schema.stripeEvent)).toHaveLength(0);
    });
  }

  it('refuses an IP unchecked after 10 bad signatures', async () => {
    const body = event('invoice.paid', CUSTOMER);
    for (let i = 0; i < 10; i++) expect((await post(body, 'v1=nope', '9.9.9.9')).status).toBe(400);
    expect((await post(body, sign(body), '9.9.9.9')).status).toBe(429);
    // Others are unaffected.
    remote[CUSTOMER] = [subscription()];
    expect((await post(body, sign(body), '1.2.3.4')).status).toBe(200);
  });

  it('is a 404 while billing is off', async () => {
    process.env.BILLING = 'off';
    try {
      const body = event('invoice.paid', CUSTOMER);
      expect((await post(body, sign(body))).status).toBe(404);
    } finally {
      process.env.BILLING = 'on';
    }
  });
});

describe('processing', () => {
  it('handles the same event once', async () => {
    remote[CUSTOMER] = [subscription()];
    const body = event('invoice.paid', CUSTOMER, 'evt_dup');
    expect((await post(body, sign(body))).status).toBe(200);
    expect((await post(body, sign(body))).status).toBe(200);
    expect(list).toHaveBeenCalledTimes(1);
  });

  it('ends in the state Stripe returns, whatever order events arrive in', async () => {
    // Stripe now says: canceling at period end, on Pro annual.
    remote[CUSTOMER] = [subscription({ lookupKey: 'tier3_annual', cancelAtPeriodEnd: true })];
    const newer = event('customer.subscription.updated', CUSTOMER, 'evt_newer');
    const older = event('customer.subscription.updated', CUSTOMER, 'evt_older');
    await post(newer, sign(newer));
    await post(older, sign(older));
    expect(await rowFor(bandA)).toMatchObject({ tierId: 3, interval: 'year', cancelAtPeriodEnd: true });
  });

  it('writes nothing when the subscription names another band', async () => {
    remote[CUSTOMER] = [subscription({ bandId: bandB })];
    const body = event('customer.subscription.updated', CUSTOMER);
    expect((await post(body, sign(body))).status).toBe(200);
    expect((await rowFor(bandA)).status).toBe('none');
    expect((await rowFor(bandB)).status).toBe('none');
  });

  it('ignores a Price that is not on the allowlist', async () => {
    remote[CUSTOMER] = [subscription({ lookupKey: 'tier0_monthly' })];
    const body = event('customer.subscription.updated', CUSTOMER);
    expect((await post(body, sign(body))).status).toBe(200);
    expect((await rowFor(bandA)).status).toBe('none');
  });

  it('prefers the live subscription over an older canceled one', async () => {
    remote[CUSTOMER] = [
      subscription({ id: 'sub_old', status: 'canceled', lookupKey: 'tier1_monthly', created: 1_800_000_000 }),
      subscription({ id: 'sub_new', status: 'past_due', lookupKey: 'tier2_monthly', created: 1_700_000_000 }),
    ];
    const body = event('invoice.payment_failed', CUSTOMER);
    await post(body, sign(body));
    expect(await rowFor(bandA)).toMatchObject({ stripeSubscriptionId: 'sub_new', status: 'past_due', tierId: 2 });
  });

  it('goes back to no subscription when Stripe has none', async () => {
    await testDb.update(schema.bandSubscription).set({ status: 'active', tierId: 2 })
      .where(eq(schema.bandSubscription.bandId, bandA));
    const body = event('customer.subscription.deleted', CUSTOMER);
    await post(body, sign(body));
    expect(await rowFor(bandA)).toMatchObject({ status: 'none', tierId: 0, stripeSubscriptionId: null });
  });

  it('does not record the event when the sync fails, so the retry runs', async () => {
    list.mockRejectedValueOnce(new Error('Stripe is down'));
    const body = event('invoice.paid', CUSTOMER, 'evt_retry');
    expect((await post(body, sign(body))).status).toBe(500);
    expect(await testDb.select().from(schema.stripeEvent)).toHaveLength(0);
    remote[CUSTOMER] = [subscription()];
    expect((await post(body, sign(body))).status).toBe(200);
    expect((await rowFor(bandA)).status).toBe('active');
  });

  it('acknowledges events it does not handle without calling Stripe', async () => {
    const body = event('payment_intent.created', CUSTOMER);
    expect((await post(body, sign(body))).status).toBe(200);
    expect(list).not.toHaveBeenCalled();
  });

  it('a customer with no band is ignored', async () => {
    const body = event('invoice.paid', 'cus_unknown');
    expect((await post(body, sign(body))).status).toBe(200);
    expect(list).not.toHaveBeenCalled();
  });
});

describe('band name on Stripe', () => {
  it('writes the band’s current name to the subscription and customer when it differs', async () => {
    remote[CUSTOMER] = [subscription({ description: 'Old Name' })];
    const body = event('customer.subscription.updated', CUSTOMER);
    await post(body, sign(body));
    expect(updateSub).toHaveBeenCalledWith('sub_1', { description: 'A', metadata: { band_slug: 'bill-a' } });
    expect(updateCustomer).toHaveBeenCalledWith(CUSTOMER, { description: 'A', metadata: { band_slug: 'bill-a' } });
  });

  it('leaves them alone when the name already matches, so the update’s own event stops there', async () => {
    remote[CUSTOMER] = [subscription({ description: 'A' })];
    const body = event('customer.subscription.updated', CUSTOMER);
    await post(body, sign(body));
    expect(updateSub).not.toHaveBeenCalled();
    expect(updateCustomer).not.toHaveBeenCalled();
  });

  it('a failed name update never fails the sync', async () => {
    updateSub.mockRejectedValueOnce(new Error('no permission'));
    remote[CUSTOMER] = [subscription({ description: null })];
    const body = event('customer.subscription.updated', CUSTOMER);
    expect((await post(body, sign(body))).status).toBe(200);
    expect((await rowFor(bandA)).status).toBe('active');
  });
});

describe('sweep', () => {
  it('forgets event IDs older than 30 days', async () => {
    const now = Date.now();
    await testDb.insert(schema.stripeEvent).values([
      { id: 'evt_old', type: 'invoice.paid', receivedAt: new Date(now - 31 * 86_400_000) },
      { id: 'evt_new', type: 'invoice.paid', receivedAt: new Date(now - 29 * 86_400_000) },
    ]);
    expect(await sweepStripeEvents(now)).toBe(1);
    expect((await testDb.select().from(schema.stripeEvent)).map((e) => e.id)).toEqual(['evt_new']);
  });
});
