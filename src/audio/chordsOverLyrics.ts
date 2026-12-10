import type { ChordEvent } from './chordsTypes';
import type { LyricsLine } from './lyricsTypes';
import type { TapMapEntry } from './types';
import { lastAtOrBefore } from './chordGrid';
import { isEndMarker, isInstrumentalAnnotation, isSectionMarker } from './lyricSections';

/** A run of a lyric line with the chord (or chords) that start over it. */
export interface LyricPiece {
  chords: ChordEvent[];
  text: string;
}

/** One bar of an instrumental row: its chords, or the chord still ringing. */
export interface ChordBar {
  chords: ChordEvent[];
  held?: string;
}

export type LyricRow =
  | { kind: 'heading'; text: string; time: number }
  | { kind: 'lyric'; time: number | null; pieces: LyricPiece[] }
  | { kind: 'chords'; time: number; bars: ChordBar[] };

/** Seconds per character a line takes to sing, at most (a long gap after a
 *  short line is a break, not a slow line). */
const SEC_PER_CHAR = 0.16;
/** The least time a line is taken to last. */
const MIN_LINE_SEC = 3;
/** A chord this soon before a line starts belongs to it (taps land a bit early or late). */
const LEAD_SEC = 0.35;
/** Chords in a gap shorter than this go at the end of the line before. */
const SHORT_GAP_SEC = 4;
/** At most this many chords go at the end of a line; more get a row of their own. */
const MAX_TRAILING = 2;
/** How far before a section a line can start and still be its first line (a
 *  pickup, or a line cued early): a bar, at most this long. */
const MAX_PICKUP_SEC = 4;
/** The same with no bars to go by. */
const DEFAULT_PICKUP_SEC = 2.5;

/**
 * Chords over lyrics. Lyrics are timed by line, not word, so where a chord
 * sits in a line is an estimate: its time through the line's sung span,
 * snapped to the start of the nearest word. A line's sung span ends at the
 * next line, or sooner when that's far off (from the line's length), so
 * chords in an instrumental gap get a row of their own instead of piling
 * onto the line before. Section names from the tapMap become headings.
 *
 * Lines with no time keep their place in the lyrics, with no chords.
 *
 * Marker lines (`#VERSE`, `[Chorus]`, `#INSTRUMENTAL`, `#END`) are notes for
 * the lyrics editor and aren't shown, as in the song view; they still end
 * the line before them. When the tapMap names no sections, timed section
 * markers are the headings instead.
 */
/** A line that's sung (shown), not a marker or an instrumental break. */
function isSung(l: LyricsLine): boolean {
  return !l.instrumental && l.text.trim() !== '' && !isSectionMarker(l.text) && !isInstrumentalAnnotation(l.text) && !isEndMarker(l.text);
}

/** `#PRE-CHORUS2` or `[Verse 2]` as a heading: "Pre-chorus 2", "Verse 2". */
function markerHeading(text: string): string {
  const name = text.trim().replace(/^#|^\[|\]$/g, '').trim().replace(/(\D)(\d+)$/, '$1 $2').toLowerCase();
  return name.charAt(0).toUpperCase() + name.slice(1);
}

export function chordsOverLyrics(chords: ChordEvent[], lines: LyricsLine[], tapMap: TapMapEntry[] = []): LyricRow[] {
  const sorted = [...chords].sort((a, b) => a.time - b.time);
  const timed = lines.filter((l): l is LyricsLine & { time: number } => l.time !== null).sort((a, b) => a.time - b.time);
  const barStarts = tapMap.filter((e) => e.type !== 'beat').map((e) => e.time).sort((a, b) => a - b);
  const used = new Set<ChordEvent>();
  const rows: LyricRow[] = [];

  // Each sung line's chords, and those just after it.
  const lineChords = new Map<LyricsLine, { chords: ChordEvent[]; start: number; end: number; trailing: ChordEvent[] }>();
  timed.forEach((line, i) => {
    if (!isSung(line)) return;
    const next = timed[i + 1]?.time ?? Infinity;
    const end = Math.min(next - LEAD_SEC, line.time + Math.max(MIN_LINE_SEC, line.text.length * SEC_PER_CHAR));
    const inLine = sorted.filter((c) => !used.has(c) && c.time >= line.time - LEAD_SEC && c.time < end);
    inLine.forEach((c) => used.add(c));
    // A short gap before the next line: its few chords end this line.
    let trailing: ChordEvent[] = [];
    if (next - end < SHORT_GAP_SEC) {
      const gap = sorted.filter((c) => !used.has(c) && c.time >= end && c.time < next - LEAD_SEC);
      if (gap.length <= MAX_TRAILING) {
        trailing = gap;
        gap.forEach((c) => used.add(c));
      }
    }
    lineChords.set(line, { chords: inLine, start: line.time, end, trailing });
  });

  // Lyric rows in the lyrics' own order; untimed lines stay where they are.
  for (const line of lines) {
    if (!isSung(line)) continue;
    const placed = lineChords.get(line);
    if (!placed) {
      rows.push({ kind: 'lyric', time: null, pieces: [{ chords: [], text: line.text }] });
      continue;
    }
    rows.push({ kind: 'lyric', time: placed.start, pieces: pieces(line.text, placed.chords, placed.start, placed.end, placed.trailing) });
  }

  // The chords no line took, in runs between the lines, grouped by bar.
  const free = sorted.filter((c) => !used.has(c));
  // Runs break at lyric lines and at sections, so a heading can come between.
  const breaks = [
    ...rows.flatMap((r) => (r.kind === 'lyric' && r.time !== null ? [r.time] : [])),
    ...tapMap.filter((e) => e.type === 'section' && e.label).map((e) => e.time - LEAD_SEC),
    ...timed.filter((l) => !isSung(l)).map((l) => l.time - LEAD_SEC),
  ];
  const runs: ChordEvent[][] = [];
  for (const c of free) {
    const run = runs[runs.length - 1];
    const last = run?.[run.length - 1];
    if (!run || breaks.some((t) => t > last!.time && t <= c.time)) runs.push([c]);
    else run.push(c);
  }
  for (const run of runs) rows.push({ kind: 'chords', time: run[0].time, bars: bars(run, barStarts, sorted) });

  // Sections from the tapMap (or the lyrics' own markers, when it names
  // none), before the first row at or after them.
  const sections = tapMap.filter((e) => e.type === 'section' && e.label).map((e) => ({ text: e.label!, time: e.time }));
  const headings = sections.length
    ? sections
    : timed.filter((l) => isSectionMarker(l.text)).map((l) => ({ text: markerHeading(l.text), time: l.time }));
  const sung = [...lineChords.values()];
  for (const h of headings) {
    // A pickup, or a line cued in early, starts just before its section but
    // is sung into it: the heading goes above that line instead.
    const window = Math.min(MAX_PICKUP_SEC, barBefore(barStarts, h.time) ?? DEFAULT_PICKUP_SEC);
    const pickup = sung
      .filter((l) => l.start < h.time - LEAD_SEC && l.start >= h.time - window && l.end > h.time)
      .sort((a, b) => a.start - b.start)[0];
    rows.push({ kind: 'heading', text: h.text, time: (pickup ? pickup.start : h.time) - LEAD_SEC });
  }

  return order(rows);
}

/**
 * Rows by time, untimed lyric lines kept after the row before them, and a
 * heading dropped when no row follows it before the next heading.
 */
function order(rows: LyricRow[]): LyricRow[] {
  // Untimed lines borrow the time of the timed line before them (in lyric order).
  let lastTime = -Infinity;
  const keyed = rows.map((r, i) => {
    let t: number;
    if (r.kind === 'lyric') {
      t = r.time ?? lastTime;
      lastTime = t;
    } else t = r.time;
    // Headings sort before anything at the same time; untimed lines after.
    const rank = r.kind === 'heading' ? 0 : r.kind === 'lyric' && r.time === null ? 2 : 1;
    return { r, t, rank, i };
  });
  keyed.sort((a, b) => a.t - b.t || a.rank - b.rank || a.i - b.i);
  const out = keyed.map((k) => k.r);
  return out.filter((r, i) => r.kind !== 'heading' || (out[i + 1] && out[i + 1].kind !== 'heading'));
}

/** A line split where its chords start. */
function pieces(text: string, chords: ChordEvent[], start: number, end: number, trailing: ChordEvent[]): LyricPiece[] {
  const wordStarts = [...text.matchAll(/\S+/g)].map((m) => m.index!);
  const span = Math.max(0.001, end - start);
  // Column of each chord: its place in time, snapped to the nearest word start.
  const at = new Map<number, ChordEvent[]>();
  for (const c of chords) {
    const raw = Math.max(0, Math.min(text.length - 1, Math.round(((c.time - start) / span) * text.length)));
    let col = wordStarts.reduce((best, w) => (Math.abs(w - raw) < Math.abs(best - raw) ? w : best), wordStarts[0] ?? 0);
    // Two chords on one word: the later one stays mid-word if it can, else shares the spot.
    const taken = Math.max(-1, ...at.keys());
    if (col <= taken) col = raw > taken ? raw : taken;
    at.set(col, [...(at.get(col) ?? []), c]);
  }
  const cols = [...at.keys()].sort((a, b) => a - b);
  const out: LyricPiece[] = [];
  if (cols[0] !== 0) out.push({ chords: [], text: text.slice(0, cols[0] ?? text.length) });
  cols.forEach((col, i) => out.push({ chords: at.get(col)!, text: text.slice(col, cols[i + 1] ?? text.length) }));
  if (trailing.length) out.push({ chords: trailing, text: '' });
  return out;
}

/** Chords grouped by bar (by the tapMap's measure starts), held chords shown in bars with none. */
function bars(run: ChordEvent[], barStarts: number[], all: ChordEvent[]): ChordBar[] {
  if (barStarts.length < 2) return [{ chords: run }];
  const barOf = (t: number) => lastAtOrBefore(barStarts.map((time) => ({ time })), t + 0.05);
  const first = barOf(run[0].time);
  const last = barOf(run[run.length - 1].time);
  // Free time (before the first bar or after the last): one group.
  if (first < 0 || last >= barStarts.length - 1) return [{ chords: run }];
  const out: ChordBar[] = [];
  for (let b = first; b <= last; b++) {
    const inBar = run.filter((c) => barOf(c.time) === b);
    if (inBar.length) out.push({ chords: inBar });
    else {
      const ringing = all[lastAtOrBefore(all, barStarts[b])];
      out.push({ chords: [], ...(ringing ? { held: ringing.symbol } : {}) });
    }
  }
  return out;
}

/** Length of the bar that ends at `t` (the bar before a section), or null with no bars there. */
function barBefore(barStarts: number[], t: number): number | null {
  const i = barStarts.findIndex((b) => Math.abs(b - t) < 0.05);
  return i > 0 ? barStarts[i] - barStarts[i - 1] : null;
}
