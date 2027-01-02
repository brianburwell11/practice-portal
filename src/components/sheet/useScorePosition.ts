import { useMemo } from 'react';
import { measureStartTimes } from '../../audio/tempoUtils';
import type { TapMapEntry } from '../../audio/types';
import type { UnfoldedStep } from '../../audio/unfoldRepeats';
import { useSongStore } from '../../store/songStore';
import { useTransportStore } from '../../store/transportStore';
import { measureBeatTimes } from './loopSpans';
import { PAST_END, scorePositionAt, type ScorePosition } from './scorePosition';

/**
 * The current song's measure downbeat times and each measure's beat times
 * (from its tapMap). Doesn't follow the playhead: pair it with
 * `scorePositionFor` inside a transport store subscription, so a score
 * follows playback without re-rendering every frame (a long song's score
 * re-rendered 60 times a second made enough garbage to get an iPad's tab
 * killed).
 */
export function useScoreTiming(tapMapOverride?: TapMapEntry[]): {
  measureTimes: number[];
  /** Each played measure's tap times: its downbeat, then its beats. */
  beatTimes: number[][];
  /** With a draft beat map (the beat map editor), past the last tapped
   *  downbeat the cursor waits there for the next measure tap instead of
   *  sliding on into a measure that isn't tapped yet. */
  holdAtLast: boolean;
} {
  const songTapMap = useSongStore((s) => s.selectedSong?.tapMap);
  const tapMap = tapMapOverride ?? songTapMap;
  const measureTimes = useMemo(() => measureStartTimes(tapMap), [tapMap]);
  const beatTimes = useMemo(() => measureBeatTimes(tapMap), [tapMap]);
  return { measureTimes, beatTimes, holdAtLast: tapMapOverride !== undefined };
}

/** The score position at `position` seconds, for `useScoreTiming`'s times. */
export function scorePositionFor(
  position: number,
  measureTimes: number[],
  unfolded: readonly UnfoldedStep[],
  writtenCount: number,
  holdAtLast: boolean,
): ScorePosition | typeof PAST_END | null {
  const pos = scorePositionAt(position, measureTimes, unfolded, writtenCount);
  if (holdAtLast && pos && pos !== PAST_END && pos.playedIndex === measureTimes.length - 1) {
    return { ...pos, fraction: 0 };
  }
  return pos;
}

/**
 * The current song's measure downbeat times (from its tapMap) and the score
 * position at the current transport time. Re-renders on every position
 * update: for small views only. Big ones use `useScoreTiming` and
 * `scorePositionFor` from a store subscription.
 */
export function useScorePosition(unfolded: readonly UnfoldedStep[], writtenCount: number, tapMapOverride?: TapMapEntry[]): {
  measureTimes: number[];
  /** Each played measure's tap times: its downbeat, then its beats. */
  beatTimes: number[][];
  scorePosition: ScorePosition | typeof PAST_END | null;
} {
  const { measureTimes, beatTimes, holdAtLast } = useScoreTiming(tapMapOverride);
  const position = useTransportStore((s) => s.position);
  const scorePosition = useMemo(
    () => scorePositionFor(position, measureTimes, unfolded, writtenCount, holdAtLast),
    [position, measureTimes, unfolded, writtenCount, holdAtLast],
  );
  return { measureTimes, beatTimes, scorePosition };
}
