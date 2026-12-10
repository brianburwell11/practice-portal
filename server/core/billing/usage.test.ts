// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { billedHours, priceMatchesUsage, rateSentence, usagePriceCents, usageStripeTiers } from './usage';

/** What Stripe charges for a graduated Price at a quantity, the way Stripe adds it up. */
function stripeGraduated(quantity: number): number {
  let total = 0;
  let from = 0;
  for (const t of usageStripeTiers()) {
    const upTo = t.up_to === 'inf' ? Infinity : t.up_to;
    if (quantity <= from) break;
    const units = Math.min(quantity, upTo) - from;
    total += (t.flat_amount ?? 0) + units * (t.unit_amount ?? 0);
    from = upTo;
  }
  return total;
}

const stripePrice = () => ({
  billing_scheme: 'tiered' as const,
  tiers_mode: 'graduated' as const,
  recurring: { interval: 'month', interval_count: 1, usage_type: 'licensed' },
  tiers: usageStripeTiers().map((t) => ({
    up_to: t.up_to === 'inf' ? null : t.up_to, flat_amount: t.flat_amount ?? null, unit_amount: t.unit_amount ?? null,
    flat_amount_decimal: null, unit_amount_decimal: null,
  })),
});

describe('usage pricing', () => {
  it('bills whole hours, at least the 1 the base includes', () => {
    expect(billedHours(0)).toBe(1);
    expect(billedHours(50 * 60)).toBe(1);
    expect(billedHours(3600)).toBe(1);
    expect(billedHours(3601)).toBe(2);
    expect(billedHours(250 * 60)).toBe(5); // 50 five-minute songs
  });

  it('prices hours as the research page proposes', () => {
    expect(usagePriceCents(1)).toBe(599);
    expect(usagePriceCents(2)).toBe(898);
    expect(usagePriceCents(3)).toBe(1197);
    expect(usagePriceCents(4)).toBe(1496);
    expect(usagePriceCents(5)).toBe(1695);
    expect(usagePriceCents(6)).toBe(1894);
    expect(usagePriceCents(10)).toBe(2690);
  });

  it('matches what Stripe charges for the graduated Price at every quantity', () => {
    for (let h = 1; h <= 40; h++) expect(usagePriceCents(h), `${h} hours`).toBe(stripeGraduated(h));
  });

  it('accepts only a Price with exactly these tiers, monthly and licensed', () => {
    expect(priceMatchesUsage(stripePrice() as never)).toBe(true);
    const edited = stripePrice();
    edited.tiers[1].unit_amount = 349;
    expect(priceMatchesUsage(edited as never)).toBe(false);
    expect(priceMatchesUsage({ ...stripePrice(), tiers_mode: 'volume' } as never)).toBe(false);
    expect(priceMatchesUsage({ ...stripePrice(), recurring: { interval: 'year', interval_count: 1, usage_type: 'licensed' } } as never)).toBe(false);
    expect(priceMatchesUsage({ ...stripePrice(), recurring: { interval: 'month', interval_count: 1, usage_type: 'metered' } } as never)).toBe(false);
    expect(priceMatchesUsage({ ...stripePrice(), tiers: undefined } as never)).toBe(false);
  });

  it('states the rates in plain words, with no em dashes', () => {
    expect(rateSentence()).toBe('$5.99 a month for 1 hour of music, plus $2.99 a month for each additional hour up to 4 hours, and $1.99 for each hour past that');
    expect(rateSentence()).not.toMatch(/—/);
  });
});
