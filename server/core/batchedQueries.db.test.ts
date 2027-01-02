// @vitest-environment node
/**
 * Reads and writes done for many rows at once rather than one query per row,
 * against a migrated in-process Postgres (PGlite): each gives the same answer
 * as the one-at-a-time version did, and its query count doesn't grow with
 * the number of bands, setlists or songs.
 */
import { PGlite } from '@electric-sql/pglite';
import { citext } from '@electric-sql/pglite/contrib/citext';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import * as schema from '../db/schema';
import type { RouteDef } from './types';

let queries = 0;
const pg = await PGlite.create({ extensions: { citext } });
const testDb = drizzle(pg, { schema, logger: { logQuery: () => { queries++; } } });
vi.mock('../db/client', () => ({ db: () => testDb }));

const { entitlementFor, entitlementsFor, setStorageByLegacyIds } = await import('./billing/entitlements');
const { factsFor, factsForBands } = await import('./billing/allowance');
const { mirrorWrite, readSetlistDocumentsUnchecked } = await import('./documents');
const { inRequestTransaction, readSetlists } = await import('./store');
const { bandByLegacyId, roleHas, roleRank } = await import('./auth/can');
const { asRead, clearCache } = await import('./cache');
type Db = NonNullable<Parameters<typeof mirrorWrite>[2]>;

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2027, 0, 15);
let seq = 0;

async function counted<T>(fn: () => Promise<T>): Promise<{ result: T; queries: number }> {
  const before = queries;
  const result = await fn();
  return { result, queries: queries - before };
}

async function user() {
  const [u] = await testDb.insert(schema.appUser).values({ email: `u${++seq}@example.com` }).returning();
  return u.id;
}

async function band(ownerUserId: string, extra: Partial<typeof schema.band.$inferInsert> = {}) {
  const legacyId = `b${++seq}`;
  const [b] = await testDb.insert(schema.band).values({
    slug: legacyId, legacyId, name: `Band ${legacyId}`, colors: {} as never, ownerUserId, ...extra,
  }).returning();
  return b;
}

async function subscribe(bandId: string, status: string, extra: Partial<typeof schema.bandSubscription.$inferInsert> = {}) {
  await testDb.insert(schema.bandSubscription).values({
    bandId, stripeCustomerId: `cus_${++seq}`, status, tierId: 2, currentPeriodEnd: new Date(NOW + 10 * DAY), ...extra,
  });
}

async function comp(bandId: string, extra: Partial<typeof schema.bandComp.$inferInsert> = {}) {
  await testDb.insert(schema.bandComp).values({
    bandId, tierId: 2, reason: 'test', startsAt: new Date(NOW - DAY), endsAt: new Date(NOW + 30 * DAY), ...extra,
  });
}

beforeAll(async () => {
  await migrate(testDb, { migrationsFolder: './server/db/migrations' });
});

describe('plans for many bands at once', () => {
  it('gives every band the plan it has, and a second band of an Owner with a Free Band Portal is unpaid', async () => {
    const owner = await user();
    const freeBand = await band(owner);
    await testDb.update(schema.appUser).set({ freeBandId: freeBand.id }).where(eq(schema.appUser.id, owner));
    const second = await band(owner);
    const paid = await band(owner);
    await subscribe(paid.id, 'active');
    const grace = await band(owner);
    await subscribe(grace.id, 'past_due', { currentPeriodEnd: new Date(NOW - DAY) });
    const comped = await band(owner);
    await comp(comped.id);
    const elsewhere = await band(await user()); // an Owner with no Free Band Portal yet

    const bands = [freeBand, second, paid, grace, comped, elsewhere];
    const all = await entitlementsFor(bands, NOW);
    expect(bands.map((b) => all.get(b.id)!.state)).toEqual(['free', 'unpaid', 'paid', 'grace', 'comp', 'free']);
    for (const b of bands) expect(all.get(b.id)).toEqual(await entitlementFor(b, NOW));
  });

  it('a Free Band Portal slot holding a deleted band, or one that bought a plan, is empty', async () => {
    const owner = await user();
    const gone = await band(owner, { deletedAt: new Date(NOW - DAY) });
    await testDb.update(schema.appUser).set({ freeBandId: gone.id }).where(eq(schema.appUser.id, owner));
    const other = await band(owner);
    expect((await entitlementsFor([other], NOW)).get(other.id)!.state).toBe('free');

    const owner2 = await user();
    const bought = await band(owner2);
    await subscribe(bought.id, 'active');
    await testDb.update(schema.appUser).set({ freeBandId: bought.id }).where(eq(schema.appUser.id, owner2));
    const next = await band(owner2);
    const ents = await entitlementsFor([bought, next], NOW);
    expect(ents.get(next.id)).toMatchObject({ state: 'free', freeBandId: null });
  });

  it('takes the same number of queries for 2 bands as for 12', async () => {
    const make = async (n: number) => {
      const out = [];
      for (let i = 0; i < n; i++) {
        const b = await band(await user());
        if (i % 3 === 0) await subscribe(b.id, 'active');
        if (i % 3 === 1) await comp(b.id);
        out.push(b);
      }
      return out;
    };
    const few = await make(2);
    const many = await make(12);
    const a = await counted(() => entitlementsFor(few, NOW));
    const b = await counted(() => entitlementsFor(many, NOW));
    expect(b.queries).toBe(a.queries);
    const f = await counted(() => factsForBands(few, new Date(NOW)));
    const g = await counted(() => factsForBands(many, new Date(NOW)));
    expect(g.queries).toBe(f.queries);
    for (const x of many) expect(g.result.get(x.id)).toEqual(await factsFor(x, new Date(NOW)));
  });
});

describe('documents written and read in one statement', () => {
  it('reorders bands, an id listed twice taking its last place', async () => {
    const owner = await user();
    const [x, y, z] = [await band(owner), await band(owner), await band(owner)];
    const { queries: n } = await counted(() => mirrorWrite('registry.json', {
      bands: [{ id: z.legacyId }, { id: x.legacyId }, { id: y.legacyId }, { id: z.legacyId }],
    }, testDb as unknown as Db));
    const rows = await testDb.select({ id: schema.band.id, position: schema.band.position }).from(schema.band);
    const at = (id: string) => rows.find((r) => r.id === id)!.position;
    expect([at(x.id), at(y.id), at(z.id)]).toEqual([1, 2, 3]);
    expect(n).toBeLessThanOrEqual(3); // begin, the update, commit
  });

  it('reorders setlists, and reads them all at once in that order without deleted ones', async () => {
    const b = await band(await user());
    const ids = ['setlist-a', 'setlist-b', 'setlist-c', 'setlist-gone'];
    for (const id of ids) {
      await testDb.insert(schema.setlist).values({
        bandId: b.id, slug: id, name: id, config: { id, name: id, entries: [] },
        ...(id === 'setlist-gone' ? { deletedAt: new Date(NOW) } : {}),
      });
    }
    await mirrorWrite(`${b.legacyId}/setlists/index.json`, {
      setlists: [{ id: 'setlist-c' }, { id: 'setlist-a' }, { id: 'setlist-b' }],
    }, testDb as unknown as Db);
    const docs = await counted(() => readSetlistDocumentsUnchecked(b.legacyId!, testDb as unknown as Db));
    expect(docs.result.map((d) => d.id)).toEqual(['setlist-c', 'setlist-a', 'setlist-b']);
    expect(docs.queries).toBe(1);

    // Inside a request, as a song rename or delete reads them: keys, and copies safe to change.
    const route = { name: 'test.read' } as RouteDef;
    const read = await inRequestTransaction(route, { bandId: b.legacyId! }, undefined, () => readSetlists<{ name: string }>(b.legacyId!));
    expect(read.map((r) => r.key)).toEqual(['c', 'a', 'b'].map((s) => `${b.legacyId}/setlists/setlist-${s}.json`));
    read[0].data.name = 'changed';
    const [stored] = await testDb.select({ config: schema.setlist.config }).from(schema.setlist).where(eq(schema.setlist.slug, 'setlist-c'));
    expect((stored.config as { name: string }).name).toBe('setlist-c');
  });

  it('sets many bands’ storage counters in one statement', async () => {
    const owner = await user();
    const [p, q] = [await band(owner), await band(owner)];
    const { queries: n } = await counted(() => setStorageByLegacyIds(new Map([[p.legacyId!, 1234.4], [q.legacyId!, -5]])));
    const rows = await testDb.select({ id: schema.band.id, bytes: schema.band.storageBytes }).from(schema.band);
    expect(rows.find((r) => r.id === p.id)!.bytes).toBe(1234);
    expect(rows.find((r) => r.id === q.id)!.bytes).toBe(0);
    expect(n).toBe(1);
  });
});

describe('rarely changing rows, cached', () => {
  it('reads the role tables once for every permission check', async () => {
    clearCache();
    const first = await counted(() => roleHas('owner', 'song.create'));
    expect(first.result).toBe(true);
    expect(first.queries).toBe(2);
    const more = await counted(async () => [
      await roleHas('member', 'song.create'), await roleHas('editor', 'song.content.write'), await roleRank('manager'),
    ]);
    expect(more.result).toEqual([false, true, 1]);
    expect(more.queries).toBe(0);
  });

  it('a read request takes a band from the cache, a write reads it fresh', async () => {
    const b = await band(await user());
    clearCache();
    await asRead(() => bandByLegacyId(b.legacyId!));
    const again = await counted(() => asRead(() => bandByLegacyId(b.legacyId!)));
    expect(again.queries).toBe(0);

    await testDb.update(schema.band).set({ name: 'Renamed' }).where(eq(schema.band.id, b.id));
    // A write never sees the copy from before its change...
    expect((await bandByLegacyId(b.legacyId!)).name).toBe('Renamed');
    // ...and once it's done (the API clears the cache after every write), neither does a read.
    clearCache();
    expect((await asRead(() => bandByLegacyId(b.legacyId!))).name).toBe('Renamed');

    await testDb.update(schema.band).set({ deletedAt: new Date() }).where(eq(schema.band.id, b.id));
    clearCache();
    await expect(asRead(() => bandByLegacyId(b.legacyId!))).rejects.toThrow('Band not found');
  });

  it('a read request takes plans from the cache; a write, or a caller with its own clock, decides afresh', async () => {
    const owner = await user();
    const [x, y] = [await band(owner), await band(owner)];
    await testDb.update(schema.appUser).set({ freeBandId: x.id }).where(eq(schema.appUser.id, owner));
    clearCache();
    const states = async () => [...(await entitlementsFor([x, y])).values()].map((e) => e.state);
    expect(await asRead(states)).toEqual(['free', 'unpaid']);
    const again = await counted(() => asRead(states));
    expect(again.queries).toBe(0);

    await subscribe(y.id, 'active', { currentPeriodEnd: new Date(Date.now() + 10 * DAY) });
    expect(await states()).toEqual(['free', 'paid']);
    expect((await asRead(() => entitlementsFor([x, y], Date.now()))).get(y.id)!.state).toBe('paid');
    clearCache();
    expect(await asRead(states)).toEqual(['free', 'paid']);
  });
});
