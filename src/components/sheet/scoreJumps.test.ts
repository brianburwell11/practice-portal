import { describe, expect, it } from 'vitest';
import type { TapMapEntry } from '../../audio/types';
import type { UnfoldedStep } from '../../audio/unfoldRepeats';
import { songConfigSchema } from '../../config/schema';
import { applyScoreJumps, tapScoreMeasures } from './scoreJumps';

/** One measure tap per entry, `scoreMeasure` where a number is given. */
const taps = (...links: (number | undefined)[]): TapMapEntry[] =>
  links.map((m, i) => (m === undefined ? { time: i, type: 'measure' } : { time: i, type: 'measure', scoreMeasure: m }));
const written = (steps: UnfoldedStep[]) => steps.map((s) => s.srcIndex);
const order = (...src: number[]): UnfoldedStep[] => {
  const seen = new Map<number, number>();
  return src.map((srcIndex) => {
    const pass = (seen.get(srcIndex) ?? 0) + 1;
    seen.set(srcIndex, pass);
    return { srcIndex, pass };
  });
};

describe('applyScoreJumps', () => {
  it('leaves the order alone without links', () => {
    const unfolded = order(0, 1, 2, 1, 2);
    expect(applyScoreJumps(unfolded, 3, taps(undefined, undefined))).toBe(unfolded);
    expect(applyScoreJumps([], 3, undefined)).toEqual([]);
  });

  it('goes back for a vamp in a score without repeats, then carries on', () => {
    // Written 0..5; the band plays 2 3 twice.
    const out = applyScoreJumps([], 6, taps(undefined, undefined, undefined, undefined, 2, undefined, undefined, undefined));
    expect(written(out)).toEqual([0, 1, 2, 3, 2, 3, 4, 5]);
    expect(out[4].cause).toBe('jump');
  });

  it('lands an extra time round a repeat on its last pass, then goes past it', () => {
    // Written 0 |: 1 2 :| 3; the band plays the repeat three times.
    const unfolded = order(0, 1, 2, 1, 2, 3);
    const out = applyScoreJumps(unfolded, 4, taps(undefined, undefined, undefined, undefined, undefined, 1, undefined, undefined));
    expect(written(out)).toEqual([0, 1, 2, 1, 2, 1, 2, 3]);
    expect(out[5].pass).toBe(2);
  });

  it('cuts forward', () => {
    expect(written(applyScoreJumps([], 8, taps(undefined, undefined, 5, undefined)))).toEqual([0, 1, 5, 6]);
  });

  it('takes the next pass of a repeated measure when jumping forward', () => {
    const unfolded = order(0, 1, 2, 1, 2, 3);
    const out = applyScoreJumps(unfolded, 4, taps(undefined, 2, undefined, undefined));
    expect(out.map((s) => [s.srcIndex, s.pass])).toEqual([[0, 1], [2, 1], [1, 2], [2, 2]]);
  });

  it('can start anywhere', () => {
    expect(written(applyScoreJumps([], 6, taps(3, undefined, undefined)))).toEqual([3, 4, 5]);
  });

  it('works from a section tap and ignores links on beats', () => {
    const map: TapMapEntry[] = [
      { time: 0, type: 'section', label: 'A' },
      { time: 0.5, type: 'beat', scoreMeasure: 4 },
      { time: 1, type: 'measure' },
      { time: 2, type: 'section', label: 'A again', scoreMeasure: 0 },
      { time: 3, type: 'measure' },
    ];
    expect(written(applyScoreJumps([], 4, map))).toEqual([0, 1, 0, 1]);
  });

  it('stops at the end of the score, holding the last measure only until a link back', () => {
    expect(written(applyScoreJumps([], 3, taps(undefined, 1, undefined, undefined, undefined)))).toEqual([0, 1, 2]);
    expect(written(applyScoreJumps([], 2, taps(undefined, undefined, undefined, 0, undefined)))).toEqual([0, 1, 1, 0, 1]);
  });

  it('ignores a link to a measure the score never plays', () => {
    expect(written(applyScoreJumps([], 3, taps(undefined, 9, undefined)))).toEqual([0, 1, 2]);
  });
});

describe('scoreMeasure in the song config', () => {
  it('is kept on tap entries', () => {
    const parsed = songConfigSchema.shape.tapMap.parse([{ time: 1, type: 'measure', scoreMeasure: 4 }]);
    expect(parsed?.[0].scoreMeasure).toBe(4);
    expect(() => songConfigSchema.shape.tapMap.parse([{ time: 1, type: 'measure', scoreMeasure: -1 }])).toThrow();
  });
});

describe('tapScoreMeasures', () => {
  it('numbers measure and section taps by the score measure they show', () => {
    const map: TapMapEntry[] = [
      { time: 0, type: 'section', label: 'A' },
      { time: 0.5, type: 'beat' },
      { time: 1, type: 'measure' },
      { time: 2, type: 'measure', scoreMeasure: 0 },
      { time: 3, type: 'measure' },
    ];
    expect(tapScoreMeasures(map, null)).toEqual([1, null, 2, 1, 2]);
    // Score 0 |: 1 :| (played 0 1 1), three measures long.
    expect(tapScoreMeasures(map.slice(0, 3), { steps: order(0, 1, 1), writtenCount: 2 })).toEqual([1, null, 2]);
  });

  it('leaves measures past the end of the score unnumbered', () => {
    expect(tapScoreMeasures(taps(undefined, undefined, undefined), { steps: [], writtenCount: 2 })).toEqual([1, 2, null]);
  });
});
