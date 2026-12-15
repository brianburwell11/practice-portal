// @vitest-environment node
/**
 * Lock schedules (locked songs, Phase 2) against PGlite: the facts read from
 * real rows, the sweep writing only with LOCKED_SONGS=on, dry-run listing for
 * /admin without writing, and off doing nothing.
 */
import { PGlite } from '@electric-sql/pglite';
import { citext } from '@electric-sql/pglite/contrib/citext';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as schema from '../../db/schema';

const pg = await PGlite.create({ extensions: { citext } });
const testDb = drizzle(pg, { schema });
vi.mock('../../db/client', () => ({ db: () => testDb }));

const { sweepLockSchedules, scheduledLocks, lockScheduleFor } = await import('./allowance');
const { addMonths } = await import('./comps');

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date(Date.UTC(2027, 2, 1, 12));
const ago = (days: number) => new Date(NOW.getTime() - days * DAY);
let owner = '';
let seq = 0;

/** A band with `songs` songs of `minutes` each, cancelled `endedDaysAgo` days ago after paying for `paidHours`. */
async function cancelledBand(opts: { songs?: number; minutes?: number; paidHours?: number; endedDaysAgo?: number } = {}) {
  const n = ++seq;
  const [b] = await testDb.insert(schema.band).values({
    slug: `lock-${n}`, legacyId: `lk${n}`, name: `Lock ${n}`, colors: {} as never, ownerUserId: owner,
  }).returning();
  const songs = opts.songs ?? 8;
  for (let i = 0; i < songs; i++) {
    await testDb.insert(schema.song).values({
      bandId: b.id, slug: `s${i}`, title: `Song ${i}`, artist: 'A', config: { durationSeconds: (opts.minutes ?? 30) * 60 },
    });
  }
  const ended = ago(opts.endedDaysAgo ?? 1);
  await testDb.insert(schema.bandSubscription).values({
    bandId: b.id, stripeCustomerId: `cus_${n}`, stripeSubscriptionId: `sub_${n}`, tierId: 4, status: 'canceled', currentPeriodEnd: ended,
  });
  await testDb.insert(schema.bandPaidPeriod).values({
    bandId: b.id, stripeInvoiceId: `in_${n}`, periodStart: new Date(ended.getTime() - 30 * DAY), periodEnd: ended, hours: opts.paidHours ?? 4,
  });
  return b;
}

const bandRow = async (id: string) => (await testDb.select().from(schema.band).where(eq(schema.band.id, id)))[0];

beforeAll(async () => {
  await migrate(testDb, { migrationsFolder: './server/db/migrations' });
  const [u] = await testDb.insert(schema.appUser).values({ email: 'locks@example.com' }).returning();
  owner = u.id;
  process.env.BILLING = 'on';
});

afterAll(() => {
  delete process.env.BILLING;
  delete process.env.LOCKED_SONGS;
  delete process.env.LOCKED_SONGS_SINCE;
});

beforeEach(async () => {
  delete process.env.LOCKED_SONGS;
  delete process.env.LOCKED_SONGS_SINCE;
  await testDb.delete(schema.band);
});

describe('lockScheduleFor', () => {
  it('a cancelled band over Free locks a month after its paid period ended', async () => {
    const b = await cancelledBand();
    const s = await lockScheduleFor(await bandRow(b.id), NOW);
    expect(s.allowance.source).toBe('free');
    expect(s.over).toContain('songs');
    expect(s.holdings.seconds).toBe(8 * 30 * 60);
    expect(s.lockAt).toEqual(addMonths(ago(1), 1));
  });

  it('a band that kept more than it was billed for gets no grace', async () => {
    const b = await cancelledBand({ paidHours: 1 });
    const s = await lockScheduleFor(await bandRow(b.id), NOW);
    expect(s.lockAt).toEqual(ago(1));
  });

  it('a band within Free has nothing scheduled', async () => {
    const b = await cancelledBand({ songs: 3, minutes: 4 });
    const s = await lockScheduleFor(await bandRow(b.id), NOW);
    expect(s.over).toEqual([]);
    expect(s.lockAt).toBeNull();
  });
});

describe('the sweep', () => {
  it('writes nothing when off, and lists nothing', async () => {
    const b = await cancelledBand();
    expect(await sweepLockSchedules(NOW)).toEqual({ scheduled: 0, cleared: 0, unchanged: 0, locked: 0, unlocked: 0 });
    expect(await scheduledLocks(NOW)).toEqual([]);
    expect((await bandRow(b.id)).lockAt).toBeNull();
  });

  it('in dry-run lists the schedule for /admin but writes nothing', async () => {
    process.env.LOCKED_SONGS = 'dry-run';
    const b = await cancelledBand();
    await cancelledBand({ songs: 2, minutes: 3 });
    const listed = await scheduledLocks(NOW);
    expect(listed.map((l) => l.bandId)).toEqual([b.id]);
    expect((await sweepLockSchedules(NOW)).scheduled).toBe(0);
    expect((await bandRow(b.id)).lockAt).toBeNull();
  });

  it('when on, writes the schedule once, keeps it, and clears it when the band is back within Free', async () => {
    process.env.LOCKED_SONGS = 'on';
    const b = await cancelledBand();
    expect((await sweepLockSchedules(NOW)).scheduled).toBe(1);
    const written = await bandRow(b.id);
    expect(written.lockAt).toEqual(addMonths(ago(1), 1));
    expect(written.graceUsedAt).toEqual(ago(1));

    // An hour later: nothing changes.
    expect(await sweepLockSchedules(new Date(NOW.getTime() + 3_600_000))).toMatchObject({ scheduled: 0, unchanged: 1 });

    // The Owner deletes songs down to Free.
    await testDb.update(schema.song).set({ deletedAt: NOW }).where(eq(schema.song.bandId, b.id));
    expect((await sweepLockSchedules(NOW)).cleared).toBe(1);
    const cleared = await bandRow(b.id);
    expect(cleared.lockAt).toBeNull();
    expect(cleared.graceUsedAt).toEqual(ago(1));
  });

  it('counts a drop from before turning it on from the turn-on date', async () => {
    process.env.LOCKED_SONGS = 'on';
    process.env.LOCKED_SONGS_SINCE = NOW.toISOString();
    const b = await cancelledBand({ endedDaysAgo: 300 });
    await sweepLockSchedules(NOW);
    expect((await bandRow(b.id)).lockAt).toEqual(addMonths(NOW, 1));
  });
});
