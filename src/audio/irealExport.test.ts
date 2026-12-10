import { describe, expect, it } from 'vitest';
import { buildChart } from './chordChart';
import { normalizeChord } from './chordSymbols';
import { IREAL_QUALITIES, irealChord, irealExport, irealKey, irealScramble, irealShareUrl } from './irealExport';
import type { TapMapEntry } from './types';

const ts44 = [{ beat: 0, numerator: 4, denominator: 4 }];
const song = { title: 'Test Song', composer: 'The Band', style: 'Pop', key: 'G' };

/** Measure taps every 2 s from 0 (a beat is 0.5 s). */
function measures(n: number, labels: Record<number, string> = {}): TapMapEntry[] {
  return Array.from({ length: n }, (_, i) =>
    labels[i] ? { time: i * 2, type: 'section' as const, label: labels[i] } : { time: i * 2, type: 'measure' as const });
}

/** The link's fields, decoded the way iReal Pro readers do. */
function fields(url: string): string[] {
  expect(url.startsWith('irealb://')).toBe(true);
  return decodeURIComponent(url.slice('irealb://'.length)).split('=');
}

/** The progression, unscrambled. */
function progression(url: string): string {
  const music = fields(url)[6];
  expect(music.startsWith('1r34LbKcu7')).toBe(true);
  return irealScramble(music.slice('1r34LbKcu7'.length));
}

describe('irealChord', () => {
  it.each([
    ['C', 'C'], ['Am', 'A-'], ['Am7', 'A-7'], ['Cmaj7', 'C^7'], ['F#m7b5', 'F#h7'], ['Bdim7', 'Bo7'], ['Caug', 'C+'],
    ['Gsus4', 'Gsus'], ['G7sus4', 'G7sus'], ['Cm(maj7)', 'C-^7'], ['C6/9', 'C69'], ['Bbmaj7#11', 'Bb^7#11'],
    ['G7b9', 'G7b9'], ['E7#9', 'E7#9'], ['C7alt', 'C7alt'], ['D/F#', 'D/F#'], ['Am7/G', 'A-7/G'], ['N.C.', 'n'],
    ['Cadd9', 'Cadd9'], ['C5', 'C5'], ['Dm6', 'D-6'], ['Ebm9', 'Eb-9'],
  ])('%s → %s', (stored, ireal) => {
    expect(irealChord(stored)).toEqual({ chord: ireal, approx: false });
  });

  it('simplifies what iReal has no name for, and says so', () => {
    expect(irealChord('C7b9#11b13')).toEqual({ chord: 'C7b9#11', approx: true });
    expect(irealChord('Cm7add11')).toEqual({ chord: 'C-7', approx: true });
    expect(irealChord('C(no3)')).toEqual({ chord: 'C', approx: true });
  });

  it('respells roots iReal does not have', () => {
    expect(irealChord('Cbmaj7').chord).toBe('B^7');
    expect(irealChord('E#m/B#').chord).toBe('F-/C');
  });

  it('turns everything our parser accepts into a chord iReal knows', () => {
    const typed = ['c', 'cm', 'c7', 'cmaj7', 'cm7', 'cø', 'cdim', 'cdim7', 'c+', 'c+7', 'c6', 'cm6', 'c69', 'c9', 'cm9',
      'cmaj9', 'c11', 'cm11', 'c13', 'cm13', 'cmaj13', 'csus2', 'csus4', 'c7sus4', 'c9sus4', 'c7b9', 'c7#9', 'c7#11',
      'c7b13', 'c7b5', 'c7#5', 'c9#11', 'c13#11', 'c7alt', 'cadd9', 'cmadd9', 'c(no3)', 'cm(maj7)', 'cmaj7#5', 'c5',
      'c7(b9,#11)', 'cmb6', 'cm7b5', 'c7sus4b9'];
    for (const t of typed) {
      const stored = normalizeChord(t);
      expect(stored, t).not.toBeNull();
      const { chord } = irealChord(stored!);
      expect(IREAL_QUALITIES.has(chord.replace(/^[A-G][b#]?/, '').replace(/\/[A-G][b#]?$/, '')), `${t} → ${chord}`).toBe(true);
    }
  });
});

describe('irealKey', () => {
  it('reads key names and Camelot codes', () => {
    expect(irealKey('G')).toBe('G');
    expect(irealKey('Bbm')).toBe('Bb-');
    expect(irealKey('F# minor')).toBe('F#-');
    expect(irealKey('C#')).toBe('Db');
    expect(irealKey('8B')).toBe('C');
    expect(irealKey('8A')).toBe('A-');
    expect(irealKey('nonsense')).toBeNull();
    expect(irealKey(undefined)).toBeNull();
  });
});

describe('irealExport', () => {
  it('writes the ten fields, a cell per beat, and the final barline', () => {
    const items = buildChart(
      [{ symbol: 'G', time: 0 }, { symbol: 'Em', time: 2 }, { symbol: 'C', time: 4 }, { symbol: 'D', time: 5 }, { symbol: 'G', time: 6 }],
      measures(4),
      ts44,
    );
    const { url, warnings } = irealExport(items, { ...song, title: 'The Weight' }, ts44);
    const f = fields(url);
    expect(f.length).toBe(10);
    expect([f[0], f[1], f[2], f[3], f[4], f[5], f[7], f[8], f[9]]).toEqual(['Weight, The', 'Band The', '', 'Pop', 'G', '', '', '120', '']);
    // iReal flips two-word composers to show them; other lengths stay.
    const composer = (name: string) => fields(irealExport(items, { ...song, composer: name }, ts44).url)[1];
    expect(composer('Prince')).toBe('Prince');
    expect(composer('Earth Wind Fire')).toBe('Earth Wind Fire');
    expect(fields(irealExport(items, { ...song, title: 'A Day in the Life' }, ts44).url)[0]).toBe('Day in the Life, A');
    expect(progression(url)).toBe('[T44G   |E-   |C D |G   Z');
    expect(warnings).toEqual([]);
  });

  it('joins chords on beats next to each other with a comma', () => {
    const items = buildChart([{ symbol: 'C', time: 0 }, { symbol: 'D', time: 0.5 }, { symbol: 'E', time: 1 }, { symbol: 'F', time: 1.5 }], measures(2), ts44);
    expect(progression(irealExport(items, song, ts44).url)).toBe('[T44C,D,E,F|F   Z');
  });

  it('marks sections and puts their names above', () => {
    const items = buildChart(
      [{ symbol: 'A', time: 0 }, { symbol: 'B', time: 2 }, { symbol: 'C', time: 4 }, { symbol: 'D', time: 6 }, { symbol: 'E', time: 8 }],
      measures(5, { 0: 'Intro', 1: 'Verse 1', 2: 'Chorus', 3: 'Verse 2', 4: 'A' }),
      ts44,
    );
    expect(progression(irealExport(items, song, ts44).url)).toBe(
      '[*i<Intro>T44A   ][*V<Verse 1>B   ][*B<Chorus>C   ][*V<Verse 2>D   ][*AE   Z',
    );
  });

  it('writes a bar with no new chord as a repeat, or the held chord again', () => {
    const items = buildChart([{ symbol: 'C', time: 0 }, { symbol: 'G', time: 3 }], measures(4), ts44);
    // Bar 2 has G on beat 3; bar 3 holds G (bar 2 wasn't all G, so G again); bar 4 is the same as bar 3.
    expect(progression(irealExport(items, song, ts44).url)).toBe('[T44C   |  G |G   |x   Z');
    // Bars of the same one chord, written or held, repeat.
    const same = buildChart([{ symbol: 'C', time: 0 }, { symbol: 'C', time: 2 }], measures(3), ts44);
    expect(progression(irealExport(same, song, ts44).url)).toBe('[T44C   |x   |x   Z');
  });

  it('writes time signature changes', () => {
    const tapMap: TapMapEntry[] = [
      { time: 0, type: 'measure' }, { time: 2, type: 'measure' },
      { time: 3.5, type: 'measure' }, { time: 5.5, type: 'measure' },
    ];
    const tsMap = [{ beat: 0, numerator: 4, denominator: 4 }, { beat: 4, numerator: 3, denominator: 4 }, { beat: 7, numerator: 4, denominator: 4 }];
    const items = buildChart([{ symbol: 'C', time: 0 }, { symbol: 'F', time: 2 }, { symbol: 'G', time: 3.5 }], tapMap, tsMap);
    expect(progression(irealExport(items, song, tsMap).url)).toBe('[T44C   |T34F  |T44G   |x   Z');
  });

  it('writes free time as a bar of its own, and warns', () => {
    const tapMap = measures(2).map((e) => ({ ...e, time: e.time + 10 }));
    const items = buildChart([{ symbol: 'Em', time: 1 }, { symbol: 'D', time: 4 }, { symbol: 'C', time: 10 }], tapMap, ts44);
    const { url, warnings } = irealExport(items, song, ts44);
    expect(progression(url)).toBe('[E-,D  |T44C   |x   Z');
    expect(warnings[0]).toMatch(/Free time/);
  });

  it('lists chords it had to simplify', () => {
    const items = buildChart([{ symbol: 'C7b9#11b13', time: 0 }], measures(2), ts44);
    expect(irealExport(items, song, ts44).warnings).toEqual(['Simplified to chords iReal Pro has: C7b9#11b13.']);
  });

  it('has nothing to export with no chords', () => {
    expect(irealExport([], song, ts44).url).toBe('');
  });
});

describe('irealExport, folded', () => {
  /** Sections of one-chord bars, 2 s each, plus an end tap. */
  function song2(spec: [string, string][]) {
    const taps: TapMapEntry[] = [];
    const chords: { symbol: string; time: number }[] = [];
    let bar = 0;
    for (const [name, bars] of spec) {
      bars.split(' ').forEach((sym, i) => {
        taps.push(i === 0 ? { time: bar * 2, type: 'section', label: name } : { time: bar * 2, type: 'measure' });
        chords.push({ symbol: sym, time: bar * 2 });
        bar++;
      });
    }
    taps.push({ time: bar * 2, type: 'measure' });
    return buildChart(chords, taps, ts44);
  }

  it('writes a repeat with { }, and endings with N1 and N2', () => {
    const items = song2([['A', 'C F G C'], ['A', 'C F G G7'], ['B', 'D E F G']]);
    expect(progression(irealExport(items, song, ts44, { fold: true }).url)).toBe(
      '{*AT44C   |F   |G   |N1C   } |N2G7   [*BD   |E   |F   |G   |x   Z',
    );
  });

  it('carries on after a repeat without an extra barline', () => {
    const items = song2([['A', 'D E D E']]);
    // A folds to D E ×2; the end bar (holding E) follows the closing brace.
    expect(progression(irealExport(items, song, ts44, { fold: true }).url)).toBe('{*AT44D   |E   }E   Z');
  });

  it('writes three or more passes as text', () => {
    const items = song2([['Verse', 'C F G C'], ['Verse', 'C F G C'], ['Verse', 'C F G C'], ['X', 'A A A B']]);
    expect(progression(irealExport(items, song, ts44, { fold: true }).url).startsWith('{*V<Verse><3x>T44C   |F   |G   |C   }')).toBe(true);
  });

  it('is the played order without fold', () => {
    const items = song2([['A', 'C F'], ['A', 'C F']]);
    expect(progression(irealExport(items, song, ts44).url)).toBe('[*AT44C   |F   ][*AC   |F   |x   Z');
  });
});

describe('irealShareUrl', () => {
  it('carries the link after the # of the share page', () => {
    const items = buildChart([{ symbol: 'C#m7', time: 0 }], measures(2), ts44);
    const { url } = irealExport(items, { ...song, title: 'Song #9' }, ts44);
    const share = irealShareUrl('https://practiceportal.app', url);
    expect(share.startsWith('https://practiceportal.app/ireal.html#')).toBe(true);
    // One # only, so the whole link survives in the address.
    expect(share.split('#').length).toBe(2);
    expect(`irealb://${new URL(share).hash.slice(1)}`).toBe(url);
  });

  it('puts the title and artist in the query, ahead of the #', () => {
    const items = buildChart([{ symbol: 'C', time: 0 }], measures(1), ts44);
    const { url } = irealExport(items, { ...song, title: 'Song #9 & More' }, ts44);
    const share = new URL(irealShareUrl('https://practiceportal.app', url, { title: 'Song #9 & More', artist: 'The Band' }));
    expect(share.pathname).toBe('/ireal.html');
    expect(share.searchParams.get('title')).toBe('Song #9 & More');
    expect(share.searchParams.get('artist')).toBe('The Band');
    expect(`irealb://${share.hash.slice(1)}`).toBe(url);
  });
});

describe('irealScramble', () => {
  const text = (n: number) => Array.from({ length: n }, (_, i) => String.fromCharCode(33 + (i % 90))).join('');

  it('leaves 51 characters or fewer alone', () => {
    expect(irealScramble(text(51))).toBe(text(51));
  });

  it('swaps 0-4 with 45-49 and 10-23 with 26-39 in each whole block', () => {
    const s = text(120);
    const out = irealScramble(s);
    expect(out[0]).toBe(s[49]);
    expect(out[49]).toBe(s[0]);
    expect(out[10]).toBe(s[39]);
    expect(out[39]).toBe(s[10]);
    // 5-9, 24-25 and 40-44 stay put.
    expect(out.slice(5, 10)).toBe(s.slice(5, 10));
    expect(out.slice(24, 26)).toBe(s.slice(24, 26));
    expect(out.slice(40, 45)).toBe(s.slice(40, 45));
    // The second block too; the last 20 are left alone.
    expect(out[50]).toBe(s[99]);
    expect(out.slice(100)).toBe(s.slice(100));
  });

  it('undoes itself', () => {
    for (const n of [10, 52, 99, 100, 101, 150, 333]) expect(irealScramble(irealScramble(text(n)))).toBe(text(n));
  });

  it('never leaves a progression 50n + 1 long, where readers disagree', () => {
    for (let bars = 1; bars < 40; bars++) {
      const taps = measures(bars + 1);
      const chords = Array.from({ length: bars }, (_, i) => ({ symbol: i % 3 ? 'Am7' : 'C', time: i * 2 }));
      const music = fields(irealExport(buildChart(chords, taps, ts44), song, ts44).url)[6].slice('1r34LbKcu7'.length);
      expect(music.length % 50).not.toBe(1);
    }
  });
});
