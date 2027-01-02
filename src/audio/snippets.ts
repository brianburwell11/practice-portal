import { formatTime } from '../utils/formatTime';
import { measureBeatAt } from './tempoUtils';
import type { TapMapEntry } from './types';

/** Loop points land a hair off the taps they were set from: this close still counts. */
const SLACK = 0.05;

/**
 * The snippet's tempo in beats per minute at `ratio` speed, from the tapped
 * beats inside it (every tap is a beat, whatever its kind). Null when fewer
 * than two taps fall inside, so there's nothing to measure.
 */
export function snippetBpm(tapMap: TapMapEntry[] | undefined, start: number, end: number, ratio: number): number | null {
  if (!tapMap) return null;
  const times = tapMap
    .filter((e) => e.time >= start - SLACK && e.time <= end + SLACK)
    .map((e) => e.time)
    .sort((a, b) => a - b);
  if (times.length < 2) return null;
  const average = (times[times.length - 1] - times[0]) / (times.length - 1);
  if (average <= 0) return null;
  return Math.round((60 / average) * ratio);
}

/**
 * A name for a new snippet: the section it starts in and the measures it
 * covers ("Chorus, m. 33 to 40"), or the times when the song has no timing.
 */
export function defaultSnippetLabel(tapMap: TapMapEntry[] | undefined, start: number, end: number): string {
  const first = measureBeatAt(tapMap, start + SLACK);
  // The end is usually the next measure's downbeat: that measure isn't played.
  const last = measureBeatAt(tapMap, Math.max(start, end - SLACK));
  if (!tapMap || !first || !last) return `${formatTime(start)} to ${formatTime(end)}`;
  const section = tapMap.filter((e) => e.type === 'section' && e.time <= start + SLACK).at(-1);
  const one = first.measure === last.measure;
  const range = one ? `${first.measure}` : `${first.measure} to ${last.measure}`;
  if (section?.label) return `${section.label}, m. ${range}`;
  return `${one ? 'Measure' : 'Measures'} ${range}`;
}

/** The speed as the Speed slider shows it: "85%". */
export function formatSpeed(ratio: number): string {
  return `${Math.round(ratio * 100)}%`;
}

/** Seconds as m:ss, with tenths when there are any: "1:23.5". For loop ends being edited. */
export function formatClock(seconds: number): string {
  const tenths = Math.round(seconds * 10);
  const m = Math.floor(tenths / 600);
  const s = Math.floor((tenths % 600) / 10);
  const t = tenths % 10;
  return `${m}:${s.toString().padStart(2, '0')}${t ? `.${t}` : ''}`;
}

/** How far a nudge moves a loop end when the song has no tapped beats. */
export const NUDGE_SECONDS = 0.1;

/**
 * Where a loop end lands when nudged one step earlier (-1) or later (1): the
 * neighboring tapped beat, or a tenth of a second when there's no beat that way.
 */
export function nudgeTime(tapMap: TapMapEntry[] | undefined, time: number, direction: -1 | 1): number {
  const taps = (tapMap ?? []).map((e) => e.time);
  const beat = direction > 0
    ? Math.min(...taps.filter((t) => t > time + SLACK))
    : Math.max(...taps.filter((t) => t < time - SLACK));
  if (Number.isFinite(beat)) return beat;
  return Math.max(0, Math.round((time + direction * NUDGE_SECONDS) * 1000) / 1000);
}

/** Whether nudges move by beats here (the song has tapped beats), for the buttons' labels. */
export function nudgesByBeat(tapMap: TapMapEntry[] | undefined): boolean {
  return (tapMap?.length ?? 0) >= 2;
}
