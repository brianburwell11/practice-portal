import { describe, expect, it } from 'vitest';
import { chordsOverLyrics, type LyricRow } from './chordsOverLyrics';
import type { ChordEvent } from './chordsTypes';
import type { TapMapEntry } from './types';

const c = (symbol: string, time: number): ChordEvent => ({ symbol, time });

/** Each row as text: lyric rows as `[C]words [G]more`, chord rows as `| C G | D |`, headings as `# Name`. */
function show(rows: LyricRow[]): string[] {
  return rows.map((r) => {
    if (r.kind === 'heading') return `# ${r.text}`;
    if (r.kind === 'chords') return `| ${r.bars.map((b) => (b.chords.length ? b.chords.map((x) => x.symbol).join(' ') : `(${b.held ?? ''})`)).join(' | ')} |`;
    return r.pieces.map((p) => p.chords.map((x) => `[${x.symbol}]`).join('') + p.text).join('');
  });
}

describe('chordsOverLyrics', () => {
  it('puts each chord over the word nearest its time in the line', () => {
    const lines = [{ text: 'Hello darkness my old friend', time: 10 }, { text: 'I have come to talk', time: 14 }];
    // Line 1 runs 10 to 14 (minus the lead): C at its start, G about two thirds in.
    const rows = chordsOverLyrics([c('C', 10), c('G', 12.4), c('Am', 14)], lines);
    expect(show(rows)).toEqual(['[C]Hello darkness my [G]old friend', '[Am]I have come to talk']);
  });

  it('takes a chord just before a line as the line\'s first', () => {
    const rows = chordsOverLyrics([c('D', 9.8)], [{ text: 'Late tap here', time: 10 }]);
    expect(show(rows)).toEqual(['[D]Late tap here']);
  });

  it('gives chords in a long gap a row of their own, by bar', () => {
    const tapMap: TapMapEntry[] = Array.from({ length: 12 }, (_, i) => ({ time: i * 2, type: 'measure' as const }));
    const lines = [{ text: 'Short line', time: 0 }, { text: 'After the solo', time: 18 }];
    const rows = chordsOverLyrics([c('C', 0), c('F', 6), c('G', 8), c('Am', 9), c('C', 18)], lines, tapMap);
    // The line lasts MIN_LINE_SEC (3 s); bars from 6: F, G Am, then a bar holding Am... until the next line.
    expect(show(rows)).toEqual(['[C]Short line', '| F | G Am |', '[C]After the solo']);
  });

  it('shows held bars inside a chord row', () => {
    const tapMap: TapMapEntry[] = Array.from({ length: 12 }, (_, i) => ({ time: i * 2, type: 'measure' as const }));
    const rows = chordsOverLyrics([c('E', 0), c('A', 4)], [{ text: 'Late start', time: 20 }], tapMap);
    expect(show(rows)).toEqual(['| E | (E) | A |', 'Late start']);
  });

  it('ends a line with the few chords in a short gap after it', () => {
    const lines = [{ text: 'One two', time: 0 }, { text: 'Three four', time: 5 }];
    // The line's sung span is 3 s; D at 3.5 falls in the 1.5 s gap before the next line.
    const rows = chordsOverLyrics([c('C', 0), c('D', 3.5), c('E', 5)], lines);
    expect(show(rows)).toEqual(['[C]One two[D]', '[E]Three four']);
  });

  it('puts the intro before the first line and section names as headings', () => {
    const tapMap: TapMapEntry[] = [
      { time: 0, type: 'section', label: 'Intro' }, { time: 2, type: 'measure' },
      { time: 4, type: 'section', label: 'Verse' }, { time: 6, type: 'measure' }, { time: 8, type: 'measure' },
    ];
    const rows = chordsOverLyrics([c('G', 0), c('D', 2), c('G', 4)], [{ text: 'First words', time: 4 }], tapMap);
    expect(show(rows)).toEqual(['# Intro', '| G | D |', '# Verse', '[G]First words']);
  });

  it('keeps untimed lines in their place, with no chords', () => {
    const lines = [{ text: 'Timed one', time: 0 }, { text: 'Not timed', time: null }, { text: 'Timed two', time: 10 }];
    const rows = chordsOverLyrics([c('C', 0), c('F', 10)], lines);
    expect(show(rows)).toEqual(['[C]Timed one', 'Not timed', '[F]Timed two']);
  });

  it('skips instrumental markers, whose chords go in a row', () => {
    const lines = [{ text: 'Sing', time: 0 }, { text: '', time: 8, instrumental: true }, { text: 'Again', time: 20 }];
    const rows = chordsOverLyrics([c('C', 0), c('Em', 8), c('D', 12), c('C', 20)], lines);
    expect(show(rows)).toEqual(['[C]Sing', '| Em D |', '[C]Again']);
  });

  it('keeps two chords on one word apart', () => {
    // Both near the start of "Long": the second stays mid-word.
    const rows = chordsOverLyrics([c('C', 0), c('C/B', 0.4)], [{ text: 'Long word here', time: 0 }]);
    expect(show(rows)).toEqual(['[C]Lo[C/B]ng word here']);
  });

  it('drops a heading with nothing under it', () => {
    const tapMap: TapMapEntry[] = [{ time: 0, type: 'section', label: 'Empty' }, { time: 1, type: 'section', label: 'Verse' }, { time: 3, type: 'measure' }];
    const rows = chordsOverLyrics([c('A', 1)], [{ text: 'Words', time: 1 }], tapMap);
    expect(show(rows)).toEqual(['# Verse', '[A]Words']);
  });

  it('is just the chords, by bar, with no lyrics', () => {
    expect(show(chordsOverLyrics([c('C', 0), c('G', 4)], []))).toEqual(['| C G |']);
  });

  it('hides marker lines, which still end the line before them', () => {
    const lines = [
      { text: '#VERSE', time: 0 },
      { text: 'Sing it', time: 0 },
      { text: '[Chorus]', time: 2.5 },
      { text: 'Loud now', time: 2.5 },
      { text: '#INSTRUMENTAL', time: 6 },
      { text: '#END', time: 12 },
    ];
    const rows = chordsOverLyrics([c('C', 0), c('F', 2.5), c('G', 6), c('Am', 9)], lines);
    expect(show(rows)).toEqual(['# Verse', '[C]Sing it', '# Chorus', '[F]Loud now', '| G Am |']);
  });

  it('uses the tapMap\'s sections over the lyric markers', () => {
    const tapMap: TapMapEntry[] = [{ time: 0, type: 'section', label: 'A' }, { time: 4, type: 'measure' }];
    const rows = chordsOverLyrics([c('C', 0)], [{ text: '#VERSE', time: 0 }, { text: 'Words', time: 0 }], tapMap);
    expect(show(rows)).toEqual(['# A', '[C]Words']);
  });

  it('names marker headings readably', () => {
    const lines = [{ text: '#PRE-CHORUS2', time: 0 }, { text: 'Up we go', time: 0 }];
    expect(show(chordsOverLyrics([], lines))).toEqual(['# Pre-chorus 2', 'Up we go']);
  });

  it('puts the heading above a pickup line that starts just before its section', () => {
    const tapMap: TapMapEntry[] = [
      { time: 0, type: 'section', label: 'Verse' }, { time: 2, type: 'measure' }, { time: 4, type: 'measure' },
      { time: 6, type: 'measure' }, { time: 8, type: 'section', label: 'Chorus' }, { time: 10, type: 'measure' },
      { time: 12, type: 'measure' },
    ];
    const lines = [
      { text: 'End of the verse', time: 3 },
      // Half a bar early, sung on into the chorus.
      { text: 'And here we go', time: 7 },
    ];
    const rows = chordsOverLyrics([c('C', 0), c('G', 8)], lines, tapMap);
    expect(show(rows)).toEqual(['# Verse', '| C |', 'End of the verse', '# Chorus', 'And [G]here we go']);
  });

  it('leaves a line that ends before the section above its heading', () => {
    const tapMap: TapMapEntry[] = [
      { time: 0, type: 'measure' }, { time: 2, type: 'measure' }, { time: 4, type: 'measure' },
      { time: 6, type: 'section', label: 'Chorus' }, { time: 8, type: 'measure' },
    ];
    // "Last words" at 1 s is sung for 3 s, ending at 4, before the chorus: it stays above.
    const rows = chordsOverLyrics([c('A', 6)], [{ text: 'Last words', time: 1 }, { text: 'Chorus line', time: 6 }], tapMap);
    expect(show(rows)).toEqual(['Last words', '# Chorus', '[A]Chorus line']);
  });
});
