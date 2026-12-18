// @vitest-environment node
/**
 * Discounts and comps (Phase 4b), through the real router against PGlite
 * with Stripe and email stubbed: promotion links, the consent sentence with
 * a deal, comps (site admins only, always ending, the better of comp and
 * subscription), their reminders, and the email before a deal's first
 * full-price renewal.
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
const { clearCatalog } = await import('./handlers');
const { resetRateLimits } = await import('../rateLimit');
const { entitlementFor } = await import('./entitlements');
const { sendCompReminders, sendDealEndingEmail, addMonths } = await import('./comps');
const { dealConsentText } = await import('./promotions');

const DAY = 24 * 60 * 60 * 1000;
const price = (id: string, key: string, amount: number, product: string) => ({ id, lookup_key: key, unit_amount: amount, currency: 'usd', product });
const promo = (code: string, coupon: Partial<Stripe.Coupon>) => ({
  id: `promo_${code}`, code, expires_at: null,
  promotion: { type: 'coupon', coupon: { valid: true, percent_off: null, amount_off: null, duration: 'repeating', duration_in_months: 3, ...coupon } },
});
let promos: Record<string, ReturnType<typeof promo>> = {};
const stub = {
  prices: { list: vi.fn(async () => ({ data: [
    // Retired tiers are still in Stripe; only the usage plan is offered.
    price('price_st_m', 'tier2_monthly', 1499, 'prod_standard'), price('price_p_m', 'tier3_monthly', 2699, 'prod_pro'),
    {
      id: 'price_band_m', lookup_key: 'band_hours_monthly', unit_amount: null, currency: 'usd', product: 'prod_band',
      billing_scheme: 'tiered', tiers_mode: 'graduated', recurring: { interval: 'month', interval_count: 1, usage_type: 'licensed' },
      tiers: [{ up_to: 1, flat_amount: 599, unit_amount: 0 }, { up_to: 4, flat_amount: null, unit_amount: 299 }, { up_to: null, flat_amount: null, unit_amount: 199 }],
    },
  ] })) },
  promotionCodes: { list: vi.fn(async ({ code, expand }: { code: string; expand?: string[] }) => {
    // Like Stripe: a coupon's product limits come back only when expanded.
    const p = promos[code];
    if (!p) return { data: [] };
    if (expand?.includes('data.promotion.coupon.applies_to')) return { data: [p] };
    const coupon = { ...(p.promotion.coupon as Record<string, unknown>) };
    delete coupon.applies_to;
    return { data: [{ ...p, promotion: { ...p.promotion, coupon } }] };
  }) },
  customers: { create: vi.fn(async () => ({ id: `cus_new_${++seq}` })), update: vi.fn(async () => ({})) },
  subscriptions: {
    list: vi.fn<(p?: unknown) => Promise<{ data: unknown[] }>>(async () => ({ data: [] })),
    update: vi.fn(async (id: string) => ({ id })),
  },
  checkout: { sessions: { create: vi.fn<(p: Stripe.Checkout.SessionCreateParams) => Promise<{ url: string }>>(async () => ({ url: 'https://checkout.stripe.com/x' })) } },
};

/** A Paid-plan subscription as Stripe returns it, for the sync after a comp. */
const usageSub = (id: string, customer: string, extra: Partial<Stripe.Subscription> = {}) => {
  const end = Math.floor(Date.now() / 1000) + 20 * 24 * 3600;
  return {
    id, customer, status: 'active', created: 1, cancel_at_period_end: false, cancel_at: null, discounts: [], metadata: {},
    items: { data: [{ quantity: 2, current_period_start: end - 30 * 24 * 3600, current_period_end: end,
      price: { id: 'price_band_m', lookup_key: 'band_hours_monthly', unit_amount: null, recurring: { interval: 'month' } } }] },
    ...extra,
  };
};

const people: Record<string, Actor> = {};
let seq = 0;

async function newBand() {
  const legacyId = `d${++seq}`;
  const [b] = await testDb.insert(schema.band).values({
    slug: legacyId, legacyId, name: `Band ${legacyId}`, colors: {} as never, ownerUserId: people.owner.userId,
  }).returning();
  return b;
}

async function call(method: string, path: string, actor: Actor | undefined, body?: unknown, ip = '5.5.5.5') {
  const [pathname, search = ''] = path.split('?');
  const m = matchRoute(method, pathname)!;
  return runRoute(m.route, {
    params: m.params, query: new URLSearchParams(search), cookies: {}, origin: 'https://localhost:5173', actor, ip,
  } as RouteTarget, async () => ({ body }));
}

const checkout = { tierId: 4, interval: 'month', agreeRenewal: true, confirmAdult: true };

beforeAll(async () => {
  await migrate(testDb, { migrationsFolder: './server/db/migrations' });
  for (const name of ['owner', 'admin', 'member']) {
    const [u] = await testDb.insert(schema.appUser).values({ email: `${name}@example.com` }).returning();
    people[name] = { kind: 'user', userId: u.id, email: u.email, sessionHash: 'h' };
  }
  process.env.BILLING = 'on';
  process.env.ADMIN_EMAILS = 'admin@example.com';
  setStripeForTests(stub as unknown as Stripe);
});

afterAll(() => {
  setStripeForTests(undefined);
  delete process.env.BILLING;
  delete process.env.ADMIN_EMAILS;
});

beforeEach(() => {
  clearCatalog();
  resetRateLimits();
  sent.length = 0;
  promos = {};
  stub.checkout.sessions.create.mockClear();
  stub.promotionCodes.list.mockClear();
});

describe('promotion links', () => {
  it('a live code shows the deal and the full price after it, and checkout starts with it applied', async () => {
    promos.GIGSEASON = promo('GIGSEASON', { percent_off: 25 });
    const b = await newBand();
    const res = await call('GET', `/api/bands/${b.legacyId}/billing?code=GIGSEASON`, people.owner);
    const body = res.body as { deal: { month: string }; plans: { name: string; prices: { interval: string; dealAmountCents: number | null; consentText: string }[] }[] };
    expect(body.deal.month).toBe('25% off for the first 3 months');
    const monthly = body.plans.find((p) => p.name === 'Paid')!.prices.find((p) => p.interval === 'month')!;
    // Priced at the hours suggested: what the band keeps (1) and one spare.
    expect(monthly.dealAmountCents).toBe(674);
    expect(monthly.consentText).toContain('$8.98 a month for 2 hours of music');
    expect(monthly.consentText).toContain('with 25% off for the first 3 months');
    expect(monthly.consentText).toContain('so the first charge is $6.74');

    const go = await call('POST', `/api/bands/${b.legacyId}/billing/checkout`, people.owner, { ...checkout, promotionCode: 'GIGSEASON' });
    expect(go.status).toBe(200);
    const params = stub.checkout.sessions.create.mock.calls[0][0];
    expect(params.discounts).toEqual([{ promotion_code: 'promo_GIGSEASON' }]);
    expect(params).not.toHaveProperty('allow_promotion_codes');
    const [consent] = await testDb.select().from(schema.billingConsent).where(eq(schema.billingConsent.bandId, b.id));
    expect(consent.consentText).toContain('with 25% off for the first 3 months');
  });

  it('an unknown or malformed code is just no deal: normal checkout, nothing said about why', async () => {
    const b = await newBand();
    for (const code of ['NOPE', '<script>', 'x'.repeat(65)]) {
      const res = await call('GET', `/api/bands/${b.legacyId}/billing?code=${encodeURIComponent(code)}`, people.owner);
      expect((res.body as { deal: unknown }).deal).toBeNull();
    }
    await call('POST', `/api/bands/${b.legacyId}/billing/checkout`, people.owner, { ...checkout, promotionCode: 'NOPE' });
    const params = stub.checkout.sessions.create.mock.calls[0][0];
    expect(params.allow_promotion_codes).toBe(true);
    expect(params).not.toHaveProperty('discounts');
  });

  it('a deal limited to other plans doesn’t apply to this one', async () => {
    // Stripe only returns `applies_to` when it's expanded: the lookup must ask for it.
    promos.PROONLY = promo('PROONLY', { percent_off: 50, applies_to: { products: ['prod_pro'] } });
    const b = await newBand();
    const res = await call('GET', `/api/bands/${b.legacyId}/billing?code=PROONLY`, people.owner);
    const plans = (res.body as { plans: { name: string; prices: { interval: string; dealAmountCents: number | null }[] }[] }).plans;
    expect(plans.find((p) => p.name === 'Paid')!.prices[0].dealAmountCents).toBeNull();
    promos.BANDONLY = promo('BANDONLY', { percent_off: 50, applies_to: { products: ['prod_band'] } });
    const res2 = await call('GET', `/api/bands/${b.legacyId}/billing?code=BANDONLY`, people.owner);
    const plans2 = (res2.body as { plans: { name: string; prices: { dealAmountCents: number | null }[] }[] }).plans;
    expect(plans2.find((p) => p.name === 'Paid')!.prices[0].dealAmountCents).toBe(449);
  });

  it('lookups are rate limited per address, so codes can’t be guessed through us', async () => {
    promos.REAL = promo('REAL', { percent_off: 10 });
    const b = await newBand();
    for (let i = 0; i < 30; i++) await call('GET', `/api/bands/${b.legacyId}/billing?code=GUESS${i}`, people.owner, undefined, '7.7.7.7');
    const res = await call('GET', `/api/bands/${b.legacyId}/billing?code=REAL`, people.owner, undefined, '7.7.7.7');
    expect((res.body as { deal: unknown }).deal).toBeNull();
    expect(stub.promotionCodes.list).toHaveBeenCalledTimes(30);
  });

  it('the client can’t send an amount, a coupon or a discount', async () => {
    const b = await newBand();
    for (const extra of [{ couponId: 'co_1' }, { discounts: [{ coupon: 'co_1' }] }, { amountCents: 1 }, { promotionCode: 'x'.repeat(65) }]) {
      expect((await call('POST', `/api/bands/${b.legacyId}/billing/checkout`, people.owner, { ...checkout, ...extra })).status).toBe(400);
    }
    expect(stub.checkout.sessions.create).not.toHaveBeenCalled();
  });

  it('the consent sentence covers once, repeating, yearly and forever deals', () => {
    const base = { promotionCodeId: 'p', code: 'C', amountOffCents: null, productIds: null };
    expect(dealConsentText(2, 'month', 1499, { ...base, percentOff: 100, duration: 'once', months: null }))
      .toContain('costs $0.00 a month for the first month, then $14.99 a month');
    expect(dealConsentText(2, 'year', 14990, { ...base, percentOff: 20, duration: 'repeating', months: 12 }))
      .toContain('costs $119.92 a year for the first year, then $149.90 a year');
    const forever = dealConsentText(2, 'month', 1499, { ...base, percentOff: 30, duration: 'forever', months: null });
    expect(forever).toContain('for as long as the plan continues');
    expect(forever).not.toContain('then');
    expect(forever).not.toMatch(/—/);
  });
});

describe('comps', () => {
  it('only a site admin can grant, extend or end one', async () => {
    const b = await newBand();
    const grant = { bandId: b.id, hours: 3, months: 6, reason: 'tester' };
    expect((await call('POST', '/api/admin/comps', undefined, grant)).status).toBe(401);
    expect((await call('POST', '/api/admin/comps', people.owner, grant)).status).toBe(403);
    expect((await call('GET', '/api/admin/billing', people.member)).status).toBe(403);
    expect(await testDb.select().from(schema.bandComp).where(eq(schema.bandComp.bandId, b.id))).toHaveLength(0);
  });

  it('every comp ends and has hours: no open-ended grant, none past 12 months, no tiers', async () => {
    const b = await newBand();
    for (const body of [
      { bandId: b.id, hours: 3, reason: 'x' },
      { bandId: b.id, hours: 3, months: 13, reason: 'x' },
      { bandId: b.id, hours: 3, months: 0, reason: 'x' },
      { bandId: b.id, hours: 0, months: 3, reason: 'x' },
      { bandId: b.id, hours: 101, months: 3, reason: 'x' },
      { bandId: b.id, months: 3, reason: 'x' },
      { bandId: b.id, tierId: 2, months: 3, reason: 'x' },
      { bandId: b.id, hours: 3, months: 3, reason: '' },
    ]) {
      expect((await call('POST', '/api/admin/comps', people.admin, body)).status, JSON.stringify(body)).toBe(400);
    }
  });

  it('a comped band gets the comp’s limits, and its own once the comp ends; the grant is audited', async () => {
    const b = await newBand();
    const res = await call('POST', '/api/admin/comps', people.admin, { bandId: b.id, hours: 3, months: 2, reason: 'partner' });
    expect(res.status).toBe(200);
    const band = { id: b.id, ownerUserId: b.ownerUserId };
    expect(await entitlementFor(band)).toMatchObject({ state: 'comp', tierId: 4, comp: { hours: 3 } });
    expect(await entitlementFor(band, addMonths(new Date(), 3).getTime())).toMatchObject({ state: 'free', tierId: 0 });
    const audits = await testDb.select().from(schema.auditLog).where(eq(schema.auditLog.action, 'billing.comp.grant'));
    expect(audits.some((a) => a.bandId === b.id && a.actorKind === 'support')).toBe(true);
    // A second comp while one runs: extend that one instead.
    expect((await call('POST', '/api/admin/comps', people.admin, { bandId: b.id, hours: 2, months: 1, reason: 'x' })).status).toBe(409);
  });

  it('comping a band paying for the Paid plan sets its subscription to end; an ending one is left alone', async () => {
    const b = await newBand();
    const customer = `cus_d${seq}`;
    await testDb.insert(schema.bandSubscription).values({
      bandId: b.id, stripeCustomerId: customer, stripeSubscriptionId: `sub_d${seq}`, status: 'active', tierId: 4, planHours: 2,
    });
    stub.subscriptions.update.mockClear();
    stub.subscriptions.list.mockImplementationOnce(async () => ({ data: [usageSub(`sub_d${seq}`, customer, { cancel_at_period_end: true })] }));
    const res = await call('POST', '/api/admin/comps', people.admin, { bandId: b.id, hours: 5, months: 2, reason: 'x' });
    expect(res.status).toBe(200);
    expect(stub.subscriptions.update).toHaveBeenCalledWith(`sub_d${seq}`, { cancel_at_period_end: true });
    const [row] = await testDb.select().from(schema.bandSubscription).where(eq(schema.bandSubscription.bandId, b.id));
    expect(row.cancelAtPeriodEnd).toBe(true);
    // The comp gives more hours than the plan, so it wins at once.
    expect(await entitlementFor({ id: b.id, ownerUserId: b.ownerUserId })).toMatchObject({ state: 'comp', tierId: 4, comp: { hours: 5 } });
    const audits = await testDb.select().from(schema.auditLog).where(eq(schema.auditLog.action, 'billing.comp.grant'));
    expect(audits.find((a) => a.bandId === b.id)?.diff).toMatchObject({ endedSubscription: `sub_d${seq}` });

    // Already set to end: comped without touching Stripe. Fewer hours than it paid for: the plan wins until it ends.
    const ending = await newBand();
    await testDb.insert(schema.bandSubscription).values({
      bandId: ending.id, stripeCustomerId: `cus_e${seq}`, stripeSubscriptionId: `sub_e${seq}`, status: 'active', tierId: 4, planHours: 6, cancelAtPeriodEnd: true,
    });
    stub.subscriptions.update.mockClear();
    expect((await call('POST', '/api/admin/comps', people.admin, { bandId: ending.id, hours: 3, months: 2, reason: 'x' })).status).toBe(200);
    expect(stub.subscriptions.update).not.toHaveBeenCalled();
    expect(await entitlementFor({ id: ending.id, ownerUserId: ending.ownerUserId })).toMatchObject({ state: 'paid', comp: { hours: 3 } });

    // An older paid tier: comped, Stripe untouched.
    const old = await newBand();
    await testDb.insert(schema.bandSubscription).values({ bandId: old.id, stripeCustomerId: `cus_o${seq}`, status: 'active', tierId: 3 });
    expect((await call('POST', '/api/admin/comps', people.admin, { bandId: old.id, hours: 5, months: 2, reason: 'x' })).status).toBe(200);
    expect(stub.subscriptions.update).not.toHaveBeenCalled();
    expect(await entitlementFor({ id: old.id, ownerUserId: old.ownerUserId })).toMatchObject({ state: 'comp', tierId: 4 });
  });

  it('with billing off, a paying band can’t be comped until its subscription is canceled in Stripe', async () => {
    const b = await newBand();
    await testDb.insert(schema.bandSubscription).values({
      bandId: b.id, stripeCustomerId: `cus_f${seq}`, stripeSubscriptionId: `sub_f${seq}`, status: 'active', tierId: 4, planHours: 2,
    });
    process.env.BILLING = 'off';
    try {
      const res = await call('POST', '/api/admin/comps', people.admin, { bandId: b.id, hours: 5, months: 2, reason: 'x' });
      expect(res.status).toBe(409);
      expect((res.body as { error: string }).error).toMatch(/Cancel it in Stripe/);
    } finally {
      process.env.BILLING = 'on';
    }
    expect(await testDb.select().from(schema.bandComp).where(eq(schema.bandComp.bandId, b.id))).toHaveLength(0);
  });

  it('changing a comp’s hours is audited, and moves an older tier comp onto hours', async () => {
    const b = await newBand();
    const [comp] = await testDb.insert(schema.bandComp).values({
      bandId: b.id, tierId: 2, startsAt: new Date(Date.now() - DAY), endsAt: addMonths(new Date(), 2), reason: 'founding',
    }).returning();
    expect((await call('POST', `/api/admin/comps/${comp.id}/hours`, people.owner, { hours: 4 })).status).toBe(403);
    expect((await call('POST', `/api/admin/comps/${comp.id}/hours`, people.admin, { hours: 0 })).status).toBe(400);
    expect((await call('POST', `/api/admin/comps/${comp.id}/hours`, people.admin, { hours: 4 })).status).toBe(200);
    expect(await entitlementFor({ id: b.id, ownerUserId: b.ownerUserId })).toMatchObject({ state: 'comp', tierId: 4, comp: { hours: 4 } });
    const audits = await testDb.select().from(schema.auditLog).where(eq(schema.auditLog.action, 'billing.comp.hours'));
    expect(audits.some((a) => a.bandId === b.id)).toBe(true);
  });

  it('extending stays within 12 months of today; ending takes effect at once', async () => {
    const b = await newBand();
    const { body } = await call('POST', '/api/admin/comps', people.admin, { bandId: b.id, hours: 2, months: 10, reason: 'x' });
    const id = (body as { comp: { id: string } }).comp.id;
    expect((await call('POST', `/api/admin/comps/${id}/extend`, people.admin, { months: 3 })).status).toBe(400);
    expect((await call('POST', `/api/admin/comps/${id}/extend`, people.admin, { months: 2 })).status).toBe(200);
    expect((await call('POST', `/api/admin/comps/${id}/end`, people.admin)).status).toBe(200);
    expect(await entitlementFor({ id: b.id, ownerUserId: b.ownerUserId })).toMatchObject({ state: 'free' });
  });

  it('a comped band doesn’t take the Owner’s Free Band Portal slot', async () => {
    const owner = (await testDb.insert(schema.appUser).values({ email: `slot${++seq}@example.com` }).returning())[0];
    const mk = async () => (await testDb.insert(schema.band).values({
      slug: `s${++seq}`, legacyId: `s${seq}`, name: 'S', colors: {} as never, ownerUserId: owner.id,
    }).returning())[0];
    const comped = await mk();
    const other = await mk();
    await testDb.update(schema.appUser).set({ freeBandId: comped.id }).where(eq(schema.appUser.id, owner.id));
    await call('POST', '/api/admin/comps', people.admin, { bandId: comped.id, hours: 2, months: 1, reason: 'x' });
    expect(await entitlementFor({ id: other.id, ownerUserId: owner.id })).toMatchObject({ state: 'free' });
  });

  it('reminds the Owner 14 and 3 days before the end, once each', async () => {
    const b = await newBand();
    const now = Date.now();
    await testDb.insert(schema.bandComp).values({
      bandId: b.id, tierId: 2, startsAt: new Date(now - 30 * DAY), endsAt: new Date(now + 13 * DAY), reason: 'founding',
    });
    const mine = () => sent.filter((e) => e.subject.startsWith(`Band ${b.legacyId}`));
    await sendCompReminders(now);
    await sendCompReminders(now + 60 * 60 * 1000);
    expect(mine()).toHaveLength(1);
    expect(mine()[0].text).toMatch(/keeps everything/);
    await sendCompReminders(now + 11 * DAY);
    await sendCompReminders(now + 11 * DAY + 60 * 60 * 1000);
    expect(mine()).toHaveLength(2);
    for (const e of mine()) expect(e.text).not.toMatch(/—/);
  });
});

describe('what the comp reminder says happens next', () => {
  /** A comped band ending in 10 days, for an Owner of its own; returns the reminder's text. */
  async function reminder(setup: (band: typeof schema.band.$inferSelect, ownerId: string) => Promise<void>) {
    const [o] = await testDb.insert(schema.appUser).values({ email: `next${++seq}@example.com` }).returning();
    const [b] = await testDb.insert(schema.band).values({
      slug: `n${seq}`, legacyId: `n${seq}`, name: `Next ${seq}`, colors: {} as never, ownerUserId: o.id,
    }).returning();
    const now = Date.now();
    await testDb.insert(schema.bandComp).values({
      bandId: b.id, tierId: 2, startsAt: new Date(now - 30 * DAY), endsAt: new Date(now + 10 * DAY), reason: 'founding',
    });
    await setup(b, o.id);
    sent.length = 0;
    await sendCompReminders(now);
    const mine = sent.filter((e) => e.to === o.email);
    expect(mine).toHaveLength(1);
    expect(mine[0].text).not.toMatch(/—/);
    return mine[0].text;
  }

  it('within the Free limits with the Free slot open: moves to Free with room, no plan needed', async () => {
    const text = await reminder(async () => {});
    expect(text).toMatch(/moves to the Free plan as your Free Band Portal/);
    expect(text).toMatch(/can keep adding up to 5 songs, 6 members and 250 MB/);
    expect(text).not.toMatch(/needs a plan/);
  });

  it('over the Free limits: keeps everything, adding more needs a plan, and says what’s over', async () => {
    const text = await reminder(async (b) => {
      for (let i = 0; i < 7; i++) {
        await testDb.insert(schema.song).values({ bandId: b.id, slug: `x${i}`, title: 'x', artist: 'X', config: {}, mediaPrefix: `${b.legacyId}/songs/x${i}` });
      }
    });
    expect(text).toMatch(/It has 7 songs, and the Free plan holds 5, so adding more needs a plan/);
    expect(text).not.toMatch(/delete/i);
  });

  it('the Owner’s Free Band Portal is another band: adding more needs a plan, and names it', async () => {
    const text = await reminder(async (_b, ownerId) => {
      const [other] = await testDb.insert(schema.band).values({
        slug: `o${++seq}`, legacyId: `o${seq}`, name: 'The Regulars', colors: {} as never, ownerUserId: ownerId,
      }).returning();
      await testDb.update(schema.appUser).set({ freeBandId: other.id }).where(eq(schema.appUser.id, ownerId));
    });
    expect(text).toMatch(/adding more needs a plan, because your Free Band Portal is The Regulars/);
  });

  it('with a paid plan underneath: it carries on', async () => {
    const text = await reminder(async (b) => {
      await testDb.insert(schema.bandSubscription).values({ bandId: b.id, stripeCustomerId: `cus_under${seq}`, status: 'active', tierId: 1 });
    });
    expect(text).toMatch(/its paid Starter plan carries on, so nothing changes/);
  });
});

describe('the first full-price renewal after a deal', () => {
  it('on the usage plan, names the price for the hours the band keeps', async () => {
    const b = await newBand();
    const periodEnd = new Date(Date.UTC(2027, 3, 1));
    await testDb.insert(schema.bandSubscription).values({
      bandId: b.id, stripeCustomerId: 'cus_usage_deal', status: 'active', tierId: 4, interval: 'month', billedHours: 5,
      amountCents: 1271, currentPeriodEnd: periodEnd, discountEndsAt: periodEnd,
    });
    expect(await sendDealEndingEmail('cus_usage_deal')).toBe(true);
    expect(sent[0].text).toContain('its plan renews at $16.95 a month');
  });

  it('emails the Owner the full price before the renewal that ends the deal', async () => {
    const b = await newBand();
    const periodEnd = new Date(Date.UTC(2027, 3, 1));
    await testDb.insert(schema.bandSubscription).values({
      bandId: b.id, stripeCustomerId: 'cus_deal', status: 'active', tierId: 2, interval: 'month',
      amountCents: 1124, currentPeriodEnd: periodEnd, discountEndsAt: periodEnd,
    });
    expect(await sendDealEndingEmail('cus_deal')).toBe(true);
    expect(sent[0].to).toBe('owner@example.com');
    expect(sent[0].text).toContain('On April 1, 2027, its plan renews at $14.99 a month, plus any sales tax');
  });

  it('says nothing while the deal still has periods to run, or when the plan is ending anyway', async () => {
    const b = await newBand();
    const periodEnd = new Date(Date.UTC(2027, 3, 1));
    await testDb.insert(schema.bandSubscription).values({
      bandId: b.id, stripeCustomerId: 'cus_more', status: 'active', tierId: 2, interval: 'month',
      amountCents: 1124, currentPeriodEnd: periodEnd, discountEndsAt: new Date(periodEnd.getTime() + 40 * DAY),
    });
    expect(await sendDealEndingEmail('cus_more')).toBe(false);
    await testDb.update(schema.bandSubscription).set({ discountEndsAt: periodEnd, cancelAtPeriodEnd: true })
      .where(eq(schema.bandSubscription.stripeCustomerId, 'cus_more'));
    expect(await sendDealEndingEmail('cus_more')).toBe(false);
    expect(sent).toHaveLength(0);
  });
});
