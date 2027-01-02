import type { SongManifestEntry } from '../audio/types';
import { songConfigSchema } from '../config/schema';
import { stemUrl } from '../audio/mediaUrls';
import { prefetchStem } from '../audio/stemPrefetch';
import { fetchDoc } from '../utils/docRevs';
import { r2Url } from '../utils/url';
import { canPrefetchMedia } from './prefetch';

const started = new Set<string>();

/**
 * Download a song's audible stems before it's opened (the next song in a
 * setlist), so opening it only has to decode. Wi-Fi only (`canPrefetchMedia`).
 * The service worker keeps them; stems without a content version aren't
 * kept, so they're skipped.
 */
export async function downloadSongAhead(bandId: string, entry: SongManifestEntry): Promise<void> {
  if (entry.locked || !canPrefetchMedia()) return;
  const key = `${bandId}/songs/${entry.id}/config.json`;
  if (started.has(key)) return;
  started.add(key);
  try {
    const res = await fetchDoc(key);
    if (!res.ok) return;
    const config = songConfigSchema.parse(await res.json());
    const base = entry.audioBasePath ?? r2Url(`${bandId}/songs/${entry.id}`);
    for (const stem of config.stems) {
      if (stem.defaultVolume === 0 || !config.mediaVersions?.[stem.file]) continue;
      prefetchStem(stemUrl(base, stem.file, config.mediaVersions));
    }
  } catch {
    started.delete(key);
  }
}

/** Runs `fn` once the page is idle; Safari has no idle callback, so after a short wait there. */
export function whenIdle(fn: () => void, timeout = 5000): void {
  if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(fn, { timeout });
  else window.setTimeout(fn, 1500);
}
