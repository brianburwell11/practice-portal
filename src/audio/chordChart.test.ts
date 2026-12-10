import { describe, expect, it } from 'vitest';
import { buildChart, chartBars, type ChartItem } from './chordChart';
import type { TapMapEntry } from './types';

const ts44 = [{ beat: 0, numerator: 4, denominator: 4 }];

/** Measure taps every 2 s (one beat = 0.5 s), the first a section. */
function measures(n: number, labels: Record<number, string> = {}): TapMapEntry[] {
  return Array.from({ length: n }, (_, i) =>
    labels[i] ? { time: 10 + i * 2, type: 'section' as const, label: labels[i] } : { time: 10 + i * 2, type: 'measure' as const });
}

/** Each bar as its cells' symbols ('.' for empty, '>' prefix for a push). */
function cells(items: ChartItem[]): string[] {
  return chartBars(items).map((b) => b.cells.map((c) => (c.symbol ? (c.push ? '>' : '') + c.symbol : '.')).join(' '));
}

describe('buildChart', () => {
  it('puts chords in beat cells, a bar per measure', () => {
    const items = buildChart(
      [{ symbol: 'C', time: 10 }, { symbol: 'Am', time: 11 }, { symbol: 'F', time: 12 }, { symbol: 'G', time: 14 }],
      measures(4, { 0: 'Verse', 2: 'Chorus' }),
      ts44,
    );
    expect(cells(items)).toEqual(['C . Am .', 'F . . .', 'G . . .', '. . . .']);
    const bars = chartBars(items);
    expect(bars.map((b) => b.section)).toEqual(['Verse', undefined, 'Chorus', undefined]);
    expect(bars.map((b) => b.number)).toEqual([1, 2, 3, 4]);
  });

  it('writes a chord on an "and" as a push on the next beat', () => {
    const items = buildChart([{ symbol: 'C', time: 10 }, { symbol: 'F', time: 11.75 }], measures(3), ts44);
    expect(cells(items)[0]).toBe('C . . .');
    expect(cells(items)[1]).toBe('>F . . .');
  });

  it('marks the chord still ringing at the start of a bar with no chord on beat 1', () => {
    const bars = chartBars(buildChart([{ symbol: 'C', time: 10 }, { symbol: 'G', time: 13 }], measures(3), ts44));
    expect(bars.map((b) => b.held)).toEqual([undefined, 'C', 'G']);
  });

  it('gathers chords before the first tap and after the last into free blocks', () => {
    const items = buildChart(
      [{ symbol: 'Em', time: 2 }, { symbol: 'D', time: 5 }, { symbol: 'C', time: 10 }, { symbol: 'G', time: 14 }, { symbol: 'D', time: 20 }],
      measures(3),
      ts44,
    );
    expect(items[0]).toEqual({ kind: 'free', free: { chords: [{ symbol: 'Em', time: 2 }, { symbol: 'D', time: 5 }] } });
    expect(items[items.length - 1]).toEqual({ kind: 'free', free: { chords: [{ symbol: 'D', time: 20 }] } });
    // The last tap starts a final bar, where G lands.
    expect(cells(items)).toEqual(['C . . .', '. . . .', 'G . . .']);
    expect(chartBars(items)[1].held).toBe('C');
  });

  it('is one free block with no tapMap', () => {
    const chords = [{ symbol: 'C', time: 1 }, { symbol: 'G', time: 3 }];
    expect(buildChart(chords, undefined, ts44)).toEqual([{ kind: 'free', free: { chords } }]);
    expect(buildChart([], undefined, ts44)).toEqual([]);
  });

  it('follows the time signature for bars with only measure taps', () => {
    const ts34 = [{ beat: 0, numerator: 3, denominator: 4 }];
    const tapMap: TapMapEntry[] = [{ time: 0, type: 'measure' }, { time: 1.5, type: 'measure' }, { time: 3, type: 'measure' }];
    const items = buildChart([{ symbol: 'D', time: 0 }, { symbol: 'A', time: 1 }, { symbol: 'G', time: 1.5 }], tapMap, ts34);
    expect(cells(items)).toEqual(['D . A', 'G . .', '. . .']);
  });

  it('uses tapped beats, so odd bars keep their length', () => {
    const tapMap: TapMapEntry[] = [
      { time: 0, type: 'measure' }, { time: 0.5, type: 'beat' },
      { time: 1, type: 'measure' }, { time: 1.5, type: 'beat' }, { time: 2, type: 'beat' }, { time: 2.5, type: 'beat' }, { time: 3, type: 'beat' },
      { time: 3.5, type: 'measure' },
    ];
    const items = buildChart([{ symbol: 'E', time: 0 }, { symbol: 'B', time: 1 }, { symbol: 'A', time: 3 }], tapMap, ts44);
    expect(cells(items)).toEqual(['E .', 'B . . . A', '. . . . .']);
  });

  it('keeps the later chord when two land in one cell', () => {
    const items = buildChart([{ symbol: 'C', time: 10 }, { symbol: 'C7', time: 10.1 }], measures(2), ts44);
    expect(cells(items)[0]).toBe('C7 . . .');
  });
});
