import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { defaultSnippetLabel, formatClock, formatSpeed, nudgesByBeat, nudgeTime, snippetBpm } from '../../audio/snippets';
import type { Snippet } from '../../audio/types';
import { useAudioEngine } from '../../hooks/useAudioEngine';
import { useConnectivity } from '../../offline/connectivity';
import { useSongStore } from '../../store/songStore';
import {
  isActiveSnippet, playSnippet, saveErrorMessage, SAVE_OFFLINE_MESSAGE, UNDO_MS, useSnippetsStore,
} from '../../store/snippetsStore';
import { useTransportStore } from '../../store/transportStore';
import { formatTime } from '../../utils/formatTime';
import {
  ChevronDownIcon, KebabIcon, NudgeEarlierIcon, NudgeLaterIcon, PencilIcon, RenameIcon, StarIcon, TrashIcon,
} from '../phone/icons';

/** Shortest loop a nudge may leave, as the engine allows. */
const MIN_LOOP = 0.1;
const SPEED_STEP = 0.05;
const SPEED_MIN = 0.25;
const SPEED_MAX = 1.5;

/** A save's progress and its error, for one control or row. Resolves true when it saved. */
/**
 * A value that rolls when it changes: the new one in from the way it moved
 * (up from below, down from above), the old one out the other way in the
 * same spot, so it's never blank (index.css .roll-up, .roll-out-up). `order`
 * is the value as a number, for the direction. Still on first show.
 */
function Roll({ order, text }: { order: number; text: string }) {
  const [now, setNow] = useState({ order, text });
  const [out, setOut] = useState<{ order: number; text: string } | null>(null);
  const [dir, setDir] = useState<'' | 'up' | 'down'>('');
  if (now.order !== order) {
    setOut(now);
    setNow({ order, text });
    setDir(order < now.order ? 'down' : 'up');
  } else if (now.text !== text) {
    setNow({ order, text });
  }
  return (
    <span className="inline-grid overflow-hidden align-bottom">
      <span key={`in${now.order}`} className={`[grid-area:1/1] ${dir ? `roll-${dir}` : ''}`}>{now.text}</span>
      {out && (
        <span
          key={`out${out.order}`}
          aria-hidden="true"
          onAnimationEnd={() => setOut(null)}
          className={`[grid-area:1/1] ${dir === 'down' ? 'roll-out-down' : 'roll-out-up'}`}
        >
          {out.text}
        </span>
      )}
    </span>
  );
}

/**
 * Keeps a notice on screen for a quick fade after it goes. `value` must be
 * stable (a string), and comes back as `shown` while it fades.
 */
function useLeaving(value: string | null) {
  const [kept, setKept] = useState(value);
  if (value !== null && value !== kept) setKept(value);
  // Gone when its fade ends (`done`, from onTransitionEnd); the timer is only a backstop.
  useEffect(() => {
    if (value !== null) return;
    const t = window.setTimeout(() => setKept(null), 600);
    return () => window.clearTimeout(t);
  }, [value]);
  const done = useCallback(() => {
    if (value === null) setKept(null);
  }, [value]);
  return { shown: value ?? kept, leaving: value === null && kept !== null, done };
}

/**
 * Grows and shrinks with what's inside, so a list below slides instead of
 * jumping when this changes height. Clips only while it moves, so focus
 * rings show the rest of the time. Reduce Motion: it just changes.
 */
function AutoHeight({ children, className = '' }: { children: ReactNode; className?: string }) {
  const inner = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number | null>(null);
  const [moving, setMoving] = useState(false);
  useLayoutEffect(() => {
    const el = inner.current;
    if (!el) return;
    let last: number | null = null;
    const ro = new ResizeObserver(() => {
      const h = el.offsetHeight;
      if (last !== null && h !== last) setMoving(true);
      last = h;
      setHeight(h);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div
      style={height === null ? undefined : { height }}
      onTransitionEnd={(e) => e.target === e.currentTarget && setMoving(false)}
      className={`transition-[height] duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none ${moving ? 'overflow-hidden' : ''} ${className}`}
    >
      <div ref={inner}>{children}</div>
    </div>
  );
}

/** Turns true when `value` first changes, and stays: a swap animates, the first show doesn't. */
function useHasChanged(value: string) {
  const [first, setFirst] = useState(value);
  const [changed, setChanged] = useState(false);
  if (!changed && value !== first) {
    setFirst(value);
    setChanged(true);
  }
  return changed;
}

function useAttempt() {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const attempt = async (work: () => Promise<unknown>): Promise<boolean> => {
    setError(null);
    setBusy(true);
    try {
      await work();
      return true;
    } catch (err) {
      setError(saveErrorMessage(err));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const clearError = useCallback(() => setError(null), []);
  return { error, busy, attempt, clearError };
}

/** The loop as start and end, earliest first; null until both ends are set. */
function useLoop(): { start: number; end: number } | null {
  const loopA = useTransportStore((s) => s.loopA);
  const loopB = useTransportStore((s) => s.loopB);
  if (loopA === null || loopB === null) return null;
  return { start: Math.min(loopA, loopB), end: Math.max(loopA, loopB) };
}

/** The saved snippet the loop is on, if any. */
function useLoopSnippet(): Snippet | null {
  const loop = useLoop();
  const snippets = useSnippetsStore((s) => s.snippets);
  if (!loop) return null;
  return snippets.find((s) => isActiveSnippet(s, loop.start, loop.end)) ?? null;
}

/** Adding the loop to the list: the name it would get, and the add itself. */
function useAddLoop() {
  const create = useSnippetsStore((s) => s.create);
  const tapMap = useSongStore((s) => s.selectedSong?.tapMap);
  const tempoRatio = useTransportStore((s) => s.tempoRatio);
  const loop = useLoop();
  return {
    loop,
    tempo: tempoRatio,
    bpm: loop ? snippetBpm(tapMap, loop.start, loop.end, tempoRatio) : null,
    defaultName: loop ? defaultSnippetLabel(tapMap, loop.start, loop.end) : '',
    add: (label: string) => (loop ? create({ label, start: loop.start, end: loop.end, tempo: tempoRatio }) : Promise.resolve()),
  };
}

/**
 * Name the loop and save it as a passage. The name starts as where
 * the loop is ("Chorus, m. 33 to 40"), selected, so Enter takes it as is.
 */
function AddToListForm({ phone = false, onDone }: { phone?: boolean; onDone: () => void }) {
  const { loop, tempo, bpm, defaultName, add } = useAddLoop();
  const [name, setName] = useState(defaultName);
  const { error, busy, attempt } = useAttempt();
  if (!loop) return null;

  const text = phone ? 'text-[15px]' : 'text-xs tab:text-sm';
  const button = `rounded-lg font-semibold ${phone ? 'min-h-11 px-4 text-[15px]' : 'px-3 py-1.5 text-xs tab:min-h-11 tab:text-sm'}`;

  return (
    <form
      aria-label="Save passage"
      onSubmit={async (e) => {
        e.preventDefault();
        const label = name.trim() || defaultName;
        if (await attempt(() => add(label))) onDone();
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        onDone();
      }}
      className="flex flex-col gap-2"
    >
      <label className={`flex flex-col gap-1 text-gray-400 ${text}`}>
        Name
        <input
          autoFocus
          value={name}
          maxLength={80}
          disabled={busy}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => setName(e.target.value)}
          className={`w-full rounded border border-gray-600 bg-gray-800 px-2 text-gray-100 outline-none focus:border-blue-500 ${phone ? 'min-h-11 text-[17px]' : 'py-1.5 text-sm tab:min-h-11 tab:text-base'}`}
        />
      </label>
      <p className={`tabular-nums text-gray-400 ${text}`}>
        {formatTime(loop.start)} to {formatTime(loop.end)}, at {formatSpeed(tempo)}{bpm !== null ? ` (${bpm} BPM)` : ''}
      </p>
      {error && <p role="alert" className={`animate-fade-in text-red-400 ${text}`}>{error}</p>}
      <div className="flex justify-end gap-1.5">
        <button type="button" onClick={onDone} className={`${button} text-gray-200 hover:bg-gray-700`}>Cancel</button>
        <button type="submit" disabled={busy} className={`${button} bg-blue-600 text-accent-ink hover:bg-blue-500 active:bg-blue-500 disabled:opacity-60`}>
          {busy ? 'Saving…' : 'Save'}
        </button>
      </div>
    </form>
  );
}

/**
 * The star's state for the loop: `saved` (filled: tap to unsave), `ready`
 * (outline, lit: tap to save), `none` (no loop) or `offline` (can't save).
 * Shared by the desktop segment and the phone's dock button.
 */
function useStar() {
  const online = useConnectivity((s) => s.online);
  const remove = useSnippetsStore((s) => s.remove);
  const lastDeleted = useSnippetsStore((s) => s.lastDeleted);
  const loop = useLoop();
  const saved = useLoopSnippet();
  // The passage this star just unsaved, so its Undo shows here and not for a removal made elsewhere.
  const [unsavedId, setUnsavedId] = useState<string | null>(null);
  const { error, attempt, clearError } = useAttempt();
  useEffect(() => {
    if (!error) return;
    const t = window.setTimeout(clearError, 4000);
    return () => window.clearTimeout(t);
  }, [error, clearError]);
  const state: 'saved' | 'ready' | 'none' | 'offline' = !online ? 'offline' : saved ? 'saved' : loop ? 'ready' : 'none';
  const label = state === 'saved'
    ? `Unsave the passage “${saved!.label}”`
    : state === 'ready'
      ? 'Save this loop as a passage'
      : state === 'offline'
        ? SAVE_OFFLINE_MESSAGE
        : 'Set a loop to save it as a passage';
  const unsave = () => {
    if (!saved) return;
    const id = saved.id;
    void attempt(() => remove(id)).then((ok) => ok && setUnsavedId(id));
  };
  const showUndo = !!lastDeleted && lastDeleted.snippet.id === unsavedId;
  // What shows under the star, as a string so it can stay a moment as it fades: an error, or the Undo.
  const notice = error ? `!${error}` : showUndo ? `u${lastDeleted!.snippet.label}` : null;
  return { state, label, loopKey: loop ? `${loop.start}-${loop.end}` : '', unsave, notice };
}

/**
 * Under the star after an unsave: "Removed “Chorus” · Undo", with focus on
 * Undo; or the error, if the unsave failed. Fades out when its time is up.
 */
function StarNotice({ notice }: { notice: string | null }) {
  const { shown, leaving, done } = useLeaving(notice);
  if (!shown) return null;
  const fade = leaving ? 'fade-away' : '';
  const text = shown.slice(1);
  return (
    <div onTransitionEnd={done} className={`theme-default absolute right-0 top-full z-[60] mt-2 w-64 origin-top-right rounded-lg border border-gray-700 bg-gray-900 p-3 py-2 font-sans text-sm text-gray-100 shadow-xl animate-menu-in motion-reduce:animate-fade-in tab:w-80 ${fade}`}>
      {shown[0] === '!' ? <p role="alert" className="text-xs text-red-400 tab:text-sm">{text}</p> : <StarUndo label={text} leaving={leaving} />}
    </div>
  );
}

function StarUndo({ label, leaving }: { label: string; leaving: boolean }) {
  const undoRemove = useSnippetsStore((s) => s.undoRemove);
  const { error, busy, attempt } = useAttempt();
  return (
    <div role="status" className="flex items-center gap-3 text-xs tab:text-sm">
      <span className="min-w-0 flex-1 truncate text-gray-300">
        Removed <span className="text-gray-100">{label}</span>
      </span>
      {error && <span role="alert" className="text-red-400">{error}</span>}
      <button
        type="button"
        autoFocus
        onClick={() => void attempt(undoRemove)}
        disabled={busy || leaving}
        className="shrink-0 rounded-lg px-2 py-1 font-semibold text-blue-400 hover:bg-gray-800 hover:text-blue-300 disabled:opacity-60 tab:min-h-11 tab:px-3"
      >
        {busy ? 'Restoring…' : 'Undo'}
      </button>
    </div>
  );
}

/**
 * The star beside My passages on the desktop player. Outline and lit when
 * there's a loop to save: a click names it in a small popover. Filled once
 * it's saved: a click unsaves it, with Undo right under the star. Always
 * there for someone with passages, so nothing shifts.
 */
function StarButton() {
  const loaded = useSnippetsStore((s) => s.loaded);
  const { state, label, loopKey, unsave, notice } = useStar();
  // Which loop the name popover is for: a loop cleared or changed under it takes it away.
  const [namingFor, setNamingFor] = useState<string | null>(null);
  const naming = state === 'ready' && namingFor === loopKey;
  const wrapRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  const close = useCallback(() => {
    setNamingFor(null);
    buttonRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!naming) return;
    const onDown = (e: PointerEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setNamingFor(null);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [naming]);

  if (!loaded) return null;

  const live = state === 'saved' || state === 'ready';
  // Grows out of the star, from the control's right edge.
  const popover = 'theme-default absolute right-0 top-full z-[60] mt-2 origin-top-right rounded-lg border border-gray-700 bg-gray-900 p-3 font-sans text-sm text-gray-100 shadow-xl animate-menu-in';

  return (
    <div ref={wrapRef} className="flex">
      <button
        ref={buttonRef}
        type="button"
        onClick={() => {
          if (state === 'saved') unsave();
          else if (state === 'ready') setNamingFor(naming ? null : loopKey);
        }}
        aria-disabled={!live}
        aria-pressed={state === 'saved'}
        aria-expanded={state === 'ready' ? naming : undefined}
        aria-haspopup={state === 'ready' ? 'dialog' : undefined}
        title={label}
        aria-label={label}
        // The right-hand segment of the My passages control, past a divider.
        className={`flex h-full w-8 items-center justify-center rounded-r border-l border-gray-600 transition-colors tab:w-12 ${
          live ? `text-yellow-300 hover:bg-gray-600 ${naming ? 'bg-gray-600' : ''}` : 'cursor-not-allowed text-gray-400'
        }`}
      >
        <StarIcon filled={state === 'saved'} className={`h-4 w-4 transition-opacity duration-200 tab:h-6 tab:w-6 ${live ? '' : 'opacity-40'}`} />
      </button>
      {naming && (
        <div role="dialog" aria-label="Save passage" className={`${popover} w-72 tab:w-80`}>
          <h2 className="mb-2 font-semibold">Save passage</h2>
          <AddToListForm onDone={close} />
        </div>
      )}
      <StarNotice notice={notice} />
    </div>
  );
}

/**
 * My passages and the star that saves the loop as one, side by side under
 * Jump to section, at the end of the waveform where loops are drawn.
 */
export function PassagesControls({ className = '' }: { className?: string }) {
  return (
    // Both popovers hang from this pair's right edge, the column's.
    <div
      // One box, as wide as Jump to section above it: My passages, a divider, then the star.
      className="relative flex w-full items-stretch rounded border border-gray-600 bg-gray-700 transition-colors has-[[aria-expanded=true]]:border-blue-500"
      data-help="Your saved passages. The star saves the loop as one, or unsaves it"
      data-help-at="left"
    >
      <MyPassages className={className} />
      <StarButton />
    </div>
  );
}

/**
 * My passages on the desktop player: a button under Jump to section that
 * opens them. Hidden for anyone without a list (signed out, a guest
 * link, a static host).
 */
function MyPassages({ className = '' }: { className?: string }) {
  const loaded = useSnippetsStore((s) => s.loaded);
  const count = useSnippetsStore((s) => s.snippets.length);
  const editing = useSnippetsStore((s) => s.editing !== null);
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    // While a loop on the list is being edited, the waveform is part of the
    // edit: dragging the loop there mustn't close the list.
    const onDown = (e: PointerEvent) => {
      if (!editing && !wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || editing || (e.target as HTMLElement | null)?.tagName === 'INPUT') return;
      setOpen(false);
      buttonRef.current?.focus();
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, editing]);

  if (!loaded) return null;

  return (
    <div ref={wrapRef} className="min-w-0 flex-1">
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="dialog"
        title="Your saved passages"
        className={`flex w-full items-center gap-1 rounded-l font-sans transition-colors ${open ? 'bg-gray-600 text-gray-100' : 'text-gray-300 hover:text-gray-100'} ${className}`}
      >
        <span className="truncate">My passages</span>
        {count > 0 && <span className="tabular-nums text-gray-400">(<Roll order={count} text={String(count)} />)</span>}
        <ChevronDownIcon className={`ml-auto h-3.5 w-3.5 shrink-0 transition-transform tab:h-4 tab:w-4 ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div
          role="dialog"
          aria-label="My passages"
          className="theme-default absolute right-0 top-full z-[60] mt-2 w-[22rem] rounded-lg border border-gray-700 bg-gray-900 p-3 font-sans text-sm text-gray-100 shadow-xl origin-top-right animate-menu-in tab:w-[26rem] tab:text-base"
        >
          <h2 className="mb-2 font-semibold">My passages</h2>
          <SnippetList />
        </div>
      )}
    </div>
  );
}

/** A touch screen: the waveform sets a loop with press, hold, then drag there. */
const coarsePointer = () => typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;

/** Save the loop, then your passages in the song: play, save a new speed, rename, edit, remove. */
export function SnippetList({ phone = false, onPlay }: { phone?: boolean; onPlay?: () => void }) {
  const engine = useAudioEngine();
  const snippets = useSnippetsStore((s) => s.snippets);
  const lastDeleted = useSnippetsStore((s) => s.lastDeleted);
  const editing = useSnippetsStore((s) => s.editing);
  const tapMap = useSongStore((s) => s.selectedSong?.tapMap);
  const tempoRatio = useTransportStore((s) => s.tempoRatio);
  const online = useConnectivity((s) => s.online);
  const loop = useLoop();
  const saved = useLoopSnippet();
  // Which loop is being named: a different loop starts over.
  const loopKey = loop ? `${loop.start}-${loop.end}` : '';
  const [addingFor, setAddingFor] = useState<string | null>(null);
  const adding = addingFor !== null && addingFor === loopKey;
  const addRef = useRef<HTMLButtonElement>(null);
  const remove = useSnippetsStore((s) => s.remove);
  const unsave = useAttempt();

  // On the passage names' column (a row's padding plus its button's), so the list reads as one edge.
  const note = phone ? 'px-3 text-[15px]' : 'px-2.5 text-xs tab:px-3 tab:text-sm';

  // The line at the top changes with the loop: once it has, each new one settles in.
  const status = !online ? 'offline' : saved ? 'saved' : loop && adding ? 'adding' : loop ? 'loop' : 'none';
  const statusMoves = useHasChanged(status);

  // Passages that arrive while the list is open (saved, or brought back by Undo) settle in.
  const ids = snippets.map((s) => s.id).join(' ');
  const [prevIds, setPrevIds] = useState(ids);
  const [fresh, setFresh] = useState<string[]>([]);
  if (prevIds !== ids) {
    const before = new Set(prevIds.split(' '));
    setPrevIds(ids);
    setFresh(snippets.map((s) => s.id).filter((id) => !before.has(id)));
  }

  // A removed loop's Undo sits where it was.
  const undoAt = lastDeleted
    ? (() => {
        const i = snippets.findIndex((s) => s.start > lastDeleted.snippet.start);
        return i < 0 ? snippets.length : i;
      })()
    : -1;
  const rows: ({ kind: 'snippet'; snippet: Snippet } | { kind: 'undo' })[] = snippets.map((snippet) => ({ kind: 'snippet', snippet }));
  if (undoAt >= 0) rows.splice(undoAt, 0, { kind: 'undo' });

  return (
    <div className="flex flex-col gap-2">
      {!editing && (
        <AutoHeight>
        <div key={status} className={`flex flex-col gap-2 ${statusMoves ? 'animate-swap-in' : ''}`}>
        {!online ? (
          <p className={`text-gray-400 ${note}`}>{SAVE_OFFLINE_MESSAGE} You can still play your passages.</p>
        ) : saved ? (
          <>
          <div className={`flex items-center gap-1 text-gray-300 ${note}`}>
            <button
              type="button"
              onClick={() => void unsave.attempt(() => remove(saved.id))}
              disabled={unsave.busy}
              aria-pressed="true"
              aria-label={`Unsave the passage “${saved.label}”`}
              title="Unsave this passage"
              className={`flex shrink-0 items-center justify-center rounded-lg text-yellow-300 hover:bg-gray-800 active:bg-gray-700 disabled:opacity-60 ${phone ? '-ml-2.5 h-11 w-11' : '-ml-1.5 h-7 w-7 tab:-ml-2.5 tab:h-11 tab:w-11'}`}
            >
              <StarIcon filled className={phone ? 'h-6 w-6' : 'h-4 w-4 tab:h-6 tab:w-6'} />
            </button>
            This loop is saved as a passage.
          </div>
          {unsave.error && <p role="alert" className={`animate-fade-in text-red-400 ${note}`}>{unsave.error}</p>}
          </>
        ) : loop && adding ? (
          <div className="rounded-lg bg-gray-800/70 p-2.5">
            <AddToListForm
              phone={phone}
              onDone={() => {
                setAddingFor(null);
                addRef.current?.focus();
              }}
            />
          </div>
        ) : loop ? (
          <>
            <button
              ref={addRef}
              type="button"
              onClick={() => setAddingFor(loopKey)}
              className={`rounded-lg bg-blue-600 font-semibold text-accent-ink hover:bg-blue-500 active:bg-blue-500 ${phone ? 'min-h-[52px] text-[17px]' : 'px-3 py-1.5 tab:min-h-11'}`}
            >
              <span className="inline-flex items-center gap-2">
                <StarIcon className={phone ? 'h-5 w-5' : 'h-4 w-4 tab:h-5 tab:w-5'} />
                Save as a passage, {formatTime(loop.start)} to {formatTime(loop.end)}
              </span>
            </button>
            {snippets.length === 0 && (
              <p className={`text-gray-400 ${note}`}>Keeps this loop and the speed you’re playing it at, so you can come back to it.</p>
            )}
          </>
        ) : (
          <p className={`text-balance text-gray-400 ${note}`}>
            {/* As the waveform takes it: a mouse drags, a touch holds first. */}
            {coarsePointer() ? 'Hold the waveform, then drag, to set a loop.' : 'Drag across the waveform to set a loop.'} Save it here as a passage to come back to.
          </p>
        )}
        </div>
        </AutoHeight>
      )}
      {rows.length > 0 && (
        <ul className={`flex flex-col gap-1 ${phone ? '' : 'max-h-80 overflow-y-auto tab:max-h-[28rem]'}`}>
          {rows.map((row) => row.kind === 'undo'
            ? <UndoRow key="undo" phone={phone} />
            : (
              <SnippetRow
                key={row.snippet.id}
                snippet={row.snippet}
                fresh={fresh.includes(row.snippet.id)}
                phone={phone}
                online={online}
                editing={editing?.id === row.snippet.id}
                active={!!loop && isActiveSnippet(row.snippet, loop.start, loop.end)}
                bpm={row.snippet.tempo === null ? null : snippetBpm(tapMap, row.snippet.start, row.snippet.end, row.snippet.tempo)}
                currentSpeed={tempoRatio}
                onPlay={() => {
                  playSnippet(engine, row.snippet);
                  onPlay?.();
                }}
              />
            ))}
        </ul>
      )}
    </div>
  );
}

/** Where a loop was, for a few seconds after it's removed from the list. Takes the focus, so the keyboard isn't left nowhere. */
function UndoRow({ phone }: { phone: boolean }) {
  const lastDeleted = useSnippetsStore((s) => s.lastDeleted);
  const undoRemove = useSnippetsStore((s) => s.undoRemove);
  const { error, busy, attempt } = useAttempt();
  if (!lastDeleted) return null;
  const seconds = Math.round(UNDO_MS / 1000);
  return (
    <li role="status" className={`flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-dashed border-gray-700 px-3 animate-fade-in ${phone ? 'min-h-[52px] py-2 text-[15px]' : 'py-1.5 text-xs tab:min-h-11 tab:text-sm'}`}>
      <span className="min-w-0 flex-1 truncate text-gray-400">
        Removed <span className="text-gray-200">{lastDeleted.snippet.label}</span>
      </span>
      <button
        type="button"
        autoFocus
        onClick={() => void attempt(undoRemove)}
        disabled={busy}
        title={`Undo, for ${seconds} seconds`}
        className={`rounded-lg font-semibold text-blue-400 hover:bg-gray-800 hover:text-blue-300 disabled:opacity-60 ${phone ? 'min-h-11 px-3' : 'px-2 py-1 tab:min-h-11 tab:px-3'}`}
      >
        {busy ? 'Restoring…' : 'Undo'}
      </button>
      {error && <span role="alert" className="w-full text-red-400">{error}</span>}
    </li>
  );
}

function SnippetRow({ snippet, fresh, phone, online, editing, active, bpm, currentSpeed, onPlay }: {
  snippet: Snippet;
  /** Just saved or brought back: it settles in. */
  fresh: boolean;
  phone: boolean;
  online: boolean;
  editing: boolean;
  active: boolean;
  bpm: number | null;
  currentSpeed: number;
  onPlay: () => void;
}) {
  const engine = useAudioEngine();
  const update = useSnippetsStore((s) => s.update);
  const remove = useSnippetsStore((s) => s.remove);
  const startEdit = useSnippetsStore((s) => s.startEdit);
  const [renaming, setRenaming] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [name, setName] = useState(snippet.label);
  const { error, busy, attempt } = useAttempt();
  const rowRef = useRef<HTMLLIElement>(null);
  const kebabRef = useRef<HTMLButtonElement>(null);
  const playRef = useRef<HTMLButtonElement>(null);

  // The actions close on a click anywhere else.
  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: PointerEvent) => {
      if (!rowRef.current?.contains(e.target as Node)) setMenuOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [menuOpen]);

  // Back from renaming or editing, the keyboard picks up on the snippet.
  const wasOpen = useRef(false);
  useEffect(() => {
    const open = renaming || editing;
    if (wasOpen.current && !open) playRef.current?.focus();
    wasOpen.current = open;
  }, [renaming, editing]);

  const speed = snippet.tempo === null ? 'No speed yet' : `${formatSpeed(snippet.tempo)}${bpm !== null ? ` · ${bpm} BPM` : ''}`;
  // Only on the snippet playing: elsewhere, the slider's speed is another snippet's.
  const offerSpeed = active && online && (snippet.tempo === null || Math.abs(snippet.tempo - currentSpeed) > 0.001);
  const faster = snippet.tempo !== null && currentSpeed > snippet.tempo;

  const finishRename = async () => {
    if (busy) return;
    const label = name.trim();
    if (!label || label === snippet.label) {
      setName(snippet.label);
      setRenaming(false);
      return;
    }
    if (await attempt(() => update(snippet.id, { label }))) setRenaming(false);
  };

  const beginEdit = () => {
    setMenuOpen(false);
    // The snippet goes on the loop, where its ends can be dragged. The music carries on.
    engine.setLoop(snippet.start, snippet.end);
    engine.seek(snippet.start);
    startEdit(snippet);
  };

  const icon = phone ? 'h-6 w-6' : 'h-[18px] w-[18px] tab:h-6 tab:w-6';
  const square = `flex shrink-0 items-center justify-center rounded-lg text-gray-400 hover:bg-gray-700 hover:text-gray-100 active:bg-gray-700 ${phone ? 'h-11 w-11' : 'h-8 w-8 tab:h-11 tab:w-11'}`;
  const action = `flex items-center gap-2 rounded-lg px-2.5 text-gray-200 hover:bg-gray-700 active:bg-gray-700 disabled:opacity-40 disabled:hover:bg-transparent ${phone ? 'min-h-11 text-[15px]' : 'py-1.5 text-xs tab:min-h-11 tab:text-sm'}`;

  return (
    <li
      ref={rowRef}
      // The yellow outline fades across as another passage starts playing.
      className={`rounded-lg ring-1 transition-[background-color,box-shadow] duration-200 ${active ? 'bg-yellow-500/10 ring-yellow-500/60' : 'ring-transparent'} ${fresh ? 'animate-ready-in' : ''} ${phone ? 'p-1' : 'p-0.5'}`}
    >
      <AutoHeight>
      {editing ? (
        <EditSnippet snippet={snippet} phone={phone} online={online} />
      ) : renaming ? (
        <input
          autoFocus
          value={name}
          maxLength={80}
          aria-label="Name"
          disabled={busy}
          onChange={(e) => setName(e.target.value)}
          onBlur={() => void finishRename()}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void finishRename();
            if (e.key === 'Escape') {
              e.stopPropagation();
              setName(snippet.label);
              setRenaming(false);
            }
          }}
          className={`w-full animate-fade-in rounded border border-gray-600 bg-gray-800 px-2 text-gray-100 outline-none focus:border-blue-500 ${phone ? 'min-h-11 text-[17px]' : 'py-1 tab:min-h-11'}`}
        />
      ) : (
        <>
          <div className="flex items-center gap-1">
            <button
              ref={playRef}
              type="button"
              onClick={onPlay}
              aria-current={active || undefined}
              title="Loop this at its speed"
              className={`flex min-w-0 flex-1 flex-col items-start rounded-lg px-2 text-left hover:bg-gray-800 active:bg-gray-700 ${phone ? 'min-h-[52px] justify-center py-1.5' : 'py-1 tab:min-h-11'}`}
            >
              <span className={`w-full truncate ${active ? 'font-bold' : 'font-medium'} ${phone ? 'text-[17px]' : ''}`}>{snippet.label}</span>
              <span className={`flex w-full min-w-0 gap-3 whitespace-nowrap tabular-nums text-gray-400 ${phone ? 'text-sm' : 'text-xs tab:text-sm'}`}>
                <span className="truncate">{formatTime(snippet.start)} to {formatTime(snippet.end)}</span>
                <span className="ml-auto shrink-0 text-gray-300"><Roll order={snippet.tempo ?? 0} text={speed} /></span>
              </span>
            </button>
            {offerSpeed && (
              <button
                type="button"
                onClick={() => void attempt(() => update(snippet.id, { tempo: currentSpeed }))}
                disabled={busy}
                title={faster
                  ? `Save ${formatSpeed(currentSpeed)} as the speed you play this at, up from ${formatSpeed(snippet.tempo!)}`
                  : `Save ${formatSpeed(currentSpeed)} as the speed you play this at`}
                className={`shrink-0 origin-right animate-menu-in rounded-lg border font-semibold tabular-nums disabled:opacity-60 ${faster ? 'border-emerald-500/60 text-emerald-300 hover:bg-emerald-500/10' : 'border-gray-600 text-gray-200 hover:bg-gray-700'} ${phone ? 'min-h-11 px-2.5 text-[15px]' : 'px-2 py-1 text-xs tab:min-h-11 tab:text-sm'}`}
              >
                Save {formatSpeed(currentSpeed)}
              </button>
            )}
            <button
              ref={kebabRef}
              type="button"
              onClick={() => setMenuOpen((o) => !o)}
              aria-expanded={menuOpen}
              aria-label={`Actions for ${snippet.label}`}
              className={`${square} ${menuOpen ? 'bg-gray-700 text-gray-100' : ''}`}
            >
              <KebabIcon className={icon} />
            </button>
          </div>
          {menuOpen && (
            <div
              role="group"
              aria-label={`Actions for ${snippet.label}`}
              className="flex origin-top-right animate-menu-in justify-end gap-1 px-1 pt-1"
              onKeyDown={(e) => {
                if (e.key !== 'Escape') return;
                e.stopPropagation();
                setMenuOpen(false);
                kebabRef.current?.focus();
              }}
            >
              <button type="button" autoFocus disabled={!online} onClick={() => { setMenuOpen(false); setName(snippet.label); setRenaming(true); }} className={action}>
                <RenameIcon className={icon} /> Rename
              </button>
              <button type="button" disabled={!online} onClick={beginEdit} className={action}>
                <PencilIcon className={icon} /> Edit
              </button>
              <button
                type="button"
                disabled={!online || busy}
                onClick={() => {
                  setMenuOpen(false);
                  void attempt(() => remove(snippet.id));
                }}
                className={`${action} hover:text-red-300`}
              >
                <TrashIcon className={icon} /> Remove
              </button>
            </div>
          )}
        </>
      )}
      {error && <p role="alert" className={`animate-fade-in px-2 pt-1 text-red-400 ${phone ? 'text-[15px]' : 'text-xs tab:text-sm'}`}>{error}</p>}
      </AutoHeight>
    </li>
  );
}

/**
 * Editing a snippet. Its ends are the loop: drag them on the waveform, or
 * nudge them here a beat at a time. The speed steps by 5%. Nothing is saved
 * until Save, and Cancel puts the loop back.
 */
function EditSnippet({ snippet, phone, online }: { snippet: Snippet; phone: boolean; online: boolean }) {
  const engine = useAudioEngine();
  const update = useSnippetsStore((s) => s.update);
  const editing = useSnippetsStore((s) => s.editing);
  const setEditTempo = useSnippetsStore((s) => s.setEditTempo);
  const endEdit = useSnippetsStore((s) => s.endEdit);
  const tapMap = useSongStore((s) => s.selectedSong?.tapMap);
  const duration = useTransportStore((s) => s.duration);
  const sliderSpeed = useTransportStore((s) => s.tempoRatio);
  const loop = useLoop();
  const { error, busy, attempt } = useAttempt();

  const tempo = editing?.tempo ?? null;
  const byBeat = nudgesByBeat(tapMap);
  const step = byBeat ? 'a beat' : 'a tenth of a second';

  const nudge = (end: 'start' | 'end', direction: -1 | 1) => {
    if (!loop) return;
    if (end === 'start') {
      const start = nudgeTime(tapMap, loop.start, direction);
      if (start <= loop.end - MIN_LOOP) engine.setLoop(start, loop.end);
    } else {
      const next = Math.min(nudgeTime(tapMap, loop.end, direction), duration || Infinity);
      if (next >= loop.start + MIN_LOOP) engine.setLoop(loop.start, next);
    }
  };

  const stepSpeed = (direction: -1 | 1) => {
    // From no speed yet, the first step starts at the slider's.
    const from = tempo ?? Math.round(sliderSpeed / SPEED_STEP) * SPEED_STEP;
    const next = tempo === null ? from : from + direction * SPEED_STEP;
    setEditTempo(Math.round(Math.min(SPEED_MAX, Math.max(SPEED_MIN, next)) * 100) / 100);
  };

  const cancel = () => {
    engine.setLoop(snippet.start, snippet.end);
    endEdit();
  };

  const save = async () => {
    if (!loop) return;
    const patch = {
      ...(Math.abs(loop.start - snippet.start) > 0.0005 ? { start: loop.start } : {}),
      ...(Math.abs(loop.end - snippet.end) > 0.0005 ? { end: loop.end } : {}),
      ...(tempo !== snippet.tempo ? { tempo } : {}),
    };
    if (Object.keys(patch).length === 0) return endEdit();
    if (await attempt(() => update(snippet.id, patch))) endEdit();
  };

  const text = phone ? 'text-[15px]' : 'text-xs tab:text-sm';
  const square = `flex shrink-0 items-center justify-center rounded-lg border border-gray-600 text-gray-200 hover:bg-gray-700 active:bg-gray-700 disabled:opacity-40 disabled:hover:bg-transparent ${phone ? 'h-11 w-11' : 'h-8 w-8 tab:h-11 tab:w-11'}`;
  const iconSize = phone ? 'h-5 w-5' : 'h-4 w-4 tab:h-5 tab:w-5';
  const button = `rounded-lg font-semibold ${phone ? 'min-h-11 px-4 text-[15px]' : 'px-3 py-1.5 text-xs tab:min-h-11 tab:text-sm'}`;

  // `order` is the value as a number, so it rolls the way it moved.
  const stepper = (name: string, value: string, order: number, onEarlier: () => void, onLater: () => void, earlier: string, later: string, disabled = false) => (
    <div role="group" aria-label={name} className="flex items-center gap-2">
      <span className={`w-12 shrink-0 text-gray-400 ${text}`}>{name}</span>
      <button type="button" onClick={onEarlier} disabled={disabled} aria-label={earlier} title={earlier} className={square}>
        <NudgeEarlierIcon className={iconSize} />
      </button>
      <span aria-live="polite" className={`min-w-[4.5rem] overflow-hidden text-center font-semibold tabular-nums ${phone ? 'text-[17px]' : 'text-sm tab:text-base'}`}><Roll order={order} text={value} /></span>
      <button type="button" onClick={onLater} disabled={disabled} aria-label={later} title={later} className={square}>
        <NudgeLaterIcon className={iconSize} />
      </button>
    </div>
  );

  return (
    <div
      role="group"
      aria-label={`Editing ${snippet.label}`}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        cancel();
      }}
      className="flex animate-ready-in flex-col gap-2.5 rounded-lg bg-gray-800/70 p-2.5"
    >
      <p className={`truncate font-semibold ${phone ? 'text-[17px]' : ''}`}>Editing {snippet.label}</p>
      <p className={`text-gray-400 ${text}`}>
        {phone
          ? `Nudge the ends ${step} at a time, or close this and drag the loop on the waveform. Your edit stays open.`
          : `Drag the loop’s ends on the waveform, or nudge them ${step} at a time.`}
      </p>
      {loop ? (
        <>
          {stepper('Start', formatClock(loop.start), loop.start, () => nudge('start', -1), () => nudge('start', 1), `Start ${step} earlier`, `Start ${step} later`)}
          {stepper('End', formatClock(loop.end), loop.end, () => nudge('end', -1), () => nudge('end', 1), `End ${step} earlier`, `End ${step} later`)}
        </>
      ) : (
        <p className={`animate-fade-in text-amber-300 ${text}`}>The loop was cleared. Set a loop on the waveform to give this its ends.</p>
      )}
      {stepper(
        'Speed',
        tempo === null ? 'None' : formatSpeed(tempo),
        tempo ?? 0,
        () => stepSpeed(-1),
        () => stepSpeed(1),
        'Slower by 5%',
        'Faster by 5%',
      )}
      {error && <p role="alert" className={`animate-fade-in text-red-400 ${text}`}>{error}</p>}
      {!online && <p className={`text-gray-400 ${text}`}>{SAVE_OFFLINE_MESSAGE}</p>}
      <div className="flex justify-end gap-1.5">
        <button type="button" onClick={cancel} className={`${button} text-gray-200 hover:bg-gray-700`}>Cancel</button>
        <button
          type="button"
          onClick={() => void save()}
          disabled={!loop || !online || busy}
          className={`${button} bg-blue-600 text-accent-ink hover:bg-blue-500 active:bg-blue-500 disabled:opacity-50`}
        >
          {busy ? 'Saving…' : 'Save'}
        </button>
      </div>
    </div>
  );
}
