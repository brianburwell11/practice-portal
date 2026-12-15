// @vitest-environment node
/**
 * Deleting lapsed bands (Phase 5b) against PGlite, with email stubbed: the
 * warnings at 60, 30 and 7 days go once each, every way back (activity, a
 * plan, a comp, getting under the limits) clears them, a band with a plan,
 * a comp or grace is never touched, and deletion goes through `band.delete`,
 * capped per sweep.
 */
import { PGlite } from '@electric-sql/pglite';
import { citext } from '@electric-sql/pglite/contrib/citext';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as schema from '../../db/schema';

const pg = await PGlite.create({ extensions: { citext } });
const testDb = drizzle(pg, { schema });
vi.mock('../../db/client', () => ({ db: () => testDb }));
const sent = vi.hoisted(() => [] as { to: string; subject: string; text: string; html: string }[]);
vi.mock('../email', async (original) => ({
  ...(await original<typeof import('../email')>()),
  sendEmailLater: (e: { to: string; subject: string; text: string; html: string }) => { sent.push(e); return true; },
}));

const { sweepLapsedBands, deletionScheduleFor, scheduledDeletions } = await import('./lapse');
const { noteBandActivity, resetActivityThrottle } = await import('./activity');
const { addMonths, adminBilling } = await import('./comps');

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2028, 0, 10, 12);
const at = (days: number) => NOW + days * DAY;
let owner = '';
let stranger = '';
let seq = 0;

/** A band with 6 songs (Free holds 5), unused for 13 months, no plan. */
async function lapsedBand(opts: { songs?: number; lastActiveAt?: Date } = {}) {
  const legacyId = `lp${++seq}`;
  const [b] = await testDb.insert(schema.band).values({
    slug: legacyId, legacyId, name: `Band ${legacyId}`, colors: {} as never, ownerUserId: owner,
    lastActiveAt: opts.lastActiveAt ?? addMonths(new Date(NOW), -13),
  }).returning();
  for (let i = 0; i < (opts.songs ?? 6); i++) {
    await testDb.insert(schema.song).values({
      bandId: b.id, slug: `s${i}`, title: `s${i}`, artist: 'X', config: {}, mediaPrefix: `${legacyId}/songs/s${i}`,
    });
  }
  return b;
}

async function bandRow(id: string) {
  const [b] = await testDb.select().from(schema.band).where(eq(schema.band.id, id));
  return b;
}

beforeAll(async () => {
  await migrate(testDb, { migrationsFolder: './server/db/migrations' });
  const [o] = await testDb.insert(schema.appUser).values({ email: 'owner@example.com' }).returning();
  const [s] = await testDb.insert(schema.appUser).values({ email: 'stranger@example.com' }).returning();
  owner = o.id;
  stranger = s.id;
  process.env.BILLING = 'on';
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterAll(() => {
  delete process.env.BILLING;
  delete process.env.LAPSED_BAND_DELETION;
  vi.restoreAllMocks();
});

beforeEach(async () => {
  sent.length = 0;
  resetActivityThrottle();
  process.env.BILLING = 'on';
  delete process.env.LAPSED_BAND_DELETION;
  await testDb.update(schema.appUser).set({ freeBandId: null });
  await testDb.delete(schema.band);
});

describe('warnings and deletion', () => {
  it('emails at 60, 30 and 7 days, once each, then deletes through band.delete as the system', async () => {
    const b = await lapsedBand();
    // A plan and a comp that both ended long ago: history, not a plan.
    await testDb.insert(schema.bandSubscription).values({ bandId: b.id, stripeCustomerId: 'cus_lp', status: 'canceled', tierId: 2 });
    await testDb.insert(schema.bandComp).values({
      bandId: b.id, tierId: 2, startsAt: new Date(at(-400)), endsAt: new Date(at(-200)), reason: 'founding',
    });

    expect((await sweepLapsedBands(at(0))).emailed).toBe(1);
    const deletesAt = (await bandRow(b.id)).lapseDeletesAt!;
    expect(deletesAt.getTime()).toBe(at(60));
    expect(sent[0].to).toBe('owner@example.com');
    expect(sent[0].subject).toBe(`Band ${b.legacyId} will be deleted on March 10, 2028`);
    expect(sent[0].text).toMatch(/6 songs, and the Free plan holds 5/);
    expect(sent[0].text).toMatch(/pick a plan, delete songs until it has 5 or fewer, or just open the band/);
    expect(sent[0].text).toContain(`/${b.slug}/billing`);
    expect(sent[0].text).not.toMatch(/—/);

    // Each sweep in between sends nothing new.
    for (const d of [0, 1, 29]) expect((await sweepLapsedBands(at(d))).emailed).toBe(0);
    expect((await sweepLapsedBands(at(30))).emailed).toBe(1);
    expect((await sweepLapsedBands(at(31))).emailed).toBe(0);
    expect((await sweepLapsedBands(at(53))).emailed).toBe(1);
    expect(sent.map((e) => e.subject)).toEqual(Array(3).fill(sent[0].subject));
    expect((await bandRow(b.id)).lapseNotified).toBe(7);

    // Not a moment before the date.
    expect((await sweepLapsedBands(at(59.9))).deleted).toBe(0);
    expect(await bandRow(b.id)).toBeDefined();
    expect((await sweepLapsedBands(at(60))).deleted).toBe(1);
    expect(await bandRow(b.id)).toBeUndefined();
    const audit = await testDb.select().from(schema.auditLog).where(eq(schema.auditLog.action, 'band.delete'));
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ actorKind: 'system', actorId: null, target: b.legacyId, diff: { reason: 'lapsed' } });
    expect(sent).toHaveLength(3);
  });

  it('never gives less than 60 days, even when the year ran out before the band lapsed', async () => {
    const b = await lapsedBand({ lastActiveAt: addMonths(new Date(NOW), -20) });
    await sweepLapsedBands(at(0));
    expect((await bandRow(b.id)).lapseDeletesAt!.getTime()).toBe(at(60));
    expect((await sweepLapsedBands(at(10))).deleted).toBe(0);
  });

  it('a late last warning (the sweep was off) pushes the date out, never deletes on the spot', async () => {
    const b = await lapsedBand();
    await testDb.update(schema.band).set({ lapseDeletesAt: new Date(at(-5)), lapseNotified: 60 }).where(eq(schema.band.id, b.id));
    const r = await sweepLapsedBands(at(0));
    expect(r).toMatchObject({ emailed: 1, deleted: 0 });
    expect((await bandRow(b.id)).lapseDeletesAt!.getTime()).toBe(at(7));
    expect(sent[0].subject).toMatch(/January 17, 2028/);
    expect((await sweepLapsedBands(at(6))).deleted).toBe(0);
    expect((await sweepLapsedBands(at(7))).deleted).toBe(1);
  });

  it('deletes at most the cap per sweep, and the rest on the next', async () => {
    const bands = [await lapsedBand(), await lapsedBand(), await lapsedBand()];
    for (const b of bands) {
      await testDb.update(schema.band).set({ lapseDeletesAt: new Date(at(-1)), lapseNotified: 7 }).where(eq(schema.band.id, b.id));
    }
    expect(await sweepLapsedBands(at(0), 2)).toMatchObject({ deleted: 2, waiting: 1 });
    expect(await sweepLapsedBands(at(0), 2)).toMatchObject({ deleted: 1, waiting: 0 });
    expect(await testDb.select().from(schema.band)).toHaveLength(0);
  });
});

describe('the clock starts again', () => {
  async function scheduled() {
    const b = await lapsedBand();
    await sweepLapsedBands(at(0));
    expect((await bandRow(b.id)).lapseNotified).toBe(60);
    sent.length = 0;
    return b;
  }

  async function expectReset(b: { id: string }, when = at(1)) {
    expect((await sweepLapsedBands(when)).reset).toBe(1);
    const row = await bandRow(b.id);
    expect(row.lapseDeletesAt).toBeNull();
    expect(row.lapseNotified).toBeNull();
    expect(sent).toHaveLength(0);
    expect((await sweepLapsedBands(at(80))).deleted).toBe(0);
  }

  it('when the Owner opens the band', async () => {
    const b = await scheduled();
    expect(await noteBandActivity(b.legacyId!, { userId: owner }, at(1))).toBe(true);
    await expectReset(b);
  });

  it('when a member plays a song', async () => {
    const b = await scheduled();
    await testDb.insert(schema.membership).values({ userId: stranger, bandId: b.id, role: 'member' });
    expect(await noteBandActivity(b.legacyId!, { userId: stranger }, at(1))).toBe(true);
    await expectReset(b);
  });

  it('when a guest-link holder opens it', async () => {
    const b = await scheduled();
    expect(await noteBandActivity(b.legacyId!, { guestBandIds: [b.id] }, at(1))).toBe(true);
    await expectReset(b);
  });

  it('when someone in the band changes something', async () => {
    const b = await scheduled();
    await testDb.insert(schema.auditLog).values({ bandId: b.id, actorId: owner, actorKind: 'user', action: 'song.notes.write', at: new Date(at(1)) });
    await expectReset(b);
  });

  it('but not for a stranger, a signed-out visitor, a site admin’s support visit or the system', async () => {
    const b = await scheduled();
    expect(await noteBandActivity(b.legacyId!, { userId: stranger }, at(1))).toBe(false);
    expect(await noteBandActivity(b.legacyId!, {}, at(1))).toBe(false);
    expect(await noteBandActivity(b.legacyId!, { guestBandIds: ['00000000-0000-0000-0000-000000000000'] }, at(1))).toBe(false);
    await testDb.insert(schema.auditLog).values([
      { bandId: b.id, actorKind: 'support', action: 'billing.comp.end', at: new Date(at(1)) },
      { bandId: b.id, actorKind: 'system', action: 'song.config.write', at: new Date(at(1)) },
    ]);
    expect((await sweepLapsedBands(at(1))).reset).toBe(0);
    expect((await bandRow(b.id)).lapseNotified).toBe(60);
  });

  it('when the band picks a plan', async () => {
    const b = await scheduled();
    await testDb.insert(schema.bandSubscription).values({ bandId: b.id, stripeCustomerId: 'cus_plan', status: 'active', tierId: 2 });
    await expectReset(b);
  });

  it('when a site admin grants a comp', async () => {
    const b = await scheduled();
    await testDb.insert(schema.bandComp).values({ bandId: b.id, tierId: 2, startsAt: new Date(at(0)), endsAt: new Date(at(200)), reason: 'tester' });
    await expectReset(b);
  });

  it('when the band gets back within the Free limits', async () => {
    const b = await scheduled();
    await testDb.delete(schema.song).where(eq(schema.song.slug, 's0'));
    await expectReset(b);
  });

  it('and a band used again and then left a year is warned from 60 days again', async () => {
    const b = await scheduled();
    await noteBandActivity(b.legacyId!, { userId: owner }, at(1));
    await sweepLapsedBands(at(2));
    const later = addMonths(new Date(at(1)), 12).getTime();
    expect((await sweepLapsedBands(later - 60 * DAY)).emailed).toBe(1);
    expect((await bandRow(b.id)).lapseNotified).toBe(60);
  });
});

describe('never touched', () => {
  async function untouched(b: { id: string }) {
    for (const d of [0, 30, 60, 400]) expect(await sweepLapsedBands(at(d))).toMatchObject({ emailed: 0, deleted: 0 });
    expect(await bandRow(b.id)).toBeDefined();
    expect(sent).toHaveLength(0);
    expect(await deletionScheduleFor(b.id, at(0))).toBeNull();
  }

  it('a band with a paid plan', async () => {
    const b = await lapsedBand();
    await testDb.insert(schema.bandSubscription).values({ bandId: b.id, stripeCustomerId: 'cus_a', status: 'active', tierId: 2 });
    await untouched(b);
  });

  it('a band whose card failed, in grace or long past it', async () => {
    const b = await lapsedBand();
    await testDb.insert(schema.bandSubscription).values({
      bandId: b.id, stripeCustomerId: 'cus_pd', status: 'past_due', tierId: 2, currentPeriodEnd: new Date(at(-3)),
    });
    await untouched(b);
  });

  it('a band with a comp', async () => {
    const b = await lapsedBand();
    await testDb.insert(schema.bandComp).values({ bandId: b.id, tierId: 2, startsAt: new Date(at(-10)), endsAt: new Date(at(500)), reason: 'partner' });
    await untouched(b);
  });

  it('a band within the Free limits, while locked songs are off', async () => {
    await untouched(await lapsedBand({ songs: 5 }));
  });

  it('a band used in the last year', async () => {
    await untouched(await lapsedBand({ lastActiveAt: addMonths(new Date(at(400)), -1) }));
  });

  it('anything, with LAPSED_BAND_DELETION=off or BILLING off', async () => {
    const b = await lapsedBand();
    process.env.LAPSED_BAND_DELETION = 'off';
    await untouched(b);
    delete process.env.LAPSED_BAND_DELETION;
    delete process.env.BILLING;
    await untouched(b);
  });
});

describe('with locked songs on (docs: locked-songs-plan)', () => {
  beforeEach(() => { process.env.LOCKED_SONGS = 'on'; });
  afterEach(() => { delete process.env.LOCKED_SONGS; });

  it('deletes an unused band within the Free limits too, with copy that doesn’t offer fitting Free', async () => {
    const b = await lapsedBand({ songs: 2 });
    expect((await sweepLapsedBands(at(0))).emailed).toBe(1);
    expect(sent[0].text).toMatch(/It has no paid plan, and nobody has opened it since/);
    expect(sent[0].text).toMatch(/To keep it, pick a plan or just open the band before then/);
    expect(sent[0].text).not.toMatch(/delete songs/);
    await sweepLapsedBands(at(30));
    await sweepLapsedBands(at(53));
    expect((await sweepLapsedBands(at(60))).deleted).toBe(1);
    expect((await bandRow(b.id))).toBeUndefined();
  });

  it('still leaves a band with a plan or a comp alone', async () => {
    const paid = await lapsedBand({ songs: 2 });
    await testDb.insert(schema.bandSubscription).values({ bandId: paid.id, stripeCustomerId: 'cus_lk', status: 'active', tierId: 2 });
    const comped = await lapsedBand({ songs: 2 });
    await testDb.insert(schema.bandComp).values({ bandId: comped.id, tierId: 2, startsAt: new Date(at(-10)), endsAt: new Date(at(500)), reason: 'partner' });
    expect(await sweepLapsedBands(at(0))).toMatchObject({ emailed: 0 });
  });
});

describe('showing the schedule', () => {
  it('for the billing page and /admin', async () => {
    const b = await lapsedBand();
    await lapsedBand({ songs: 2 });
    expect(await deletionScheduleFor(b.id, at(0))).toMatchObject({ deletesAt: new Date(at(60)), over: ['songs'], notified: null });
    await sweepLapsedBands(at(0));
    const list = await scheduledDeletions(at(10));
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ bandId: b.id, slug: b.slug, deletesAt: new Date(at(60)), notified: 60 });
    // /admin asks about now, not the test's clock.
    await testDb.update(schema.band).set({ lastActiveAt: addMonths(new Date(), -13), lapseDeletesAt: null, lapseNotified: null })
      .where(eq(schema.band.id, b.id));
    const res = await adminBilling();
    expect((res.body as { deletions: { bandId: string; over: string[] }[] }).deletions).toMatchObject([{ bandId: b.id, over: ['songs'] }]);
  });
});
