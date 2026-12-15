/**
 * The app's side of the offline cache (the worker is `sw/sw.ts`, the shared
 * storage `sw/store.ts`).
 *
 * On only in builds made with `VITE_OFFLINE_CACHE=1`. A build without it
 * removes a worker an earlier build installed and clears what it kept, so
 * turning the flag off is also a way to switch the cache off everywhere.
 */
import { capBytes, CAP_CHOICES, clearOffline, DEFAULT_CAP_BYTES, purgeBands, purgeSongs, setCapBytes, setLastVerified, usageBytes } from '../../sw/store';
import type { SongManifestEntry } from '../audio/types';

export const OFFLINE_CACHE_ENABLED = import.meta.env.VITE_OFFLINE_CACHE === '1';
export const OFFLINE_CAP_CHOICES = CAP_CHOICES;

const supported = () => typeof navigator !== 'undefined' && 'serviceWorker' in navigator && typeof caches !== 'undefined';

/** At startup: register the worker, or remove one left by an earlier build. */
export function setupOfflineCache(): void {
  if (!supported()) return;
  if (!OFFLINE_CACHE_ENABLED) {
    void navigator.serviceWorker.getRegistrations().then(async (regs) => {
      const ours = regs.filter((r) => (r.active ?? r.installing ?? r.waiting)?.scriptURL.endsWith('/sw.js'));
      if (ours.length === 0) return;
      await Promise.all(ours.map((r) => r.unregister()));
      await clearOffline();
    }).catch(() => undefined);
    return;
  }
  // `updateViaCache: 'none'`: every load checks for a new worker.
  void navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).catch((err) => {
    console.warn('[offline] service worker not registered:', err);
  });
  // Ask the browser to keep the cache under storage pressure (granted
  // quietly for home screen apps and sites people use a lot).
  void navigator.storage?.persist?.().catch(() => undefined);
}

/**
 * After the band list loads: when it really came from the server (not the
 * offline copy), note the check-in (offline playback stops 30 days after the
 * last one) and drop cached songs of bands no longer on it (a band left, a
 * guest link gone).
 */
export function noteBandsVerified(response: Response, bandIds: readonly string[]): void {
  if (!OFFLINE_CACHE_ENABLED || !supported()) return;
  if (response.headers.get('X-Offline-Cache')) return;
  void (async () => {
    await setLastVerified();
    await purgeBands(new Set(bandIds));
    // Online for real: bring pinned songs up to date before the next flight.
    const { usePinStore } = await import('./pinStore');
    await usePinStore.getState().refresh();
  })().catch((err) => console.warn('[offline] check-in failed:', err));
}

/**
 * After a band's song list loads from the server (not the offline copy):
 * drop what this device keeps of its locked songs (docs: locked-songs-plan).
 */
export function noteSongsVerified(response: Response, band: string, songs: readonly SongManifestEntry[]): void {
  if (!OFFLINE_CACHE_ENABLED || !supported()) return;
  if (response.headers.get('X-Offline-Cache')) return;
  const locked = new Set(songs.filter((s) => s.locked).map((s) => mediaSongKey(band, s)));
  if (!locked.size) return;
  void purgeSongs(locked).catch((err) => console.warn('[offline] dropping locked songs failed:', err));
}

/** The offline cache's key for a song: `<band>/<media folder>`, from where its audio lives. */
export function mediaSongKey(band: string, song: SongManifestEntry): string {
  const m = song.audioBasePath?.match(/\/api\/media\/([^/]+)\/songs\/([^/?]+)\/?$/);
  return m ? `${m[1]}/${m[2]}` : `${band}/${song.id}`;
}

/** Everything the offline cache holds, gone (sign-out, the Clear button). */
export async function clearOfflineCache(): Promise<void> {
  if (!supported()) return;
  await clearOffline().catch((err) => console.warn('[offline] clear failed:', err));
}

/** Bytes kept offline: pinned songs, and songs kept because they were played. */
export async function offlineUsageBytes(): Promise<{ pinned: number; played: number }> {
  const none = { pinned: 0, played: 0 };
  if (!OFFLINE_CACHE_ENABLED || !supported()) return none;
  return usageBytes().catch(() => none);
}

/** This device's cap on recently played songs (bytes). */
export async function offlineCapBytes(): Promise<number> {
  if (!OFFLINE_CACHE_ENABLED || !supported()) return DEFAULT_CAP_BYTES;
  return capBytes().catch(() => DEFAULT_CAP_BYTES);
}

/** Changes this device's cap; played songs past a lower cap go right away. */
export async function setOfflineCapBytes(bytes: number): Promise<void> {
  if (!OFFLINE_CACHE_ENABLED || !supported()) return;
  await setCapBytes(bytes).catch((err) => console.warn('[offline] could not set cap:', err));
}
