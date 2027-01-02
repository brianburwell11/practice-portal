import { create } from 'zustand';
import type { SongConfig, SongManifest, SongManifestEntry } from '../audio/types';
import type { LoadState, StemProgress } from '../audio/loadProgress';

interface SongState {
  manifest: SongManifest | null;
  selectedSong: SongConfig | null;
  loading: boolean;
  /** The song on its way in, from the song list: its title shows as soon as it's tapped. */
  pendingSong: SongManifestEntry | null;
  /** Its config, once that's arrived: its stems show before their audio does. */
  pendingConfig: SongConfig | null;
  /** How far its load has got, stem by stem (`src/audio/loadProgress.ts`). */
  load: LoadState | null;
  /** On a first load, the waveform of the stems decoded so far. */
  partialPeaks: Float32Array | null;
  error: string | null;
  /** The song whose load failed, to retry. Null when it was the song list that failed. */
  failedSong: SongManifestEntry | null;
  setManifest: (m: SongManifest) => void;
  setSelectedSong: (s: SongConfig | null) => void;
  /** A song starts loading. */
  startLoad: (entry: SongManifestEntry) => void;
  /** Its config arrived. */
  setPendingConfig: (config: SongConfig) => void;
  /** Some of its stems moved along. */
  updateStems: (stems: Record<string, StemProgress>) => void;
  setPartialPeaks: (peaks: Float32Array) => void;
  /** The load ended, either way. */
  endLoad: () => void;
  setError: (e: string | null, failedSong?: SongManifestEntry | null) => void;
}

export const useSongStore = create<SongState>((set) => ({
  manifest: null,
  selectedSong: null,
  loading: false,
  pendingSong: null,
  pendingConfig: null,
  load: null,
  partialPeaks: null,
  error: null,
  failedSong: null,
  setManifest: (manifest) => set({ manifest }),
  setSelectedSong: (selectedSong) => set({ selectedSong }),
  startLoad: (entry) => set({
    loading: true,
    pendingSong: entry,
    pendingConfig: null,
    load: { configured: false, stems: {} },
    partialPeaks: null,
  }),
  setPendingConfig: (config) => set({
    pendingConfig: config,
    load: {
      configured: true,
      stems: Object.fromEntries(config.stems.map((s) => [s.id, { phase: 'download', fraction: 0, audible: s.defaultVolume !== 0 }])),
    },
  }),
  updateStems: (stems) => set((s) => (s.load ? { load: { ...s.load, stems: { ...s.load.stems, ...stems } } } : {})),
  setPartialPeaks: (partialPeaks) => set({ partialPeaks }),
  endLoad: () => set({ loading: false, pendingSong: null, pendingConfig: null, load: null, partialPeaks: null }),
  setError: (error, failedSong = null) => set({ error, failedSong }),
}));
