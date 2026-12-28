import { useEffect, useState, type RefObject } from 'react';

/**
 * Keeps a popover or tray on screen while it animates out. `mounted` is true
 * while it's `open` and after, until the animations in `ref` have finished;
 * `leaving` is true in between, for the caller to swap in its exit classes.
 * Opened again while leaving, it stays and plays its entrance again.
 */
export function usePresence(open: boolean, ref: RefObject<HTMLElement | null>): { mounted: boolean; leaving: boolean } {
  const [mounted, setMounted] = useState(open);
  if (open && !mounted) setMounted(true);
  const leaving = mounted && !open;

  useEffect(() => {
    if (!leaving) return;
    const running = (ref.current?.getAnimations({ subtree: true }) ?? [])
      .filter((a) => Number.isFinite(a.effect?.getComputedTiming().endTime));
    let live = true;
    // allSettled: a cancelled animation still lets it go.
    void Promise.allSettled(running.map((a) => a.finished)).then(() => { if (live) setMounted(false); });
    return () => { live = false; };
  }, [leaving, ref]);

  return { mounted, leaving };
}
