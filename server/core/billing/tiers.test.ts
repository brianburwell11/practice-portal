// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { keyProblem } from './stripe';
import { betterTier, isPaidTierId, lookupKey, parseLookupKey, TIERS } from './tiers';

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

  it('ranks are unique and storage grows with rank', () => {
    const tiers = Object.values(TIERS).sort((a, b) => a.rank - b.rank);
    expect(new Set(tiers.map((t) => t.rank)).size).toBe(tiers.length);
    for (let i = 1; i < tiers.length; i++) expect(tiers[i].storageBytes).toBeGreaterThan(tiers[i - 1].storageBytes);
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
