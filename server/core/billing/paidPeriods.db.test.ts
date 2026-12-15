// @vitest-environment node
/**
 * Recording what each paid renewal billed (locked songs, Phase 1) against
 * PGlite, with a stub Stripe: a start or renewal of the usage plan writes one
 * row, a replay writes none, and mid-period changes, prorations, other plans
 * and unknown customers write nothing. Also once through the real webhook.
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
const { recordPaidPeriod, paidPeriodsFor, resetLookupKeys } = await import('./paidPeriods');

const SECRET = 'whsec_test_paid';
const CUSTOMER = 'cus_paid';
const START = 1_800_000_000;
const END = START + 30 * 86_400;
let bandId = '';

const PRICES: Record<string, string> = { price_usage: 'band_hours_monthly', price_old: 'tier2_monthly' };
let invoices: Record<string, Stripe.Invoice> = {};
const retrieveInvoice = vi.fn(async (id: string) => {
  const inv = invoices[id];
  if (!inv) throw new Error(`No such invoice: ${id}`);
  return inv;
});
const retrievePrice = vi.fn(async (id: string) => ({ id, lookup_key: PRICES[id] ?? null }));

function invoice(id: string, over: {
  reason?: string; status?: string; price?: string; quantity?: number; proration?: boolean;
  customer?: string; lineType?: string;
} = {}): Stripe.Invoice {
  const inv = {
    id, object: 'invoice', customer: over.customer ?? CUSTOMER,
    status: over.status ?? 'paid', billing_reason: over.reason ?? 'subscription_cycle',
    lines: { data: [{
      quantity: over.quantity ?? 3,
      period: { start: START, end: END },
      pricing: { type: 'price_details', price_details: { price: over.price ?? 'price_usage', product: 'prod_1' } },
      parent: {
        type: over.lineType ?? 'subscription_item_details',
        subscription_item_details: { proration: over.proration ?? false, subscription: 'sub_1', subscription_item: 'si_1', invoice_item: null, proration_details: null },
      },
    }] },
  } as unknown as Stripe.Invoice;
  invoices[id] = inv;
  return inv;
}

const rows = () => testDb.select().from(schema.bandPaidPeriod);

beforeAll(async () => {
  await migrate(testDb, { migrationsFolder: './server/db/migrations' });
  const [owner] = await testDb.insert(schema.appUser).values({ email: 'paid@example.com' }).returning();
  const [b] = await testDb.insert(schema.band).values({ slug: 'paid-band', name: 'Paid', colors: {} as never, ownerUserId: owner.id }).returning();
  bandId = b.id;
  await testDb.insert(schema.bandSubscription).values({ bandId, stripeCustomerId: CUSTOMER });
  setStripeForTests({
    invoices: { retrieve: retrieveInvoice },
    prices: { retrieve: retrievePrice },
    subscriptions: { list: async () => ({ data: [] }), retrieve: async () => { throw new Error('none'); } },
  } as unknown as Stripe);
  process.env.BILLING = 'on';
  process.env.STRIPE_WEBHOOK_SECRET = SECRET;
});

afterAll(() => {
  setStripeForTests(undefined);
  delete process.env.BILLING;
  delete process.env.STRIPE_WEBHOOK_SECRET;
});

beforeEach(async () => {
  invoices = {};
  retrieveInvoice.mockClear();
  retrievePrice.mockClear();
  resetLookupKeys();
  resetRateLimits();
  await testDb.delete(schema.bandPaidPeriod);
  await testDb.delete(schema.stripeEvent);
});

describe('recordPaidPeriod', () => {
  it('records a renewal of the usage plan: its hours and service period', async () => {
    invoice('in_renew', { quantity: 4 });
    expect(await recordPaidPeriod('in_renew')).toBe('recorded');
    const [row] = await rows();
    expect(row).toMatchObject({ bandId, stripeInvoiceId: 'in_renew', hours: 4 });
    expect(row.periodStart.getTime()).toBe(START * 1000);
    expect(row.periodEnd.getTime()).toBe(END * 1000);
  });

  it('records the first invoice of a new subscription', async () => {
    invoice('in_first', { reason: 'subscription_create', quantity: 1 });
    expect(await recordPaidPeriod('in_first')).toBe('recorded');
  });

  it('writes one row however often it is replayed, and stops asking Stripe', async () => {
    invoice('in_twice');
    expect(await recordPaidPeriod('in_twice')).toBe('recorded');
    expect(await recordPaidPeriod('in_twice')).toBe('exists');
    expect(await rows()).toHaveLength(1);
    expect(retrieveInvoice).toHaveBeenCalledTimes(1);
  });

  it('skips a mid-period change: it has no period of its own', async () => {
    invoice('in_update', { reason: 'subscription_update' });
    expect(await recordPaidPeriod('in_update')).toBe('skipped');
    expect(await rows()).toHaveLength(0);
  });

  it('skips a proration line, an invoice item, an unpaid invoice and another plan', async () => {
    invoice('in_prorate', { proration: true });
    invoice('in_item', { lineType: 'invoice_item_details' });
    invoice('in_open', { status: 'open' });
    invoice('in_old', { price: 'price_old' });
    for (const id of ['in_prorate', 'in_item', 'in_open', 'in_old']) expect(await recordPaidPeriod(id)).toBe('skipped');
    expect(await rows()).toHaveLength(0);
  });

  it('skips anything that is not an invoice ID without calling Stripe', async () => {
    expect(await recordPaidPeriod('sub_1')).toBe('skipped');
    expect(retrieveInvoice).not.toHaveBeenCalled();
  });

  it('writes nothing for a customer with no band', async () => {
    invoice('in_stranger', { customer: 'cus_nobody' });
    expect(await recordPaidPeriod('in_stranger')).toBe('no-band');
    expect(await rows()).toHaveLength(0);
  });

  it('asks Stripe for a Price once per process', async () => {
    invoice('in_a');
    invoice('in_b');
    await recordPaidPeriod('in_a');
    await recordPaidPeriod('in_b');
    expect(retrievePrice).toHaveBeenCalledTimes(1);
  });

  it('lists a band’s periods newest first', async () => {
    invoice('in_1', { quantity: 2 });
    await recordPaidPeriod('in_1');
    invoices.in_2 = { ...invoice('in_2', { quantity: 5 }) };
    (invoices.in_2.lines.data[0] as { period: { start: number; end: number } }).period = { start: END, end: END + 30 * 86_400 };
    await recordPaidPeriod('in_2');
    expect((await paidPeriodsFor(bandId)).map((p) => p.hours)).toEqual([5, 2]);
  });
});

describe('through the webhook', () => {
  async function post(payload: string) {
    const match = matchRoute('POST', '/api/stripe/webhook');
    if (!match) throw new Error('route not registered');
    const header = Stripe.webhooks.generateTestHeaderString({ payload, secret: SECRET, timestamp: Math.floor(Date.now() / 1000) });
    return runRoute(match.route, {
      params: match.params, query: new URLSearchParams(), cookies: {}, origin: 'https://localhost',
      headers: { 'stripe-signature': header }, ip: '9.9.9.9',
    }, async () => ({ rawBody: Buffer.from(payload) }));
  }
  const paidEvent = (invoiceId: string, id: string) => JSON.stringify({
    id, object: 'event', type: 'invoice.paid', api_version: '2026-11-18.endive', created: START,
    data: { object: { id: invoiceId, object: 'invoice', customer: CUSTOMER } },
  });

  it('records the period on invoice.paid, once', async () => {
    invoice('in_hook', { quantity: 2 });
    expect((await post(paidEvent('in_hook', 'evt_paid_1'))).status).toBe(200);
    expect((await post(paidEvent('in_hook', 'evt_paid_2'))).status).toBe(200);
    const all = await rows();
    expect(all).toHaveLength(1);
    expect(all[0].hours).toBe(2);
  });

  it('fails the delivery when Stripe errors, so Stripe sends it again', async () => {
    const res = await post(paidEvent('in_missing', 'evt_paid_err'));
    expect(res.status).toBe(500);
    const [seen] = await testDb.select().from(schema.stripeEvent).where(eq(schema.stripeEvent.id, 'evt_paid_err'));
    expect(seen).toBeUndefined();
  });
});
