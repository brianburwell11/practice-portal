import { useSongStore } from '../../store/songStore';
import { Skeleton } from '../ui/Loading';
import { WaveformTimeline } from './WaveformTimeline';

// A made-up waveform for the placeholder: bar heights in %, the same every load.
const SKELETON_BARS = Array.from({ length: 64 }, (_, i) =>
  Math.round(45 + 25 * Math.sin(i * 0.45) + 15 * Math.sin(i * 1.7 + 1)),
);

/**
 * The waveform and overview strip's shape while the first song loads, the
 * same size as `WaveformTimeline`. Once stems are downloading, how many have
 * arrived runs along the bottom.
 */
function WaveformSkeleton({ progress }: { progress: { loaded: number; total: number } | null }) {
  return (
    <div className="flex flex-col gap-0.5" role="status">
      <span className="sr-only">
        {progress ? `Loading stems, ${progress.loaded} of ${progress.total}` : 'Loading the song'}
      </span>
      {/* Marked as the waveform: notes, lyrics and the score line up on its
          left edge, and look it up by this attribute. */}
      <div aria-hidden="true" data-waveform-timeline className="relative h-[var(--waveform-height,80px)] md:h-[108px] tab:h-[140px] rounded bg-gray-800/60 flex items-center gap-[3px] px-2 overflow-hidden">
        {SKELETON_BARS.map((h, i) => (
          <div key={i} className="flex-1 min-w-[2px] rounded-full bg-gray-700" style={{ height: `${h}%` }} />
        ))}
        <div className="waveform-scan" />
      </div>
      <div className="flex items-center gap-2">
        <div className="flex-1 h-5 relative rounded overflow-hidden border border-gray-700/50">
          <Skeleton className="absolute inset-0 rounded-none" />
          {progress && (
            <div
              className="absolute inset-y-0 left-0 bg-blue-500/50 transition-all"
              style={{ width: `${Math.round((progress.loaded / progress.total) * 100)}%` }}
            />
          )}
        </div>
        {progress && (
          <span className="text-xs text-gray-500 shrink-0 font-mono">{progress.loaded}/{progress.total}</span>
        )}
      </div>
    </div>
  );
}

/** The song's waveform, or its placeholder while the song loads. */
export function SongWaveform({ songLoading, arrived }: { songLoading: boolean; arrived: boolean }) {
  const loadProgress = useSongStore((s) => s.loadProgress);
  if (songLoading) return <WaveformSkeleton progress={loadProgress} />;
  return <div className={`flex ${arrived ? 'animate-waveform-in' : ''}`}><WaveformTimeline /></div>;
}
