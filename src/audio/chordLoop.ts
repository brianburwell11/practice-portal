import type { ChartItem } from './chordChart';
import { slotKey, type FoldedChart } from './chordFold';

/** The part of a drawn bar inside the A/B loop, as shares of its width (0 to 1). */
export interface BarShade {
  from: number;
  to: number;
  /** The loop starts here: draw its left edge. */
  isStart: boolean;
  /** The loop ends here: draw its right edge. */
  isEnd: boolean;
}

/** A loop end this close to a beat (in beats) is on it. */
const BEAT_SNAP = 0.02;

/** Where `t` (seconds) falls in a bar, in beats from its downbeat. */
function beatPosition(t: number, cells: readonly { time: number }[], end: number): number {
  const n = cells.length;
  if (t <= cells[0].time) return 0;
  if (t >= end) return n;
  let k = 0;
  while (k + 1 < n && cells[k + 1].time <= t) k++;
  const next = cells[k + 1]?.time ?? end;
  const pos = k + (t - cells[k].time) / Math.max(0.001, next - cells[k].time);
  const near = Math.round(pos);
  return Math.abs(pos - near) < BEAT_SNAP ? near : pos;
}

/**
 * How much of each drawn bar the loop from `a` to `b` (seconds) covers, by
 * slot key, as the sheet music shades it. Bars are walked in played order;
 * a slot drawn once for several played bars (a folded repeat) covers all of
 * them. Empty without a whole loop.
 */
export function chartLoopShades(
  items: readonly ChartItem[],
  folded: FoldedChart,
  a: number | null,
  b: number | null,
): Map<string, BarShade> {
  const out = new Map<string, BarShade>();
  if (a === null || b === null || b <= a) return out;
  const bars = items.flatMap((it) => (it.kind === 'bar' && it.bar.cells.length > 0 ? [it.bar] : []));
  const inLoop = bars.filter((bar) => bar.end > a && bar.start < b);
  inLoop.forEach((bar, i) => {
    const n = bar.cells.length;
    const from = beatPosition(a, bar.cells, bar.end) / n;
    const to = beatPosition(b, bar.cells, bar.end) / n;
    if (to <= from) return;
    const spot = folded.at.get(bar.number);
    if (!spot) return;
    const key = slotKey(spot);
    const isStart = i === 0;
    const isEnd = i === inLoop.length - 1;
    const prev = out.get(key);
    if (prev) {
      prev.from = Math.min(prev.from, from);
      prev.to = Math.max(prev.to, to);
      prev.isStart ||= isStart;
      prev.isEnd ||= isEnd;
    } else {
      out.set(key, { from, to, isStart, isEnd });
    }
  });
  return out;
}
