// @vitest-environment node
/**
 * Locked songs, Phase 5, against PGlite with R2's listing stubbed: a song
 * locked for 12 months is warned about at 60, 30 and 7 days (one email per
 * band), then deleted through `song.delete` as the system. Unlocking clears
 * the schedule; with locked songs or band deletion off nothing happens.
 */
import { PGlite } from '@electric-sql/pglite';
import { citext } from '@electric-sql/pglite/contrib/citext';
import { and, eq, isNull } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as schema from '../../db/schema';

const pg = await PGlite.create({ extensions: { citext } });
const testDb = drizzle(pg, { schema });
vi.mock('../../db/client', () => ({ db: () => testDb }));
const sent = vi.hoisted(() => [] as { to: string; subject: string; text: string }[]);
vi.mock('../email', async (original) => ({
  ...(await original<typeof import('../email')>()),
  sendEmailLater: (e: { to: string; subject: string; text: string }) => { sent.push(e); return true; },
}));
vi.mock('../r2', async (original) => ({
  ...(await original<typeof import('../r2')>()),
  r2ListKeys: async () => [],
}));

const { sweepLockedSongs, nextSongStep } = await import('./lockedSongDeletion');
const { addMonths } = await import('./comps');

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2028, 0, 10, 12);
const at = (days: number) => NOW + days * DAY;
let owner = '';
let bandId = '';
const LEGACY = 'ldband';
let seq = 0;

/** A song locked `monthsAgo` months before NOW (plus `days`). */
async function lockedSong(monthsAgo: number, days = 0) {
  const slug = `l${++seq}`;
  const [s] = await testDb.insert(schema.song).values({
    bandId, slug, title: `Song ${seq}`, artist: 'X', config: { id: slug }, mediaPrefix: `${LEGACY}/songs/${slug}`,
    lockedAt: new Date(addMonths(new Date(NOW), -monthsAgo).getTime() + days * DAY),
  }).returning();
  return s;
}

const row = async (id: string) => (await testDb.select().from(schema.song).where(eq(schema.song.id, id)))[0];
const live = async (id: string) => (await testDb.select().from(schema.song).where(and(eq(schema.song.id, id), isNull(schema.song.deletedAt))))[0];

beforeAll(async () => {
  await migrate(testDb, { migrationsFolder: './server/db/migrations' });
  const [o] = await testDb.insert(schema.appUser).values({ email: 'owner@ld.example' }).returning();
  owner = o.id;
  const [b] = await testDb.insert(schema.band).values({
    slug: 'locked-deleters', legacyId: LEGACY, name: 'Deleters', colors: {} as never, ownerUserId: owner,
  }).returning();
  bandId = b.id;
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterAll(() => {
  delete process.env.BILLING;
  delete process.env.LOCKED_SONGS;
  delete process.env.LAPSED_BAND_DELETION;
  vi.restoreAllMocks();
});

beforeEach(async () => {
  sent.length = 0;
  process.env.BILLING = 'on';
  process.env.LOCKED_SONGS = 'on';
  delete process.env.LAPSED_BAND_DELETION;
  await testDb.delete(schema.song);
});

describe('deleting songs locked for 12 months', () => {
  it('warns at 60, 30 and 7 days in one email per band, then deletes through song.delete as the system', async () => {
    // Locked 12 months ago less 50 days: the 12 months are up in 50 days, but the first email gives 60.
    const a = await lockedSong(12, 50);
    const b = await lockedSong(12, 50);
    expect(await sweepLockedSongs(at(0))).toMatchObject({ emailed: 1, deleted: 0 });
    expect((await row(a.id)).deleteAt!.getTime()).toBe(at(60));
    expect(sent[0].to).toBe('owner@ld.example');
    expect(sent[0].subject).toBe('2 locked songs in Deleters will be deleted on March 10, 2028');
    expect(sent[0].text).toContain(`- ${a.title}, on March 10, 2028`);
    expect(sent[0].text).toContain('/locked-deleters/billing');
    expect(sent[0].text).not.toMatch(/—/);

    for (const d of [1, 29]) expect((await sweepLockedSongs(at(d))).emailed).toBe(0);
    expect((await sweepLockedSongs(at(30))).emailed).toBe(1);
    expect((await sweepLockedSongs(at(53))).emailed).toBe(1);
    expect(sent).toHaveLength(3);
    expect((await row(b.id)).deleteNotified).toBe(7);

    expect((await sweepLockedSongs(at(59.9))).deleted).toBe(0);
    expect((await sweepLockedSongs(at(60))).deleted).toBe(2);
    expect(await live(a.id)).toBeUndefined();
    const audit = await testDb.select().from(schema.auditLog).where(eq(schema.auditLog.action, 'song.delete'));
    expect(audit).toHaveLength(2);
    expect(audit[0].actorKind).toBe('system');
  });

  it('names a single song in the subject', async () => {
    const a = await lockedSong(13);
    await sweepLockedSongs(at(0));
    expect(sent[0].subject).toBe(`“${a.title}” in Deleters will be deleted on March 10, 2028`);
  });

  it('leaves a song locked under a year (more than 60 days left), and playable songs', async () => {
    await lockedSong(6);
    await testDb.insert(schema.song).values({ bandId, slug: 'free', title: 'Free', artist: 'X', config: {}, mediaPrefix: `${LEGACY}/songs/free` });
    expect(await sweepLockedSongs(at(0))).toMatchObject({ emailed: 0, deleted: 0 });
  });

  it('stops when the song is unlocked, and a later lock starts the year over', async () => {
    const a = await lockedSong(13);
    await sweepLockedSongs(at(0));
    expect((await row(a.id)).deleteAt).not.toBeNull();
    const { applyLocks } = await import('./picks');
    const [band] = await testDb.select().from(schema.band).where(eq(schema.band.id, bandId));
    await applyLocks({ ...band, lockAt: null }, {} as never, new Date(at(1)));
    expect(await row(a.id)).toMatchObject({ lockedAt: null, deleteAt: null, deleteNotified: null });
    await testDb.update(schema.song).set({ lockedAt: new Date(at(2)) }).where(eq(schema.song.id, a.id));
    expect(await sweepLockedSongs(at(70))).toMatchObject({ emailed: 0, deleted: 0 });
  });

  it('caps deletes per sweep', async () => {
    for (let i = 0; i < 3; i++) await lockedSong(13);
    for (const d of [0, 30, 53]) await sweepLockedSongs(at(d));
    expect(await sweepLockedSongs(at(60), 2)).toMatchObject({ deleted: 2, waiting: 1 });
    expect(await sweepLockedSongs(at(60), 2)).toMatchObject({ deleted: 1, waiting: 0 });
  });

  it('does nothing with locked songs off, or band deletion off', async () => {
    await lockedSong(13);
    process.env.LOCKED_SONGS = 'dry-run';
    expect(await sweepLockedSongs(at(0))).toMatchObject({ emailed: 0 });
    process.env.LOCKED_SONGS = 'on';
    process.env.LAPSED_BAND_DELETION = 'off';
    expect(await sweepLockedSongs(at(0))).toMatchObject({ emailed: 0 });
    expect(sent).toHaveLength(0);
  });
});

describe('nextSongStep', () => {
  it('steps through the warnings, then deletes once the last has gone and the day has come', () => {
    const d = new Date(at(60));
    expect(nextSongStep(new Date(at(61)), null, NOW)).toBeNull();
    expect(nextSongStep(d, null, at(0))).toBe(60);
    expect(nextSongStep(d, 60, at(10))).toBeNull();
    expect(nextSongStep(d, 60, at(30))).toBe(30);
    expect(nextSongStep(d, 30, at(55))).toBe(7);
    expect(nextSongStep(d, 7, at(59))).toBeNull();
    expect(nextSongStep(d, 7, at(60))).toBe('delete');
    // The sweep was off: the next warning, never straight to deletion.
    expect(nextSongStep(d, null, at(70))).toBe(7);
  });
});
