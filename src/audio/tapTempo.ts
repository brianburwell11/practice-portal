import { secondsToBeat } from './tempoUtils';
import type { TapMapEntry, TempoMapEntry } from './types';

/** A pause this long starts a fresh count. */
export const TAP_RESET_MS = 2000;
/** The rolling average covers the last this many taps (one fewer gaps). */
export const TAP_WINDOW = 6;
/** Taps before the speed changes: one gap alone is too rough to trust. */
export const TAPS_TO_APPLY = 3;
/** A gap this far off the average means a new tempo, not a sloppy tap: start over from it. */
const NEW_TEMPO = { below: 0.6, above: 1.6 };

/**
 * While the song plays, the speed waits for steady taps: two averages in a
 * row this close (as a fraction) count as settled. Changing the speed on
 * every tap would have you tapping against a song that keeps moving.
 */
export const SETTLED = 0.01;
/** Once settled, a playing song only changes again for a change of at least this much speed. */
export const PLAYING_STEP = 0.02;

/** Whether the tapped tempo has stopped moving: this average within SETTLED of the last. */
export function isSettled(previous: number | null, bpm: number): boolean {
  return previous !== null && Math.abs(bpm - previous) / bpm <= SETTLED;
}

/** Slowest and fastest speed, as the Speed slider allows. */
export const SPEED_MIN = 0.25;
export const SPEED_MAX = 1.5;

/**
 * The taps to keep after one more at `now` (milliseconds): the last few, or
 * just the last two when the new gap is a clear change of tempo, or just
 * this one after a long pause.
 */
export function addTap(taps: number[], now: number): number[] {
  const last = taps.at(-1);
  if (last === undefined || now - last > TAP_RESET_MS || now <= last) return [now];
  const average = averageGap(taps);
  const gap = now - last;
  if (average !== null && (gap < average * NEW_TEMPO.below || gap > average * NEW_TEMPO.above)) return [last, now];
  return [...taps, now].slice(-TAP_WINDOW);
}

/** Beats per minute from the taps, averaged over every gap; null before two. */
export function tappedBpm(taps: number[]): number | null {
  const gap = averageGap(taps);
  return gap === null ? null : 60000 / gap;
}

function averageGap(taps: number[]): number | null {
  if (taps.length < 2) return null;
  const gap = (taps[taps.length - 1] - taps[0]) / (taps.length - 1);
  return gap > 0 ? gap : null;
}

/** Around the playhead, this many seconds each way, for the song's own tempo there. */
const NEAR_SEC = 4;
/** Fewer taps than this nearby and the window widens. */
const NEAR_TAPS = 4;

interface SongTiming {
  tapMap?: TapMapEntry[];
  tempoMap: TempoMapEntry[];
  beatOffset?: number;
}

/**
 * The song's own tempo, at full speed, where it's being played: across the
 * loop when the playhead is in one, otherwise from the tapped beats around
 * the playhead (every tap is a beat, whatever its kind). Falls back to the
 * tempo map for a song with no taps. Null when nothing gives a tempo.
 */
export function songBpmAt(
  song: SongTiming,
  position: number,
  loop: { start: number; end: number } | null,
  times: number[] = beatTimes(song.tapMap),
): number | null {
  if (times.length >= 2) {
    if (loop && position >= loop.start && position <= loop.end) {
      const bpm = bpmOf(times.filter((t) => t >= loop.start - 0.05 && t <= loop.end + 0.05));
      if (bpm !== null) return bpm;
    }
    for (const reach of [NEAR_SEC, NEAR_SEC * 2, NEAR_SEC * 4]) {
      const near = times.filter((t) => Math.abs(t - position) <= reach);
      if (near.length >= NEAR_TAPS) return bpmOf(near);
    }
    const bpm = bpmOf(times);
    if (bpm !== null) return bpm;
  }
  const { tempoMap } = song;
  if (tempoMap.length === 0) return null;
  const beat = secondsToBeat(position, tempoMap, song.beatOffset ?? 0);
  const entry = tempoMap.filter((e) => e.beat <= beat).at(-1) ?? tempoMap[0];
  return entry.bpm > 0 ? entry.bpm : null;
}

/** Every tap's time, earliest first: work it out once and pass it to songBpmAt when calling often. */
export function beatTimes(tapMap: TapMapEntry[] | undefined): number[] {
  return tapMap?.map((e) => e.time).sort((a, b) => a - b) ?? [];
}

function bpmOf(sortedTimes: number[]): number | null {
  if (sortedTimes.length < 2) return null;
  const gap = (sortedTimes[sortedTimes.length - 1] - sortedTimes[0]) / (sortedTimes.length - 1);
  return gap > 0 ? 60 / gap : null;
}

/**
 * The speed that plays the song at `bpm`, within the slider's range: to the
 * nearest 1%, or with `exact` as near as makes no difference, for a typed tempo.
 */
export function speedFor(bpm: number, songBpm: number, exact = false): number {
  const steps = exact ? 10000 : 100;
  const ratio = Math.round((bpm / songBpm) * steps) / steps;
  return Math.min(SPEED_MAX, Math.max(SPEED_MIN, ratio));
}
