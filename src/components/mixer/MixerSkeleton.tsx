import type { StemConfig } from '../../audio/types';
import { useSongStore } from '../../store/songStore';
import { Skeleton } from '../ui/Loading';
import { StemLoadMark } from './StemLoadMark';

/**
 * The mixer's shape, its M/S bar and a row of channel strips, while a song
 * loads. Once the song's config has arrived its strips carry the real stem
 * names, each checking off as its audio arrives.
 */
export function MixerSkeleton({ className = '' }: { className?: string }) {
  const stems = useSongStore((s) => s.pendingConfig?.stems);
  const strips: (StemConfig | null)[] = stems ?? Array(6).fill(null);
  return (
    <div className={`flex-1 p-4 overflow-hidden flex flex-col justify-end ${className}`} role="status">
      <span className="sr-only">Loading the song</span>
      <div className="flex gap-2 w-[230px] mb-3 ml-[90px]">
        <Skeleton className="flex-1 h-7" />
        <Skeleton className="flex-1 h-7" />
      </div>
      <div className="flex flex-row gap-1.5 h-[300px]">
        {/* Room for the row-label column */}
        <div className="w-[84px] shrink-0" />
        {strips.map((stem, i) => (
          <div key={stem?.id ?? i} className="flex flex-col items-center gap-1 w-[76px] shrink-0 p-1 px-1.5 bg-gray-800 rounded-md">
            {stem ? (
              <div className="flex h-5 w-full items-center gap-1 text-xs text-gray-300">
                <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: stem.color }} />
                <span className="truncate">{stem.label}</span>
              </div>
            ) : <Skeleton className="h-5 w-full" />}
            <div className="h-4" />
            {stem ? <StemLoadMark stemId={stem.id} /> : <Skeleton className="w-7 h-7 rounded-full" />}
            <Skeleton className="flex-1 w-1.5 rounded-full" />
            <Skeleton className="h-3.5 w-8" />
            <div className="flex gap-1 w-full">
              <Skeleton className="flex-1 h-5" />
              <Skeleton className="flex-1 h-5" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
