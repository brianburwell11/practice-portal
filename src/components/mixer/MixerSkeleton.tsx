import { Skeleton } from '../ui/Loading';

/** The mixer's shape, its M/S bar and a row of channel strips, while a song loads. */
export function MixerSkeleton({ className = '' }: { className?: string }) {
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
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <div key={i} className="flex flex-col items-center gap-1 w-[76px] p-1 px-1.5 bg-gray-800 rounded-md">
            <Skeleton className="h-5 w-full" />
            <div className="h-4" />
            <Skeleton className="w-7 h-7 rounded-full" />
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
