import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { focusEdgeLeft } from '../../utils/focusEdge';
import { useCan, useSessionStore } from '../../store/sessionStore';
import { useNotePermissions } from '../../hooks/useNotePermissions';
import { Avatar } from '../account/AccountMenu';
import { useTransportStore } from '../../store/transportStore';
import { useSongStore } from '../../store/songStore';
import { usePanelMinimizeStore } from '../../store/panelMinimizeStore';
import {
  isDraft,
  useNotesStore,
  NOTE_COLOR,
  NOTE_LEAD_SECONDS,
  NOTE_TAIL_SECONDS,
} from '../../store/notesStore';
import type { Note } from '../../audio/types';

const FADE_IN_MS = 250;
/** How long a chat-bubble note takes to arrive and to leave (keep in sync
 *  with note-bubble-slot in index.css). */
const BUBBLE_ENTER_MS = 380;
const BUBBLE_EXIT_MS = 220;

/** Pixels to nudge the first sticky right of the waveform's left edge so
 *  it lines up with the focused lyric. Keep in sync with the same
 *  constant in `LyricsDisplay.tsx` and `ScrollingScore.tsx`. */
const FOCUS_LEFT_NUDGE_PX = 24;

function formatTime(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

/** Parse `mm:ss[.fraction]` or a bare seconds value. Returns null if unparseable. */
function parseTimeInput(raw: string): number | null {
  const s = raw.trim();
  if (!s) return null;
  const m = s.match(/^(\d+):(\d{1,2}(?:\.\d+)?)$/);
  if (m) {
    const minutes = parseInt(m[1], 10);
    const seconds = parseFloat(m[2]);
    if (!isFinite(seconds) || seconds >= 60) return null;
    return minutes * 60 + seconds;
  }
  const n = parseFloat(s);
  return isFinite(n) && n >= 0 ? n : null;
}

interface NoteActions {
  setText: (id: string, text: string) => void;
  setTime: (id: string, time: number) => void;
  saveNote: (id: string) => Promise<void>;
  deleteNote: (id: string) => Promise<void>;
}

interface StickyTheme {
  bg: string;
  /** RGB triplet (no `rgb()` wrapper) used by the note-pulse keyframe to
   *  color its box-shadow halo for this theme. */
  pulseRgb: string;
  textClass: string;
  mutedTextClass: string;
  placeholderClass: string;
  saveButtonClass: string;
  errorTextClass: string;
  deleteButtonClass: string;
  inputClass: string;
}

const THEME: StickyTheme = {
  bg: NOTE_COLOR,
  pulseRgb: '255, 224, 102',
  textClass: 'text-gray-900',
  mutedTextClass: 'text-gray-700',
  placeholderClass: 'placeholder-gray-600/60',
  saveButtonClass: 'bg-gray-900 text-yellow-100 hover:bg-gray-800',
  errorTextClass: 'text-red-700',
  deleteButtonClass: 'text-red-600 hover:text-red-700',
  inputClass: 'bg-yellow-100/60 border-gray-700/30 focus:border-gray-700 text-gray-900',
};

interface VisibleEntry {
  note: Note;
  isDirty: boolean;
  editable: boolean;
}

/**
 * The notes near the playhead, as sticky notes. Normally a row under the
 * transport, its first note on the reading point. As an `overlay` (the full
 * screen sheet music), a row floating over the bottom left of the page, with
 * no Export or minimize (there's no ribbon in there to bring it back from).
 * `floating` is the phone's: an Add button in the corner over the page, the
 * notes beside it, and neither extra either.
 */
export function NotesLayer({ overlay = false, floating = false }: { overlay?: boolean; floating?: boolean } = {}) {
  // Everyone sees every note. Members add them and edit their own; Managers
  // and the Owner edit anyone's (useNotePermissions).
  const { canAdd, canEdit } = useNotePermissions();
  const canExport = useCan('song.content.write');
  const notes = useNotesStore((s) => s.notes);
  // The ids of the notes near the playhead, joined: re-renders when one comes
  // or goes, not on every frame of playback.
  const nearIds = useTransportStore((s) => {
    let ids = '';
    for (const n of notes) {
      if (s.position >= n.time - NOTE_LEAD_SECONDS && s.position <= n.time + NOTE_TAIL_SECONDS) ids += `${n.id} `;
    }
    return ids;
  });
  const dirty = useNotesStore((s) => s.dirty);
  const loaded = useNotesStore((s) => s.loaded);
  const actions: NoteActions = {
    setText: useNotesStore((s) => s.setText),
    setTime: useNotesStore((s) => s.setTime),
    saveNote: useNotesStore((s) => s.saveNote),
    deleteNote: useNotesStore((s) => s.deleteNote),
  };

  // Notes near the playhead, plus any being edited (they stay until saved
  // so the writer has time to type). Earliest first, so the earliest
  // sticky lands on the left.
  const visible: VisibleEntry[] = useMemo(() => {
    const near = new Set(nearIds.split(' '));
    return notes
      .filter((n) => dirty.has(n.id) || near.has(n.id))
      .map((n) => ({ note: n, isDirty: dirty.has(n.id), editable: canEdit(n) }));
  }, [notes, dirty, nearIds, canEdit]);

  // Track the waveform's left edge so the first sticky lines up with the
  // focused-lyric reading point (waveform.left + FOCUS_LEFT_NUDGE_PX).
  const [leftPadding, setLeftPadding] = useState<number | null>(null);
  useEffect(() => {
    if (overlay || floating) return;
    const measure = () => {
      const edge = focusEdgeLeft();
      if (edge === null) return;
      setLeftPadding(edge + FOCUS_LEFT_NUDGE_PX);
    };
    measure();
    const waveformEl = document.querySelector('[data-waveform-timeline]');
    if (!waveformEl) return;
    const ro = new ResizeObserver(measure);
    ro.observe(waveformEl);
    window.addEventListener('resize', measure);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [overlay, floating]);

  const bubbles = usePresence(floating ? visible : [], BUBBLE_EXIT_MS);

  const selectedSong = useSongStore((s) => s.selectedSong);
  const minimized = usePanelMinimizeStore((s) =>
    s.items.some((x) => x.kind === 'panel' && x.id === 'notes'),
  );
  const minimizePanel = usePanelMinimizeStore((s) => s.minimizePanel);

  if (minimized && !overlay && !floating) return null;

  const handleAdd = () => {
    if (!useNotesStore.getState().loaded) return;
    useNotesStore.getState().createDraft(useTransportStore.getState().position);
  };

  const handleExport = () => {
    const all = useNotesStore.getState().notes;
    if (all.length === 0) return;
    const sorted = [...all].sort((a, b) => a.time - b.time);
    const body = sorted.map((n) => `${formatTime(n.time)}\t${n.text}`).join('\n') + '\n';
    const slug = selectedSong?.slug ?? selectedSong?.id ?? 'song';
    const blob = new Blob([body], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${slug}-notes.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  if (floating) {
    return (
      // Taps between the notes go through to the page. It hangs a little
      // over the top of the player below, drawn over it (the dock is z-30)
      // but under its speed tray (z-40) and the sheets (z-50).
      <div className="theme-default pointer-events-none absolute inset-x-3 -bottom-2 z-[35] flex items-end justify-end gap-2.5">
        {/* Room inside for the bubbles' shadows, given back outside, so
            nothing pokes past the scroller and draws its scrollbars. */}
        <div className="-mx-1 -mb-3 flex max-h-[50dvh] min-w-0 flex-1 flex-col overflow-y-auto px-1 pb-3">
          {bubbles.map(({ entry, leaving }) => (
            <BubbleSlot key={entry.note.id} leaving={leaving}>
              <div className="pointer-events-auto w-fit">
                <Sticky bubble note={entry.note} isDirty={entry.isDirty} editable={entry.editable} theme={THEME} actions={actions} />
              </div>
            </BubbleSlot>
          ))}
        </div>
        {canAdd && (
          <button
            type="button"
            onClick={handleAdd}
            disabled={!loaded}
            aria-label="Add a note"
            className="pointer-events-auto flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl text-gray-900 shadow-[0_4px_14px_rgb(0_0_0/0.3)] transition-transform active:scale-95 disabled:opacity-60"
            style={{ backgroundColor: THEME.bg }}
          >
            <PencilNoteIcon className="h-5 w-5" />
          </button>
        )}
      </div>
    );
  }

  if (overlay) {
    return (
      // Clicks between the stickies go through to the score.
      <div className="theme-default pointer-events-none absolute bottom-3 left-3 z-10 hidden md:flex max-w-[calc(100%-8rem)] flex-wrap-reverse items-end gap-2">
        {canAdd && (
          <div className="pointer-events-auto">
            <AddNoteButton onClick={handleAdd} disabled={!loaded} bg={THEME.bg} iconClass="text-gray-900" inline />
          </div>
        )}
        {visible.map((entry) => (
          <div key={entry.note.id} className="pointer-events-auto">
            <Sticky
              note={entry.note}
              isDirty={entry.isDirty}
              editable={entry.editable}
              theme={THEME}
              actions={actions}
            />
          </div>
        ))}
      </div>
    );
  }

  return (
    <div
      className="theme-default pr-4 pb-2 pt-2 flex flex-col md:flex-row md:items-start md:flex-wrap gap-2 shrink-0"
      style={{ paddingLeft: leftPadding ?? 16 }}
    >
      {/* Phones get no minimize (there's no strip to bring notes back from)
          and no Export, so notes stay to one row. */}
      {canAdd && (
        <AddNoteButton onClick={handleAdd} disabled={!loaded} bg={THEME.bg} iconClass="text-gray-900" />
      )}
      {visible.map((entry) => (
        <Sticky
          key={entry.note.id}
          note={entry.note}
          isDirty={entry.isDirty}
          editable={entry.editable}
          theme={THEME}
          actions={actions}
        />
      ))}
      {/* Desktop only: Export and minimize. */}
      <div className="hidden md:flex items-center gap-2 md:ml-auto md:self-center">
        {canExport && <ExportButton onClick={handleExport} disabled={notes.length === 0} />}
        {/* A tablet held upright has no ribbon to bring them back from. */}
        <span className="contents tab-up:hidden"><MinimizeButton onClick={() => minimizePanel('notes')} /></span>
      </div>
    </div>
  );
}

function MinimizeButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title="Minimize notes"
      aria-label="Minimize notes"
      className="flex items-center justify-center rounded p-1 text-gray-500 hover:bg-gray-800 hover:text-gray-200 transition-colors"
    >
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
        <line x1="5" y1="19" x2="19" y2="19" />
      </svg>
    </button>
  );
}

function ExportButton({ onClick, disabled }: { onClick: () => void; disabled: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title="Export notes as a .txt file"
      aria-label="Export notes as a .txt file"
      className="flex items-center justify-center rounded p-1 text-gray-500 hover:bg-gray-800 hover:text-gray-200 transition-colors disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:text-gray-500 shrink-0"
    >
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 4v11" />
        <path d="m7 10 5 5 5-5" />
        <path d="M5 20h14" />
      </svg>
    </button>
  );
}

function PencilNoteIcon({ className }: { className: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6" />
      <path d="m18.5 2.5 3 3L12 15l-4 1 1-4 9.5-9.5z" />
    </svg>
  );
}

function AddNoteButton({
  onClick,
  disabled,
  bg,
  iconClass,
  inline = false,
}: {
  onClick: () => void;
  disabled: boolean;
  bg: string;
  iconClass: string;
  /** Sits in line with the stickies instead of left of the reading point. */
  inline?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title="Add a note (N)"
        data-help="Add a note {N}"
      aria-label="Add a note"
      // On desktop, pull the button left by its own width + the flex gap
      // (40px + 8px) so the first sticky still lands at the focused-lyric
      // edge. On mobile (flex-col) the button stacks above the stickies,
      // so the negative margin doesn't apply.
      className={`w-10 h-10 rounded-lg flex items-center justify-center disabled:opacity-40 disabled:cursor-not-allowed transition hover:brightness-110 shrink-0 shadow-md ${inline ? '' : 'md:-ml-12'} ${iconClass}`}
      style={{ backgroundColor: bg }}
    >
      <PencilNoteIcon className="w-5 h-5" />
    </button>
  );
}

type Presence = 'enter' | 'exit' | undefined;

/**
 * The entries to draw, each marked as arriving, leaving or simply there.
 * One that drops out of `entries` stays, marked to leave, for `exitMs`, so
 * it can animate away; one that comes back meanwhile just returns. Kept in
 * time order, so a leaving note holds its place among the rest.
 */
function usePresence(entries: VisibleEntry[], exitMs: number) {
  const [leaving, setLeaving] = useState<Map<string, VisibleEntry>>(new Map());
  const prev = useRef<Map<string, VisibleEntry>>(new Map());
  const timers = useRef<Map<string, number>>(new Map());

  // Before paint, so a note that just left is never missing for a frame.
  useLayoutEffect(() => {
    const now = new Map(entries.map((e) => [e.note.id, e]));
    const gone = [...prev.current].filter(([id]) => !now.has(id));
    const back = [...leaving.keys()].filter((id) => now.has(id));
    prev.current = now;
    if (gone.length === 0 && back.length === 0) return;
    setLeaving((m) => {
      const next = new Map(m);
      for (const id of back) {
        next.delete(id);
        clearTimeout(timers.current.get(id));
        timers.current.delete(id);
      }
      for (const [id, e] of gone) {
        next.set(id, e);
        timers.current.set(id, window.setTimeout(() => {
          timers.current.delete(id);
          setLeaving((cur) => { const n = new Map(cur); n.delete(id); return n; });
        }, exitMs));
      }
      return next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entries]);

  useEffect(() => () => timers.current.forEach((t) => clearTimeout(t)), []);

  const all: { entry: VisibleEntry; leaving: boolean }[] = [
    ...entries.map((entry) => ({ entry, leaving: false })),
    ...[...leaving.values()].filter((e) => !entries.some((x) => x.note.id === e.note.id)).map((entry) => ({ entry, leaving: true })),
  ];
  return all.sort((a, b) => a.entry.note.time - b.entry.note.time);
}

/**
 * One bubble's place in the phone's stack. It arrives once, on mount or on
 * coming back while leaving, and the arrival stays marked until it has
 * played out: the playhead re-renders this many times a second, and
 * dropping the mark early would cut the animation short.
 */
function BubbleSlot({ leaving, children }: { leaving: boolean; children: ReactNode }) {
  // Called back while leaving (a loop wrapping, a seek), it's simply there
  // again: replaying the arrival would first drop it to nothing.
  const [arrived, setArrived] = useState(false);
  const [wasLeaving, setWasLeaving] = useState(leaving);
  if (leaving !== wasLeaving) {
    setWasLeaving(leaving);
    setArrived(!leaving);
  }
  const state: Presence = leaving ? 'exit' : arrived ? undefined : 'enter';

  // The slot's height opens on arriving and closes on leaving, so the
  // bubbles above glide instead of jumping. Measured, since a bubble is as
  // tall as its words, and started from wherever an interrupted one had
  // got to. Under Reduce Motion it just opens and closes.
  const ref = useRef<HTMLDivElement>(null);
  const anim = useRef<Animation | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const from = anim.current ? getComputedStyle(el).height : null;
    anim.current?.cancel();
    const open = `${el.offsetHeight}px`;
    anim.current = leaving
      ? el.animate({ height: [from ?? open, '0px'] }, { duration: BUBBLE_EXIT_MS, easing: 'cubic-bezier(0.4, 0, 1, 1)', fill: 'forwards' })
      : el.animate({ height: [from ?? '0px', open] }, { duration: BUBBLE_ENTER_MS, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' });
  }, [leaving]);
  useEffect(() => () => anim.current?.cancel(), []);

  return (
    <div
      ref={ref}
      data-state={state}
      className="note-bubble-slot shrink-0"
      onAnimationEnd={(e) => {
        // The bubble's own animation (a fade alone under Reduce Motion), not its pulse.
        if (!leaving && (e.animationName === 'note-bubble-in' || e.animationName === 'note-fade')) setArrived(true);
      }}
    >
      <div>{children}</div>
    </div>
  );
}

interface StickyProps {
  note: Note;
  isDirty: boolean;
  editable: boolean;
  theme: StickyTheme;
  actions: NoteActions;
  /** The phone's: a chat message, as wide as its words, instead of a sticky. */
  bubble?: boolean;
}

function Sticky({ note, isDirty, editable, theme, actions, bubble = false }: StickyProps) {
  // A draft is yours, so it shows your picture until the server says so.
  const me = useSessionStore((s) => s.user);
  const author = note.author ?? (isDraft(note.id) && me ? { id: me.id, name: me.name ?? me.email, avatarUrl: me.avatarUrl } : undefined);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [busy, setBusy] = useState<'saving' | 'deleting' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pulsing, setPulsing] = useState(false);
  const [editingTime, setEditingTime] = useState(false);
  const [timeInput, setTimeInput] = useState('');
  // A bubble shows its words until you tap your own to change them.
  const [editingText, setEditingText] = useState(false);

  const [entered, setEntered] = useState(false);
  useEffect(() => {
    const id = requestAnimationFrame(() => setEntered(true));
    return () => cancelAnimationFrame(id);
  }, []);

  // Fresh-draft pulse: confirms the placement when the user just dropped
  // a note via N or the add button. We can't rely on the cross-over
  // subscription below because the playhead is already at note.time the
  // moment we mount.
  useEffect(() => {
    if (isDirty && note.text === '') {
      setPulsing(true);
      const t = window.setTimeout(() => setPulsing(false), 600);
      return () => clearTimeout(t);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Cross-over pulse: fires when the playhead crosses this note's exact
  // timestamp during playback (or scrub). Subscribes imperatively so the
  // sticky doesn't re-render on every position tick.
  useEffect(() => {
    let prev = useTransportStore.getState().position;
    let timeoutId: number | null = null;
    const unsubscribe = useTransportStore.subscribe((s) => {
      const curr = s.position;
      if (prev < note.time && curr >= note.time && curr - note.time < 1) {
        if (timeoutId !== null) clearTimeout(timeoutId);
        setPulsing(true);
        timeoutId = window.setTimeout(() => setPulsing(false), 600);
      }
      prev = curr;
    });
    return () => {
      unsubscribe();
      if (timeoutId !== null) clearTimeout(timeoutId);
    };
  }, [note.time]);

  // Auto-focus a freshly created empty draft so user can start typing.
  const autoFocusedRef = useRef(false);
  useEffect(() => {
    if (autoFocusedRef.current) return;
    if (editable && isDirty && note.text === '' && textareaRef.current) {
      textareaRef.current.focus();
      autoFocusedRef.current = true;
    }
  }, [editable, isDirty, note.text]);

  const handleSave = async () => {
    if (busy) return;
    setError(null);
    setBusy('saving');
    try {
      await actions.saveNote(note.id);
      setEditingText(false);
    } catch (err: any) {
      setError(err?.message ?? 'Save failed');
    } finally {
      setBusy(null);
    }
  };

  const handleDelete = async () => {
    if (busy) return;
    setError(null);
    setBusy('deleting');
    try {
      await actions.deleteNote(note.id);
    } catch (err: any) {
      setError(err?.message ?? 'Delete failed');
      setBusy(null);
    }
  };

  const startTimeEdit = () => {
    setTimeInput(formatTime(note.time));
    setEditingTime(true);
  };
  const commitTimeEdit = () => {
    setEditingTime(false);
    const parsed = parseTimeInput(timeInput);
    if (parsed !== null && parsed !== note.time) actions.setTime(note.id, parsed);
  };

  const timeLabel = editable && editingTime ? (
    <input
      type="text"
      inputMode="numeric"
      autoFocus
      value={timeInput}
      onChange={(e) => setTimeInput(e.target.value)}
      onBlur={commitTimeEdit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') { e.preventDefault(); commitTimeEdit(); }
        if (e.key === 'Escape') { e.preventDefault(); setEditingTime(false); }
      }}
      className={`w-[6ch] border rounded px-1 outline-none font-mono text-[11px] ${theme.inputClass}`}
    />
  ) : editable ? (
    <button type="button" onClick={startTimeEdit} title="Edit timestamp" className="cursor-text">
      {formatTime(note.time)}
    </button>
  ) : (
    <span>{formatTime(note.time)}</span>
  );

  if (bubble) {
    const typing = editable && (isDirty || editingText);
    return (
      // Its slot in the stack animates it in and out (index.css, note-bubble-slot).
      <div className="flex items-end gap-1.5">
        {/* Who wrote it, beside the bubble as in a chat. */}
        {author && (
          <span title={author.name} aria-label={`Note by ${author.name}`} className="mb-0.5 shrink-0 rounded-full ring-1 ring-black/20">
            <Avatar name={author.name} url={author.avatarUrl} size={24} />
          </span>
        )}
        <div
          className={`flex min-w-0 flex-col rounded-[20px] rounded-bl-md px-3.5 pb-1.5 pt-2 shadow-[0_2px_10px_rgb(0_0_0/0.25)] ${theme.textClass} ${
            typing ? 'w-[16rem] max-w-[calc(100vw-6rem)]' : 'w-fit max-w-[16rem]'
          }`}
          style={{
            backgroundColor: theme.bg,
            animation: pulsing ? 'note-pulse 600ms ease-out' : undefined,
            '--pulse-rgb': theme.pulseRgb,
          } as CSSProperties}
        >
          {typing ? (
            <textarea
              ref={textareaRef}
              autoFocus={editingText}
              value={note.text}
              onChange={(e) => actions.setText(note.id, e.target.value)}
              onBlur={() => { if (!isDirty) setEditingText(false); }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  if (isDirty && !busy) handleSave();
                }
              }}
              placeholder="Note…"
              aria-label="Note"
              rows={2}
              maxLength={60}
              className={`resize-none bg-transparent text-[15px] leading-snug outline-none ${theme.textClass} ${theme.placeholderClass}`}
            />
          ) : editable ? (
            <button
              type="button"
              onClick={() => setEditingText(true)}
              aria-label="Edit note"
              className="whitespace-pre-wrap break-words text-left text-[15px] leading-snug"
            >
              {note.text}
            </button>
          ) : (
            <p className="whitespace-pre-wrap break-words text-[15px] leading-snug">{note.text}</p>
          )}
          <div className={`mt-0.5 flex items-center justify-end gap-2 font-mono text-[11px] ${theme.mutedTextClass}`}>
            {editable && error ? (
              <span className={`mr-auto truncate font-sans ${theme.errorTextClass}`}>{error}</span>
            ) : typing && isDirty ? (
              <span className="mr-auto font-sans">Unsaved</span>
            ) : null}
            {timeLabel}
            {editable && (
              <button
                type="button"
                onClick={handleDelete}
                disabled={!!busy}
                aria-label="Delete note"
                className={`-my-1 px-1 text-base leading-none disabled:opacity-40 ${theme.deleteButtonClass}`}
              >
                &times;
              </button>
            )}
            {typing && isDirty && (
              <button
                type="button"
                onClick={handleSave}
                disabled={!!busy}
                className={`rounded-full px-2.5 py-0.5 font-sans text-xs disabled:opacity-50 ${theme.saveButtonClass}`}
              >
                {busy === 'saving' ? 'Saving…' : 'Save'}
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className={`rounded-md shadow-md flex flex-col w-full md:w-[calc(30ch+1rem)] transition-opacity ease-out ${theme.textClass} ${
        entered ? 'opacity-100' : 'opacity-0'
      }`}
      style={{
        backgroundColor: theme.bg,
        transitionDuration: `${FADE_IN_MS}ms`,
        animation: pulsing ? 'note-pulse 600ms ease-out' : undefined,
        ['--pulse-rgb' as any]: theme.pulseRgb,
      }}
    >
      <div className={`flex items-center justify-between px-2 pt-1.5 pb-1 text-[11px] font-mono ${theme.mutedTextClass}`}>
        {editable && editingTime ? (
          <input
            type="text"
            inputMode="numeric"
            autoFocus
            value={timeInput}
            onChange={(e) => setTimeInput(e.target.value)}
            onBlur={commitTimeEdit}
            onKeyDown={(e) => {
              if (e.key === 'Enter') { e.preventDefault(); commitTimeEdit(); }
              if (e.key === 'Escape') { e.preventDefault(); setEditingTime(false); }
            }}
            className={`w-[6ch] border rounded px-1 outline-none font-mono text-[11px] ${theme.inputClass}`}
          />
        ) : editable ? (
          <button
            type="button"
            onClick={startTimeEdit}
            title="Edit timestamp"
            className={`hover:${theme.textClass} cursor-text`}
          >
            {formatTime(note.time)}
          </button>
        ) : (
          <span>{formatTime(note.time)}</span>
        )}
        {editable && (
          <button
            type="button"
            onClick={handleDelete}
            disabled={!!busy}
            title="Delete note"
            aria-label="Delete note"
            className={`disabled:opacity-40 leading-none text-base px-1 ${theme.deleteButtonClass}`}
          >
            &times;
          </button>
        )}
      </div>

      <textarea
        ref={textareaRef}
        value={note.text}
        readOnly={!editable}
        onChange={editable ? (e) => actions.setText(note.id, e.target.value) : undefined}
        onKeyDown={editable ? (e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            if (isDirty && !busy) handleSave();
          }
        } : undefined}
        placeholder={editable ? 'Note…' : undefined}
        aria-label="Note"
        rows={2}
        maxLength={editable ? 60 : undefined}
        className={`resize-none bg-transparent outline-none px-2 pb-1 text-sm leading-snug ${theme.textClass} ${theme.placeholderClass} ${
          editable ? '' : 'cursor-default'
        }`}
      />

      {((editable && (isDirty || error)) || author) && (
        <div className="flex items-center justify-between px-2 pb-1.5 gap-2">
          {editable && error ? (
            <span className={`text-[11px] truncate ${theme.errorTextClass}`}>{error}</span>
          ) : editable && isDirty ? (
            <span className={`text-[11px] ${theme.mutedTextClass}`}>Unsaved</span>
          ) : (
            <span />
          )}
          <div className="flex items-center gap-2 shrink-0">
            {editable && isDirty && (
              <button
                type="button"
                onClick={handleSave}
                disabled={!!busy}
                className={`text-xs px-2 py-0.5 rounded disabled:opacity-50 ${theme.saveButtonClass}`}
              >
                {busy === 'saving' ? 'Saving…' : 'Save'}
              </button>
            )}
            {/* Who wrote it, bottom right. */}
            {author && (
              <span title={author.name} aria-label={`Note by ${author.name}`} className="rounded-full ring-1 ring-gray-900/20">
                <Avatar name={author.name} url={author.avatarUrl} size={20} />
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
