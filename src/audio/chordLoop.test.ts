import { describe, expect, it } from 'vitest';
import { buildChart } from './chordChart';
import { foldChart } from './chordFold';
import { chartLoopShades } from './chordLoop';
import type { TapMapEntry } from './types';

const ts44 = [{ beat: 0, numerator: 4, denominator: 4 }];

/** Sections of one-chord 4/4 bars, 2 s each (a beat is 0.5 s). */
function song(spec: [string, string][]) {
  const taps: TapMapEntry[] = [];
  const chords: { symbol: string; time: number }[] = [];
  let bar = 0;
  for (const [name, bars] of spec) {
    bars.split(' ').forEach((sym, i) => {
      const time = bar * 2;
      taps.push(i === 0 ? { time, type: 'section', label: name } : { time, type: 'measure' });
      chords.push({ symbol: sym, time });
      bar++;
    });
  }
  taps.push({ time: bar * 2, type: 'measure' });
  return buildChart(chords, taps, ts44);
}

const shades = (items: ReturnType<typeof song>, a: number | null, b: number | null, fold = false) =>
  Object.fromEntries(chartLoopShades(items, foldChart(items, fold), a, b));

describe('chartLoopShades', () => {
  const items = song([['Verse', 'G C D G'], ['Chorus', 'C D E F']]);

  it('is empty without a whole loop', () => {
    expect(shades(items, null, 4)).toEqual({});
    expect(shades(items, 4, null)).toEqual({});
    expect(shades(items, 4, 4)).toEqual({});
  });

  it('covers whole bars from barline to barline', () => {
    expect(shades(items, 2, 6)).toEqual({
      '0:b:1': { from: 0, to: 1, isStart: true, isEnd: false },
      '0:b:2': { from: 0, to: 1, isStart: false, isEnd: true },
    });
  });

  it('starts and ends on beats inside a bar', () => {
    // Beat 2 of bar 2 to beat 3 of bar 3.
    expect(shades(items, 2.5, 5)).toEqual({
      '0:b:1': { from: 0.25, to: 1, isStart: true, isEnd: false },
      '0:b:2': { from: 0, to: 0.5, isStart: false, isEnd: true },
    });
  });

  it('crosses into the next section', () => {
    expect(Object.keys(shades(items, 6, 10))).toEqual(['0:b:3', '1:b:0']);
  });

  it('shades a folded repeat once for both passes', () => {
    const twice = song([['Verse 1', 'G C'], ['Verse 2', 'G C']]);
    // Bar 2 of the first pass through bar 1 of the second.
    expect(shades(twice, 2, 6, true)).toEqual({
      '0:b:1': { from: 0, to: 1, isStart: true, isEnd: false },
      '0:b:0': { from: 0, to: 1, isStart: false, isEnd: true },
    });
  });
});
