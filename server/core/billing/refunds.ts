/**
 * Refunds (Decision 3 in the billing plan) and the US-only checkout backstop.
 *
 *   Monthly plans   never refunded. Canceling runs to the end of the month paid.
 *   Yearly plans    canceling ends the plan at the end of the current month of
 *                   the year (the month in progress counts as used), and the
 *                   whole months left are refunded at once, pro rata on what
 *                   was actually paid for that year (after discounts, tax
 *                   included). Canceling in month 4 of 12 refunds 8/12.
 *   Band deleted    a yearly plan ends now and is refunded the same way.
 *   Non-US checkout a purchase with a billing address outside the US is
 *                   canceled and refunded in full as soon as Stripe reports it.
 *
 * Stripe is the record, not our tables:
 *   - Each refund is a credit note on the invoice it refunds (so Stripe Tax
 *     reverses the tax, and the Owner sees it with their invoices), tagged
 *     `metadata.kind`. Before creating one we look for ours on that invoice,
 *     and the create call carries an idempotency key, so a redelivered event,
 *     a double click or a retried delete never refunds twice.
 *   - A yearly cancel writes `refund_until` / `refund_months` / `refund_cents`
 *     on the subscription in the same update that sets `cancel_at`. Any later
 *     change that would keep the plan past `refund_until` (resuming it in the
 *     Portal, say) is undone by the webhook: a refunded plan never runs on.
 */
import type Stripe from 'stripe';
import { stripe } from './stripe';
import { parseLookupKey } from './tiers';

/** `metadata.kind` on our credit notes. */
export const UNUSED_MONTHS = 'unused_months';
export const NON_US = 'non_us_billing_address';

const LIVE = new Set<string>(['active', 'trialing', 'past_due', 'unpaid', 'paused']);

// --------------------------------------------------------------- month math

/**
 * `n` calendar months after `start`, in UTC, keeping the day of the month and
 * clamping it to the month's last day (Jan 31 + 1 month = Feb 28), as
 * Stripe's own billing anchors do.
 */
export function addMonthsUtc(start: Date, n: number): Date {
  const y = start.getUTCFullYear();
  const m = start.getUTCMonth() + n;
  const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(
    y, m, Math.min(start.getUTCDate(), lastDay),
    start.getUTCHours(), start.getUTCMinutes(), start.getUTCSeconds(), start.getUTCMilliseconds(),
  ));
}

export interface YearSplit {
  /** Months the period covers (12 for a yearly plan). */
  months: number;
  /** The month in progress, 1-based: canceling in month 4 → 4. */
  month: number;
  /** Whole months after the one in progress: the ones refunded. */
  monthsLeft: number;
  /** When the plan ends: the end of the month in progress (or the period end). */
  endsAt: Date;
}

/**
 * Where `when` falls in a period: which month is in progress, when that month
 * ends, and how many whole months follow it.
 */
export function splitPeriod(periodStart: Date, periodEnd: Date, when: Date, months = 12): YearSplit {
  let k = 0;
  while (k + 1 < months && addMonthsUtc(periodStart, k + 1).getTime() <= when.getTime()) k++;
  const last = k + 1 >= months;
  return {
    months,
    month: k + 1,
    monthsLeft: months - (k + 1),
    endsAt: last ? periodEnd : addMonthsUtc(periodStart, k + 1),
  };
}

export interface PaidInvoice {
  id: string;
  amountPaid: number;
  /** Already credited after payment (credit notes), never refunded twice. */
  credited: number;
  billingReason: string | null;
  /** Seconds. */
  created: number;
}

/**
 * How much of one invoice comes back. The year's own charge (at sign-up or
 * renewal) returns `monthsLeft / months` of what was paid. A charge made part
 * way through the year (an upgrade) covered from then to the period end, so
 * it returns the share of that span after `endsAt`. Never more than is left
 * uncredited on the invoice.
 */
export function invoiceRefund(inv: PaidInvoice, split: YearSplit, periodEnd: Date): number {
  const left = Math.max(0, inv.amountPaid - inv.credited);
  if (split.monthsLeft <= 0 || left === 0) return 0;
  let share: number;
  if (inv.billingReason === 'subscription_create' || inv.billingReason === 'subscription_cycle') {
    share = (inv.amountPaid * split.monthsLeft) / split.months;
  } else {
    const from = inv.created * 1000;
    const span = periodEnd.getTime() - from;
    const unused = periodEnd.getTime() - Math.max(split.endsAt.getTime(), from);
    share = span > 0 ? inv.amountPaid * Math.min(1, Math.max(0, unused / span)) : 0;
  }
  return Math.min(left, Math.max(0, Math.round(share)));
}

// --------------------------------------------------------------- subscriptions

const toDate = (s: number) => new Date(s * 1000);
const seconds = (d: Date) => Math.floor(d.getTime() / 1000);

/** The yearly item's period, or null for anything that isn't one of our yearly plans. */
export function yearlyPeriod(sub: Stripe.Subscription): { start: Date; end: Date; months: number } | null {
  const item = sub.items?.data?.[0];
  if (!item || parseLookupKey(item.price?.lookup_key)?.interval !== 'year') return null;
  const count = item.price?.recurring?.interval_count ?? 1;
  return { start: toDate(item.current_period_start), end: toDate(item.current_period_end), months: 12 * count };
}

/** What a refund recorded on the subscription says: when the plan ends and how many months came back. */
function recorded(sub: Stripe.Subscription): { until: Date; months: number; cents: number } | null {
  const until = Number(sub.metadata?.refund_until);
  if (!until) return null;
  return { until: toDate(until), months: Number(sub.metadata?.refund_months) || 0, cents: Number(sub.metadata?.refund_cents) || 0 };
}

async function paidInvoices(sub: Stripe.Subscription, periodStart: Date): Promise<PaidInvoice[]> {
  // A day's slack: the year's invoice is made at (or just before) the period start.
  const res = await stripe().invoices.list({
    subscription: sub.id, status: 'paid', limit: 100, created: { gte: seconds(periodStart) - 86_400 },
  });
  return res.data.filter((i) => i.amount_paid > 0).map((i) => ({
    id: i.id!, amountPaid: i.amount_paid, credited: i.post_payment_credit_notes_amount ?? 0,
    billingReason: i.billing_reason ?? null, created: i.created,
  }));
}

/** Our credit note of this kind on an invoice, if one was already made. */
async function ourCreditNote(invoiceId: string, kind: string): Promise<Stripe.CreditNote | null> {
  const res = await stripe().creditNotes.list({ invoice: invoiceId, limit: 100 });
  return res.data.find((cn) => cn.metadata?.kind === kind && cn.status !== 'void') ?? null;
}

export interface RefundPlan {
  split: YearSplit;
  /** Per invoice, what comes back. Only invoices with something to refund. */
  lines: { invoice: PaidInvoice; cents: number }[];
  totalCents: number;
}

/** What canceling at `when` would refund, without changing anything. */
export async function planRefund(sub: Stripe.Subscription, when: Date): Promise<RefundPlan | null> {
  const period = yearlyPeriod(sub);
  if (!period) return null;
  const split = splitPeriod(period.start, period.end, when, period.months);
  return refundFor(sub, split, period);
}

async function refundFor(sub: Stripe.Subscription, split: YearSplit, period: { start: Date; end: Date }): Promise<RefundPlan> {
  if (split.monthsLeft <= 0) return { split, lines: [], totalCents: 0 };
  const lines = (await paidInvoices(sub, period.start))
    .map((invoice) => ({ invoice, cents: invoiceRefund(invoice, split, period.end) }))
    .filter((l) => l.cents > 0);
  return { split, lines, totalCents: lines.reduce((n, l) => n + l.cents, 0) };
}

/**
 * Issue the refund a plan describes: one credit note per invoice, each made
 * at most once (looked up first, and sent with an idempotency key). Returns
 * what has been refunded in total, counting refunds made earlier.
 */
async function issue(sub: Stripe.Subscription, plan: RefundPlan, kind: string, memo: string): Promise<number> {
  let total = 0;
  for (const { invoice, cents } of plan.lines) {
    const existing = await ourCreditNote(invoice.id, kind);
    if (existing) {
      total += existing.total;
      continue;
    }
    await stripe().creditNotes.create({
      invoice: invoice.id,
      amount: cents,
      refund_amount: cents,
      reason: 'order_change',
      memo,
      metadata: {
        kind, subscription: sub.id, months_left: String(plan.split.monthsLeft), ends_at: String(seconds(plan.split.endsAt)),
      },
    }, { idempotencyKey: `${kind}-${invoice.id}` });
    total += cents;
  }
  return total;
}

const unusedMemo = (n: number) => `Refund for ${n} unused ${n === 1 ? 'month' : 'months'} of a yearly plan.`;

export interface CancelOutcome {
  endsAt: Date;
  monthsLeft: number;
  refundCents: number;
}

/**
 * Cancel a yearly plan the way Decision 3 says: it ends at the end of the
 * month in progress, and the whole months after that come back now.
 *
 * Sets `cancel_at` with no proration (Stripe would otherwise turn the unused
 * time into account credit, not a refund) and records the refund on the
 * subscription in the same update, then issues the refund. If issuing fails
 * the update's own `customer.subscription.updated` event retries it.
 *
 * Calling it again changes nothing: a subscription that already records a
 * refund keeps that end date and that refund.
 */
export async function cancelYearly(subscriptionId: string, now = new Date()): Promise<CancelOutcome | null> {
  const sub = await stripe().subscriptions.retrieve(subscriptionId);
  if (!LIVE.has(sub.status) || !yearlyPeriod(sub)) return null;
  const done = recorded(sub);
  if (done) {
    await enforceRefundedEnd(sub, now);
    return { endsAt: done.until, monthsLeft: done.months, refundCents: done.cents };
  }
  const plan = (await planRefund(sub, now))!;
  const { split } = plan;
  await stripe().subscriptions.update(sub.id, {
    cancel_at: seconds(split.endsAt),
    proration_behavior: 'none',
    metadata: split.monthsLeft > 0 ? {
      refund_until: String(seconds(split.endsAt)),
      refund_months: String(split.monthsLeft),
      refund_cents: String(plan.totalCents),
    } : {},
  });
  let refunded = plan.totalCents;
  if (plan.lines.length) {
    try {
      refunded = await issue(sub, plan, UNUSED_MONTHS, unusedMemo(split.monthsLeft));
    } catch (err) {
      // The plan is set to end; the webhook for that update issues the refund.
      console.error(`[billing] refund for ${sub.id} failed; the webhook retries it:`, err);
    }
  }
  return { endsAt: split.endsAt, monthsLeft: split.monthsLeft, refundCents: refunded };
}

/** The refund a subscription records, re-issued if it hasn't been yet (idempotent). */
async function ensureRecordedRefund(sub: Stripe.Subscription): Promise<void> {
  const done = recorded(sub);
  const period = yearlyPeriod(sub);
  if (!done || !period || done.months <= 0) return;
  const split: YearSplit = { months: period.months, month: period.months - done.months, monthsLeft: done.months, endsAt: done.until };
  const plan = await refundFor(sub, split, period);
  await issue(sub, plan, UNUSED_MONTHS, unusedMemo(done.months));
}

/**
 * A refunded yearly plan must end when its refund says. If something moved
 * the end later or took it off (resuming in the Portal, a Dashboard edit),
 * put it back: keeping the plan would mean keeping months already refunded.
 */
async function enforceRefundedEnd(sub: Stripe.Subscription, now: Date): Promise<void> {
  const done = recorded(sub);
  if (!done || !LIVE.has(sub.status)) return;
  const until = seconds(done.until);
  if (sub.cancel_at && sub.cancel_at <= until) return;
  if (done.until.getTime() <= now.getTime()) {
    console.error(`[billing] ALERT: ${sub.id} was refunded to ${done.until.toISOString()} but is still live; cancel it by hand`);
    return;
  }
  console.warn(`[billing] ${sub.id} was resumed after its refund; ending it on ${done.until.toISOString()} again`);
  await stripe().subscriptions.update(sub.id, { cancel_at: until, proration_behavior: 'none' });
}

/**
 * From the webhook, for a subscription event: apply the yearly rules to
 * whatever changed on Stripe's side, wherever it was changed.
 *
 *   - a yearly plan canceled elsewhere (the Portal, the Dashboard) to end later
 *     than the current month is converted: ends at the month's end, refunded
 *   - a refunded plan that was resumed is ended again on its refund date
 *   - a recorded refund that didn't go through is issued
 *
 * Re-fetches the subscription; nothing in the event is trusted. Throws on a
 * Stripe error so the webhook answers 500 and Stripe retries.
 */
export async function applyYearlyRules(subscriptionId: string, customerId: string, now = new Date()): Promise<string> {
  const sub = await stripe().subscriptions.retrieve(subscriptionId);
  const owner = typeof sub.customer === 'string' ? sub.customer : sub.customer?.id;
  if (owner !== customerId) return 'customer-mismatch';
  const period = yearlyPeriod(sub);
  if (!period) return 'not-yearly';
  if (recorded(sub)) {
    await enforceRefundedEnd(sub, now);
    await ensureRecordedRefund(sub);
    return 'refund-checked';
  }
  if (LIVE.has(sub.status) && sub.cancel_at) {
    const split = splitPeriod(period.start, period.end, now, period.months);
    // Canceled to end after this month: make it this month, and refund the rest.
    if (split.monthsLeft > 0 && sub.cancel_at > seconds(split.endsAt) + 60) {
      await cancelYearly(sub.id, now);
      return 'converted';
    }
  }
  return 'unchanged';
}

/**
 * For a band being deleted: end the plan now, and refund a yearly plan's
 * whole months left (the month in progress counts as used). A monthly plan
 * isn't refunded. Safe to call again after a failure part way: a canceled
 * subscription isn't canceled twice, and a refund isn't made twice.
 */
export async function cancelNowWithRefund(subscriptionId: string, now = new Date()): Promise<CancelOutcome | null> {
  let sub = await stripe().subscriptions.retrieve(subscriptionId);
  if (sub.status !== 'canceled' && sub.status !== 'incomplete_expired') {
    sub = await stripe().subscriptions.cancel(sub.id, { prorate: false });
  }
  const period = yearlyPeriod(sub);
  if (!period) return null;
  const done = recorded(sub);
  if (done) {
    // Already canceled with a refund: that refund covers it.
    await ensureRecordedRefund(sub);
    return { endsAt: now, monthsLeft: done.months, refundCents: done.cents };
  }
  // The months after the one in progress when it was canceled.
  const when = sub.canceled_at ? toDate(sub.canceled_at) : now;
  const split = splitPeriod(period.start, period.end, when, period.months);
  const plan = await refundFor(sub, split, period);
  const refunded = plan.lines.length ? await issue(sub, plan, UNUSED_MONTHS, unusedMemo(split.monthsLeft)) : 0;
  return { endsAt: when, monthsLeft: split.monthsLeft, refundCents: refunded };
}

/** What a canceling yearly plan records about its refund, for the billing page. */
export async function recordedRefund(subscriptionId: string): Promise<{ until: Date; months: number; cents: number } | null> {
  return recorded(await stripe().subscriptions.retrieve(subscriptionId));
}

// --------------------------------------------------------------- US only

/** Sales are US-only at launch (Decision 2). */
export const ALLOWED_BILLING_COUNTRIES = new Set(['US']);

/**
 * The backstop for a purchase made with a billing address outside the US.
 * Checkout can't limit billing countries (only shipping ones), so a Radar
 * rule blocks most of them before the charge; this catches the rest: the
 * subscription is canceled at once and everything paid is refunded.
 *
 * Re-fetches the session. Returns what it did, for the log.
 */
export async function refuseNonUsCheckout(sessionId: string): Promise<{ result: 'allowed' | 'refused' | 'already-refused' | 'no-address'; country?: string }> {
  const session = await stripe().checkout.sessions.retrieve(sessionId);
  if (session.mode !== 'subscription') return { result: 'allowed' };
  const country = session.customer_details?.address?.country ?? null;
  if (!country) return { result: 'no-address' };
  if (ALLOWED_BILLING_COUNTRIES.has(country.toUpperCase())) return { result: 'allowed', country };
  const subId = typeof session.subscription === 'string' ? session.subscription : session.subscription?.id;
  // Only the first handling reports 'refused', so the Owner is emailed once.
  let changed = false;
  if (subId) {
    let sub = await stripe().subscriptions.retrieve(subId);
    if (sub.status !== 'canceled' && sub.status !== 'incomplete_expired') {
      sub = await stripe().subscriptions.cancel(sub.id, { prorate: false });
      changed = true;
    }
    const invoices = await stripe().invoices.list({ subscription: sub.id, status: 'paid', limit: 100 });
    for (const inv of invoices.data) {
      const cents = inv.amount_paid - (inv.post_payment_credit_notes_amount ?? 0);
      if (cents <= 0 || await ourCreditNote(inv.id!, NON_US)) continue;
      await stripe().creditNotes.create({
        invoice: inv.id!,
        amount: cents,
        refund_amount: cents,
        reason: 'order_change',
        memo: 'Refunded in full: plans are for US billing addresses only.',
        metadata: { kind: NON_US, subscription: sub.id, country },
      }, { idempotencyKey: `${NON_US}-${inv.id}` });
      changed = true;
    }
  }
  return { result: changed ? 'refused' : 'already-refused', country };
}
