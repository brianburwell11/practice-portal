import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useBandStore } from '../store/bandStore';
import { useChordsStore } from '../store/chordsStore';
import { useLyricsStore } from '../store/lyricsStore';
import { useSongStore } from '../store/songStore';
import { useSongLoader } from '../components/song-select/SongList';
import { useSetupStore } from './setupStore';
import { STEP_COPY, useNewSongSteps, type NewSongStep } from './newSongStepsStore';

const primary =
  'inline-flex items-center justify-center rounded-lg px-3 py-1.5 text-sm font-medium bg-blue-600 hover:bg-blue-500 text-accent-ink transition-colors';
const quiet =
  'inline-flex items-center justify-center rounded-lg px-3 py-1.5 text-sm text-gray-200 bg-gray-800 hover:bg-gray-700 transition-colors';
const ghost = 'rounded px-2 py-1 text-sm text-gray-400 hover:text-gray-200 transition-colors';

const PANEL = 'w-full rounded-xl border border-gray-700 bg-gray-900 p-4 text-left shadow-[0_12px_32px_rgba(0,0,0,0.45)]';

const SHEET_ON_PHONE = 'Upload a MusicXML or MuseScore file on the song’s details page.';

interface Progress {
  steps: NewSongStep[];
  done: Record<NewSongStep, boolean>;
  skipped: NewSongStep[];
  doneCount: number;
  /** The first step neither done nor skipped; null when all are through. */
  next: NewSongStep | null;
}

/**
 * Where the new song is, from its own data: the open song's live state when
 * it's the one open, otherwise the song list's has-flags.
 */
function useNewSongProgress(): Progress | null {
  const saved = useNewSongSteps((s) => s.saved);
  const selected = useSongStore((s) => s.selectedSong);
  const entry = useSongStore((s) => s.manifest?.songs.find((song) => song.id === saved?.songId));
  const lyricsLive = useLyricsStore((s) => (s.loaded ? s.lines.length > 0 : null));
  const chordsLive = useChordsStore((s) => (s.loaded ? s.chords.length > 0 : null));

  return useMemo(() => {
    if (!saved) return null;
    const open = selected?.id === saved.songId ? selected : null;
    const done: Record<NewSongStep, boolean> = {
      tapmap: open ? (open.tapMap?.length ?? 0) > 0 : !!entry?.hasTapMap,
      lyrics: open && lyricsLive !== null ? lyricsLive : !!entry?.hasLyrics,
      chords: open && chordsLive !== null ? chordsLive : !!entry?.hasChords,
      sheet: !!open?.sheetMusicUrl,
    };
    const doneCount = saved.steps.filter((s) => done[s]).length;
    const next = saved.steps.find((s) => !done[s] && !saved.skipped.includes(s)) ?? null;
    return { steps: saved.steps, done, skipped: saved.skipped, doneCount, next };
  }, [saved, selected, entry, lyricsLive, chordsLive]);
}

/** Whether this band page shows the new song's steps. */
function useVisible(): boolean {
  const saved = useNewSongSteps((s) => s.saved);
  const bandId = useBandStore((s) => s.currentBand?.id);
  return !!saved && saved.bandId === bandId && saved.steps.length > 0;
}

/**
 * The header's pill for a song just added, beside the band's Setup: its
 * steps from anywhere on the band page, as a popover.
 */
export function NewSongPill({ isDesktop }: { isDesktop: boolean }) {
  const visible = useVisible();
  const progress = useNewSongProgress();
  const songTitle = useNewSongSteps((s) => s.saved?.songTitle ?? '');
  const open = useNewSongSteps((s) => s.open);
  const setOpen = useNewSongSteps((s) => s.setOpen);
  const wrapRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      buttonRef.current?.focus();
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, setOpen]);

  if (!visible || !progress) return null;

  const total = progress.steps.length;
  const ready = !progress.next;

  return (
    <div ref={wrapRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={ready ? `${songTitle}: all set` : `${songTitle}: ${progress.doneCount} of ${total} steps done`}
        className={`shrink-0 h-9 rounded-full pl-2.5 pr-3 flex items-center gap-2 text-sm transition-colors ${
          open ? 'bg-blue-600 hover:bg-blue-500 text-accent-ink' : 'bg-gray-800 hover:bg-gray-700 text-gray-200'
        }`}
      >
        {/* One tick per step, as the band's Setup pill has. */}
        <span className="flex gap-0.5" aria-hidden>
          {progress.steps.map((id) => (
            <span
              key={id}
              className={`h-3 w-1 rounded-full transition-colors duration-300 ${
                progress.done[id] ? (open ? 'bg-current' : 'bg-blue-500') : open ? 'bg-current opacity-35' : 'bg-gray-600'
              }`}
            />
          ))}
        </span>
        <span className="hidden sm:inline max-w-40 truncate">{songTitle}</span>
        <span className="tabular-nums">
          {progress.doneCount}/{total}
        </span>
      </button>
      {open && (
        <div
          role="dialog"
          aria-label={`Set up ${songTitle}`}
          className="fixed left-4 right-4 top-16 z-[60] md:absolute md:left-auto md:right-0 md:top-full md:mt-2 md:w-96 motion-safe:animate-dialog-in"
        >
          <NewSongChecklist progress={progress} isDesktop={isDesktop} />
        </div>
      )}
    </div>
  );
}

function NewSongChecklist({ progress, isDesktop }: { progress: Progress; isDesktop: boolean }) {
  const songTitle = useNewSongSteps((s) => s.saved?.songTitle ?? 'the song');
  const dismiss = useNewSongSteps((s) => s.dismiss);
  const titleId = useId();

  if (!progress.next) {
    return (
      <section aria-labelledby={titleId} className={`${PANEL} motion-safe:animate-ready-in`}>
        <div className="flex items-center gap-3">
          <span className="size-8 shrink-0 rounded-full bg-blue-600 text-accent-ink flex items-center justify-center motion-safe:animate-pop">
            <Check className="size-4" />
          </span>
          <h2 id={titleId} className="text-base font-semibold text-gray-100 min-w-0 truncate">
            {songTitle} is set up
          </h2>
        </div>
        <p className="mt-2 text-sm text-gray-400 text-pretty">
          Change its beat map, lyrics, chords or sheet music any time from the song’s admin menu.
        </p>
        <div className="mt-4 flex justify-end">
          <button type="button" className={primary} onClick={dismiss}>
            Done
          </button>
        </div>
      </section>
    );
  }

  return (
    <section aria-labelledby={titleId} className={PANEL}>
      <header className="flex items-baseline justify-between gap-3">
        <h2 id={titleId} className="text-base font-semibold text-gray-100 truncate">
          Set up {songTitle}
        </h2>
        <span className="shrink-0 text-sm text-gray-400 tabular-nums">
          {progress.doneCount} of {progress.steps.length}
        </span>
      </header>
      {progress.doneCount === 0 && progress.skipped.length === 0 && (
        <p className="mt-1 text-sm text-gray-300 text-pretty">
          The song is in. Each of these is optional: do them now, skip them, or come back later.
        </p>
      )}
      <div className="mt-3 flex gap-1" aria-hidden>
        {progress.steps.map((id) => (
          <span
            key={id}
            className={`h-1 flex-1 rounded-full transition-colors duration-300 ${progress.done[id] ? 'bg-blue-500' : 'bg-gray-700'}`}
          />
        ))}
      </div>
      <ol className="mt-2">
        {progress.steps.map((id, i) => (
          <StepRow key={id} id={id} n={i + 1} progress={progress} isDesktop={isDesktop} />
        ))}
      </ol>
      <div className="mt-2 flex justify-end">
        <button type="button" className={ghost} onClick={dismiss}>
          I’m done with this song
        </button>
      </div>
    </section>
  );
}

function StepRow({ id, n, progress, isDesktop }: { id: NewSongStep; n: number; progress: Progress; isDesktop: boolean }) {
  const request = useNewSongSteps((s) => s.request);
  const skip = useNewSongSteps((s) => s.skip);
  const done = progress.done[id];
  const skipped = progress.skipped.includes(id);
  const isNext = progress.next === id;
  const copy = STEP_COPY[id];
  const why = id === 'sheet' && !isDesktop ? SHEET_ON_PHONE : copy.why;

  return (
    <li className="flex items-start gap-3 border-t border-gray-800 py-3 first:border-t-0">
      <StepMarker n={n} done={done} />
      <div className="flex-1 min-w-0">
        <p className={`text-sm font-medium ${done || skipped ? 'text-gray-400' : 'text-gray-100'}`}>{copy.title}</p>
        {!done && <p className="mt-0.5 text-sm text-gray-400">{skipped ? 'Skipped.' : why}</p>}
      </div>
      {!done && (
        <div className="shrink-0 flex flex-col items-end gap-1.5 self-center sm:flex-row sm:items-center">
          {!skipped && (
            <button type="button" className={ghost} onClick={() => skip(id)}>
              Skip
            </button>
          )}
          <button type="button" className={isNext ? primary : quiet} onClick={() => request(id)}>
            {copy.action}
          </button>
        </div>
      )}
    </li>
  );
}

function StepMarker({ n, done }: { n: number; done: boolean }) {
  // Pops only as it's ticked, not every time the list opens.
  const [doneAtMount] = useState(done);
  return done ? (
    <span
      className={`mt-px size-6 shrink-0 rounded-full bg-blue-600 text-accent-ink flex items-center justify-center ${
        doneAtMount ? '' : 'motion-safe:animate-pop'
      }`}
    >
      <Check className="size-3.5" />
      <span className="sr-only">Done:</span>
    </span>
  ) : (
    <span className="mt-px size-6 shrink-0 rounded-full border border-gray-600 text-xs text-gray-300 tabular-nums flex items-center justify-center">
      {n}
    </span>
  );
}

/**
 * The new song's steps on the band page (renders nothing): opens the song and
 * the editor a step asked for, and brings the checklist back as that editor
 * closes, for the next step. Straight from the wizard, it opens the checklist
 * once the song has loaded.
 */
export function NewSongStepsLayer({ editorOpen, isDesktop, openers }: {
  /** Any of the on-page editors, or the score editor, is open. */
  editorOpen: boolean;
  isDesktop: boolean;
  openers: Record<NewSongStep, () => void>;
}) {
  const visible = useVisible();
  const songId = useNewSongSteps((s) => s.saved?.songId);
  const pending = useNewSongSteps((s) => s.pending);
  const editing = useNewSongSteps((s) => s.editing);
  const autoOpen = useNewSongSteps((s) => s.autoOpen);
  const clearPending = useNewSongSteps((s) => s.clearPending);
  const setEditing = useNewSongSteps((s) => s.setEditing);
  const setOpen = useNewSongSteps((s) => s.setOpen);
  const clearAutoOpen = useNewSongSteps((s) => s.clearAutoOpen);
  const selectedId = useSongStore((s) => s.selectedSong?.id);
  const loading = useSongStore((s) => s.loading);
  const manifest = useSongStore((s) => s.manifest);
  const bandRoute = useBandStore((s) => s.currentBand?.route);
  const { handleSelect } = useSongLoader();
  const navigate = useNavigate();
  const openersRef = useRef(openers);
  useEffect(() => { openersRef.current = openers; });
  /** The editor a step asked for has been seen open. */
  const seenOpenRef = useRef(false);

  // A step asked for: the song first, then its editor.
  useEffect(() => {
    if (!visible || !songId || !pending || loading) return;
    if (selectedId !== songId) {
      const entry = manifest?.songs.find((s) => s.id === songId);
      // Not in the list yet: it's still loading. Locked: it won't open.
      if (!entry) return;
      if (entry.locked) { clearPending(); return; }
      void handleSelect(entry);
      return;
    }
    clearPending();
    if (pending === 'sheet' && !isDesktop) {
      // The score editor is desktop only; the details page takes a file on a phone.
      navigate(`/${bandRoute}/admin/edit-song/${songId}`);
      return;
    }
    // The editor's one-line how-to, as the setup checklist shows it.
    if (pending !== 'sheet') useSetupStore.setState({ fromSetup: pending });
    seenOpenRef.current = false;
    setEditing(pending);
    openersRef.current[pending]();
  }, [visible, songId, pending, loading, selectedId, manifest, isDesktop, bandRoute, handleSelect, navigate, clearPending, setEditing]);

  // The editor opening, then closing: the checklist comes back for the next step.
  useEffect(() => {
    if (!editing) return;
    if (editorOpen) {
      seenOpenRef.current = true;
      return;
    }
    if (seenOpenRef.current) {
      seenOpenRef.current = false;
      setEditing(null);
      setOpen(true);
      return;
    }
    // It didn't open (another editor had unsaved changes): let it go.
    const t = window.setTimeout(() => {
      if (!seenOpenRef.current) setEditing(null);
    }, 8000);
    return () => window.clearTimeout(t);
  }, [editing, editorOpen, setEditing, setOpen]);

  // Straight from the wizard: the checklist, once the song is up.
  useEffect(() => {
    if (!visible || !autoOpen || loading || editorOpen || selectedId !== songId) return;
    const t = window.setTimeout(() => {
      clearAutoOpen();
      setOpen(true);
    }, 500);
    return () => window.clearTimeout(t);
  }, [visible, autoOpen, loading, editorOpen, selectedId, songId, clearAutoOpen, setOpen]);

  return null;
}

function Check({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </svg>
  );
}
