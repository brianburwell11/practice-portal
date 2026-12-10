import { describe, expect, it } from 'vitest';
import { buildChart } from './chordChart';
import { MIN_RUN, foldChart, foldRows, type FoldGroup, type FoldItem } from './chordFold';
import type { TapMapEntry } from './types';

const ts44 = [{ beat: 0, numerator: 4, denominator: 4 }];

/**
 * A song from a compact spec: sections of one-chord bars, e.g.
 * `[['Verse 1', 'G C D G'], ['Chorus', 'C C G G']]`. Bars are 2 s long.
 */
function song(spec: [string | undefined, string][]) {
  const taps: TapMapEntry[] = [];
  const chords: { symbol: string; time: number }[] = [];
  let bar = 0;
  for (const [name, bars] of spec) {
    bars.split(' ').forEach((sym, i) => {
      const time = bar * 2;
      taps.push(i === 0 && name ? { time, type: 'section', label: name } : { time, type: 'measure' });
      if (sym !== '-') chords.push({ symbol: sym, time });
      bar++;
    });
  }
  taps.push({ time: bar * 2, type: 'measure' }); // the end
  return buildChart(chords, taps, ts44);
}

/** Groups as `Name ×N: body [1: ending] [2: ending]`, bars as their first chords (held shown as `-`). */
function show(items: FoldItem[]): string[] {
  const bars = (bs: FoldGroup['body']) => bs.map((b) => b.cells[0].symbol ?? '-').join(' ');
  return items.map((it) => {
    if (it.kind === 'free') return 'free';
    const head = `${it.section ?? ''}${it.times > 1 ? ` ×${it.times}` : ''}: ${bars(it.body)}`;
    return [head, ...it.endings.map((e) => `[${e.passes.join(',')}: ${bars(e.bars)}]`)].join(' ');
  });
}

describe('foldChart', () => {
  it('folds back-to-back sections with the same name and bars', () => {
    const { items } = foldChart(song([['Verse 1', 'G C D G'], ['Verse 2', 'G C D G'], ['Chorus', 'C D E F']]));
    expect(show(items)[0]).toBe('Verse ×2: G C D G');
    // The last tap's bar stands on its own.
    expect(show(items).slice(1)).toEqual(['Chorus: C D E F', ': -']);
  });

  it('writes 1st and 2nd endings when only the last bar differs', () => {
    const { items } = foldChart(song([['A', 'C F G C'], ['A', 'C F G G7'], ['B', 'F F C C']]));
    expect(show(items)[0]).toBe('A ×2: C F G [1: C] [2: G7]');
  });

  it('shares an ending between passes', () => {
    const { items } = foldChart(song([['V', 'C F G C'], ['V', 'C F G C'], ['V', 'C F G G7'], ['X', 'D D D D']]));
    expect(show(items)[0]).toBe('V ×3: C F G [1,2: C] [3: G7]');
  });

  it('does not fold sections that differ in more than their end', () => {
    const { items } = foldChart(song([['Verse', 'G C D G'], ['Verse', 'G Em D G'], ['End', 'C C C C']]));
    expect(show(items).slice(0, 2)).toEqual(['Verse: G C D G', 'Verse: G Em D G']);
  });

  it('does not fold sections with different names', () => {
    const { items } = foldChart(song([['Verse', 'G C D G'], ['Chorus', 'G C D G'], ['End', 'C C C C']]));
    expect(show(items).slice(0, 2)).toEqual(['Verse: G C D G', 'Chorus: G C D G']);
  });

  it('folds a section that is the same bars twice, and further while they match', () => {
    expect(show(foldChart(song([['Intro', 'G D G D'], ['Verse', 'C C C C']])).items)[0]).toBe('Intro ×2: G D');
    expect(show(foldChart(song([['Riff', 'E A E A E A E A'], ['X', 'B B B C']])).items)[0]).toBe('Riff ×4: E A');
    // Halves differing in the last bar: endings.
    expect(show(foldChart(song([['Verse', 'G C D G G C D D'], ['X', 'B B B C']])).items)[0]).toBe('Verse ×2: G C D [1: G] [2: D]');
  });

  it('counts a held chord the same as the chord written again', () => {
    // Bar 2 of each verse holds G (written as - here, so no chord on beat 1).
    const { items } = foldChart(song([['Verse', 'G - C D'], ['Verse', 'G G C D'], ['X', 'E E E F']]));
    expect(show(items)[0]).toBe('Verse ×2: G - C D');
  });

  it('folds the last two sections, the end bar aside', () => {
    const { items } = foldChart(song([['Verse', 'A A A A'], ['Chorus', 'D E D E'], ['Chorus', 'D E D E']]));
    // Verse is one chord throughout, so it isn't halved (it's a held run).
    expect(show(items)).toEqual(['Verse: A A A A', 'Chorus ×4: D E', ': -']);
  });

  it('keeps every section as played with folding off', () => {
    const { items } = foldChart(song([['Verse 1', 'G C D G'], ['Verse 2', 'G C D G']]), false);
    expect(show(items)).toEqual(['Verse 1: G C D G', 'Verse 2: G C D G -']);
  });

  it('maps every played bar to where it is drawn, and on which pass', () => {
    const { at } = foldChart(song([['A', 'C F G C'], ['A', 'C F G G7'], ['B', 'F F C C']]));
    expect(at.get(2)).toEqual({ group: 0, slot: 'body', index: 1, pass: 1 });
    expect(at.get(4)).toEqual({ group: 0, slot: 0, index: 0, pass: 1 });
    expect(at.get(6)).toEqual({ group: 0, slot: 'body', index: 1, pass: 2 });
    expect(at.get(8)).toEqual({ group: 0, slot: 1, index: 0, pass: 2 });
    expect(at.get(9)).toEqual({ group: 1, slot: 'body', index: 0, pass: 1 });
  });

  it('passes free time through', () => {
    const items = buildChart([{ symbol: 'Em', time: 0 }, { symbol: 'C', time: 10 }], [{ time: 10, type: 'measure' }, { time: 12, type: 'measure' }], ts44);
    expect(foldChart(items).items[0]).toEqual({ kind: 'free', free: { chords: [{ symbol: 'Em', time: 0 }] } });
  });

  it('does not halve a section that is one chord throughout', () => {
    const { items } = foldChart(song([['Jam', 'E - - - - - - - - - - -'], ['Out', 'A B C D']]));
    expect(show(items)[0]).toBe('Jam: E - - - - - - - - - - -');
  });
});

describe('foldRows', () => {
  const rowsOf = (spec: [string | undefined, string][], collapse = true) =>
    foldRows(foldChart(song(spec)).items, 16, collapse).flatMap((r) => (r.kind === 'bars' ? r.slots : []));

  it('draws a long run of one chord as one slot', () => {
    const slots = rowsOf([['Intro', 'G C D G'], ['Jam', 'E - - - - - - - - - - -'], ['Out', 'A B C D']]);
    const run = slots.find((s) => s.run)!;
    expect(run.run!.bars).toBe(12);
    expect(run.bar.number).toBe(5);
    expect(run.run!.keys).toHaveLength(12);
    // Intro, the run, Out, the end bar.
    expect(slots.length).toBe(4 + 1 + 4 + 1);
  });

  it('leaves runs shorter than MIN_RUN, and every run with collapsing off', () => {
    const short = '- '.repeat(MIN_RUN - 2).trim();
    expect(rowsOf([['A', `E ${short}`], ['B', 'A B C D']]).some((s) => s.run)).toBe(false);
    expect(rowsOf([['Jam', 'E - - - - - - - - - - -'], ['Out', 'A B C D']], false).some((s) => s.run)).toBe(false);
  });

  it('keeps a run inside a repeat, signs and all', () => {
    const jam = 'E - - - - - - - - -';
    const slots = rowsOf([['Jam', jam], ['Jam', jam], ['Jam', jam], ['Out', 'A B C D']]);
    const run = slots.find((s) => s.run)!;
    expect(run).toMatchObject({ repeatStart: true, repeatEnd: true, times: 3, run: { bars: 10 } });
  });
});
