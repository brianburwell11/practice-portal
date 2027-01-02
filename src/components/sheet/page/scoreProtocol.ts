/**
 * The messages between the page (`scoreClient.ts`) and the score worker
 * (`score.worker.ts` / `scoreHost.ts`). Types only.
 */
import type { EngineTimings, MeasureRect, ScoreLayout, ScoreSource } from './museEncoreEngine';

/**
 * Everything the page reads about a laid out score, sent after each change
 * (opening, hiding parts, a new layout, a transposition), so reading it is
 * never a round trip.
 */
export interface ScoreSnapshot {
  /** Bumped on every change; drawing asked for at an older one is skipped. */
  rev: number;
  /** Page sizes in inches. */
  pageSizes: { width: number; height: number }[];
  measureRects: (MeasureRect | null)[];
  beatStarts: (number | null)[];
  firstBeatX: number | null;
  headerLeft: number | null;
  /** The inked rows of page 0 in inches: the 'line' layout only. */
  contentBounds: { top: number; bottom: number } | null;
  parts: { name: string; hiddenInSource: boolean }[];
  transposition: number;
  timings: EngineTimings;
}

/** A region of a page, in canvas pixels at the drawing's dpi. */
export interface Region {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PanelResult {
  /** Null while the start of the score is in view (no panel). */
  panel: { width: number; key: string; bitmap: ImageBitmap | null } | null;
}

export type ScoreRequest =
  | { op: 'preload' }
  | { op: 'open'; source: ScoreSource; layout: ScoreLayout; semitones: number }
  | { op: 'close' }
  | { op: 'hideParts'; hidden: number[] }
  | { op: 'relayout'; layout: ScoreLayout }
  | { op: 'transpose'; semitones: number }
  | { op: 'beatXs'; items: [index: number, beats: number][] }
  | { op: 'tile'; rev: number; page: number; dpi: number; region: Region }
  | {
    op: 'panel';
    rev: number;
    dpi: number;
    /** Inches into the page. */
    left: number;
    top: number;
    shownKey?: string;
    /** The band of the panel kept: from `y` (px) down, `width` × `height` px. */
    crop: { y: number; width: number; height: number };
  };

export type ToHost =
  | { kind: 'call'; id: number; scoreId: number; req: ScoreRequest }
  | { kind: 'cancel'; ids: number[] };

/** A call that was cancelled, or overtaken by a later one of its kind, before it ran. */
export const SUPERSEDED = 'superseded';

export type FromHost =
  | { id: number; ok: true; result: unknown }
  | { id: number; ok: false; error: string };
