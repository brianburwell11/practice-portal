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
const { clearCatalog, renewalConsentText, usageConsentText } = await import('./handlers');
const { usageStripeTiers } = await import('./usage');

const LEGACY = 'billband';
let bandId = '';
const people: Record<string, Actor> = {};

const price = (id: string, key: string, amount: number) => ({ id, lookup_key: key, unit_amount: amount, currency: 'usd', product: `prod_${key.slice(0, 5)}` });
/** The usage plan's Price as Stripe returns it, tiers expanded. `tiers` overrides them (a Price edited by hand). */
const usagePrice = (tiers = usageStripeTiers().map((t) => ({
  up_to: t.up_to === 'inf' ? null : t.up_to, flat_amount: t.flat_amount ?? null, unit_amount: t.unit_amount ?? null,
}))) => ({
  id: 'price_band_m', lookup_key: 'band_hours_monthly', unit_amount: null, currency: 'usd', product: 'prod_band',
  billing_scheme: 'tiered', tiers_mode: 'graduated', recurring: { interval: 'month', interval_count: 1, usage_type: 'licensed' }, tiers,
});
let catalogPrices: unknown[] = [];
let subs: Stripe.Subscription[] = [];
const stub = {
  prices: { list: vi.fn(async () => ({ data: catalogPrices })) },
  customers: { create: vi.fn(async () => ({ id: 'cus_new' })) },
  subscriptions: {
    list: vi.fn(async () => ({ data: subs })),
    retrieve: vi.fn(async (id: string) => subs.find((x) => x.id === id) ?? subs[0]),
  },
  subscriptionItems: { update: vi.fn(async () => ({})) },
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
const goodCheckout = { tierId: 4, interval: 'month', agreeRenewal: true, confirmAdult: true };

let songSeq = 0;
/** A song this many minutes long. */
async function song(minutes: number) {
  const id = `song${++songSeq}`;
  await testDb.insert(schema.song).values({
    bandId, slug: id, title: id, artist: 'X', config: { durationSeconds: minutes * 60 }, mediaPrefix: `${LEGACY}/songs/${id}`,
  });
}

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
  catalogPrices = [
    // Retired tiers are still in Stripe; only the usage plan is offered.
    price('price_st_m', 'tier2_monthly', 1499), price('price_st_y', 'tier2_annual', 14990),
    usagePrice(),
    price('price_rogue', 'tier2_weekly', 1),
  ];
  await testDb.delete(schema.song);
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
  it('a band with no row is on Free, offered the usage plan alone, monthly, with its consent text', async () => {
    const res = await call('GET', `/api/bands/${LEGACY}/billing`, as('owner'));
    const body = res.body as {
      tier: { name: string }; subscription: unknown; canManage: boolean; usage: { members: number; songs: number };
      plans: { name: string; prices: { interval: string; amountCents: number; consentText: string }[] }[];
      hours: { seconds: number; billed: number; priceCents: number; cap: null };
    };
    expect(body.tier.name).toBe('Free');
    expect(body.subscription).toBeNull();
    expect(body.canManage).toBe(false);
    expect(body.usage).toMatchObject({ members: 4, songs: 0 });
    expect(body.plans.map((p) => p.name)).toEqual(['Paid']);
    expect(body.plans[0].prices.map((p) => p.interval)).toEqual(['month']);
    const monthly = body.plans[0].prices[0];
    expect(monthly.amountCents).toBe(599);
    expect(monthly.consentText).toBe(usageConsentText('The Billers', 1));
    expect(monthly.consentText).toContain('I agree that the Paid plan for The Billers renews every month');
    expect(monthly.consentText).toContain('$5.99 a month for 1 hour of music');
    expect(monthly.consentText).not.toMatch(/—/);
    expect(body.hours).toMatchObject({ seconds: 0, billed: 1, priceCents: 599, cap: null });
  });

  it('prices the plan at the band’s whole hours of music, stems not counted', async () => {
    // 5 hours and a minute: billed as 6.
    for (let i = 0; i < 61; i++) await song(5);
    const body = (await call('GET', `/api/bands/${LEGACY}/billing`, as('owner'))).body as {
      plans: { prices: { amountCents: number; consentText: string }[] }[]; hours: { billed: number; priceCents: number };
    };
    expect(body.hours).toMatchObject({ billed: 6, priceCents: 599 + 3 * 299 + 2 * 199 });
    expect(body.plans[0].prices[0].amountCents).toBe(1894);
    expect(body.plans[0].prices[0].consentText).toContain('keeps 6 hours of music now, so the first charge is $18.94');
  });

  it('leaves out a usage Price whose tiers don’t match our rates', async () => {
    catalogPrices = [usagePrice([{ up_to: 1, flat_amount: 99, unit_amount: 0 }, { up_to: null, flat_amount: null, unit_amount: 1 }])];
    const body = (await call('GET', `/api/bands/${LEGACY}/billing`, as('owner'))).body as { plans: { prices: unknown[] }[] };
    expect(body.plans[0].prices).toEqual([]);
    expect((await call('POST', `/api/bands/${LEGACY}/billing/checkout`, as('owner'), goodCheckout)).status).toBe(503);
    expect(stub.checkout.sessions.create).not.toHaveBeenCalled();
  });
});

describe('hours cap', () => {
  const live = async () => {
    await testDb.insert(schema.bandSubscription).values({
      bandId, stripeCustomerId: 'cus_cap', stripeSubscriptionId: 'sub_cap', status: 'active', tierId: 4, billedHours: 1,
    });
  };

  it('is for a live usage plan only', async () => {
    expect((await call('POST', `/api/bands/${LEGACY}/billing/hours-cap`, as('owner'), { hours: 3 })).status).toBe(409);
    await testDb.insert(schema.bandSubscription).values({ bandId, stripeCustomerId: 'cus_old', status: 'active', tierId: 2 });
    expect((await call('POST', `/api/bands/${LEGACY}/billing/hours-cap`, as('owner'), { hours: 3 })).status).toBe(409);
  });

  it('sets and clears the cap, audited, for the Owner only', async () => {
    await live();
    expect((await call('POST', `/api/bands/${LEGACY}/billing/hours-cap`, as('manager'), { hours: 3 })).status).toBe(403);
    const set = await call('POST', `/api/bands/${LEGACY}/billing/hours-cap`, as('owner'), { hours: 3 });
    expect(set.status).toBe(200);
    expect((set.body as { hours: { cap: number } }).hours.cap).toBe(3);
    const cleared = await call('POST', `/api/bands/${LEGACY}/billing/hours-cap`, as('owner'), { hours: null });
    expect((cleared.body as { hours: { cap: null } }).hours.cap).toBeNull();
    const audits = await testDb.select().from(schema.auditLog).where(eq(schema.auditLog.action, 'billing.hours_cap'));
    expect(audits.at(-1)?.diff).toEqual({ from: 3, to: null });
  });

  it('refuses anything but a whole number of hours or null', async () => {
    await live();
    for (const hours of [0, -1, 1.5, '3', 5000]) {
      expect((await call('POST', `/api/bands/${LEGACY}/billing/hours-cap`, as('owner'), { hours })).status, String(hours)).toBe(400);
    }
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
      line_items: [{ price: 'price_band_m', quantity: 1 }],
      subscription_data: { description: 'The Billers', metadata: { band_id: bandId, band_slug: 'the-billers' } },
      allow_promotion_codes: true,
      success_url: 'https://localhost:5173/the-billers/billing?checkout=done',
    });
    expect(params).not.toHaveProperty('payment_method_types');
    expect(params).not.toHaveProperty('automatic_tax');

    const [consent] = await testDb.select().from(schema.billingConsent);
    expect(consent).toMatchObject({ bandId, userId: people.owner.userId, tierId: 4, tierName: 'Paid', priceCents: 599, interval: 'month' });
    expect(consent.consentText).toContain(usageConsentText('The Billers', 1));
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

  it('starts the subscription at the band’s whole hours, and records that price', async () => {
    await song(150); // 2.5 hours: billed as 3
    expect((await call('POST', `/api/bands/${LEGACY}/billing/checkout`, as('owner'), goodCheckout)).status).toBe(200);
    expect(stub.checkout.sessions.create.mock.calls[0][0].line_items).toEqual([{ price: 'price_band_m', quantity: 3 }]);
    const [consent] = await testDb.select().from(schema.billingConsent);
    expect(consent.priceCents).toBe(1197);
    expect(consent.consentText).toContain(usageConsentText('The Billers', 3));
  });

  it('won’t sell a retired tier, or the usage plan yearly', async () => {
    expect(renewalConsentText(2, 'month', 1499)).toContain('Standard');
    for (const body of [{ ...goodCheckout, tierId: 2 }, { ...goodCheckout, interval: 'year' }]) {
      expect((await call('POST', `/api/bands/${LEGACY}/billing/checkout`, as('owner'), body)).status, JSON.stringify(body)).toBe(400);
    }
    expect(stub.checkout.sessions.create).not.toHaveBeenCalled();
  });

  it('won’t let the client pick a price, an amount or Free', async () => {
    const bad = [
      { ...goodCheckout, priceId: 'price_rogue' },
      { ...goodCheckout, amountCents: 1 },
      { ...goodCheckout, tierId: 0 },
      { ...goodCheckout, tierId: 9 },
      { ...goodCheckout, tierId: '4' },
      { ...goodCheckout, interval: 'week' },
      { ...goodCheckout, agreeRenewal: false },
      { tierId: 4, interval: 'month', agreeRenewal: true },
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
