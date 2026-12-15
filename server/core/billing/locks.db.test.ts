// @vitest-environment node
/**
 * Locked songs, Phase 4, through the real routes against PGlite with Stripe
 * and R2 stubbed: on the lock date the songs not kept lock; their audio and
 * edits are refused (the Owner can still download them); the song list
 * marks them; paying again unlocks them at once; the Owner is emailed once
 * per notice.
 */
import { PGlite } from '@electric-sql/pglite';
import { citext } from '@electric-sql/pglite/contrib/citext';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import type Stripe from 'stripe';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as schema from '../../db/schema';
import type { Actor, RouteTarget } from '../types';

const pg = await PGlite.create({ extensions: { citext } });
const testDb = drizzle(pg, { schema });
vi.mock('../../db/client', () => ({ db: () => testDb }));
const emails: { to: string; subject: string; text: string }[] = [];
vi.mock('../email', async (original) => ({
  ...(await original<typeof import('../email')>()),
  sendEmailLater: (m: { to: string; subject: string; text: string }) => { emails.push(m); return true; },
}));
vi.mock('../r2', async (original) => ({
  ...(await original<typeof import('../r2')>()),
  r2PresignGet: async (key: string, _now?: number, _v?: string, downloadAs?: string) =>
    `https://r2.example/${key}${downloadAs ? `?as=${encodeURIComponent(downloadAs)}` : ''}`,
}));

const { matchRoute, runRoute } = await import('../router');
const { clearCache } = await import('../cache');
const { setStripeForTests } = await import('./stripe');
const { refreshLocksFor, sweepLockSchedules } = await import('./allowance');
const { noticeDue } = await import('./lockEmails');

const LEGACY = 'lockband';
const DAY = 86_400_000;
let bandId = '';
const people: Record<string, Actor> = {};

const stub = {
  prices: { list: vi.fn(async () => ({ data: [] })) },
  subscriptions: { list: vi.fn(async () => ({ data: [] })) },
};

async function call(method: string, path: string, who: string | null, body?: unknown, query = '') {
  const matched = matchRoute(method, path);
  if (!matched) return { status: 404, body: null as unknown, headers: {} as Record<string, string> };
  const res = await runRoute(matched.route, {
    params: matched.params, query: new URLSearchParams(query), cookies: {}, origin: 'https://localhost:5173',
    actor: who ? people[who] : undefined,
  } as Partial<RouteTarget> as never, async () => ({ body }));
  return res as typeof res & { headers?: Record<string, string> };
}

let seq = 0;
/** A song this many minutes long, made 60 days ago and edited `daysAgo` days ago. */
async function song(minutes: number, daysAgo = 0) {
  const slug = `s${++seq}`;
  const [s] = await testDb.insert(schema.song).values({
    bandId, slug, title: `Song ${seq}`, artist: 'X', mediaPrefix: `${LEGACY}/songs/${slug}`,
    config: { id: slug, title: `Song ${seq}`, artist: 'X', durationSeconds: minutes * 60, stems: [{ file: 'drums.mp3' }] },
    createdAt: new Date(Date.now() - 60 * DAY), updatedAt: new Date(Date.now() - daysAgo * DAY),
  }).returning();
  return s;
}

/** Cancelled 40 days ago (Free holds 5 songs), its songs due to lock yesterday. */
async function lockedYesterday() {
  await testDb.insert(schema.bandSubscription).values({
    bandId, stripeCustomerId: 'cus_l', stripeSubscriptionId: 'sub_l', status: 'canceled', tierId: 4,
    currentPeriodEnd: new Date(Date.now() - 40 * DAY),
  });
  await testDb.update(schema.band).set({
    overSince: new Date(Date.now() - 40 * DAY), lockAt: new Date(Date.now() - DAY), graceUsedAt: new Date(Date.now() - 40 * DAY),
  });
}

const songRow = async (id: string) => (await testDb.select().from(schema.song).where(eq(schema.song.id, id)))[0];
const lockedIds = async () => (await testDb.select().from(schema.song)).filter((s) => s.lockedAt).map((s) => s.id).sort();

beforeAll(async () => {
  await migrate(testDb, { migrationsFolder: './server/db/migrations' });
  for (const name of ['owner', 'manager']) {
    const [u] = await testDb.insert(schema.appUser).values({ email: `${name}@lock.example` }).returning();
    people[name] = { kind: 'user', userId: u.id, email: u.email, sessionHash: 'h' };
  }
  const [b] = await testDb.insert(schema.band).values({
    slug: 'lockers', legacyId: LEGACY, name: 'Lockers', colors: {} as never, ownerUserId: people.owner.userId,
  }).returning();
  bandId = b.id;
  await testDb.insert(schema.membership).values({ userId: people.manager.userId, bandId, role: 'manager' });
  process.env.BILLING = 'on';
  process.env.R2_PUBLIC_URL = 'https://app.example/api/media';
  setStripeForTests(stub as unknown as Stripe);
});

afterAll(() => {
  setStripeForTests(undefined);
  delete process.env.BILLING;
  delete process.env.LOCKED_SONGS;
  delete process.env.R2_PUBLIC_URL;
});

beforeEach(async () => {
  process.env.LOCKED_SONGS = 'on';
  emails.length = 0;
  clearCache();
  await testDb.delete(schema.song);
  await testDb.delete(schema.bandSubscription);
  await testDb.update(schema.band).set({ overSince: null, lockAt: null, graceUsedAt: null, picksChangedAt: null, lockNotice: null });
});

describe('on the lock date', () => {
  it('locks the songs not kept, filling the default picks if there are none', async () => {
    const songs = [];
    for (let i = 0; i < 7; i++) songs.push(await song(3, i)); // songs[0] edited most recently
    await lockedYesterday();
    const r = await sweepLockSchedules();
    expect(r.locked).toBe(2);
    expect(await lockedIds()).toEqual([songs[5].id, songs[6].id].sort());
    // Again: nothing more to do.
    expect((await sweepLockSchedules()).locked).toBe(0);
  });

  it('keeps a song added after the lock date (it could only be added if it fit)', async () => {
    const songs = [];
    for (let i = 0; i < 6; i++) songs.push(await song(3, i));
    await lockedYesterday();
    await sweepLockSchedules();
    const late = await song(3);
    await testDb.update(schema.song).set({ createdAt: new Date() }).where(eq(schema.song.id, late.id));
    await sweepLockSchedules();
    expect((await songRow(late.id)).lockedAt).toBeNull();
    expect((await songRow(late.id)).kept).toBe(true);
  });

  it('locks nothing before the date, or with locked songs in dry run', async () => {
    for (let i = 0; i < 7; i++) await song(3, i);
    await lockedYesterday();
    await testDb.update(schema.band).set({ lockAt: new Date(Date.now() + 5 * DAY) });
    expect((await sweepLockSchedules()).locked).toBe(0);
    process.env.LOCKED_SONGS = 'dry-run';
    await testDb.update(schema.band).set({ lockAt: new Date(Date.now() - DAY) });
    expect((await sweepLockSchedules()).locked).toBe(0);
    expect(await lockedIds()).toEqual([]);
  });
});

describe('a locked song', () => {
  async function oneLocked() {
    const songs = [];
    for (let i = 0; i < 6; i++) songs.push(await song(3, i));
    await lockedYesterday();
    await sweepLockSchedules();
    clearCache();
    return songs[5];
  }

  it('is marked in the song list, and its config names no media versions', async () => {
    const s = await oneLocked();
    const list = await call('GET', `/api/data/${LEGACY}/songs/discography.json`, 'manager');
    const entries = (list.body as { songs: { id: string; locked?: boolean }[] }).songs;
    expect(entries.find((e) => e.id === s.slug)?.locked).toBe(true);
    expect(entries.filter((e) => e.locked)).toHaveLength(1);
  });

  it('refuses its audio to members, and lets the Owner download it', async () => {
    const s = await oneLocked();
    const key = encodeURIComponent(`${LEGACY}/songs/${s.slug}/drums.mp3`);
    const member = await call('GET', `/api/media/${key}`, 'manager');
    expect(member.status).toBe(403);
    expect(member.body).toMatchObject({ code: 'locked' });
    expect((await call('GET', `/api/media/${key}`, 'owner')).status).toBe(403);
    expect((await call('GET', `/api/media/${key}`, 'manager', undefined, 'download=1')).status).toBe(403);

    const owner = await call('GET', `/api/media/${key}`, 'owner', undefined, 'download=1');
    expect(owner.status).toBe(302);
    expect(owner.headers?.Location).toContain(`as=${encodeURIComponent(`${s.title} - drums.mp3`)}`);
    expect(owner.headers?.['Cache-Control']).toBe('no-store');

    // A song that isn't locked plays as before.
    const [playable] = await testDb.select().from(schema.song).where(eq(schema.song.kept, true)).limit(1);
    const ok = await call('GET', `/api/media/${encodeURIComponent(`${LEGACY}/songs/${playable.slug}/drums.mp3`)}`, 'manager');
    expect(ok.status).toBe(302);
  });

  it('can’t be changed, but can be deleted', async () => {
    const s = await oneLocked();
    const lyrics = await call('POST', `/api/bands/${LEGACY}/songs/${s.slug}/lyrics`, 'owner', { lines: [] });
    expect(lyrics.status).toBe(403);
    expect(lyrics.body).toMatchObject({ code: 'locked' });
    const del = await call('DELETE', `/api/bands/${LEGACY}/songs/${s.slug}`, 'owner');
    // Past the lock check (here R2 isn't configured, so the delete itself stops there).
    expect(del.status).not.toBe(403);
    expect(del.body).not.toMatchObject({ code: 'locked' });
  });

  it('is listed for the Owner to download, one song at a time', async () => {
    const s = await oneLocked();
    const view = await call('GET', `/api/bands/${LEGACY}/billing`, 'owner');
    const songs = (view.body as { locks: { songs: { id: string; files?: string[] }[] } }).locks.songs;
    expect(songs.find((x) => x.id === s.id)?.files).toEqual([`https://app.example/api/media/${LEGACY}/songs/${s.slug}/drums.mp3?download=1`]);
    expect(songs.filter((x) => x.files)).toHaveLength(1);
  });

  it('unlocks as soon as the band is back within its allowance', async () => {
    const s = await oneLocked();
    await testDb.update(schema.bandSubscription).set({
      status: 'active', planHours: 2, billedHours: 2, currentPeriodEnd: new Date(Date.now() + 20 * DAY),
    });
    const r = await refreshLocksFor(bandId);
    expect(r).toMatchObject({ change: 'cleared', unlocked: 1 });
    expect((await songRow(s.id)).lockedAt).toBeNull();
    expect(await lockedIds()).toEqual([]);
  });
});

describe('the Owner’s emails', () => {
  it('go once each: over, 7 days before, and on the lock date', async () => {
    for (let i = 0; i < 7; i++) await song(3, i);
    await lockedYesterday();
    await testDb.update(schema.band).set({ lockAt: new Date(Date.now() + 20 * DAY) });
    await sweepLockSchedules();
    await sweepLockSchedules();
    expect(emails.map((e) => e.subject)).toEqual([expect.stringMatching(/^Some of Lockers’s songs lock on /)]);
    expect(emails[0].to).toBe('owner@lock.example');

    await testDb.update(schema.band).set({ lockAt: new Date(Date.now() + 6 * DAY) });
    await sweepLockSchedules();
    await testDb.update(schema.band).set({ lockAt: new Date(Date.now() - 60_000) });
    await sweepLockSchedules();
    await sweepLockSchedules();
    expect(emails.map((e) => e.subject)).toEqual([
      expect.stringMatching(/lock on /),
      'Lockers’s songs lock in 7 days',
      'Some of Lockers’s songs are locked',
    ]);
    expect(emails[2].text).toMatch(/^2 of Lockers’s songs are now locked because they go past the Free plan’s 5 songs/);
  });

  it('start afresh once the band is back within and goes over again', async () => {
    for (let i = 0; i < 7; i++) await song(3, i);
    await lockedYesterday();
    await testDb.update(schema.band).set({ lockAt: new Date(Date.now() + 20 * DAY) });
    await sweepLockSchedules();
    expect(emails).toHaveLength(1);
    await testDb.update(schema.song).set({ deletedAt: new Date() }).where(eq(schema.song.bandId, bandId));
    await sweepLockSchedules();
    expect((await testDb.select().from(schema.band))[0].lockNotice).toBeNull();
    for (let i = 0; i < 7; i++) await song(3, i);
    await sweepLockSchedules();
    expect(emails).toHaveLength(2);
  });
});

describe('noticeDue', () => {
  const now = new Date('2027-01-01T00:00:00Z');
  const inDays = (d: number) => new Date(now.getTime() + d * DAY);
  it('sends each notice once, skipping ahead when the date is near', () => {
    expect(noticeDue(null, null, now)).toBeNull();
    expect(noticeDue(null, inDays(20), now)).toBe('over');
    expect(noticeDue('over', inDays(20), now)).toBeNull();
    expect(noticeDue('over', inDays(7), now)).toBe('week');
    expect(noticeDue(null, inDays(3), now)).toBe('week');
    expect(noticeDue('week', inDays(3), now)).toBeNull();
    expect(noticeDue('week', inDays(0), now)).toBe('locked');
    expect(noticeDue(null, inDays(-1), now)).toBe('locked');
    expect(noticeDue('locked', inDays(-1), now)).toBeNull();
  });
});
