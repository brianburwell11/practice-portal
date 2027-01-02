/**
 * What each paid renewal billed (docs: locked-songs-plan, Phase 1). A band's
 * playable allowance is the hours its last renewal billed, not what the
 * billing page is set to: raising hours takes effect at once but isn't billed
 * until the renewal (no proration), so a band that raises, uploads and lowers
 * again before the renewal mustn't keep what it never paid for.
 *
 * Written on `invoice.paid`. Like the rest of the webhook, nothing in the
 * event is trusted but the invoice's ID: the invoice and its Price are
 * fetched from Stripe. Only invoices that start or renew a subscription
 * count; a mid-period change is billed at the renewal, so it has no invoice
 * of its own.
 */
import { desc, eq, inArray } from 'drizzle-orm';
import type Stripe from 'stripe';
import { db } from '../../db/client';
import * as schema from '../../db/schema';
import { stripe } from './stripe';
import { USAGE_LOOKUP_KEY } from './tiers';

/** Invoices that bill a whole period of the plan: the first one, and each renewal. */
const PERIOD_REASONS = new Set(['subscription_create', 'subscription_cycle']);

export interface PaidPeriod {
  periodStart: Date;
  periodEnd: Date;
  hours: number;
}

/** The subscription line of an invoice that bills the plan for a period: not a proration, not a one-off item. */
function planLine(line: Stripe.InvoiceLineItem): boolean {
  const details = line.parent?.subscription_item_details;
  return line.parent?.type === 'subscription_item_details' && !!details && !details.proration;
}

function priceIdOf(line: Stripe.InvoiceLineItem): string | null {
  const price = line.pricing?.price_details?.price;
  if (!price) return null;
  return typeof price === 'string' ? price : price.id;
}

/**
 * The period and hours a paid invoice billed, or null for any invoice that
 * isn't a paid start or renewal of the usage plan. `lookupKeyOf` gives a
 * Price's `lookup_key` (fetched from Stripe), so only the usage Price counts.
 */
export async function paidPeriodOf(
  invoice: Pick<Stripe.Invoice, 'status' | 'billing_reason' | 'lines'>,
  lookupKeyOf: (priceId: string) => Promise<string | null>,
): Promise<PaidPeriod | null> {
  if (invoice.status !== 'paid' || !PERIOD_REASONS.has(invoice.billing_reason ?? '')) return null;
  for (const line of invoice.lines?.data ?? []) {
    if (!planLine(line)) continue;
    const priceId = priceIdOf(line);
    if (!priceId || (await lookupKeyOf(priceId)) !== USAGE_LOOKUP_KEY) continue;
    const hours = line.quantity ?? 0;
    if (hours < 1 || !line.period) continue;
    return { periodStart: new Date(line.period.start * 1000), periodEnd: new Date(line.period.end * 1000), hours };
  }
  return null;
}

/** Price lookup keys don't change for a Price ID, so they're kept for the life of the process. */
const lookupKeys = new Map<string, string | null>();

async function lookupKeyFromStripe(priceId: string): Promise<string | null> {
  if (!lookupKeys.has(priceId)) lookupKeys.set(priceId, (await stripe().prices.retrieve(priceId)).lookup_key ?? null);
  return lookupKeys.get(priceId)!;
}

/** For tests: forget the cached lookup keys. */
export function resetLookupKeys(): void {
  lookupKeys.clear();
}

export type RecordResult = 'recorded' | 'exists' | 'skipped' | 'no-band';

/**
 * Record what a paid invoice billed, if it's a start or renewal of the usage
 * plan. Safe to repeat: one row per invoice. A Stripe error throws, so the
 * webhook delivery fails and Stripe sends it again.
 */
export async function recordPaidPeriod(invoiceId: string): Promise<RecordResult> {
  // Real invoice IDs start with `in_`; anything else isn't one.
  if (!invoiceId.startsWith('in_')) return 'skipped';
  const [existing] = await db().select({ id: schema.bandPaidPeriod.id }).from(schema.bandPaidPeriod)
    .where(eq(schema.bandPaidPeriod.stripeInvoiceId, invoiceId));
  if (existing) return 'exists';

  const invoice = await stripe().invoices.retrieve(invoiceId);
  const period = await paidPeriodOf(invoice, lookupKeyFromStripe);
  if (!period) return 'skipped';

  const customer = typeof invoice.customer === 'string' ? invoice.customer : invoice.customer?.id;
  if (!customer) return 'no-band';
  const [row] = await db().select({ bandId: schema.bandSubscription.bandId }).from(schema.bandSubscription)
    .where(eq(schema.bandSubscription.stripeCustomerId, customer));
  if (!row) return 'no-band';

  const inserted = await db().insert(schema.bandPaidPeriod)
    .values({ bandId: row.bandId, stripeInvoiceId: invoiceId, ...period })
    .onConflictDoNothing()
    .returning({ id: schema.bandPaidPeriod.id });
  return inserted.length ? 'recorded' : 'exists';
}

/** A band's paid periods, newest first. */
/** `paidPeriodsFor` for each of these bands, in one query. Every band is in the result. */
export async function paidPeriodsOf(bandIds: string[], limit = 12): Promise<Map<string, PaidPeriod[]>> {
  const out = new Map<string, PaidPeriod[]>(bandIds.map((id) => [id, []]));
  if (!bandIds.length) return out;
  const rows = await db().select({
    bandId: schema.bandPaidPeriod.bandId,
    periodStart: schema.bandPaidPeriod.periodStart,
    periodEnd: schema.bandPaidPeriod.periodEnd,
    hours: schema.bandPaidPeriod.hours,
  }).from(schema.bandPaidPeriod)
    .where(inArray(schema.bandPaidPeriod.bandId, bandIds))
    .orderBy(desc(schema.bandPaidPeriod.periodEnd));
  for (const { bandId, ...period } of rows) {
    const list = out.get(bandId)!;
    if (list.length < limit) list.push(period);
  }
  return out;
}

export async function paidPeriodsFor(bandId: string, limit = 12): Promise<PaidPeriod[]> {
  return db().select({
    periodStart: schema.bandPaidPeriod.periodStart,
    periodEnd: schema.bandPaidPeriod.periodEnd,
    hours: schema.bandPaidPeriod.hours,
  }).from(schema.bandPaidPeriod)
    .where(eq(schema.bandPaidPeriod.bandId, bandId))
    .orderBy(desc(schema.bandPaidPeriod.periodEnd))
    .limit(limit);
}
