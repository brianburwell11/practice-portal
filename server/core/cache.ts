/**
 * A short-lived in-memory cache for reads that hit Postgres on every request:
 * documents (`/api/data`), media access checks, session and guest-link
 * lookups, page titles, and rarely changing rows: the role tables, bands by
 * id, and each band's plan. Neon is a network hop away and can take
 * 0.4 to 2 s per query when cold; a warm cache answers in microseconds.
 *
 * Correctness rules:
 * - Entries live at most `TTL_MS` (30 s), so even a write this process never
 *   sees (a script, another machine) is picked up within that. The one
 *   exception is the role tables (`roleTables` in auth/can.ts), seed rows
 *   kept 5 minutes.
 * - Rows a write handler may change and read back (bands, plans) are cached
 *   only while serving a read (`memoOnRead`), never during a write or a job.
 * - Every write request clears everything (`clearCache`, called by the API
 *   adapter after any non-GET request, and after the sign-in routes, which
 *   write on GET). Writes are rare admin actions; reads dominate.
 * - Keys include who is asking wherever the answer depends on it, so one
 *   person's permissions never answer for another.
 * - Concurrent misses share one lookup (the promise is cached), and a
 *   failed lookup is never kept.
 * - Values are cloned on the way out, so a caller can't change what the next
 *   one gets.
 *
 * This relies on a single server process. With more than one machine each
 * would keep its own cache, and a write on one would be invisible to the
 * others for up to `TTL_MS`.
 */

import { AsyncLocalStorage } from 'node:async_hooks';

export const TTL_MS = 30_000;
const MAX_ENTRIES = 1000;

interface Entry {
  value: Promise<unknown>;
  expires: number;
}

const entries = new Map<string, Entry>();
let now = () => Date.now();

/**
 * The cached value for `key`, or the result of `load()` (cached for `ttlMs`).
 * Rejections aren't cached.
 */
export async function memo<T>(key: string, load: () => Promise<T>, ttlMs = TTL_MS): Promise<T> {
  const hit = entries.get(key);
  if (hit && hit.expires > now()) {
    // Most recently used goes last.
    entries.delete(key);
    entries.set(key, hit);
    return structuredClone(await hit.value) as T;
  }
  if (hit) entries.delete(key);

  const value = load();
  const entry: Entry = { value, expires: now() + ttlMs };
  entries.set(key, entry);
  // Evict the least recently used past the cap.
  while (entries.size > MAX_ENTRIES) entries.delete(entries.keys().next().value!);
  // A failed load isn't kept (only if it's still this entry: a clear may have
  // replaced it).
  value.catch(() => { if (entries.get(key) === entry) entries.delete(key); });
  return structuredClone(await value) as T;
}

const reading = new AsyncLocalStorage<true>();

/**
 * Run `fn` as a read: a GET request that writes nothing. The API adapter
 * wraps such requests in this, so `memoOnRead` may answer from the cache.
 */
export function asRead<T>(fn: () => Promise<T>): Promise<T> {
  return reading.run(true, fn);
}

/**
 * `memo`, but only while serving a read (`asRead`). A write request, a job or
 * a script loads fresh, so a handler that changes a row and reads it back
 * never sees the copy from before its change.
 */
export function memoOnRead<T>(key: string, load: () => Promise<T>, ttlMs = TTL_MS): Promise<T> {
  return reading.getStore() ? memo(key, load, ttlMs) : load();
}

/** Forget everything: after any write. */
export function clearCache(): void {
  entries.clear();
}

/** For tests. */
export const cacheForTests = {
  size: () => entries.size,
  setClock(clock: () => number) { now = clock; },
  resetClock() { now = () => Date.now(); },
};

/**
 * The part of a cache key that says who is asking: the user, whether they
 * read as a site admin, the bands their guest links open, and the songs and
 * setlists their song and setlist links open.
 */
export function viewerKey(viewer: {
  userId?: string; siteAdmin?: boolean; guestBandIds?: string[]; guestItems?: { scope: string; targetId: string }[];
}): string {
  const guests = viewer.guestBandIds?.length ? [...viewer.guestBandIds].sort().join(',') : '';
  const items = viewer.guestItems?.length ? viewer.guestItems.map((i) => `${i.scope}:${i.targetId}`).sort().join(',') : '';
  return `${viewer.userId ?? '-'}|${viewer.siteAdmin ? 'admin' : ''}|${guests}${items ? `|${items}` : ''}`;
}
