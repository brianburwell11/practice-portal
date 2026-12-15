/**
 * Copy a band's subscription from Stripe into `band_subscription`. The only
 * writer of that table.
 *
 * Stripe is the source of truth and the row is a cache: every sync fetches
 * the subscription fresh and overwrites the row, rather than applying an
 * event's fields. That makes duplicate and out-of-order events harmless, and
 * a signed-but-stale or replayed event can't set a state Stripe doesn't hold.
 */
import { eq } from 'drizzle-orm';
import type Stripe from 'stripe';
import { db } from '../../db/client';
import * as schema from '../../db/schema';
import { stripe } from './stripe';
import { parseLookupKey, USAGE_TIER, type BillingInterval, type TierId } from './tiers';
import { usagePriceCents } from './usage';

/** Statuses that mean the band has (or is about to have) a plan. Best first. */
const LIVE_STATUSES: Stripe.Subscription.Status[] = ['active', 'trialing', 'past_due', 'incomplete', 'unpaid', 'paused'];

export interface SubscriptionFields {
  stripeSubscriptionId: string | null;
  tierId: TierId;
  status: string;
  currentPeriodEnd: Date | null;
  cancelAtPeriodEnd: boolean;
  discountEndsAt: Date | null;
  amountCents: number | null;
  interval: BillingInterval | null;
  /** The usage plan's quantity: whole hours of music. Null on other plans. */
  billedHours: number | null;
}

/** What a band with a Stripe Customer but no subscription looks like. */
const NO_SUBSCRIPTION: SubscriptionFields = {
  stripeSubscriptionId: null,
  tierId: 0,
  status: 'none',
  currentPeriodEnd: null,
  cancelAtPeriodEnd: false,
  discountEndsAt: null,
  amountCents: null,
  interval: null,
  billedHours: null,
};

/**
 * The subscription that decides a band's plan: the best live one, or else the
 * most recently created (a canceled one, say). Null if there's none at all.
 */
export function pickSubscription(subs: Stripe.Subscription[]): Stripe.Subscription | null {
  for (const status of LIVE_STATUSES) {
    const live = subs.filter((s) => s.status === status).sort((a, b) => b.created - a.created);
    if (live.length) return live[0];
  }
  return [...subs].sort((a, b) => b.created - a.created)[0] ?? null;
}

const toDate = (seconds: number | null | undefined) => (seconds ? new Date(seconds * 1000) : null);

/** The coupon behind a discount, if it was expanded. */
function couponOf(d: string | Stripe.Discount): Stripe.Coupon | null {
  if (typeof d === 'string') return null;
  const c = d.source?.coupon;
  return c && typeof c !== 'string' ? c : null;
}

/**
 * The row's fields from a subscription, or null if its Price isn't one we
 * sell (no allowlisted `lookup_key`): logged, and the row left alone.
 */
export function fieldsFromSubscription(sub: Stripe.Subscription): SubscriptionFields | null {
  const item = sub.items.data[0];
  const parsed = parseLookupKey(item?.price.lookup_key);
  if (!item || !parsed) {
    console.error(`[billing] subscription ${sub.id} has no known price lookup_key; ignored`);
    return null;
  }
  const quantity = item.quantity ?? 1;
  const usage = parsed.tierId === USAGE_TIER;
  // The usage Price is graduated (no unit_amount): price it from our own rates,
  // which the catalog checks the Price against (`priceMatchesUsage`).
  let amount = usage ? usagePriceCents(quantity) : (item.price.unit_amount ?? 0) * quantity;
  let discountEndsAt: Date | null = null;
  for (const d of sub.discounts ?? []) {
    const coupon = couponOf(d);
    if (coupon?.percent_off) amount = Math.round(amount * (1 - coupon.percent_off / 100));
    else if (coupon?.amount_off) amount = Math.max(0, amount - coupon.amount_off);
    if (typeof d !== 'string' && d.end) {
      const end = toDate(d.end)!;
      if (!discountEndsAt || end < discountEndsAt) discountEndsAt = end;
    }
  }
  return {
    stripeSubscriptionId: sub.id,
    tierId: parsed.tierId,
    status: sub.status,
    // A plan set to end early (a yearly plan canceled mid-year ends at the
    // end of that month) ends at cancel_at, before the period does.
    currentPeriodEnd: sub.cancel_at && sub.cancel_at < item.current_period_end
      ? toDate(sub.cancel_at) : toDate(item.current_period_end),
    // In flexible billing mode the Portal's cancel sets cancel_at, not
    // cancel_at_period_end, so either one means the plan is ending.
    cancelAtPeriodEnd: sub.cancel_at_period_end || !!sub.cancel_at,
    discountEndsAt,
    amountCents: amount,
    interval: parsed.interval,
    billedHours: usage ? quantity : null,
  };
}

export type SyncResult = 'synced' | 'unknown-customer' | 'band-mismatch' | 'unknown-price';

/**
 * Fetch the customer's subscriptions from Stripe and overwrite the band's
 * row. The band is found by `stripe_customer_id`, never by metadata; if the
 * subscription's `metadata.band_id` names a different band, nothing is
 * written and it's logged as an alert.
 *
 * Runs with the band's row locked, so two syncs racing for one band can't
 * land an older fetch over a newer one.
 */
export async function syncSubscription(customerId: string): Promise<SyncResult> {
  const result = await syncInTransaction(customerId);
  if (result === 'synced') await refreshLocksAfterSync(customerId);
  return result;
}

/**
 * Locked songs (docs: locked-songs-plan): a plan bought, renewed, lowered or
 * ended changes what the band may play, so its locks follow at once rather
 * than at the next hourly sweep. Best effort: never fails the sync.
 */
async function refreshLocksAfterSync(customerId: string): Promise<void> {
  try {
    const [row] = await db().select({ bandId: schema.bandSubscription.bandId }).from(schema.bandSubscription)
      .where(eq(schema.bandSubscription.stripeCustomerId, customerId));
    if (!row) return;
    const { refreshLocksFor } = await import('./allowance');
    await refreshLocksFor(row.bandId);
  } catch (err) {
    console.error(`[billing] lock refresh after sync for ${customerId} failed:`, err);
  }
}

async function syncInTransaction(customerId: string): Promise<SyncResult> {
  return db().transaction(async (tx) => {
    const [row] = await tx.select({ bandId: schema.bandSubscription.bandId })
      .from(schema.bandSubscription)
      .where(eq(schema.bandSubscription.stripeCustomerId, customerId))
      .for('update');
    if (!row) {
      // Checkout writes the row before it sends anyone to Stripe, so this is
      // a customer made by hand in the dashboard, or another app's.
      console.warn(`[billing] sync: no band for customer ${customerId}`);
      return 'unknown-customer';
    }

    const subs = await stripe().subscriptions.list({
      customer: customerId,
      status: 'all',
      limit: 20,
      expand: ['data.discounts.source.coupon'],
    });
    const sub = pickSubscription(subs.data);

    const named = sub?.metadata?.band_id;
    if (named && named !== row.bandId) {
      console.error(`[billing] ALERT: subscription ${sub.id} names band ${named} but customer ${customerId} is band ${row.bandId}; nothing written`);
      return 'band-mismatch';
    }

    const fields = sub ? fieldsFromSubscription(sub) : NO_SUBSCRIPTION;
    if (!fields) return 'unknown-price';

    await tx.update(schema.bandSubscription)
      .set({ ...fields, updatedAt: new Date() })
      .where(eq(schema.bandSubscription.bandId, row.bandId));

    // Keep the band's name on Stripe's side current (it shows on invoices),
    // e.g. after a rename. The update fires one more event, whose sync finds
    // the names matching and stops. Best effort: never fails the sync.
    if (sub) {
      const [band] = await tx.select({ name: schema.band.name, slug: schema.band.slug }).from(schema.band)
        .where(eq(schema.band.id, row.bandId));
      if (band && sub.description !== band.name) {
        try {
          await stripe().subscriptions.update(sub.id, { description: band.name, metadata: { band_slug: band.slug } });
          await stripe().customers.update(customerId, { description: band.name, metadata: { band_slug: band.slug } });
        } catch (err) {
          console.error(`[billing] couldn't update the band name on ${sub.id}:`, err);
        }
      }
    }
    return 'synced';
  });
}
