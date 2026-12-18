/**
 * Choosing the songs that stay playable (locked songs, Phase 3), pure: what
 * fits, the default picks, what the band will be allowed, and when the picks
 * may change.
 */
import { describe, expect, it } from 'vitest';
import type { Allowance, BandFacts } from './allowance';
import { defaultPicks, fits, picksChangeableAt, targetAllowance } from './picks';

const H = 3600;
const hours = (n: number): Allowance => ({ hours: n, songs: null, bytes: null, source: 'paid' });
const FREE: Allowance = { hours: null, songs: 5, bytes: 250 * 1024 * 1024, source: 'free' };
const song = (id: string, minutes: number) => ({ id, seconds: minutes * 60 });

describe('fits', () => {
  it('counts hours on the Paid plan and songs on Free', () => {
    expect(fits(hours(1), [song('a', 30), song('b', 30)])).toBe(true);
    expect(fits(hours(1), [song('a', 30), song('b', 31)])).toBe(false);
    expect(fits(FREE, ['a', 'b', 'c', 'd', 'e'].map((id) => song(id, 60)))).toBe(true);
    expect(fits(FREE, ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => song(id, 1)))).toBe(false);
  });
});

describe('defaultPicks', () => {
  it('takes the most recently edited songs that fit, skipping any that would not', () => {
    const newestFirst = [song('new', 40), song('long', 30), song('short', 15), song('old', 10)];
    // 40 fits; 40 + 30 doesn't; 40 + 15 does; 55 + 10 doesn't.
    expect(defaultPicks(hours(1), newestFirst)).toEqual(['new', 'short']);
  });

  it('on Free, the 5 most recently edited', () => {
    const newestFirst = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((id) => song(id, 4));
    expect(defaultPicks(FREE, newestFirst)).toEqual(['a', 'b', 'c', 'd', 'e']);
  });
});

describe('targetAllowance', () => {
  const sub = (over: Partial<NonNullable<BandFacts['sub']>>) => ({
    bandId: 'b', stripeCustomerId: 'c', stripeSubscriptionId: 's', tierId: 4, status: 'active', currentPeriodEnd: null,
    cancelAtPeriodEnd: false, discountEndsAt: null, amountCents: null, interval: 'month', billedHours: 4, planHours: 2,
    hoursCap: null, hoursWarnedLimit: null, updatedAt: new Date(0), ...over,
  });
  const facts = (s: ReturnType<typeof sub>): BandFacts => ({
    now: new Date(), ent: { state: 'paid', tierId: 4 }, sub: s, paid: [], compEndedAt: null, holdings: { seconds: 4 * H, songs: 40, bytes: 0 },
  });

  it('a renewing usage plan is held to its limit from the next renewal', () => {
    expect(targetAllowance(facts(sub({ planHours: 2 }))).hours).toBe(2);
    expect(targetAllowance(facts(sub({ planHours: 2, hoursCap: 5 }))).hours).toBe(5);
  });

  it('one that is ending drops to Free', () => {
    expect(targetAllowance(facts(sub({ cancelAtPeriodEnd: true })))).toMatchObject({ songs: 5, source: 'free' });
  });

  it('one that is ending hands over to a comp that outlasts it', () => {
    const end = new Date(Date.now() + 10 * 86_400_000);
    const withComp = (endsAt: Date): BandFacts => ({
      ...facts(sub({ cancelAtPeriodEnd: true, currentPeriodEnd: end, planHours: 6 })),
      ent: { state: 'paid', tierId: 4, comp: { tierId: 4, hours: 3, endsAt } },
    });
    expect(targetAllowance(withComp(new Date(end.getTime() + 60 * 86_400_000)))).toMatchObject({ hours: 3, source: 'comp' });
    expect(targetAllowance(withComp(new Date(end.getTime() - 86_400_000)))).toMatchObject({ songs: 5, source: 'free' });
  });
});

describe('picksChangeableAt', () => {
  const now = new Date(Date.UTC(2027, 5, 1));
  const days = (n: number) => new Date(now.getTime() + n * 86_400_000);

  it('any time before the lock', () => {
    expect(picksChangeableAt({ lockAt: days(5), picksChangedAt: days(-1) }, now)).toBeNull();
  });

  it('after the lock, 30 days after the last change', () => {
    expect(picksChangeableAt({ lockAt: days(-10), picksChangedAt: null }, now)).toBeNull();
    expect(picksChangeableAt({ lockAt: days(-10), picksChangedAt: days(-5) }, now)).toEqual(days(25));
    expect(picksChangeableAt({ lockAt: days(-40), picksChangedAt: days(-31) }, now)).toBeNull();
  });
});
