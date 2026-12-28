import { useEffect, useLayoutEffect, useRef } from 'react';
import type { RemoteScore } from './page/scoreClient';

/**
 * Clicks closer together than this after a transposition finishes are
 * combined into one. Transposing re-reads and lays out the whole score (a
 * second or two on a long one, in the score worker), so pressing + three
 * times should cost one transposition, not three.
 */
const SETTLE_MS = 300;

/**
 * Keeps `engine` transposed by `semitones`, calling `onChanged` when the
 * score changed and needs laying out and drawing again.
 *
 * The first change starts at once (after the new amount is shown); changes
 * that come while that's busy, or just after, wait until they stop.
 */
export function useEngineTransposition(engine: RemoteScore | null, semitones: number, onChanged: () => void): void {
  const onChangedRef = useRef(onChanged);
  useLayoutEffect(() => { onChangedRef.current = onChanged; });
  /** When the last transposition finished (performance.now()). */
  const lastDoneRef = useRef(-Infinity);

  useEffect(() => {
    // Against the one asked for last, so going back cancels one still being read in.
    if (!engine || semitones === engine.wantedTransposition) return;
    const wait = Math.max(0, lastDoneRef.current + SETTLE_MS - performance.now());
    const timer = window.setTimeout(() => {
      engine.setTransposition(semitones).then(
        (changed) => {
          lastDoneRef.current = performance.now();
          if (changed) onChangedRef.current();
        },
        (err) => console.error('Transposing the score failed', err),
      );
    }, wait);
    return () => window.clearTimeout(timer);
  }, [engine, semitones]);
}
