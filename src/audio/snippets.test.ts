import { describe, expect, it } from 'vitest';
import { defaultSnippetLabel, formatClock, formatSpeed, nudgeTime, snippetBpm } from './snippets';
import type { TapMapEntry } from './types';

// 4/4 at 120 BPM: a beat every half second. Intro is measures 1 and 2, Verse 3 and 4.
const beats = (from: number, measures: number, label?: string): TapMapEntry[] =>
  Array.from({ length: measures * 4 }, (_, i) => ({
    time: from + i * 0.5,
    type: i === 0 && label ? 'section' : i % 4 === 0 ? 'measure' : 'beat',
    ...(i === 0 && label ? { label } : {}),
  }));
const tapMap: TapMapEntry[] = [...beats(0, 2, 'Intro'), ...beats(4, 2, 'Verse')];

describe('snippetBpm', () => {
  it('measures the tapped beats inside the snippet', () => {
    expect(snippetBpm(tapMap, 4, 8, 1)).toBe(120);
  });
  it('scales by the speed', () => {
    expect(snippetBpm(tapMap, 4, 8, 0.75)).toBe(90);
  });
  it('is null without enough taps', () => {
    expect(snippetBpm(undefined, 0, 4, 1)).toBeNull();
    expect(snippetBpm([], 0, 4, 1)).toBeNull();
    expect(snippetBpm(tapMap, 0.1, 0.4, 1)).toBeNull();
  });
});

describe('defaultSnippetLabel', () => {
  it('names the section and measures', () => {
    expect(defaultSnippetLabel(tapMap, 4, 8)).toBe('Verse, m. 3 to 4');
    expect(defaultSnippetLabel(tapMap, 0, 2)).toBe('Intro, m. 1');
  });
  it('tolerates loop points a hair before the downbeat', () => {
    expect(defaultSnippetLabel(tapMap, 3.98, 6.02)).toBe('Verse, m. 3');
  });
  it('uses measures alone when no section is named', () => {
    const plain = tapMap.map((e) => ({ ...e, label: undefined }));
    expect(defaultSnippetLabel(plain, 4, 8)).toBe('Measures 3 to 4');
    expect(defaultSnippetLabel(plain, 4, 6)).toBe('Measure 3');
  });
  it('falls back to times without a tapMap', () => {
    expect(defaultSnippetLabel(undefined, 42, 58)).toBe('0:42 to 0:58');
  });
});

describe('formatSpeed', () => {
  it('shows a percent', () => {
    expect(formatSpeed(0.85)).toBe('85%');
  });
});

describe('formatClock', () => {
  it('shows tenths only when there are some', () => {
    expect(formatClock(83.5)).toBe('1:23.5');
    expect(formatClock(83)).toBe('1:23');
    expect(formatClock(59.96)).toBe('1:00');
  });
});

describe('nudgeTime', () => {
  it('moves to the neighboring tapped beat', () => {
    expect(nudgeTime(tapMap, 4, 1)).toBe(4.5);
    expect(nudgeTime(tapMap, 4, -1)).toBe(3.5);
  });
  it('snaps a point between beats to the next one', () => {
    expect(nudgeTime(tapMap, 4.2, 1)).toBe(4.5);
    expect(nudgeTime(tapMap, 4.2, -1)).toBe(4);
  });
  it('treats a point a hair off a beat as on it', () => {
    expect(nudgeTime(tapMap, 4.03, 1)).toBe(4.5);
  });
  it('moves a tenth of a second without beats, or past the last one', () => {
    expect(nudgeTime(undefined, 10, 1)).toBe(10.1);
    expect(nudgeTime(undefined, 10, -1)).toBe(9.9);
    expect(nudgeTime(tapMap, 7.5, 1)).toBe(7.6);
    expect(nudgeTime(undefined, 0.05, -1)).toBe(0);
  });
});
