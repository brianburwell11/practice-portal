/**
 * Promotion codes in links (`/:band/billing?code=GIGSEASON`). Stripe holds
 * every deal: Coupons (the discount) and Promotion Codes (what people type),
 * made in the Dashboard, never by this server. Here we only look a code up,
 * so the billing page can state the deal and the full price after it before
 * the Owner agrees, and Checkout can start with it applied.
 *
 * An unknown, expired or malformed code, or one looked up too often from
 * one address, is simply no deal: the page never says which, so it can't be
 * used to test which codes exist.
 */
import type Stripe from 'stripe';
import { hit } from '../rateLimit';
import { stripe } from './stripe';
import { TIERS, type BillingInterval, type TierId } from './tiers';

export interface Deal {
  /** The Stripe Promotion Code's id, sent to Checkout as `discounts`. */
  promotionCodeId: string;
  code: string;
  percentOff: number | null;
  amountOffCents: number | null;
  duration: 'once' | 'repeating' | 'forever';
  /** For 'repeating'. */
  months: number | null;
  /** Products the coupon is limited to; null for every plan. */
  productIds: string[] | null;
}

const CODE = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * The live deal behind a code, or null. Counts against the `tokens` rate
 * limit (30 per 15 minutes per address), like every secret-in-a-URL route.
 */
export async function lookupDeal(code: string | null | undefined, ip: string): Promise<Deal | null> {
  if (!code || !CODE.test(code)) return null;
  if (!hit('tokens', 'promo', ip).allowed) return null;
  let promo: Stripe.PromotionCode | undefined;
  try {
    const res = await stripe().promotionCodes.list({ code, active: true, limit: 1, expand: ['data.promotion.coupon.applies_to'] });
    promo = res.data[0];
  } catch (err) {
    console.error('[billing] promotion code lookup failed:', err);
    return null;
  }
  const coupon = promo?.promotion?.coupon;
  if (!promo || !coupon || typeof coupon === 'string' || !coupon.valid) return null;
  if (promo.expires_at && promo.expires_at * 1000 < Date.now()) return null;
  return {
    promotionCodeId: promo.id,
    code: promo.code,
    percentOff: coupon.percent_off ?? null,
    amountOffCents: coupon.amount_off ?? null,
    duration: coupon.duration as Deal['duration'],
    months: coupon.duration_in_months ?? null,
    productIds: coupon.applies_to?.products ?? null,
  };
}

/** Whether a deal applies to a plan's Product. */
export function dealApplies(deal: Deal, productId: string): boolean {
  return !deal.productIds || deal.productIds.includes(productId);
}

/** What the plan costs per period with the deal. */
export function dealPrice(deal: Deal, amountCents: number): number {
  if (deal.percentOff) return Math.round(amountCents * (1 - deal.percentOff / 100));
  if (deal.amountOffCents) return Math.max(0, amountCents - deal.amountOffCents);
  return amountCents;
}

const usd = (cents: number) => `$${(cents / 100).toFixed(2)}`;

/** How long the deal lasts, in the plan's periods: "for 3 months", "for your first year", "for good". */
function dealSpan(deal: Deal, interval: BillingInterval): string {
  if (deal.duration === 'forever') return 'for as long as the plan continues';
  if (deal.duration === 'once') return interval === 'month' ? 'for the first month' : 'for the first year';
  const months = deal.months ?? 1;
  if (interval === 'year') return months <= 12 ? 'for the first year' : `for the first ${Math.ceil(months / 12)} years`;
  return months === 1 ? 'for the first month' : `for the first ${months} months`;
}

/**
 * The auto-renewal sentence with a deal: the deal price, how long it lasts,
 * and the full price after it, as clearly as the deal itself (California's
 * auto-renewal law and ROSCA treat the later price as a material term).
 */
export function dealConsentText(tierId: TierId, interval: BillingInterval, amountCents: number, deal: Deal): string {
  const every = interval === 'month' ? 'month' : 'year';
  const now = dealPrice(deal, amountCents);
  const after = deal.duration === 'forever'
    ? ''
    : `, then ${usd(amountCents)} a ${every}`;
  return `I agree that the ${TIERS[tierId].name} plan costs ${usd(now)} a ${every} ${dealSpan(deal, interval)}${after}, `
    + `plus any sales tax, and renews until I cancel. ${cancelTerms(interval)}`;
}

/**
 * What canceling does, in the consent sentence (Decision 3): a monthly plan
 * runs to the end of the month paid for; a yearly plan ends at the end of the
 * current month and the whole months left are refunded.
 */
export function cancelTerms(interval: BillingInterval): string {
  return interval === 'year'
    ? 'I can cancel any time on the Plan and billing page. The plan then ends at the end of the current month, '
      + 'and the whole months left in the year are refunded.'
    : 'I can cancel any time from Manage billing, and the plan stays on until the end of the month I paid for.';
}

/** The deal in a few words, for the page: "25% off for the first 3 months". */
export function dealSummary(deal: Deal, interval: BillingInterval): string {
  const off = deal.percentOff ? `${deal.percentOff}% off` : `${usd(deal.amountOffCents ?? 0)} off`;
  return `${off} ${dealSpan(deal, interval)}`;
}
