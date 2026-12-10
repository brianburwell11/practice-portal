import type { ChartBar, ChartItem, FreeBlock } from './chordChart';
import type { ChordEvent } from './chordsTypes';

/** An ending: the bars played on these passes (1-based) in place of the others. */
export interface FoldEnding {
  passes: number[];
  bars: ChartBar[];
}

/**
 * A section as written once: its bars, played `times` times, and its
 * endings (none when every pass is the same). The bars shown are the first
 * pass's.
 */
export interface FoldGroup {
  kind: 'group';
  section?: string;
  body: ChartBar[];
  endings: FoldEnding[];
  times: number;
}

export type FoldItem = FoldGroup | { kind: 'free'; free: FreeBlock };

/** Where a played bar is drawn: in its group's body or one of its endings, on which pass. */
export interface FoldSpot {
  group: number;
  /** 'body', or the index of the ending. */
  slot: 'body' | number;
  index: number;
  /** 1-based. */
  pass: number;
}

export interface FoldedChart {
  items: FoldItem[];
  /** Played bar number to where it's drawn. */
  at: Map<number, FoldSpot>;
}

/** Most bars an ending can be, as a share of its section: more is a different section. */
const MAX_ENDING_SHARE = 0.25;
/** Fewest bars left in a section's repeat when one is split in two. */
const MIN_HALF = 2;

/**
 * The chart in played order, with repeats folded when `fold` is on:
 *
 * - Back-to-back sections with the same name (numbers aside: "Verse 1",
 *   "Verse 2") and the same bars become one, played ×N. When they differ
 *   only in their last bar or two, those are 1st and 2nd endings.
 * - A section that's the same bars twice (or four times) becomes those bars,
 *   repeated.
 *
 * Bars are the same when the same chord sounds on every beat (a chord held
 * from before counts as written) and their pushes match. Off, every section
 * is a group played once.
 */
export function foldChart(items: ChartItem[], fold = true): FoldedChart {
  const sections = splitSections(items);
  // The last tap's bar (where the final chord rings) stands alone, so the
  // last section can match the one before it.
  const last = sections[sections.length - 1];
  if (fold && last?.kind === 'bars' && last.bars.length > 1) sections.push({ kind: 'bars', bars: [last.bars.pop()!] });
  const out: FoldItem[] = [];
  const at = new Map<number, FoldSpot>();
  let i = 0;
  while (i < sections.length) {
    const s = sections[i];
    if (s.kind === 'free') {
      out.push(s);
      i++;
      continue;
    }
    // Take the following sections that repeat this one.
    let passes = [s.bars];
    let names = [s.section];
    let folded = fold ? foldPasses(passes) : null;
    if (fold) {
      for (let j = i + 1; j < sections.length; j++) {
        const next = sections[j];
        if (next.kind === 'free' || baseName(next.section) !== baseName(s.section)) break;
        const tried = foldPasses([...passes, next.bars]);
        if (!tried) break;
        passes = [...passes, next.bars];
        names = [...names, next.section];
        folded = tried;
      }
    }
    // One pass: maybe the same bars twice, with or without endings. Not a
    // section that's one chord throughout: that's a held run (see foldRows).
    if (fold && passes.length === 1 && !oneChord(s.bars)) {
      const two = halve(s.bars);
      const f = two && foldPasses(two);
      if (two && f) {
        passes = two;
        folded = f;
      }
    }
    // Exact repeats split further while the halves still match: 4 bars ×4.
    // Not one chord throughout: that's a held run (see foldRows).
    while (fold && folded && passes.length > 1 && folded.endings.length === 0 && !oneChord(folded.body)) {
      const finer = passes.flatMap((p) => halve(p) ?? []);
      const f = finer.length === passes.length * 2 ? foldPasses(finer) : null;
      if (!f || f.endings.length) break;
      passes = finer;
      folded = f;
    }
    const g = folded && passes.length > 1 ? folded : { body: s.bars, endings: [] };
    const group: FoldGroup = { kind: 'group', section: groupName(names), body: g.body, endings: g.endings, times: passes.length };
    out.push(group);
    mapPasses(at, out.length - 1, group, passes);
    i += names.length;
  }
  return { items: out, at };
}

type Section = { kind: 'bars'; section?: string; bars: ChartBar[] } | { kind: 'free'; free: FreeBlock };

/** Bars grouped by section; free time between them. */
function splitSections(items: ChartItem[]): Section[] {
  const out: Section[] = [];
  let cur: Extract<Section, { kind: 'bars' }> | null = null;
  for (const it of items) {
    if (it.kind === 'free') {
      out.push({ kind: 'free', free: it.free });
      cur = null;
      continue;
    }
    if (!cur || it.bar.section) {
      cur = { kind: 'bars', section: it.bar.section, bars: [] };
      out.push(cur);
    }
    cur.bars.push(it.bar);
  }
  return out;
}

/**
 * Passes of a section as one body with endings, or null when they aren't
 * the same section: different lengths, or differing in more than their last
 * bars. Endings shared by several passes are listed once with those passes.
 */
function foldPasses(passes: ChartBar[][]): { body: ChartBar[]; endings: FoldEnding[] } | null {
  const len = passes[0].length;
  if (passes.some((p) => p.length !== len)) return null;
  const sigs = passes.map((p) => p.map(signature));
  // How many leading bars every pass shares.
  let same = 0;
  while (same < len && sigs.every((s) => s[same] === sigs[0][same])) same++;
  if (same === len) return { body: passes[0], endings: [] };
  const endLen = len - same;
  if (endLen > Math.max(1, Math.floor(len * MAX_ENDING_SHARE)) || same === 0) return null;
  const endings: FoldEnding[] = [];
  passes.forEach((p, k) => {
    const key = sigs[k].slice(same).join('|');
    const found = endings.find((e) => e.bars.map(signature).join('|') === key);
    if (found) found.passes.push(k + 1);
    else endings.push({ passes: [k + 1], bars: p.slice(same) });
  });
  // Every pass with its own ending is no repeat at all.
  if (endings.length === passes.length && passes.length > 2) return null;
  return { body: passes[0].slice(0, same), endings };
}

/** A bar split into two halves, when long enough to leave a real repeat. */
function halve(bars: ChartBar[]): ChartBar[][] | null {
  if (bars.length % 2 || bars.length / 2 < MIN_HALF) return null;
  return [bars.slice(0, bars.length / 2), bars.slice(bars.length / 2)];
}

/** What a bar sounds like: the chord on each beat (held ones included) and its pushes. */
function signature(bar: ChartBar): string {
  let ringing = bar.held ?? '';
  return bar.cells.map((c) => {
    if (c.symbol) ringing = c.symbol;
    return (c.push ? '>' : '') + ringing;
  }).join(' ');
}

/** The chord a bar holds throughout (no change, no push), or null. */
export function sustained(bar: ChartBar): string | null {
  const beats = signature(bar).split(' ');
  return beats[0] && !beats[0].startsWith('>') && beats.every((b) => b === beats[0]) ? beats[0] : null;
}

/** Whether every bar holds the same one chord. */
function oneChord(bars: ChartBar[]): boolean {
  const first = sustained(bars[0]);
  return first !== null && bars.every((b) => sustained(b) === first);
}

/** "Verse 2" → "verse": names that differ only by number are the same section. */
function baseName(name: string | undefined): string {
  return (name ?? '').replace(/\s*\d+$/, '').trim().toLowerCase();
}

/** The folded section's name: the shared name, or the name without its numbers. */
function groupName(names: (string | undefined)[]): string | undefined {
  if (names.every((n) => n === names[0])) return names[0];
  return names[0]?.replace(/\s*\d+$/, '').trim();
}

/** Each played bar of each pass to where it's drawn. */
function mapPasses(at: Map<number, FoldSpot>, group: number, g: FoldGroup, passes: ChartBar[][]): void {
  passes.forEach((bars, k) => {
    const pass = k + 1;
    const ending = g.endings.findIndex((e) => e.passes.includes(pass));
    bars.forEach((bar, idx) => {
      if (idx < g.body.length) at.set(bar.number, { group, slot: 'body', index: idx, pass });
      else at.set(bar.number, { group, slot: ending, index: idx - g.body.length, pass });
    });
  });
}

/** A bar as drawn: which bar, its key (shared by every pass played there), and its marks. */
export interface ChartSlot {
  bar: ChartBar;
  key: string;
  repeatStart?: boolean;
  repeatEnd?: boolean;
  /** On an ending's first bar: the passes it's played on, e.g. "1." or "1, 2.". */
  ending?: string;
  /** On the end repeat of a section played more than twice: how many times. */
  times?: number;
  /** A long run of bars holding one chord, drawn as one slot: how many, and every bar's key. */
  run?: { bars: number; keys: string[] };
}

/** Runs of at least this many bars holding one chord are drawn as one slot. */
export const MIN_RUN = 8;

export type ChartRow =
  | { kind: 'bars'; group: number; section?: string; times: number; slots: ChartSlot[]; first: boolean }
  | { kind: 'free'; chords: ChordEvent[] };

/** Where a played bar is drawn, as its slot key. */
export function slotKey(spot: FoldSpot): string {
  return `${spot.group}:${spot.slot === 'body' ? 'b' : spot.slot}:${spot.index}`;
}

/**
 * Groups into rows: each group starts a row (its section and ×N on the
 * first), and a row holds `columns` beats; a longer bar moves to the next
 * row. A repeat gets its signs, and endings their pass numbers.
 */
export function foldRows(items: FoldItem[], columns: number, collapseRuns = true): ChartRow[] {
  const rows: ChartRow[] = [];
  items.forEach((it, group) => {
    if (it.kind === 'free') {
      rows.push({ kind: 'free', chords: it.free.chords });
      return;
    }
    const repeated = it.times > 1;
    const slots: ChartSlot[] = it.body.map((bar, i) => ({
      bar,
      key: `${group}:b:${i}`,
      ...(repeated && i === 0 ? { repeatStart: true } : {}),
      ...(repeated && !it.endings.length && i === it.body.length - 1 ? { repeatEnd: true, ...(it.times > 2 ? { times: it.times } : {}) } : {}),
    }));
    it.endings.forEach((e, ei) => e.bars.forEach((bar, i) => slots.push({
      bar,
      key: `${group}:${ei}:${i}`,
      ...(i === 0 ? { ending: `${e.passes.join(', ')}.` } : {}),
      // Every ending but the last goes back to the start.
      ...(ei < it.endings.length - 1 && i === e.bars.length - 1 ? { repeatEnd: true, ...(it.times > 2 ? { times: it.times } : {}) } : {}),
    })));
    let row: Extract<ChartRow, { kind: 'bars' }> | null = null;
    let used = 0;
    for (const slot of collapseRuns ? collapse(slots, it.body.length) : slots) {
      const n = slot.bar.cells.length;
      if (!row || used + n > columns) {
        row = { kind: 'bars', group, section: it.section, times: it.times, slots: [], first: !row };
        rows.push(row);
        used = 0;
      }
      row.slots.push(slot);
      used += n;
    }
  });
  return rows;
}

/**
 * Body slots (the first `bodyLength`) in runs of MIN_RUN or more bars that
 * hold one chord, as one slot each. The run keeps the first bar's start
 * sign and the last bar's end sign and count.
 */
function collapse(slots: ChartSlot[], bodyLength: number): ChartSlot[] {
  const out: ChartSlot[] = [];
  let i = 0;
  while (i < slots.length) {
    const chord = i < bodyLength ? sustained(slots[i].bar) : null;
    let j = i + 1;
    while (chord && j < bodyLength && sustained(slots[j].bar) === chord) j++;
    if (!chord || j - i < MIN_RUN) {
      out.push(slots[i]);
      i++;
      continue;
    }
    const first = slots[i];
    const last = slots[j - 1];
    out.push({
      bar: first.bar,
      key: first.key,
      ...(first.repeatStart ? { repeatStart: true } : {}),
      ...(last.repeatEnd ? { repeatEnd: true } : {}),
      ...(last.times ? { times: last.times } : {}),
      run: { bars: j - i, keys: slots.slice(i, j).map((s) => s.key) },
    });
    i = j;
  }
  return out;
}
