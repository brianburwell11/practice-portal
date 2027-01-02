import { useEffect, useMemo, useRef } from 'react';
import { useSongStore } from '../../store/songStore';
import { Skeleton } from '../ui/Loading';
import { LoadBar } from '../ui/LoadBar';
import { useLoadCaption } from '../../hooks/useLoadCaption';
import { WaveformTimeline } from './WaveformTimeline';

const BAR_COUNT = 64;
// A made-up waveform for the placeholder: bar heights in %, the same every load.
const SKELETON_BARS = Array.from({ length: BAR_COUNT }, (_, i) =>
  Math.round(45 + 25 * Math.sin(i * 0.45) + 15 * Math.sin(i * 1.7 + 1)),
);

/** The loudest point in each of the placeholder's bars, as a %. */
function barsFrom(peaks: Float32Array): number[] {
  const per = peaks.length / BAR_COUNT;
  return Array.from({ length: BAR_COUNT }, (_, i) => {
    let hi = 0;
    for (let j = Math.floor(i * per); j < Math.floor((i + 1) * per); j++) hi = Math.max(hi, peaks[j]);
    return Math.max(6, Math.round(hi * 100));
  });
}

/**
 * The waveform and overview strip's shape while the first song loads, the
 * same size as `WaveformTimeline`. The made-up bars take the song's real
 * shape as each stem decodes, and what's happening shows under them.
 */
function WaveformSkeleton() {
  const caption = useLoadCaption();
  const partial = useSongStore((s) => s.partialPeaks);
  const bars = useMemo(() => (partial ? barsFrom(partial) : SKELETON_BARS), [partial]);
  return (
    <div className="flex flex-col gap-0.5" role="status">
      <span className="sr-only">{caption ?? 'Loading the song'}</span>
      {/* Marked as the waveform: notes, lyrics and the score line up on its
          left edge, and look it up by this attribute. */}
      <div aria-hidden="true" data-waveform-timeline className="relative h-[var(--waveform-height,80px)] md:h-[108px] tab:h-[var(--waveform-tab-height,140px)] rounded bg-gray-800/60 flex items-center gap-[3px] px-2 overflow-hidden">
        {bars.map((h, i) => (
          <div
            key={i}
            className={`flex-1 min-w-[2px] rounded-full transition-[height,background-color] duration-500 ease-out ${partial ? 'bg-gray-500' : 'bg-gray-700'}`}
            style={{ height: `${h}%` }}
          />
        ))}
        <div className="waveform-scan" />
      </div>
      <div className="flex items-center gap-2">
        <div className="flex-1 h-5 relative rounded overflow-hidden border border-gray-700/50">
          <Skeleton className="absolute inset-0 rounded-none" />
        </div>
        {caption && <span aria-hidden="true" className="text-xs text-gray-400 shrink-0">{caption}</span>}
      </div>
    </div>
  );
}

/**
 * The song's waveform, or its placeholder while the first song loads. While
 * the next song loads, the one open now stays drawn, dimmed and inert, with
 * the load bar across its top.
 */
export function SongWaveform({ songLoading, switching, arrived }: { songLoading: boolean; switching: boolean; arrived: boolean }) {
  const songId = useSongStore((s) => s.selectedSong?.id);
  // Each song that replaces the last sweeps in again (the timeline itself stays mounted).
  const sweep = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = sweep.current;
    if (!el || !arrived) return;
    el.classList.remove('animate-waveform-in');
    void el.offsetWidth;
    el.classList.add('animate-waveform-in');
  }, [songId, arrived]);
  return (
    <div className="relative">
      {songLoading ? <WaveformSkeleton /> : (
        <div
          ref={sweep}
          inert={switching}
          className={`flex transition-opacity duration-200 ${switching ? 'opacity-50' : ''} ${arrived ? 'animate-waveform-in' : ''}`}
        >
          <WaveformTimeline />
        </div>
      )}
      <LoadBar />
    </div>
  );
}
