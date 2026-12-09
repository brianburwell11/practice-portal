import type { TapMapEntry } from '../../audio/types';
import type { UnfoldedStep } from '../../audio/unfoldRepeats';

/**
 * The score's playing order with the beat map's measure links applied: one
 * step per tapped measure, for when the recording doesn't follow the chart
 * (an extra vamp, a cut, a jump that isn't written).
 *
 * A measure or section tap with `scoreMeasure` shows that written measure,
 * then the score carries on in its own order (`unfolded`, repeats unfolded)
 * from there. Of the passes through that measure, it takes the next one
 * from where the score had got to, or else the last one before it, so an
 * extra time round a vamp lands on its last written pass and then goes on
 * past it.
 *
 * Without any links, `unfolded` comes back as it is.
 */
export function applyScoreJumps(
  unfolded: readonly UnfoldedStep[],
  writtenCount: number,
  tapMap: readonly TapMapEntry[] | undefined,
): UnfoldedStep[] {
  const downbeats = (tapMap ?? []).filter((t) => t.type === 'measure' || t.type === 'section');
  if (!downbeats.some((t) => t.scoreMeasure !== undefined)) return unfolded as UnfoldedStep[];
  const order: readonly UnfoldedStep[] = unfolded.length > 0
    ? unfolded
    : Array.from({ length: writtenCount }, (_, i) => ({ srcIndex: i, pass: 1 }));
  if (order.length === 0) return unfolded as UnfoldedStep[];

  // null: past the end of the score, until a later link brings it back.
  const steps: (UnfoldedStep | null)[] = [];
  let next = 0;
  for (const tap of downbeats) {
    const target = tap.scoreMeasure === undefined ? -1 : passOf(order, tap.scoreMeasure, next);
    if (target >= 0) {
      steps.push({ ...order[target], cause: 'jump' });
      next = target + 1;
    } else {
      steps.push(next < order.length ? order[next] : null);
      next++;
    }
  }

  while (steps.length > 0 && steps[steps.length - 1] === null) steps.pop();
  // A gap past the end before a link back holds on the last measure.
  let last: UnfoldedStep = order[order.length - 1];
  return steps.map((s) => (s ? (last = s) : last));
}

/** The pass through written measure `written` at or after `from`, else the last one before it; -1 if it's never played. */
function passOf(order: readonly UnfoldedStep[], written: number, from: number): number {
  let before = -1;
  for (let i = 0; i < order.length; i++) {
    if (order[i].srcIndex !== written) continue;
    if (i >= from) return i;
    before = i;
  }
  return before;
}

/** The score's own order as the sheet music view knows it: repeats unfolded (empty without repeats) and its measure count. */
export interface ScoreOrder {
  steps: readonly UnfoldedStep[];
  writtenCount: number;
}

/**
 * The score measure (1-based) each tap shows, links applied; null for beats
 * and for measures past the end of the score. Without the score's order
 * (`null`), it counts straight through the score from measure 1.
 */
export function tapScoreMeasures(tapMap: readonly TapMapEntry[], score: ScoreOrder | null): (number | null)[] {
  const downbeats = tapMap.filter((t) => t.type !== 'beat');
  const longest = downbeats.reduce((n, t) => Math.max(n, (t.scoreMeasure ?? -1) + 1), downbeats.length);
  const writtenCount = score ? score.writtenCount : longest;
  const unfolded = score?.steps ?? [];
  const order = unfolded.length > 0 ? unfolded : Array.from({ length: writtenCount }, (_, i) => ({ srcIndex: i, pass: 1 }));
  const steps = applyScoreJumps(order, writtenCount, tapMap);
  let k = 0;
  return tapMap.map((t) => {
    if (t.type === 'beat') return null;
    const step = steps[k++];
    return step ? step.srcIndex + 1 : null;
  });
}
