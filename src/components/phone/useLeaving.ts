import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';

/**
 * Lets something animate out before it goes: `leave()` marks it leaving (the
 * caller swaps in its exit classes), and `onGone` runs once every animation
 * in `ref` has finished, or at once if nothing is animating.
 */
export function useLeaving(ref: RefObject<HTMLElement | null>, onGone: () => void): { leaving: boolean; leave: () => void } {
  const [leaving, setLeaving] = useState(false);
  const gone = useRef(onGone);
  useEffect(() => { gone.current = onGone; });
  useEffect(() => {
    if (!leaving) return;
    const running = (ref.current?.getAnimations({ subtree: true }) ?? [])
      .filter((a) => Number.isFinite(a.effect?.getComputedTiming().endTime));
    let live = true;
    // allSettled: a cancelled animation still lets it go.
    void Promise.allSettled(running.map((a) => a.finished)).then(() => { if (live) gone.current(); });
    return () => { live = false; };
  }, [leaving, ref]);
  const leave = useCallback(() => setLeaving(true), []);
  return { leaving, leave };
}
