import type { ChordEvent } from './chordsTypes';
import type { TapMapEntry, TimeSignatureEntry } from './types';
import { beatGrid, cellFor, type GridLine } from './chordGrid';

/** One beat of a bar. `symbol` is set where a chord is written. */
export interface ChartCell {
  time: number;
  symbol?: string;
  /** Sounds on the "and" before this beat (written here, chart style). */
  push?: boolean;
}

export interface ChartBar {
  /** 1-based, in played order. */
  number: number;
  start: number;
  /** Start of the next bar, or the end of the last bar's beats. */
  end: number;
  cells: ChartCell[];
  /** Set on the first bar of a section. */
  section?: string;
  /** The chord still ringing when the bar starts, when its first beat has none. */
  held?: string;
}

/** Chords with no beat grid under them: before the first tap, after the last, or no tapMap. */
export interface FreeBlock {
  chords: ChordEvent[];
}

export type ChartItem = { kind: 'bar'; bar: ChartBar } | { kind: 'free'; free: FreeBlock };

/**
 * The chord track as a chart: bars of beat cells, in played order.
 *
 * Bars and beats come from the tapMap (`beatGrid`), and each chord goes in
 * the cell it's written in (`cellFor`): a chord on the "and" is a push,
 * written on the next beat. The last tap starts a final bar (the song's
 * last chord usually lands there), as long as the bar before it. Chords
 * with no grid under them are gathered into free blocks.
 */
export function buildChart(
  chords: ChordEvent[],
  tapMap: TapMapEntry[] | undefined,
  timeSignatureMap: TimeSignatureEntry[] = [],
): ChartItem[] {
  const sorted = [...chords].sort((a, b) => a.time - b.time);
  const grid = beatGrid(tapMap, timeSignatureMap);
  const barStarts = grid.flatMap((l, i) => (l.bar ? [i] : []));
  if (barStarts.length === 0) return sorted.length ? [{ kind: 'free', free: { chords: sorted } }] : [];

  const bars = makeBars(grid, barStarts);
  // Grid index → [bar, beat].
  const where = new Map<number, [number, number]>();
  bars.forEach((bar, b) => bar.cells.forEach((_, k) => { if (k < bar.gridCount) where.set(bar.gridFrom + k, [b, k]); }));

  const before: ChordEvent[] = [];
  const after: ChordEvent[] = [];
  for (const c of sorted) {
    const cell = cellFor(c.time, grid);
    const at = cell && where.get(cell.index);
    if (!cell || !at) {
      (c.time < grid[0].time ? before : after).push(c);
      continue;
    }
    // A later chord in the same cell wins: it's the one that's heard.
    bars[at[0]].cells[at[1]] = { time: bars[at[0]].cells[at[1]].time, symbol: c.symbol, ...(cell.push ? { push: true } : {}) };
  }

  let ringing: string | undefined = before[before.length - 1]?.symbol;
  const items: ChartItem[] = [];
  if (before.length) items.push({ kind: 'free', free: { chords: before } });
  bars.forEach((b, i) => {
    const bar: ChartBar = { number: i + 1, start: b.start, end: b.end, cells: b.cells };
    if (b.section) bar.section = b.section;
    if (!b.cells[0].symbol && ringing) bar.held = ringing;
    for (const cell of b.cells) if (cell.symbol) ringing = cell.symbol;
    items.push({ kind: 'bar', bar });
  });
  if (after.length) items.push({ kind: 'free', free: { chords: after } });
  return items;
}

interface RawBar {
  start: number;
  end: number;
  cells: ChartCell[];
  section?: string;
  /** Where its beats start in the grid, and how many of its cells are real grid lines. */
  gridFrom: number;
  gridCount: number;
}

function makeBars(grid: GridLine[], barStarts: number[]): RawBar[] {
  const bars: RawBar[] = [];
  barStarts.forEach((from, i) => {
    const to = barStarts[i + 1];
    const line = grid[from];
    if (to !== undefined) {
      const lines = grid.slice(from, to);
      bars.push({
        start: line.time,
        end: grid[to].time,
        cells: lines.map((l) => ({ time: l.time })),
        section: line.label,
        gridFrom: from,
        gridCount: lines.length,
      });
      return;
    }
    // The last tap: a final bar as long as the one before, beats spread evenly.
    const prev = bars[bars.length - 1];
    const beats = prev ? prev.cells.length : 4;
    const beatLen = prev ? (prev.end - prev.start) / prev.cells.length : 0.5;
    bars.push({
      start: line.time,
      end: line.time + beats * beatLen,
      cells: Array.from({ length: beats }, (_, k) => ({ time: line.time + k * beatLen })),
      section: line.label,
      gridFrom: from,
      gridCount: 1,
    });
  });
  return bars;
}

/** Just the bars, for callers that don't show free time. */
export function chartBars(items: ChartItem[]): ChartBar[] {
  return items.flatMap((it) => (it.kind === 'bar' ? [it.bar] : []));
}

export type ChartRow = { kind: 'bars'; section?: string; bars: ChartBar[] } | { kind: 'free'; chords: ChordEvent[] };

/**
 * Bars into rows: a section always starts a row, and a row holds `perRow`
 * bars of the song's usual length. A longer bar takes more room, and moves
 * to the next row if it doesn't fit.
 */
export function chartRows(items: ChartItem[], columns: number): ChartRow[] {
  const rows: ChartRow[] = [];
  let row: Extract<ChartRow, { kind: 'bars' }> | null = null;
  let used = 0;
  for (const it of items) {
    if (it.kind === 'free') {
      rows.push({ kind: 'free', chords: it.free.chords });
      row = null;
      continue;
    }
    const n = it.bar.cells.length;
    if (!row || it.bar.section || used + n > columns) {
      row = { kind: 'bars', section: it.bar.section, bars: [] };
      rows.push(row);
      used = 0;
    }
    row.bars.push(it.bar);
    used += n;
  }
  return rows;
}
