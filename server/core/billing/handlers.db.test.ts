// @vitest-environment node
/**
 * The billing page's routes, through the real route table and router against
 * a migrated in-process Postgres (PGlite), with Stripe stubbed:
 *   - only the Owner (or a site admin) gets past authorization, and the
 *     handlers never call Stripe for anyone else;
 *   - the client can't pick a price, amount or Stripe ID;
 *   - a band with a live plan can't start a second checkout;
 *   - the consent shown is the consent recorded.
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

const { matchRoute, runRoute } = await import('../router');
const { setStripeForTests } = await import('./stripe');
const { clearCatalog, renewalConsentText } = await import('./handlers');

const LEGACY = 'billband';
let bandId = '';
const people: Record<string, Actor> = {};

const price = (id: string, key: string, amount: number) => ({ id, lookup_key: key, unit_amount: amount, currency: 'usd', product: `prod_${key.slice(0, 5)}` });
let subs: Stripe.Subscription[] = [];
const stub = {
  prices: { list: vi.fn(async () => ({ data: [
    price('price_s_m', 'tier1_monthly', 899), price('price_s_y', 'tier1_annual', 8990),
    price('price_st_m', 'tier2_monthly', 1499), price('price_st_y', 'tier2_annual', 14990),
    price('price_p_m', 'tier3_monthly', 2699), price('price_p_y', 'tier3_annual', 26990),
    price('price_rogue', 'tier2_weekly', 1),
  ] })) },
  customers: { create: vi.fn(async () => ({ id: 'cus_new' })) },
  subscriptions: { list: vi.fn(async () => ({ data: subs })) },
  checkout: { sessions: { create: vi.fn<(p: Stripe.Checkout.SessionCreateParams) => Promise<{ url: string }>>(async () => ({ url: 'https://checkout.stripe.com/c/pay/cs_test' })) } },
  billingPortal: { sessions: { create: vi.fn(async () => ({ url: 'https://billing.stripe.com/p/session/x' })) } },
};
const stripeCalls = () => Object.values(stub).flatMap((r) =>
  Object.values(r).flatMap((f) => (typeof f === 'function' ? [f] : Object.values(f)))) as ReturnType<typeof vi.fn>[];

async function call(method: string, path: string, who: Partial<RouteTarget> = {}, body?: unknown) {
  const matched = matchRoute(method, path);
  if (!matched) return { status: 404, body: null as unknown };
  return runRoute(matched.route, {
    params: matched.params, query: new URLSearchParams(), cookies: {}, origin: 'https://localhost:5173', ...who,
  }, async () => ({ body }));
}

const as = (name: string) => ({ actor: people[name] });
const goodCheckout = { tierId: 2, interval: 'month', agreeRenewal: true, confirmAdult: true };

beforeAll(async () => {
  await migrate(testDb, { migrationsFolder: './server/db/migrations' });
  for (const name of ['owner', 'manager', 'editor', 'member', 'stranger', 'admin']) {
    const [u] = await testDb.insert(schema.appUser).values({ email: `${name}@example.com` }).returning();
    people[name] = { kind: 'user', userId: u.id, email: u.email, sessionHash: 'h' };
  }
  const [band] = await testDb.insert(schema.band).values({
    slug: 'the-billers', legacyId: LEGACY, name: 'The Billers', colors: {} as never, ownerUserId: people.owner.userId,
  }).returning();
  bandId = band.id;
  await testDb.insert(schema.membership).values(['manager', 'editor', 'member'].map((role) => ({
    userId: people[role].userId, bandId, role,
  })));
  process.env.ADMIN_EMAILS = 'admin@example.com';
  process.env.BILLING = 'on';
  setStripeForTests(stub as unknown as Stripe);
});

afterAll(() => {
  setStripeForTests(undefined);
  delete process.env.BILLING;
  delete process.env.ADMIN_EMAILS;
});

beforeEach(async () => {
  for (const f of stripeCalls()) f.mockClear();
  clearCatalog();
  subs = [];
  await testDb.delete(schema.billingConsent);
  await testDb.delete(schema.bandSubscription);
});

const ROUTES: Array<[string, string, unknown?]> = [
  ['GET', `/api/bands/${LEGACY}/billing`],
  ['POST', `/api/bands/${LEGACY}/billing/checkout`, goodCheckout],
  ['POST', `/api/bands/${LEGACY}/billing/portal`],
  ['POST', `/api/bands/${LEGACY}/billing/sync`],
  ['POST', `/api/bands/${LEGACY}/billing/cancel`, { confirm: false }],
];

describe('who can reach billing', () => {
  it('every route needs band.billing', () => {
    for (const [method, path] of ROUTES) expect(matchRoute(method, path)?.route.access).toBe('band.billing');
  });

  it('refuses signed-out callers and guest-link holders with 401', async () => {
    for (const [method, path, body] of ROUTES) {
      expect((await call(method, path, {}, body)).status).toBe(401);
      expect((await call(method, path, { guests: [{ bandId }] as RouteTarget['guests'] }, body)).status).toBe(401);
    }
  });

  it('refuses a Manager, Editor, Member and a stranger with 403', async () => {
    for (const who of ['manager', 'editor', 'member', 'stranger']) {
      for (const [method, path, body] of ROUTES) {
        expect((await call(method, path, as(who), body)).status, `${who} ${method} ${path}`).toBe(403);
      }
    }
  });

  it('never calls Stripe or writes anything for those refused', async () => {
    for (const who of [{}, as('manager'), as('member')]) {
      for (const [method, path, body] of ROUTES) await call(method, path, who, body);
    }
    for (const f of stripeCalls()) expect(f).not.toHaveBeenCalled();
    expect(await testDb.select().from(schema.billingConsent)).toHaveLength(0);
    expect(await testDb.select().from(schema.bandSubscription)).toHaveLength(0);
  });

  it('answers the Owner, and a site admin on support access', async () => {
    expect((await call('GET', `/api/bands/${LEGACY}/billing`, as('owner'))).status).toBe(200);
    expect((await call('GET', `/api/bands/${LEGACY}/billing`, as('admin'))).status).toBe(200);
  });

  it('is a 404 while billing is off', async () => {
    process.env.BILLING = 'off';
    try {
      expect((await call('GET', `/api/bands/${LEGACY}/billing`, as('owner'))).status).toBe(404);
      expect((await call('POST', `/api/bands/${LEGACY}/billing/checkout`, as('owner'), goodCheckout)).status).toBe(404);
    } finally {
      process.env.BILLING = 'on';
    }
  });
});

describe('GET billing', () => {
  it('a band with no row is on Free, with every paid plan and its consent text', async () => {
    const res = await call('GET', `/api/bands/${LEGACY}/billing`, as('owner'));
    const body = res.body as {
      tier: { name: string }; subscription: unknown; canManage: boolean; usage: { members: number; songs: number };
      plans: { name: string; prices: { interval: string; amountCents: number; consentText: string }[] }[];
    };
    expect(body.tier.name).toBe('Free');
    expect(body.subscription).toBeNull();
    expect(body.canManage).toBe(false);
    expect(body.usage).toMatchObject({ members: 4, songs: 0 });
    expect(body.plans.map((p) => p.name)).toEqual(['Starter', 'Standard', 'Pro']);
    const standard = body.plans[1].prices.find((p) => p.interval === 'year')!;
    expect(standard.amountCents).toBe(14990);
    expect(standard.consentText).toBe(renewalConsentText(2, 'year', 14990));
    expect(standard.consentText).not.toMatch(/—/);
  });
});

describe('checkout', () => {
  it('creates one customer for the band, records consent, and returns Stripe’s page', async () => {
    const res = await call('POST', `/api/bands/${LEGACY}/billing/checkout`, as('owner'), goodCheckout);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ url: 'https://checkout.stripe.com/c/pay/cs_test' });

    expect(stub.customers.create).toHaveBeenCalledWith(
      { email: 'owner@example.com', description: 'The Billers', metadata: { band_id: bandId, band_slug: 'the-billers' } },
      { idempotencyKey: `band-customer-${bandId}` },
    );
    const params = stub.checkout.sessions.create.mock.calls[0][0];
    expect(params).toMatchObject({
      mode: 'subscription',
      customer: 'cus_new',
      client_reference_id: bandId,
      line_items: [{ price: 'price_st_m', quantity: 1 }],
      subscription_data: { description: 'The Billers', metadata: { band_id: bandId, band_slug: 'the-billers' } },
      allow_promotion_codes: true,
      success_url: 'https://localhost:5173/the-billers/billing?checkout=done',
    });
    expect(params).not.toHaveProperty('payment_method_types');
    expect(params).not.toHaveProperty('automatic_tax');

    const [consent] = await testDb.select().from(schema.billingConsent);
    expect(consent).toMatchObject({ bandId, userId: people.owner.userId, tierId: 2, tierName: 'Standard', priceCents: 1499, interval: 'month' });
    expect(consent.consentText).toContain(renewalConsentText(2, 'month', 1499));
    expect(consent.consentText).toContain('18 or older');
  });

  it('builds return links from CANONICAL_HOST, not the request', async () => {
    process.env.CANONICAL_HOST = 'practiceportal.app';
    try {
      await call('POST', `/api/bands/${LEGACY}/billing/checkout`, { ...as('owner'), origin: 'https://evil.example' }, goodCheckout);
      expect(stub.checkout.sessions.create.mock.calls[0][0].cancel_url)
        .toBe('https://practiceportal.app/the-billers/billing?checkout=canceled');
    } finally {
      delete process.env.CANONICAL_HOST;
    }
  });

  it('turns on Stripe Tax only with STRIPE_TAX=on', async () => {
    process.env.STRIPE_TAX = 'on';
    try {
      await call('POST', `/api/bands/${LEGACY}/billing/checkout`, as('owner'), goodCheckout);
      expect(stub.checkout.sessions.create.mock.calls[0][0]).toMatchObject({
        automatic_tax: { enabled: true }, customer_update: { address: 'auto' },
      });
    } finally {
      delete process.env.STRIPE_TAX;
    }
  });

  it('won’t let the client pick a price, an amount or Free', async () => {
    const bad = [
      { ...goodCheckout, priceId: 'price_rogue' },
      { ...goodCheckout, amountCents: 1 },
      { ...goodCheckout, tierId: 0 },
      { ...goodCheckout, tierId: 9 },
      { ...goodCheckout, tierId: '2' },
      { ...goodCheckout, interval: 'week' },
      { ...goodCheckout, agreeRenewal: false },
      { tierId: 2, interval: 'month', agreeRenewal: true },
    ];
    for (const body of bad) {
      expect((await call('POST', `/api/bands/${LEGACY}/billing/checkout`, as('owner'), body)).status, JSON.stringify(body)).toBe(400);
    }
    expect(stub.checkout.sessions.create).not.toHaveBeenCalled();
    expect(await testDb.select().from(schema.billingConsent)).toHaveLength(0);
  });

  it('refuses a second checkout while a plan is live, checking Stripe first', async () => {
    await testDb.insert(schema.bandSubscription).values({ bandId, stripeCustomerId: 'cus_live' });
    // Our copy says nothing yet (a missed webhook); Stripe says active.
    subs = [{
      id: 'sub_1', status: 'active', created: 1, cancel_at_period_end: false, metadata: {}, discounts: [],
      items: { data: [{ quantity: 1, current_period_end: 2_000_000_000, price: { lookup_key: 'tier1_monthly', unit_amount: 899 } }] },
    } as unknown as Stripe.Subscription];
    const res = await call('POST', `/api/bands/${LEGACY}/billing/checkout`, as('owner'), goodCheckout);
    expect(res.status).toBe(409);
    expect(stub.checkout.sessions.create).not.toHaveBeenCalled();
    expect(stub.customers.create).not.toHaveBeenCalled();
  });

  it('reuses the band’s customer after a lapsed plan', async () => {
    await testDb.insert(schema.bandSubscription).values({ bandId, stripeCustomerId: 'cus_old', status: 'canceled' });
    expect((await call('POST', `/api/bands/${LEGACY}/billing/checkout`, as('owner'), goodCheckout)).status).toBe(200);
    expect(stub.customers.create).not.toHaveBeenCalled();
    expect(stub.checkout.sessions.create.mock.calls[0][0].customer).toBe('cus_old');
  });
});

describe('portal', () => {
  it('needs a customer first', async () => {
    expect((await call('POST', `/api/bands/${LEGACY}/billing/portal`, as('owner'))).status).toBe(409);
  });

  it('opens the band’s own customer, returning to its billing page', async () => {
    await testDb.insert(schema.bandSubscription).values({ bandId, stripeCustomerId: 'cus_mine', status: 'active' });
    const res = await call('POST', `/api/bands/${LEGACY}/billing/portal`, as('owner'));
    expect(res.status).toBe(200);
    expect(stub.billingPortal.sessions.create).toHaveBeenCalledWith({
      customer: 'cus_mine', return_url: 'https://localhost:5173/the-billers/billing?portal=done',
    });
    const audits = await testDb.select().from(schema.auditLog).where(eq(schema.auditLog.action, 'billing.portal'));
    expect(audits.length).toBeGreaterThan(0);
  });
});
