import { describe, expect, it } from 'vitest';
import { addTap, beatTimes, isSettled, songBpmAt, speedFor, tappedBpm, TAP_WINDOW } from './tapTempo';
import type { TapMapEntry } from './types';

function tapAll(times: number[]): number[] {
  return times.reduce<number[]>((taps, t) => addTap(taps, t), []);
}

describe('tapping a tempo', () => {
  it('has no tempo from one tap', () => {
    expect(tappedBpm(tapAll([1000]))).toBeNull();
  });

  it('averages the gaps, so an uneven tap is smoothed out', () => {
    // 500ms is 120 BPM: one tap 60ms late, the next back on time.
    const taps = tapAll([0, 500, 1060, 1500, 2000]);
    expect(tappedBpm(taps)).toBeCloseTo(120);
  });

  it('keeps only the last few taps', () => {
    const times = Array.from({ length: 12 }, (_, i) => i * 500);
    expect(tapAll(times)).toHaveLength(TAP_WINDOW);
  });

  it('follows a new tempo instead of averaging into it', () => {
    // 120 BPM, then a clear change to 60 BPM.
    const taps = tapAll([0, 500, 1000, 1500, 2500]);
    expect(tappedBpm(taps)).toBeCloseTo(60);
  });

  it('starts over after a long pause', () => {
    expect(tapAll([0, 500, 1000, 4000])).toEqual([4000]);
  });

  it('is settled when the average stops moving', () => {
    expect(isSettled(null, 120)).toBe(false);
    expect(isSettled(119.5, 120)).toBe(true);
    expect(isSettled(116, 120)).toBe(false);
  });
});

const beats = (bpm: number, from: number, count: number): TapMapEntry[] =>
  Array.from({ length: count }, (_, i) => ({ time: from + (i * 60) / bpm, type: 'beat' as const }));

describe("the song's own tempo", () => {
  const tempoMap = [{ beat: 0, bpm: 100 }];

  it('measures the taps around the playhead', () => {
    // 120 BPM for 30 seconds, then 90 BPM.
    const tapMap = [...beats(120, 0, 60), ...beats(90, 30, 40)];
    expect(songBpmAt({ tapMap, tempoMap }, 10, null)).toBeCloseTo(120);
    expect(songBpmAt({ tapMap, tempoMap }, 45, null)).toBeCloseTo(90);
  });

  it('measures across the loop when the playhead is in it', () => {
    const tapMap = [...beats(120, 0, 60), ...beats(90, 30, 40)];
    expect(songBpmAt({ tapMap, tempoMap }, 20, { start: 30, end: 50 })).toBeCloseTo(120);
    expect(songBpmAt({ tapMap, tempoMap }, 31, { start: 30, end: 50 })).toBeCloseTo(90);
  });

  it('takes the beat times worked out ahead', () => {
    const tapMap = beats(120, 0, 60);
    expect(songBpmAt({ tapMap, tempoMap }, 10, null, beatTimes(tapMap))).toBeCloseTo(120);
  });

  it('uses the tempo map without taps', () => {
    expect(songBpmAt({ tempoMap }, 10, null)).toBe(100);
  });
});

describe('the speed for a tempo', () => {
  it('is the tapped tempo over the song tempo, to 1%', () => {
    expect(speedFor(96, 120)).toBe(0.8);
    expect(speedFor(100, 120)).toBe(0.83);
  });

  it('is exact for a typed tempo', () => {
    expect(speedFor(100, 117, true) * 117).toBeCloseTo(100, 1);
  });

  it('stays within the slider', () => {
    expect(speedFor(20, 120)).toBe(0.25);
    expect(speedFor(400, 120)).toBe(1.5);
  });
});
