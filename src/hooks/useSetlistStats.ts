import { useEffect, useMemo, useState } from 'react';
import type { SetlistEntry } from '../audio/types';
import { useBandStore } from '../store/bandStore';
import { useSetlistStore } from '../store/setlistStore';
import { useSongStore } from '../store/songStore';
import { dataUrl } from '../utils/url';

export interface SetlistStats {
  count: number;
  seconds: number;
}

/**
 * How many songs each setlist has and how long it runs, by id. The index
 * holds only names, so this reads each setlist; one that can't be read is
 * left out.
 */
export function useSetlistStats(): Record<string, SetlistStats> {
  const bandId = useBandStore((s) => s.currentBand?.id);
  const index = useSetlistStore((s) => s.index);
  const manifest = useSongStore((s) => s.manifest);
  const [entries, setEntries] = useState<Record<string, SetlistEntry[]>>({});

  useEffect(() => {
    if (!bandId || !index) return;
    let cancelled = false;
    void Promise.all(index.map(async ({ id }): Promise<[string, SetlistEntry[]] | null> => {
      try {
        const res = await fetch(dataUrl(`${bandId}/setlists/${id}.json`));
        return res.ok ? [id, (await res.json()).entries ?? []] : null;
      } catch {
        return null;
      }
    })).then((found) => {
      if (!cancelled) setEntries(Object.fromEntries(found.filter((f) => f !== null)));
    });
    return () => { cancelled = true; };
  }, [bandId, index]);

  return useMemo(() => {
    const lengths = new Map((manifest?.songs ?? []).map((s) => [s.id, s.durationSeconds ?? 0]));
    const out: Record<string, SetlistStats> = {};
    for (const [id, list] of Object.entries(entries)) {
      const songs = list.flatMap((e) => (e.type === 'song' && lengths.has(e.songId) ? [lengths.get(e.songId)!] : []));
      out[id] = { count: songs.length, seconds: songs.reduce((a, b) => a + b, 0) };
    }
    return out;
  }, [entries, manifest]);
}
