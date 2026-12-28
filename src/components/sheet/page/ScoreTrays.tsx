import { useCallback, useEffect, useRef, useState } from 'react';
import { usePresence } from '../../../hooks/usePresence';
import { useSongStore } from '../../../store/songStore';
import { MixerIcon } from '../../phone/icons';
import { MixerContent } from '../../phone/PhoneMixer';

/** The mixer tray's width, and how far its button moves over for it. */
const MIXER_WIDTH = 'w-[22rem]';
const BESIDE_MIXER = 'right-[calc(22rem+1.5rem)]';

/**
 * The mixer over full screen sheet music on bigger screens, in the same look
 * as the phone's sheets: a round button in the bottom right corner opens the
 * phone's mixer as a tray down the right side. It stays open while you read
 * and play, until it's closed (its ×, the button, Escape, or X, which shows
 * and hides the mixer on the main page too). The button moves over beside
 * it, with Follow beside it when that shows, so neither is covered. (The
 * bookmark, `ScoreJumpTray`, is in the bar below.)
 */
export function ScoreTrays({ follow }: {
  /** Once you've scrolled away from where it's playing: brings the score back to it. */
  follow?: (() => void) | null;
}) {
  const song = useSongStore((s) => s.selectedSong);
  const [mixerOpen, setMixerOpen] = useState(false);
  const mixerButtonRef = useRef<HTMLButtonElement>(null);

  const closeMixer = useCallback(() => {
    setMixerOpen(false);
    mixerButtonRef.current?.focus();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
      const t = e.target;
      if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement) return;
      if (t instanceof HTMLElement && t.isContentEditable) return;
      if (e.key.toLowerCase() === 'x') {
        // Here X is this tray's: not the main page's mixer panel behind the sheet music.
        e.preventDefault();
        e.stopPropagation();
        if (mixerOpen) closeMixer();
        else setMixerOpen(true);
      } else if (e.key === 'Escape' && mixerOpen) {
        // Escape closes the mixer, not the sheet music under it.
        e.preventDefault();
        closeMixer();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [mixerOpen, closeMixer]);

  const trayRef = useRef<HTMLDivElement>(null);
  const { mounted, leaving } = usePresence(mixerOpen, trayRef);

  if (!song) return null;

  return (
    <>
      {mounted && (
        <div
          ref={trayRef}
          role="dialog"
          aria-label="Mixer"
          // Leaving, it slides back off the right edge, past reach.
          inert={leaving}
          className={`theme-default absolute bottom-3 right-3 top-3 z-20 flex ${MIXER_WIDTH} ${leaving ? 'pointer-events-none animate-tray-out' : 'animate-tray-in'} flex-col overflow-hidden rounded-[22px] border border-gray-700 bg-gray-900 pt-3 font-sans text-gray-100 shadow-2xl`}
        >
          <MixerContent onClose={closeMixer} />
        </div>
      )}
      <div
        className={`theme-default pointer-events-none absolute bottom-3 z-20 flex items-end gap-2 transition-[right] ${
          // It moves with the tray's edge: out with its entrance, back with its
          // exit. With Reduce Motion it steps, back only once the tray has faded.
          mixerOpen
            ? `${BESIDE_MIXER} duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none`
            : 'right-3 duration-200 ease-[cubic-bezier(0.4,0,1,1)] motion-reduce:delay-150 motion-reduce:duration-0'
        }`}
      >
        {follow && (
          <button
            type="button"
            onClick={follow}
            title="Back to where it's playing"
            data-help="Back to where it's playing"
            className="pointer-events-auto h-12 animate-menu-in origin-right rounded-full bg-cyan-600 px-4 text-sm font-medium text-white shadow-lg transition-colors hover:bg-cyan-500"
          >
            Follow
          </button>
        )}
        <button
          ref={mixerButtonRef}
          type="button"
          onClick={() => (mixerOpen ? closeMixer() : setMixerOpen(true))}
          aria-expanded={mixerOpen}
          aria-label="Mixer"
          title="Mixer (X)"
          data-help="Mixer {X}"
          data-help-at="left"
          className={`pointer-events-auto flex h-12 w-12 items-center justify-center rounded-full border shadow-lg transition-colors ${
            mixerOpen
              ? 'border-blue-500 bg-blue-600 text-accent-ink hover:bg-blue-500'
              : 'border-gray-700 bg-gray-900/90 text-gray-200 backdrop-blur hover:bg-gray-800 hover:text-gray-50'
          }`}
        >
          <MixerIcon />
        </button>
      </div>
    </>
  );
}
