// @vitest-environment node
/**
 * Refunds (Decision 3) and US-only checkout, through the real router against
 * PGlite with a small stateful fake of Stripe (subscriptions, invoices and
 * credit notes), so a redelivered event sees what the first one did:
 *   - month counting: month 1, mid-year, last month, and a month-end anchor
 *   - pro rata on what was paid (a discounted year, tax included)
 *   - a refund is made once, however often the event comes
 *   - a resumed plan doesn't keep its refund
 *   - monthly plans are never refunded
 *   - deleting a band refunds a yearly plan's months left
 *   - a billing address outside the US is refunded in full
 */
import { PGlite } from '@electric-sql/pglite';
import { citext } from '@electric-sql/pglite/contrib/citext';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import Stripe from 'stripe';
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
const { resetRateLimits } = await import('../rateLimit');
const { setStripeForTests } = await import('./stripe');
const { clearCatalog, renewalConsentText } = await import('./handlers');
const { addMonthsUtc, invoiceRefund, splitPeriod } = await import('./refunds');

const SECRET = 'whsec_test_refunds';
const DAY = 86_400;

// ------------------------------------------------------------------ fake Stripe

type Sub = {
  id: string; customer: string; status: string; created: number; description: string;
  cancel_at: number | null; cancel_at_period_end: boolean; canceled_at: number | null;
  metadata: Record<string, string>; discounts: unknown[];
  items: { data: { quantity: number; current_period_start: number; current_period_end: number;
    price: { lookup_key: string; unit_amount: number; recurring: { interval: string; interval_count: number } } }[] };
};
type Invoice = { id: string; subscription: string; status: string; amount_paid: number; post_payment_credit_notes_amount: number; billing_reason: string; created: number };
type CreditNote = { id: string; invoice: string; amount: number; refund_amount: number; total: number; status: string; metadata: Record<string, string>; key: string };

const subs = new Map<string, Sub>();
const invoices: Invoice[] = [];
const creditNotes: CreditNote[] = [];
const sessions = new Map<string, unknown>();
const clone = <T>(x: T): T => structuredClone(x);
const nowSec = () => Math.floor(Date.now() / 1000);

const stub = {
  prices: { list: vi.fn(async () => ({ data: [
    { id: 'price_m', lookup_key: 'tier2_monthly', unit_amount: 1499, currency: 'usd', product: 'prod_2' },
    { id: 'price_y', lookup_key: 'tier2_annual', unit_amount: 14990, currency: 'usd', product: 'prod_2' },
    {
      id: 'price_band_m', lookup_key: 'band_hours_monthly', unit_amount: null, currency: 'usd', product: 'prod_band',
      billing_scheme: 'tiered', tiers_mode: 'graduated', recurring: { interval: 'month', interval_count: 1, usage_type: 'licensed' },
      tiers: [{ up_to: 1, flat_amount: 599, unit_amount: 0 }, { up_to: 4, flat_amount: null, unit_amount: 299 }, { up_to: null, flat_amount: null, unit_amount: 199 }],
    },
  ] })) },
  customers: { update: vi.fn(async () => ({})) },
  subscriptions: {
    retrieve: vi.fn(async (id: string) => clone(subs.get(id)!)),
    list: vi.fn(async ({ customer }: { customer: string }) => ({ data: [...subs.values()].filter((s) => s.customer === customer).map(clone) })),
    update: vi.fn(async (id: string, p: { cancel_at?: number; metadata?: Record<string, string> }) => {
      const s = subs.get(id)!;
      if ('cancel_at' in p) s.cancel_at = p.cancel_at ?? null;
      if (p.metadata) Object.assign(s.metadata, p.metadata);
      return clone(s);
    }),
    cancel: vi.fn(async (id: string) => {
      const s = subs.get(id)!;
      s.status = 'canceled';
      s.canceled_at = nowSec();
      return clone(s);
    }),
  },
  invoices: { list: vi.fn(async ({ subscription, created }: { subscription: string; created?: { gte: number } }) => ({
    data: invoices.filter((i) => i.subscription === subscription && i.status === 'paid' && (!created || i.created >= created.gte)).map(clone),
  })) },
  creditNotes: {
    list: vi.fn(async ({ invoice }: { invoice: string }) => ({ data: creditNotes.filter((c) => c.invoice === invoice).map(clone) })),
    create: vi.fn(async (p: { invoice: string; amount: number; refund_amount: number; metadata: Record<string, string> }, opts: { idempotencyKey: string }) => {
      // Stripe answers a repeated idempotency key with the first result.
      const prior = creditNotes.find((c) => c.key === opts.idempotencyKey);
      if (prior) return prior;
      const cn = { id: `cn_${creditNotes.length + 1}`, ...p, total: p.amount, status: 'issued', key: opts.idempotencyKey };
      creditNotes.push(cn);
      invoices.find((i) => i.id === p.invoice)!.post_payment_credit_notes_amount += p.amount;
      return cn;
    }),
  },
  checkout: {
    sessions: {
      create: vi.fn<(p: Stripe.Checkout.SessionCreateParams) => Promise<{ url: string }>>(async () => ({ url: 'https://checkout.stripe.com/c/pay/x' })),
      retrieve: vi.fn(async (id: string) => clone(sessions.get(id))),
    },
  },
};

// ------------------------------------------------------------------ helpers

const people: Record<string, Actor> = {};
let seq = 0;

/**
 * A band with a live plan. A yearly one started `monthsAgo` months (and a
 * day) ago, so it's in month `monthsAgo + 1`; its year was paid `paid` cents.
 */
async function bandWithPlan(opts: { interval?: 'month' | 'year'; monthsAgo?: number; paid?: number } = {}) {
  const interval = opts.interval ?? 'year';
  const n = ++seq;
  const [b] = await testDb.insert(schema.band).values({
    slug: `rf${n}`, legacyId: `rf${n}`, name: `Band ${n}`, colors: {} as never, ownerUserId: people.owner.userId,
  }).returning();
  const customer = `cus_${n}`;
  const subId = `sub_${n}`;
  const start = new Date(addMonthsUtc(new Date(), -(opts.monthsAgo ?? 3)).getTime() - DAY * 1000);
  const end = interval === 'year' ? addMonthsUtc(start, 12) : addMonthsUtc(start, 1);
  const startSec = Math.floor(start.getTime() / 1000);
  subs.set(subId, {
    id: subId, customer, status: 'active', created: startSec, description: b.name,
    cancel_at: null, cancel_at_period_end: false, canceled_at: null, metadata: { band_id: b.id }, discounts: [],
    items: { data: [{
      quantity: 1, current_period_start: startSec, current_period_end: Math.floor(end.getTime() / 1000),
      price: interval === 'year'
        ? { lookup_key: 'tier2_annual', unit_amount: 14990, recurring: { interval: 'year', interval_count: 1 } }
        : { lookup_key: 'tier2_monthly', unit_amount: 1499, recurring: { interval: 'month', interval_count: 1 } },
    }] },
  });
  invoices.push({
    id: `in_${n}`, subscription: subId, status: 'paid', amount_paid: opts.paid ?? (interval === 'year' ? 14990 : 1499),
    post_payment_credit_notes_amount: 0, billing_reason: 'subscription_create', created: startSec,
  });
  await testDb.insert(schema.bandSubscription).values({
    bandId: b.id, stripeCustomerId: customer, stripeSubscriptionId: subId, status: 'active', tierId: 2,
    currentPeriodEnd: end, amountCents: interval === 'year' ? 14990 : 1499, interval,
  });
  return { band: b, customer, subId, invoiceId: `in_${n}`, start, end };
}

async function call(method: string, path: string, body?: unknown) {
  const m = matchRoute(method, path)!;
  return runRoute(m.route, {
    params: m.params, query: new URLSearchParams(), cookies: {}, origin: 'https://localhost:5173', actor: people.owner,
  } as RouteTarget, async () => ({ body }));
}

/** Deliver a signed webhook event. The same `id` twice is a redelivery. */
async function deliver(type: string, objectId: string, customer: string, id = `evt_${Math.random().toString(36).slice(2)}`) {
  const payload = JSON.stringify({
    id, object: 'event', type, api_version: '2026-11-18.endive', created: nowSec(),
    data: { object: { id: objectId, customer } },
  });
  const header = Stripe.webhooks.generateTestHeaderString({ payload, secret: SECRET, timestamp: nowSec() });
  const m = matchRoute('POST', '/api/stripe/webhook')!;
  return runRoute(m.route, {
    params: m.params, query: new URLSearchParams(), cookies: {}, origin: 'https://localhost', headers: { 'stripe-signature': header }, ip: '1.2.3.4',
  }, async () => ({ rawBody: Buffer.from(payload) }));
}

const row = async (bandId: string) =>
  (await testDb.select().from(schema.bandSubscription).where(eq(schema.bandSubscription.bandId, bandId)))[0];

beforeAll(async () => {
  await migrate(testDb, { migrationsFolder: './server/db/migrations' });
  const [u] = await testDb.insert(schema.appUser).values({ email: 'owner@example.com', displayName: 'Olive' }).returning();
  people.owner = { kind: 'user', userId: u.id, email: u.email, sessionHash: 'h' };
  process.env.BILLING = 'on';
  process.env.STRIPE_WEBHOOK_SECRET = SECRET;
  setStripeForTests(stub as unknown as Stripe);
});

afterAll(() => {
  setStripeForTests(undefined);
  delete process.env.BILLING;
  delete process.env.STRIPE_WEBHOOK_SECRET;
});

beforeEach(() => {
  resetRateLimits();
  clearCatalog();
  sent.length = 0;
  for (const group of Object.values(stub)) {
    for (const f of Object.values(group)) {
      if (typeof f === 'function') (f as ReturnType<typeof vi.fn>).mockClear();
      else for (const g of Object.values(f)) (g as ReturnType<typeof vi.fn>).mockClear();
    }
  }
});

// ------------------------------------------------------------------ month math

describe('month counting', () => {
  const start = new Date(Date.UTC(2027, 0, 15));
  const end = addMonthsUtc(start, 12);
  const at = (months: number, days = 1) => new Date(addMonthsUtc(start, months).getTime() + days * DAY * 1000);

  it('month 1 refunds 11 months and ends a month in', () => {
    expect(splitPeriod(start, end, at(0, 3))).toEqual({ months: 12, month: 1, monthsLeft: 11, endsAt: addMonthsUtc(start, 1) });
  });

  it('month 4 refunds 8 months (the example in Decision 3)', () => {
    const s = splitPeriod(start, end, at(3, 10));
    expect(s).toMatchObject({ month: 4, monthsLeft: 8 });
    expect(s.endsAt).toEqual(new Date(Date.UTC(2027, 4, 15)));
  });

  it('the first moment of a month counts that month as used', () => {
    expect(splitPeriod(start, end, addMonthsUtc(start, 6)).month).toBe(7);
  });

  it('the last month refunds nothing and ends with the year', () => {
    expect(splitPeriod(start, end, at(11, 5))).toEqual({ months: 12, month: 12, monthsLeft: 0, endsAt: end });
  });

  it('a plan started on the 31st ends on the last day of shorter months', () => {
    const jan31 = new Date(Date.UTC(2027, 0, 31, 12));
    expect(addMonthsUtc(jan31, 1)).toEqual(new Date(Date.UTC(2027, 1, 28, 12)));
    expect(splitPeriod(jan31, addMonthsUtc(jan31, 12), new Date(Date.UTC(2027, 1, 10))).endsAt)
      .toEqual(new Date(Date.UTC(2027, 1, 28, 12)));
  });

  it('refunds pro rata on what was paid: a discounted year with tax', () => {
    // $149.90 at 20% off is $119.92, plus 8% tax: $129.51 paid.
    const inv = { id: 'in', amountPaid: 12951, credited: 0, billingReason: 'subscription_cycle', created: 0 };
    expect(invoiceRefund(inv, splitPeriod(start, end, at(3, 1)), end)).toBe(Math.round(12951 * 8 / 12));
    // Never more than is left uncredited on the invoice.
    expect(invoiceRefund({ ...inv, credited: 12000 }, splitPeriod(start, end, at(0, 1)), end)).toBe(951);
  });
});

// ------------------------------------------------------------------ cancel

describe('canceling a yearly plan on the billing page', () => {
  it('previews, then ends the plan at the month’s end and refunds the whole months left', async () => {
    const p = await bandWithPlan({ monthsAgo: 3 });
    const preview = await call('POST', `/api/bands/${p.band.legacyId}/billing/cancel`, { confirm: false });
    expect(preview.status).toBe(200);
    expect(preview.body).toMatchObject({ monthsLeft: 8, refundCents: Math.round(14990 * 8 / 12) });
    expect(stub.subscriptions.update).not.toHaveBeenCalled();
    expect(stub.creditNotes.create).not.toHaveBeenCalled();

    const res = await call('POST', `/api/bands/${p.band.legacyId}/billing/cancel`, { confirm: true });
    expect(res.status).toBe(200);
    const endsAt = Math.floor(addMonthsUtc(p.start, 4).getTime() / 1000);
    expect(stub.subscriptions.update).toHaveBeenCalledWith(p.subId, {
      cancel_at: endsAt, proration_behavior: 'none',
      metadata: { refund_until: String(endsAt), refund_months: '8', refund_cents: '9993' },
    });
    expect(creditNotes).toContainEqual(expect.objectContaining({
      invoice: p.invoiceId, amount: 9993, refund_amount: 9993, key: `unused_months-${p.invoiceId}`,
      metadata: expect.objectContaining({ kind: 'unused_months', months_left: '8' }),
    }));
    // The page shows when it ends and what's coming back.
    const view = res.body as { subscription: { cancelAtPeriodEnd: boolean; currentPeriodEnd: string; refund: unknown } };
    expect(view.subscription.cancelAtPeriodEnd).toBe(true);
    expect(new Date(view.subscription.currentPeriodEnd).getTime()).toBe(endsAt * 1000);
    expect(view.subscription.refund).toEqual({ amountCents: 9993, months: 8 });
    expect((await row(p.band.id)).currentPeriodEnd!.getTime()).toBe(endsAt * 1000);
  });

  it('in month 1 refunds 11 months; in the last month refunds nothing', async () => {
    const first = await bandWithPlan({ monthsAgo: 0 });
    await call('POST', `/api/bands/${first.band.legacyId}/billing/cancel`, { confirm: true });
    expect(creditNotes.find((c) => c.invoice === first.invoiceId)?.amount).toBe(Math.round(14990 * 11 / 12));

    const last = await bandWithPlan({ monthsAgo: 11 });
    await call('POST', `/api/bands/${last.band.legacyId}/billing/cancel`, { confirm: true });
    expect(creditNotes.find((c) => c.invoice === last.invoiceId)).toBeUndefined();
    expect(subs.get(last.subId)!.cancel_at).toBe(Math.floor(last.end.getTime() / 1000));
  });

  it('a discounted year refunds a share of what was actually paid', async () => {
    const p = await bandWithPlan({ monthsAgo: 5, paid: 12951 });
    await call('POST', `/api/bands/${p.band.legacyId}/billing/cancel`, { confirm: true });
    expect(creditNotes.find((c) => c.invoice === p.invoiceId)?.amount).toBe(Math.round(12951 * 6 / 12));
  });

  it('canceling twice refunds once', async () => {
    const p = await bandWithPlan();
    await call('POST', `/api/bands/${p.band.legacyId}/billing/cancel`, { confirm: true });
    await testDb.update(schema.bandSubscription).set({ cancelAtPeriodEnd: false }).where(eq(schema.bandSubscription.bandId, p.band.id));
    await call('POST', `/api/bands/${p.band.legacyId}/billing/cancel`, { confirm: true });
    expect(creditNotes.filter((c) => c.invoice === p.invoiceId)).toHaveLength(1);
  });

  it('monthly plans are canceled in the Portal, not here', async () => {
    const p = await bandWithPlan({ interval: 'month' });
    expect((await call('POST', `/api/bands/${p.band.legacyId}/billing/cancel`, { confirm: true })).status).toBe(409);
    expect(stub.subscriptions.update).not.toHaveBeenCalledWith(p.subId, expect.objectContaining({ cancel_at: expect.anything() }));
  });

  it('the yearly consent sentence says how canceling works', () => {
    expect(renewalConsentText(2, 'year', 14990)).toContain('ends at the end of the current month, and the whole months left in the year are refunded');
    expect(renewalConsentText(2, 'month', 1499)).toContain('stays on until the end of the month I paid for');
    expect(renewalConsentText(2, 'year', 14990)).not.toMatch(/—/);
  });
});

// ------------------------------------------------------------------ webhook

describe('a cancel made in the Portal, through the webhook', () => {
  it('converts a yearly cancel at year end to the month’s end, refunding once however often the event comes', async () => {
    const p = await bandWithPlan({ monthsAgo: 2 });
    // Flexible billing mode: the Portal sets cancel_at to the period end.
    subs.get(p.subId)!.cancel_at = Math.floor(p.end.getTime() / 1000);
    const id = 'evt_portal_cancel';
    expect((await deliver('customer.subscription.updated', p.subId, p.customer, id)).status).toBe(200);
    expect(subs.get(p.subId)!.cancel_at).toBe(Math.floor(addMonthsUtc(p.start, 3).getTime() / 1000));
    expect(creditNotes.filter((c) => c.invoice === p.invoiceId).map((c) => c.amount)).toEqual([Math.round(14990 * 9 / 12)]);

    // The same event again, and the event our own update causes.
    await deliver('customer.subscription.updated', p.subId, p.customer, id);
    await deliver('customer.subscription.updated', p.subId, p.customer);
    await deliver('customer.subscription.updated', p.subId, p.customer);
    expect(creditNotes.filter((c) => c.invoice === p.invoiceId)).toHaveLength(1);
    expect((await row(p.band.id)).cancelAtPeriodEnd).toBe(true);
  });

  it('a redelivered event retries a refund that failed the first time, once', async () => {
    const p = await bandWithPlan();
    subs.get(p.subId)!.cancel_at = Math.floor(p.end.getTime() / 1000);
    stub.creditNotes.create.mockImplementationOnce(async () => { throw new Error('Stripe is down'); });
    await deliver('customer.subscription.updated', p.subId, p.customer, 'evt_flaky');
    expect(creditNotes.filter((c) => c.invoice === p.invoiceId)).toHaveLength(0);
    // The update recorded the refund; the next delivery issues it.
    expect(subs.get(p.subId)!.metadata.refund_months).toBe('8');
    await deliver('customer.subscription.updated', p.subId, p.customer);
    await deliver('customer.subscription.updated', p.subId, p.customer);
    expect(creditNotes.filter((c) => c.invoice === p.invoiceId)).toHaveLength(1);
  });

  it('a refunded plan that is resumed ends again on its refund date, with no second refund', async () => {
    const p = await bandWithPlan();
    await call('POST', `/api/bands/${p.band.legacyId}/billing/cancel`, { confirm: true });
    const until = subs.get(p.subId)!.cancel_at;
    // "Renew" in the Portal clears cancel_at.
    subs.get(p.subId)!.cancel_at = null;
    await deliver('customer.subscription.updated', p.subId, p.customer);
    expect(subs.get(p.subId)!.cancel_at).toBe(until);
    expect(creditNotes.filter((c) => c.invoice === p.invoiceId)).toHaveLength(1);
  });

  it('monthly plans are never refunded: a Portal cancel is left alone', async () => {
    const p = await bandWithPlan({ interval: 'month' });
    subs.get(p.subId)!.cancel_at = Math.floor(p.end.getTime() / 1000);
    await deliver('customer.subscription.updated', p.subId, p.customer);
    expect(subs.get(p.subId)!.cancel_at).toBe(Math.floor(p.end.getTime() / 1000));
    expect(stub.creditNotes.create).not.toHaveBeenCalled();
    expect((await row(p.band.id)).cancelAtPeriodEnd).toBe(true);
  });
});

// ------------------------------------------------------------------ delete

describe('deleting a band', () => {
  it('ends a yearly plan now and refunds the whole months left', async () => {
    const p = await bandWithPlan({ monthsAgo: 3 });
    expect((await call('DELETE', `/api/bands/${p.band.legacyId}`)).status).toBe(200);
    expect(stub.subscriptions.cancel).toHaveBeenCalledWith(p.subId, { prorate: false });
    expect(creditNotes.filter((c) => c.invoice === p.invoiceId).map((c) => c.amount)).toEqual([Math.round(14990 * 8 / 12)]);
    expect((await row(p.band.id)).status).toBe('canceled');
  });

  it('a yearly plan already canceled with a refund isn’t refunded again', async () => {
    const p = await bandWithPlan();
    await call('POST', `/api/bands/${p.band.legacyId}/billing/cancel`, { confirm: true });
    await call('DELETE', `/api/bands/${p.band.legacyId}`);
    expect(stub.subscriptions.cancel).toHaveBeenCalled();
    expect(creditNotes.filter((c) => c.invoice === p.invoiceId)).toHaveLength(1);
  });

  it('a monthly plan ends now with no refund', async () => {
    const p = await bandWithPlan({ interval: 'month' });
    expect((await call('DELETE', `/api/bands/${p.band.legacyId}`)).status).toBe(200);
    expect(stub.subscriptions.cancel).toHaveBeenCalledWith(p.subId, { prorate: false });
    expect(stub.creditNotes.create).not.toHaveBeenCalled();
  });

  it('a retried delete after a failed refund refunds once', async () => {
    const p = await bandWithPlan();
    stub.creditNotes.create.mockImplementationOnce(async () => { throw new Error('Stripe is down'); });
    expect((await call('DELETE', `/api/bands/${p.band.legacyId}`)).status).toBe(503);
    expect((await row(p.band.id)).status).toBe('active');
    expect((await call('DELETE', `/api/bands/${p.band.legacyId}`)).status).toBe(200);
    expect(creditNotes.filter((c) => c.invoice === p.invoiceId)).toHaveLength(1);
  });
});

// ------------------------------------------------------------------ US only

describe('US billing addresses only', () => {
  it('checkout always asks for the billing address and says plans are US only', async () => {
    const [b] = await testDb.insert(schema.band).values({
      slug: 'us-only', legacyId: 'usonly', name: 'US Only', colors: {} as never, ownerUserId: people.owner.userId,
    }).returning();
    await testDb.insert(schema.bandSubscription).values({ bandId: b.id, stripeCustomerId: 'cus_usonly' });
    const res = await call('POST', '/api/bands/usonly/billing/checkout', { tierId: 4, interval: 'month', agreeRenewal: true, confirmAdult: true });
    expect(res.status).toBe(200);
    expect(stub.checkout.sessions.create.mock.calls[0][0]).toMatchObject({
      billing_address_collection: 'required',
      custom_text: { submit: { message: expect.stringContaining('US billing address') } },
    });
  });

  it('a purchase with a billing address outside the US is canceled and refunded in full, once', async () => {
    const p = await bandWithPlan({ monthsAgo: 0 });
    sessions.set('cs_ca', {
      id: 'cs_ca', mode: 'subscription', customer: p.customer, subscription: p.subId,
      customer_details: { address: { country: 'CA' } },
    });
    await deliver('checkout.session.completed', 'cs_ca', p.customer, 'evt_ca');
    expect(subs.get(p.subId)!.status).toBe('canceled');
    expect(creditNotes.filter((c) => c.invoice === p.invoiceId).map((c) => [c.amount, c.metadata.kind])).toEqual([[14990, 'non_us_billing_address']]);
    expect(sent.map((e) => e.to)).toEqual(['owner@example.com']);
    expect(sent[0].text).toMatch(/US billing address/);
    expect(sent[0].text).not.toMatch(/—/);
    expect((await row(p.band.id)).status).toBe('canceled');

    await deliver('checkout.session.completed', 'cs_ca', p.customer, 'evt_ca');
    await deliver('checkout.session.async_payment_succeeded', 'cs_ca', p.customer);
    expect(creditNotes.filter((c) => c.invoice === p.invoiceId)).toHaveLength(1);
    expect(sent).toHaveLength(1);
  });

  it('a US billing address goes through untouched', async () => {
    const p = await bandWithPlan({ monthsAgo: 0 });
    sessions.set('cs_us', { id: 'cs_us', mode: 'subscription', customer: p.customer, subscription: p.subId, customer_details: { address: { country: 'US' } } });
    await deliver('checkout.session.completed', 'cs_us', p.customer);
    expect(subs.get(p.subId)!.status).toBe('active');
    expect(stub.subscriptions.cancel).not.toHaveBeenCalled();
    expect(stub.creditNotes.create).not.toHaveBeenCalled();
  });
});
