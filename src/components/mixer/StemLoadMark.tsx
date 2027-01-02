import { useSongStore } from '../../store/songStore';

/**
 * One stem's load, while a song opens: a ring that fills as it downloads,
 * turning while it's decoded, then a check. Muted stems aren't decoded until
 * they're turned up, so they check off once downloaded.
 */
export function StemLoadMark({ stemId, className = 'h-7 w-7' }: { stemId: string; className?: string }) {
  const stem = useSongStore((s) => s.load?.stems[stemId]);
  const phase = stem?.phase ?? 'download';
  const fraction = stem?.fraction ?? 0;
  const r = 10;
  const around = 2 * Math.PI * r;
  const label = phase === 'done' ? 'ready' : phase === 'decode' ? 'getting ready' : `${Math.round(fraction * 100)}% downloaded`;

  return (
    <span role="img" aria-label={label} className={`inline-flex shrink-0 items-center justify-center ${className}`}>
      <svg viewBox="0 0 24 24" className="h-full w-full" aria-hidden="true">
        <circle cx="12" cy="12" r={r} fill="none" stroke="currentColor" strokeWidth="2" className="text-gray-700" />
        {phase === 'done' ? (
          <>
            <circle cx="12" cy="12" r={r} fill="none" stroke="currentColor" strokeWidth="2" className="text-blue-500" />
            <path d="M7.5 12.5l3 3 6-6.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-gray-100" />
          </>
        ) : (
          <circle
            cx="12"
            cy="12"
            r={r}
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeDasharray={`${phase === 'decode' ? around * 0.3 : around * fraction} ${around}`}
            transform="rotate(-90 12 12)"
            className={`text-blue-500 transition-[stroke-dasharray] duration-150 ${phase === 'decode' ? 'origin-center motion-safe:animate-spin' : ''}`}
          />
        )}
      </svg>
    </span>
  );
}
