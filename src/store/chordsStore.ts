import { create } from 'zustand';
import type { ChordEvent } from '../audio/chordsTypes';
import { phonePanelOpen, rememberPhonePanel } from '../utils/phonePanels';

/** How many seconds ahead the chord lane shows. A listener setting: the
 *  button steps through these, Cmd + scroll or a pinch sets anything between
 *  the min and max. */
export const LOOK_AHEAD_OPTIONS = [10, 15, 30] as const;
export const MIN_LOOK_AHEAD = 4;
export const MAX_LOOK_AHEAD = 60;

const LOOK_AHEAD_KEY = 'practice-portal.chordLookAhead';
const LAYOUT_KEY = 'practice-portal.chordSheetLayout';
const FOLD_KEY = 'practice-portal.chordChartFolded';

function loadFold(): boolean {
  try {
    return window.localStorage.getItem(FOLD_KEY) !== 'false';
  } catch {
    return true;
  }
}

const ZOOM_KEY = 'practice-portal.chordSheetZoom';
/** Full-screen chords zoom: steps of 10%, 50% to 200%. */
export const MIN_SHEET_ZOOM = 0.5;
export const MAX_SHEET_ZOOM = 2;

function clampZoom(z: number): number {
  return Number.isFinite(z) ? Math.round(Math.min(MAX_SHEET_ZOOM, Math.max(MIN_SHEET_ZOOM, z)) * 10) / 10 : 1;
}

function loadZoom(): number {
  try {
    const raw = window.localStorage.getItem(ZOOM_KEY);
    return raw === null ? 1 : clampZoom(parseFloat(raw));
  } catch {
    return 1;
  }
}

/** How the full-screen chords show: a bar chart, or chords over the lyrics. */
export type ChordSheetLayout = 'chart' | 'lyrics';

function loadLayout(): ChordSheetLayout {
  try {
    return window.localStorage.getItem(LAYOUT_KEY) === 'lyrics' ? 'lyrics' : 'chart';
  } catch {
    return 'chart';
  }
}

function clampLookAhead(n: number): number {
  return Math.max(MIN_LOOK_AHEAD, Math.min(MAX_LOOK_AHEAD, n));
}

function loadLookAhead(): number {
  try {
    const raw = window.localStorage.getItem(LOOK_AHEAD_KEY);
    const n = Number(raw);
    return raw !== null && Number.isFinite(n) && n > 0 ? clampLookAhead(n) : 10;
  } catch {
    return 10;
  }
}

interface ChordsState {
  /** Sorted by time. */
  chords: ChordEvent[];
  /** Whether `setChords` has run for the loaded song: tells "not loaded yet"
   *  apart from "loaded, no chords", like the lyrics store. */
  loaded: boolean;
  lookAhead: number;
  /** Phones: the lane shows when its button is on (open unless this device turned it off). */
  mobileVisible: boolean;
  /** The full-screen chart (opened from the lane's expand button). */
  fullViewOpen: boolean;
  setFullViewOpen: (open: boolean) => void;
  /** Remembered per device. */
  layout: ChordSheetLayout;
  setLayout: (layout: ChordSheetLayout) => void;
  /** The chart shows repeats folded (the default), or every bar as played. Remembered per device. */
  fold: boolean;
  setFold: (fold: boolean) => void;
  /** Size of the full-screen chart or lyrics, on screen and printed; 1 is as designed. */
  zoom: number;
  /** Clamped to MIN_SHEET_ZOOM..MAX_SHEET_ZOOM, to the nearest 10%. */
  setZoom: (zoom: number) => void;
  setChords: (chords: ChordEvent[]) => void;
  clear: () => void;
  /** Clamped to MIN_LOOK_AHEAD..MAX_LOOK_AHEAD. */
  setLookAhead: (s: number) => void;
  toggleMobileVisible: () => void;
}

export const useChordsStore = create<ChordsState>((set) => ({
  chords: [],
  loaded: false,
  lookAhead: typeof window === 'undefined' ? 10 : loadLookAhead(),
  mobileVisible: phonePanelOpen('chords'),
  fullViewOpen: false,
  setFullViewOpen: (fullViewOpen) => set({ fullViewOpen }),
  layout: typeof window === 'undefined' ? 'chart' : loadLayout(),
  setLayout: (layout) => {
    try {
      window.localStorage.setItem(LAYOUT_KEY, layout);
    } catch { /* private mode */ }
    set({ layout });
  },
  fold: typeof window === 'undefined' ? true : loadFold(),
  zoom: typeof window === 'undefined' ? 1 : loadZoom(),
  setZoom: (z) => {
    const zoom = clampZoom(z);
    try {
      window.localStorage.setItem(ZOOM_KEY, String(zoom));
    } catch { /* private mode */ }
    set({ zoom });
  },
  setFold: (fold) => {
    try {
      window.localStorage.setItem(FOLD_KEY, String(fold));
    } catch { /* private mode */ }
    set({ fold });
  },
  setChords: (raw) =>
    set({
      chords: raw.filter((c) => c.symbol.trim() !== '').sort((a, b) => a.time - b.time),
      loaded: true,
    }),
  clear: () => set({ chords: [], loaded: false, fullViewOpen: false }),
  setLookAhead: (s) => {
    const lookAhead = clampLookAhead(s);
    try {
      window.localStorage.setItem(LOOK_AHEAD_KEY, String(lookAhead));
    } catch { /* private mode */ }
    set({ lookAhead });
  },
  toggleMobileVisible: () =>
    set((s) => {
      rememberPhonePanel('chords', !s.mobileVisible);
      return { mobileVisible: !s.mobileVisible };
    }),
}));
