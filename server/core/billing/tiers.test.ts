// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { keyProblem } from './stripe';
import { betterTier, compTierIds, intervalsFor, isPaidTierId, lookupKey, paidTierIds, parseLookupKey, TIERS, USAGE_TIER } from './tiers';

describe('tiers', () => {
  it('round-trips every paid tier and interval through its lookup_key', () => {
    for (const id of [1, 2, 3] as const) {
      for (const interval of ['month', 'year'] as const) {
        expect(parseLookupKey(lookupKey(id, interval))).toEqual({ tierId: id, interval });
      }
    }
    expect(lookupKey(2, 'year')).toBe('tier2_annual');
  });

  it('refuses keys that are not on the allowlist', () => {
    for (const key of ['tier0_monthly', 'tier9_monthly', 'tier2_weekly', 'Standard', '', null, undefined, 'tier2_monthly ']) {
      expect(parseLookupKey(key)).toBeNull();
    }
  });

  it('Free is not for sale', () => {
    expect(isPaidTierId(0)).toBe(false);
    expect(isPaidTierId(2)).toBe(true);
    expect(isPaidTierId('2')).toBe(false);
  });

  it('compares by rank', () => {
    expect(betterTier(1, 3)).toBe(3);
    expect(betterTier(2, 0)).toBe(2);
  });

  it('ranks are unique, and storage grows with rank on the sized tiers', () => {
    const all = Object.values(TIERS);
    expect(new Set(all.map((t) => t.rank)).size).toBe(all.length);
    const sized = Object.entries(TIERS).filter(([id]) => Number(id) !== USAGE_TIER).map(([, t]) => t).sort((a, b) => a.rank - b.rank);
    for (let i = 1; i < sized.length; i++) expect(sized[i].storageBytes).toBeGreaterThan(sized[i - 1].storageBytes);
  });

  it('sells only the usage plan, monthly, under its own key; comps are the sized tiers', () => {
    expect(paidTierIds()).toEqual([USAGE_TIER]);
    expect(intervalsFor(USAGE_TIER)).toEqual(['month']);
    expect(lookupKey(USAGE_TIER, 'month')).toBe('band_hours_monthly');
    expect(parseLookupKey('band_hours_monthly')).toEqual({ tierId: USAGE_TIER, interval: 'month' });
    expect(compTierIds()).toEqual([1, 2, 3]);
    // Retired tiers' keys still parse, so an old subscription keeps its limits.
    expect(parseLookupKey('tier3_annual')).toEqual({ tierId: 3, interval: 'year' });
  });
});

describe('Stripe key guard', () => {
  it('accepts a restricted test key anywhere and a live one only on Fly', () => {
    expect(keyProblem('rk_test_abc', false)).toBeNull();
    expect(keyProblem('rk_live_abc', true)).toBeNull();
    expect(keyProblem('rk_live_abc', false)).toMatch(/only allowed on Fly/);
  });

  it('refuses a full secret key, even a test one, and anything else', () => {
    expect(keyProblem('sk_test_abc', false)).toMatch(/restricted key/);
    expect(keyProblem('sk_live_abc', true)).toMatch(/restricted key/);
    expect(keyProblem('pk_test_abc', false)).toMatch(/not a Stripe restricted key/);
    expect(keyProblem(undefined, true)).toMatch(/not set/);
  });
});
