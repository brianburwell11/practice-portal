import { useCallback, useEffect, useRef, useState } from 'react';
import { useSnippetsStore } from '../../../store/snippetsStore';
import { useSongStore } from '../../../store/songStore';
import { usePresence } from '../../../hooks/usePresence';
import { BookmarkIcon } from '../../phone/icons';
import { JumpContent, type JumpTab } from '../../phone/JumpSheet';

/**
 * The bookmark in full screen sheet music's bottom bar on bigger screens,
 * beside where playback is (the time and measure): it opens a small tray up
 * over the score with what the phone's jump sheet holds (a time or measure
 * to jump to, the song's sections, and your passages), in the same look.
 * The music keeps going; a jump or a passage closes it, as does a click
 * outside or Escape. It opens on the tab used last.
 */
export function ScoreJumpTray({ touch = false }: { touch?: boolean }) {
  const song = useSongStore((s) => s.selectedSong);
  // While a passage's loop is being edited, the waveform is part of the
  // edit: dragging the loop there mustn't close the tray.
  const editing = useSnippetsStore((s) => s.editing !== null);
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<JumpTab>('jump');
  const wrapRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  const close = useCallback(() => {
    setOpen(false);
    buttonRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!editing && !wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    // Escape closes the tray, not the sheet music (or the mixer) under it:
    // so this listens first.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || editing || e.defaultPrevented) return;
      e.preventDefault();
      close();
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open, editing, close]);

  const trayRef = useRef<HTMLDivElement>(null);
  const { mounted, leaving } = usePresence(open, trayRef);

  if (!song) return null;

  return (
    // Its tray opens up out of the bar, from the bar's right end: over the
    // mixer too, when that's open, as it closes again with a jump.
    <div ref={wrapRef} className="flex shrink-0">
      {mounted && (
        <div
          ref={trayRef}
          role="dialog"
          aria-label="Jump to a spot, or your passages"
          // Leaving, it sinks back toward the bookmark: past reach, so a
          // click lands on what's under it.
          inert={leaving}
          className={`theme-default absolute bottom-full right-3 z-30 mb-3 flex max-h-[min(34rem,calc(100dvh-13rem))] w-[23rem] origin-bottom-right flex-col overflow-y-auto overscroll-contain rounded-[22px] border border-gray-700 bg-gray-900 px-3 pb-3 pt-3 font-sans text-gray-100 shadow-2xl ${leaving ? 'pointer-events-none animate-menu-out' : 'animate-menu-in'}`}
        >
          <JumpContent tab={tab} onTab={setTab} onDone={close} />
        </div>
      )}
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label="Jump to a spot, or your passages"
        title="Jump to a spot, or your passages"
        data-help="Jump to a spot, or your passages"
        data-help-at="left"
        className={`flex items-center justify-center rounded-lg transition-colors ${touch ? 'h-12 w-12' : 'h-9 w-9'} ${
          open ? 'bg-blue-600 text-accent-ink hover:bg-blue-500' : 'bg-gray-700 text-gray-300 hover:bg-gray-600 hover:text-gray-100'
        }`}
      >
        <BookmarkIcon />
      </button>
    </div>
  );
}
