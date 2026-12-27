import { useEffect, useRef, useState } from 'react';
import { useSongStore } from '../../store/songStore';
import { ProgressSmoother, targetProgress } from '../../audio/loadProgress';

/**
 * A thin bar along the top of the waveform while a song loads, the first or
 * the next. It moves every frame (`ProgressSmoother`) without re-rendering,
 * and stays a moment after the load ends to run into the finish.
 */
export function LoadBar() {
  const loading = useSongStore((s) => s.loading);
  const fill = useRef<HTMLDivElement>(null);
  const [finishing, setFinishing] = useState(false);
  const [wasLoading, setWasLoading] = useState(loading);
  if (wasLoading !== loading) {
    setWasLoading(loading);
    setFinishing(!loading);
  }
  const visible = loading || finishing;
  const smoother = useRef(new ProgressSmoother());

  // Each load starts the bar again, even one that begins during the last one's finish.
  useEffect(() => {
    if (loading) smoother.current = new ProgressSmoother();
  }, [loading]);

  useEffect(() => {
    if (!visible) return;
    let last = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      const { load, loading: still } = useSongStore.getState();
      const shown = smoother.current.step(load ? targetProgress(load) : 1, Math.min(100, now - last), !still);
      last = now;
      if (fill.current) fill.current.style.transform = `scaleX(${shown})`;
      if (smoother.current.finished) {
        setFinishing(false);
        return;
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [visible]);

  if (!visible) return null;
  return (
    <div aria-hidden="true" className={`pointer-events-none absolute inset-x-0 top-0 z-10 h-[3px] overflow-hidden rounded-t transition-opacity duration-200 ${loading ? '' : 'opacity-0 delay-150'}`}>
      <div ref={fill} className="load-ribs h-full origin-left bg-blue-500" style={{ transform: 'scaleX(0)' }} />
    </div>
  );
}
