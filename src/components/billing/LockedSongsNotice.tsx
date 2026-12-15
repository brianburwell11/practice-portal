import { useState } from 'react';
import { useBandStore } from '../../store/bandStore';
import { useSessionStore } from '../../store/sessionStore';
import { useSongStore } from '../../store/songStore';

/**
 * A line under the header while any of the band's songs are locked (docs:
 * locked-songs-plan). The Owner gets a link to Plan & Billing; everyone else
 * is told to ask the Owner. Solid red with white text, so it can't be missed
 * and reads the same on every band's palette. Dismissed, it stays away for
 * the rest of the browser session (sessionStorage, per band) and comes back
 * in the next one.
 */
export function LockedSongsNotice() {
  const band = useBandStore((s) => s.currentBand);
  const anyLocked = useSongStore((s) => !!s.manifest?.songs.some((song) => song.locked));
  const owner = useSessionStore((s) => s.can(band?.id, 'band.billing'));
  const [dismissed, setDismissed] = useState<string | null>(null);
  if (!anyLocked || !band || dismissed === band.id || wasDismissed(band.id)) return null;
  const dismiss = () => {
    try { sessionStorage.setItem(dismissKey(band.id), '1'); } catch { /* storage off: hide until reload */ }
    setDismissed(band.id);
  };
  return (
    <div
      role="status"
      className="relative flex items-center justify-center gap-2 bg-red-700 py-2 pl-3 pr-10 text-center text-sm font-medium text-white md:pl-10"
    >
      <svg aria-hidden viewBox="0 0 16 16" className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3" y="7" width="10" height="7" rx="1.5" />
        <path d="M5.5 7V5a2.5 2.5 0 015 0v2" />
      </svg>
      <span className="min-w-0">
        Some songs are locked.{' '}
        {owner ? (
          <>
            <a href={`/${band.route}/billing`} className="font-semibold underline underline-offset-4 hover:text-red-100">
              Upgrade your band’s plan
            </a>{' '}
            to increase storage.
          </>
        ) : (
          'Contact the band Owner to upgrade your plan.'
        )}
      </span>
      <button
        type="button"
        onClick={dismiss}
        aria-label="Dismiss"
        className="absolute right-1.5 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded text-lg leading-none text-white/80 hover:bg-red-800 hover:text-white"
      >
        &times;
      </button>
    </div>
  );
}

const dismissKey = (bandId: string) => `locked-songs-notice-dismissed:${bandId}`;

function wasDismissed(bandId: string): boolean {
  try {
    return sessionStorage.getItem(dismissKey(bandId)) === '1';
  } catch {
    return false;
  }
}
