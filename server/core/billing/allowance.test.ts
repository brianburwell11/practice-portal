/**
 * The locked-songs rule (docs: locked-songs-plan, Phase 2), pure: each row of
 * the grace table, and the ways around it that it has to close.
 */
import { describe, expect, it } from 'vitest';
import { allowanceAndDrop, decideLock, overBy, type BandFacts, type LockState } from './allowance';
import { addMonths } from './comps';
import type { PaidPeriod } from './paidPeriods';

const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.UTC(2027, 0, 1);
const d = (days: number, hours = 0) => new Date(T0 + days * DAY + hours * 3_600_000);
const H = 3600;

/** A paid month: 30 days from `startDay`. */
const period = (startDay: number, hours: number): PaidPeriod => ({ periodStart: d(startDay), periodEnd: d(startDay + 30), hours });

type Sub = NonNullable<BandFacts['sub']>;
const sub = (over: Partial<Sub>): Sub => ({
  bandId: 'b', stripeCustomerId: 'cus', stripeSubscriptionId: 'sub', tierId: 4, status: 'active',
  currentPeriodEnd: null, cancelAtPeriodEnd: false, discountEndsAt: null, amountCents: null, interval: 'month',
  billedHours: null, planHours: null, hoursCap: null, hoursWarnedLimit: null, updatedAt: new Date(0), ...over,
});

/** 48 songs, 4 hours, 2 GB: over Free on every count. */
const FOUR_HOURS = { seconds: 4 * H, songs: 48, bytes: 2 * 1024 ** 3 };
const NONE: LockState = { overSince: null, lockAt: null, graceUsedAt: null };

function schedule(facts: BandFacts, current: LockState = NONE, since: Date | null = null) {
  const { allowance, drop } = allowanceAndDrop(facts);
  const over = overBy(allowance, facts.holdings);
  return { allowance, over, ...decideLock({ now: facts.now, over: over.length > 0, drop, current, since }) };
}

describe('the grace table', () => {
  it('cancelled: full playback for a month after the paid period, then Free', () => {
    const s = schedule({
      now: d(30, 1), ent: { state: 'free', tierId: 0 }, sub: sub({ status: 'canceled', currentPeriodEnd: d(30) }),
      paid: [period(0, 4)], compEndedAt: null, holdings: FOUR_HOURS,
    });
    expect(s.allowance.source).toBe('free');
    expect(s.over).toEqual(['songs', 'storage']);
    expect(s.overSince).toEqual(d(30));
    expect(s.lockAt).toEqual(addMonths(d(30), 1));
    expect(s.graceUsedAt).toEqual(d(30));
  });

  it('a comp of the Paid plan allows its own hours; one without hours is unlimited', () => {
    const base = { now: d(10), sub: undefined, paid: [], compEndedAt: null, holdings: FOUR_HOURS };
    const withHours = schedule({ ...base, ent: { state: 'comp', tierId: 4, comp: { tierId: 4, endsAt: d(100), hours: 2 } } });
    expect(withHours.allowance).toMatchObject({ hours: 2, source: 'comp' });
    expect(withHours.over).toEqual(['hours']);
    expect(withHours.lockAt).toEqual(addMonths(d(10), 1));
    const unlimited = schedule({ ...base, ent: { state: 'comp', tierId: 4, comp: { tierId: 4, endsAt: d(100), hours: null } } });
    expect(unlimited.over).toEqual([]);
  });

  it('renewal failed: a month from the renewal that failed, with the 14-day grace inside it', () => {
    // Stripe has moved the period on to the unpaid one; the last paid period ends at day 30.
    const s = schedule({
      now: d(45), ent: { state: 'unpaid', tierId: 0 }, sub: sub({ status: 'unpaid', currentPeriodEnd: d(60) }),
      paid: [period(0, 4)], compEndedAt: null, holdings: FOUR_HOURS,
    });
    expect(s.lockAt).toEqual(addMonths(d(30), 1));
  });

  it('lowered hours below the music kept: plays everything until the end of the first period billed lower', () => {
    const s = schedule({
      now: d(30, 1), ent: { state: 'paid', tierId: 4 }, sub: sub({ planHours: 2 }),
      paid: [period(30, 2), period(0, 4)], compEndedAt: null, holdings: FOUR_HOURS,
    });
    expect(s.allowance.hours).toBe(2);
    expect(s.over).toEqual(['hours']);
    expect(s.overSince).toEqual(d(30));
    expect(s.lockAt).toEqual(d(60));
  });

  it('comp ended: a month after it ended, then Free', () => {
    const s = schedule({
      now: d(10, 1), ent: { state: 'free', tierId: 0 }, sub: undefined, paid: [], compEndedAt: d(10), holdings: FOUR_HOURS,
    });
    expect(s.lockAt).toEqual(addMonths(d(10), 1));
  });

  it('a band that never had a plan and is over Free gets a month from when it is noticed', () => {
    const s = schedule({ now: d(5), ent: { state: 'free', tierId: 0 }, sub: undefined, paid: [], compEndedAt: null, holdings: FOUR_HOURS });
    expect(s.lockAt).toEqual(addMonths(d(5), 1));
  });
});

describe('not over', () => {
  it('lowering hours mid-period changes nothing until the renewal bills it', () => {
    const s = schedule({
      now: d(10), ent: { state: 'paid', tierId: 4 }, sub: sub({ planHours: 2 }),
      paid: [period(0, 4)], compEndedAt: null, holdings: FOUR_HOURS,
    });
    expect(s.allowance.hours).toBe(4);
    expect(s.lockAt).toBeNull();
  });

  it('raising hours counts at once: they are billed at the renewal', () => {
    const s = schedule({
      now: d(10), ent: { state: 'paid', tierId: 4 }, sub: sub({ planHours: 4 }),
      paid: [period(0, 1)], compEndedAt: null, holdings: FOUR_HOURS,
    });
    expect(s.allowance.hours).toBe(4);
    expect(s.lockAt).toBeNull();
  });

  it('before any renewal is recorded, what Stripe bills', () => {
    const s = schedule({
      now: d(10), ent: { state: 'paid', tierId: 4 }, sub: sub({ billedHours: 4, planHours: 1 }),
      paid: [], compEndedAt: null, holdings: FOUR_HOURS,
    });
    expect(s.allowance.hours).toBe(4);
    expect(s.lockAt).toBeNull();
  });

  it('back within the allowance clears the schedule but remembers the grace', () => {
    const s = schedule(
      { now: d(40), ent: { state: 'paid', tierId: 4 }, sub: sub({ planHours: 4 }), paid: [period(30, 4)], compEndedAt: null, holdings: FOUR_HOURS },
      { overSince: d(30), lockAt: d(60), graceUsedAt: d(30) },
    );
    expect(s).toMatchObject({ overSince: null, lockAt: null, graceUsedAt: d(30) });
  });
});

describe('the ways around it', () => {
  it('raise, upload, lower before the renewal: no grace, locks at the renewal', () => {
    const s = schedule({
      now: d(30, 1), ent: { state: 'paid', tierId: 4 }, sub: sub({ planHours: 1 }),
      paid: [period(30, 1), period(0, 1)], compEndedAt: null, holdings: FOUR_HOURS,
    });
    expect(s.over).toEqual(['hours']);
    expect(s.lockAt).toEqual(d(30));
    expect(s.graceUsedAt).toBeNull();
  });

  it('raise, upload, cancel: no grace, locks when the paid period ends', () => {
    const s = schedule({
      now: d(30, 1), ent: { state: 'free', tierId: 0 }, sub: sub({ status: 'canceled', currentPeriodEnd: d(30) }),
      paid: [period(0, 1)], compEndedAt: null, holdings: FOUR_HOURS,
    });
    expect(s.lockAt).toEqual(d(30));
  });

  it('alternating 4 and 1 hours: the second drop within 6 months locks at the renewal', () => {
    // First drop at day 30: grace until day 60.
    const first = schedule({
      now: d(30, 1), ent: { state: 'paid', tierId: 4 }, sub: sub({ planHours: 1 }),
      paid: [period(30, 1), period(0, 4)], compEndedAt: null, holdings: FOUR_HOURS,
    });
    expect(first.lockAt).toEqual(d(60));
    // Back to 4 at day 60: within it, schedule cleared, grace remembered.
    const back = schedule(
      { now: d(60, 1), ent: { state: 'paid', tierId: 4 }, sub: sub({ planHours: 4 }), paid: [period(60, 4), period(30, 1)], compEndedAt: null, holdings: FOUR_HOURS },
      first,
    );
    expect(back.lockAt).toBeNull();
    // Down to 1 again at day 90: no second grace.
    const second = schedule(
      { now: d(90, 1), ent: { state: 'paid', tierId: 4 }, sub: sub({ planHours: 1 }), paid: [period(90, 1), period(60, 4)], compEndedAt: null, holdings: FOUR_HOURS },
      back,
    );
    expect(second.lockAt).toEqual(d(90));
  });

  it('a drop more than 6 months after the last grace gets grace again', () => {
    const s = schedule(
      { now: d(240, 1), ent: { state: 'paid', tierId: 4 }, sub: sub({ planHours: 1 }), paid: [period(240, 1), period(210, 4)], compEndedAt: null, holdings: FOUR_HOURS },
      { overSince: null, lockAt: null, graceUsedAt: d(30) },
    );
    expect(s.lockAt).toEqual(d(270));
  });
});

describe('scheduling', () => {
  it('an existing schedule stays as it was', () => {
    const current = { overSince: d(30), lockAt: d(60), graceUsedAt: d(30) };
    const s = schedule(
      { now: d(50), ent: { state: 'free', tierId: 0 }, sub: undefined, paid: [], compEndedAt: null, holdings: FOUR_HOURS },
      current,
    );
    expect(s).toMatchObject(current);
  });

  it('a band that lapsed before locking was turned on counts from the turn-on date', () => {
    const s = schedule({
      now: d(400), ent: { state: 'free', tierId: 0 }, sub: sub({ status: 'canceled', currentPeriodEnd: d(30) }),
      paid: [period(0, 4)], compEndedAt: null, holdings: FOUR_HOURS,
    }, NONE, d(400));
    expect(s.overSince).toEqual(d(400));
    expect(s.lockAt).toEqual(addMonths(d(400), 1));
  });

  it('a band given grace never locks less than 7 days after it is noticed', () => {
    // The sweep was down: the period of grace is nearly over when it's noticed.
    const s = schedule({
      now: d(58), ent: { state: 'free', tierId: 0 }, sub: sub({ status: 'canceled', currentPeriodEnd: d(30) }),
      paid: [period(0, 4)], compEndedAt: null, holdings: FOUR_HOURS,
    });
    expect(s.lockAt).toEqual(new Date(d(58).getTime() + 7 * DAY));
  });
});
