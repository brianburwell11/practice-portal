import { useCallback, useEffect, useRef, useState } from 'react';
import {
  addTap, isSettled, PLAYING_STEP, speedFor, SPEED_MAX, SPEED_MIN, TAP_RESET_MS, TAPS_TO_APPLY, tappedBpm,
} from '../../audio/tapTempo';
import { useAudioEngine } from '../../hooks/useAudioEngine';
import { songBpmNow, useSongBpm } from '../../hooks/useSongBpm';
import { useTransportStore } from '../../store/transportStore';
import { TapPadButton } from '../ui/TapPadButton';

/**
 * Tap a tempo and the song plays at it: the speed is the tapped tempo over
 * the song's own tempo where it's playing. The tapped tempo is a rolling
 * average of the last few taps, so one uneven tap barely moves it.
 *
 * Paused, the speed follows each tap from the third. Playing, it waits for
 * the taps to settle (or the count to end), so the song doesn't shift under
 * the taps and pull them along with it.
 */
function useTapTempo() {
  const engine = useAudioEngine();
  const ratio = useTransportStore((s) => s.tempoRatio);
  const songBpm = useSongBpm();
  const [taps, setTaps] = useState<number[]>([]);
  const [counting, setCounting] = useState(false);
  // The tempo last asked for, tapped or typed, and the speed it called for.
  const [asked, setAsked] = useState<{ bpm: number; speed: number } | null>(null);
  // Asked for while playing, and not yet played: waiting for the taps to settle.
  const [waiting, setWaiting] = useState(false);
  const tapsRef = useRef<number[]>([]);
  const lastBpmRef = useRef<number | null>(null);
  const askedRef = useRef(asked);
  const waitingRef = useRef(waiting);
  const settledRef = useRef(false);

  const apply = useCallback((speed: number) => {
    waitingRef.current = false;
    setWaiting(false);
    if (speed === useTransportStore.getState().tempoRatio) return;
    engine.setTempo(speed);
    useTransportStore.getState().setTempoRatio(speed);
  }, [engine]);

  // A pause ends the count, and plays what was waiting: the next tap starts afresh.
  useEffect(() => {
    if (!counting) return;
    const timer = window.setTimeout(() => {
      setCounting(false);
      lastBpmRef.current = null;
      settledRef.current = false;
      if (waitingRef.current && askedRef.current) apply(askedRef.current.speed);
    }, TAP_RESET_MS);
    return () => window.clearTimeout(timer);
  }, [counting, taps, apply]);

  const ask = (next: { bpm: number; speed: number }) => {
    askedRef.current = next;
    setAsked(next);
  };

  const tap = useCallback(() => {
    const next = addTap(tapsRef.current, performance.now());
    if (next.length === 1) {
      lastBpmRef.current = null;
      settledRef.current = false;
    }
    tapsRef.current = next;
    setTaps(next);
    setCounting(true);
    const base = songBpmNow();
    const bpm = tappedBpm(next);
    if (bpm === null || base === null || next.length < TAPS_TO_APPLY) {
      lastBpmRef.current = bpm;
      return;
    }
    const speed = speedFor(bpm, base);
    ask({ bpm, speed });
    const { playing, tempoRatio } = useTransportStore.getState();
    if (!playing) {
      apply(speed);
    } else if (settledRef.current) {
      // Already following: only a real change moves a playing song again.
      if (Math.abs(speed - tempoRatio) >= PLAYING_STEP - 1e-9) apply(speed);
    } else if (isSettled(lastBpmRef.current, bpm)) {
      settledRef.current = true;
      apply(speed);
    } else {
      waitingRef.current = true;
      setWaiting(true);
    }
    lastBpmRef.current = bpm;
  }, [apply]);

  /** Play at a typed tempo, straight away: typing is deliberate. */
  const type = useCallback((bpm: number) => {
    tapsRef.current = [];
    setTaps([]);
    setCounting(false);
    const base = songBpmNow();
    if (base === null || !(bpm > 0)) return;
    const speed = speedFor(bpm, base, true);
    ask({ bpm, speed });
    apply(speed);
  }, [apply]);

  /** Back to the song's own tempo. */
  const reset = useCallback(() => apply(1), [apply]);

  const tapped = tappedBpm(taps);
  // What was asked for still stands while it's what's playing (or about to be).
  // Moving the Speed slider since lets it go, so nothing says what's no longer true.
  const standing = asked && ((waiting && counting) || Math.abs(asked.speed - ratio) < 1e-6) ? asked : null;
  const count = counting ? taps.length : 0;
  return {
    tap,
    type,
    reset,
    count,
    waiting: waiting && counting,
    ratio,
    songBpm,
    /** The tempo to show: tapped while counting, then what was asked for, else what's playing. */
    shown: count >= 2 && tapped !== null ? Math.round(tapped)
      : standing ? Math.round(standing.bpm)
        : songBpm === null ? null : Math.round(songBpm * ratio),
    /** What was asked for is out of the speed's reach. */
    limit: standing && songBpm !== null
      ? standing.bpm / songBpm < SPEED_MIN - 0.005 ? 'slowest' as const
        : standing.bpm / songBpm > SPEED_MAX + 0.005 ? 'fastest' as const : null
      : null,
  };
}

/** What the pad says beside the tempo, as two lines: what's happening, then the song's own tempo. */
function readout(t: ReturnType<typeof useTapTempo>, showSpeed: boolean): [string, string] {
  if (t.songBpm === null) return ['No song tempo', 'to match yet'];
  const song = `Song is ${Math.round(t.songBpm)} BPM here`;
  if (t.count > 0 && t.count < TAPS_TO_APPLY) return [`Keep tapping, ${TAPS_TO_APPLY - t.count} more`, song];
  if (t.waiting) return ['Keep it steady', song];
  if (t.limit === 'slowest') return [`Slowest is ${Math.round(SPEED_MIN * 100)}%`, `${Math.round(t.songBpm * SPEED_MIN)} BPM here`];
  if (t.limit === 'fastest') return [`Fastest is ${Math.round(SPEED_MAX * 100)}%`, `${Math.round(t.songBpm * SPEED_MAX)} BPM here`];
  // The phone's Speed tray says the speed right above: no need twice.
  return [showSpeed ? `Speed ${Math.round(t.ratio * 100)}%` : '', song];
}

/**
 * The popover's one line of status, beside its title: how many more taps,
 * a limit, or the speed and the song's own tempo it's a share of ("80% of 120 BPM").
 */
function status(t: ReturnType<typeof useTapTempo>): string {
  if (t.songBpm === null) return 'No song tempo yet';
  if (t.count > 0 && t.count < TAPS_TO_APPLY) return `Keep tapping, ${TAPS_TO_APPLY - t.count} more`;
  if (t.waiting) return 'Keep it steady';
  if (t.limit === 'slowest') return `Slowest is ${Math.round(SPEED_MIN * 100)}%, ${Math.round(t.songBpm * SPEED_MIN)} BPM`;
  if (t.limit === 'fastest') return `Fastest is ${Math.round(SPEED_MAX * 100)}%, ${Math.round(t.songBpm * SPEED_MAX)} BPM`;
  return `${Math.round(t.ratio * 100)}% of ${Math.round(t.songBpm)} BPM`;
}

/** Keys that tap while the pad listens: B, and the arrows and Page keys page-turner pedals send. Space stays play and pause. */
const TAP_KEYS = new Set(['KeyB', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown']);

/** A key that belongs where it was pressed: typing, or a slider. */
function belongsElsewhere(e: KeyboardEvent): boolean {
  const el = e.target instanceof HTMLElement ? e.target : null;
  return !!el && (el.isContentEditable || !!el.closest('input, textarea, select, [role="slider"]'));
}

/**
 * The tap pad and what it's set: the phone's Speed tray and the desktop's
 * tap tempo popover both show this. With `keys`, B, the arrows and the
 * Page keys tap too, in place of their usual jobs, while the pad shows.
 *
 * `compact` is the popover's: a title with the status beside it, then one
 * row of the tempo, a Tap button and Reset (when the speed isn't 100%).
 */
export function TapTempoPad({ keys = false, size = 'md', compact = false }: { keys?: boolean; size?: 'md' | 'lg'; compact?: boolean }) {
  const tempo = useTapTempo();
  const [pulse, setPulse] = useState(0);
  const { tap } = tempo;

  useEffect(() => {
    if (!keys) return;
    // Capturing on the window runs before the player's own shortcuts, and stops them.
    const onDown = (e: KeyboardEvent) => {
      if (!TAP_KEYS.has(e.code) || e.altKey || e.metaKey || e.ctrlKey || belongsElsewhere(e)) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.repeat) return;
      tap();
      setPulse((n) => n + 1);
    };
    window.addEventListener('keydown', onDown, true);
    return () => {
      window.removeEventListener('keydown', onDown, true);
    };
  }, [keys, tap]);

  const disabled = tempo.songBpm === null;
  if (compact) {
    return (
      <div className="flex flex-col gap-2">
        <div className="flex items-baseline justify-between gap-3">
          <h2 id="tap-tempo-title" className="font-semibold">Tap a tempo</h2>
          <span className="truncate text-xs text-gray-400" aria-live="polite">
            {status(tempo)}
            {tempo.shown !== null && <span className="sr-only">, {tempo.shown} BPM</span>}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <BpmInput value={tempo.shown} disabled={disabled} onCommit={tempo.type} />
          {/* On an upright tablet the tempo gets the room and Tap keeps a fixed width at the end. */}
          <div data-tap-pad className="min-w-0 flex-1 basis-0 tab-up:ml-auto tab-up:w-36 tab-up:flex-none">
            <TapPadButton
              label="Tap"
              shortcut={keys ? 'B' : undefined}
              size="sm"
              title={disabled ? 'This song has no tempo yet' : 'Tap along, 3 taps to set. B, the arrows or a pedal tap too'}
              pulse={pulse}
              onFire={tap}
              disabled={disabled}
            />
          </div>
          {/* Kept in place at 100%, just hidden, so the Tap button doesn't change width. */}
          <button
            type="button"
            onClick={tempo.reset}
            className={`-mr-1 w-14 shrink-0 rounded py-2 text-sm font-semibold text-blue-400 hover:bg-gray-800 tab:min-h-14 tab:w-16 tab:text-base ${tempo.ratio === 1 ? 'invisible' : ''}`}
          >
            Reset
          </button>
        </div>
      </div>
    );
  }
  const [line1, line2] = readout(tempo, keys);
  const how = keys ? 'B, arrows or click. 3 taps to set' : '3 taps to set the speed';
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-3">
        <BpmInput value={tempo.shown} disabled={disabled} onCommit={tempo.type} />
        {/* Always two lines high and as wide, so the pad never jumps as the words change. */}
        <span className="flex h-10 w-40 shrink-0 flex-col items-end justify-center text-right text-sm leading-5" aria-live="polite">
          <span className="truncate text-gray-200">{line1}</span>
          <span className="truncate text-gray-400">{line2}</span>
          {tempo.shown !== null && <span className="sr-only">, {tempo.shown} BPM</span>}
        </span>
      </div>
      <div data-tap-pad>
        <TapPadButton
          label="Tap"
          pulse={pulse}
          size={size}
          sublabel={disabled ? 'This song has no tempo yet' : how}
          onFire={tap}
          disabled={disabled}
        />
      </div>
    </div>
  );
}

/** A typed tempo is kept to this range. */
const BPM_MIN = 1;
const BPM_MAX = 500;

/**
 * The tempo, big, in a field: click it and type a tempo (1 to 500), then
 * Enter (or click away) to play at it. Escape puts it back. Always three
 * digits wide, the number centered.
 */
function BpmInput({ value, disabled, onCommit }: { value: number | null; disabled: boolean; onCommit: (bpm: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    const bpm = Number(draft);
    if (draft !== null && draft.trim() !== '' && Number.isFinite(bpm)) onCommit(Math.min(BPM_MAX, Math.max(BPM_MIN, bpm)));
    setDraft(null);
  };
  const text = draft ?? (value === null ? '' : String(value));
  return (
    <label className="flex items-baseline gap-1.5">
      <input
        type="number"
        inputMode="decimal"
        min={BPM_MIN}
        max={BPM_MAX}
        step={1}
        disabled={disabled}
        value={text}
        placeholder="–"
        aria-label="Tempo in BPM"
        onFocus={(e) => {
          setDraft(value === null ? '' : String(value));
          e.target.select();
        }}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
          if (e.key === 'Escape') {
            // Puts the tempo back, and leaves the popover open.
            e.stopPropagation();
            setDraft(null);
            requestAnimationFrame(() => (e.target as HTMLInputElement).blur());
          }
        }}
        // Wide enough for 500, whatever's in it, so nothing beside it moves.
        style={{ width: 'calc(3ch + 0.75rem + 2px)' }}
        // A border at rest says it can be typed in, on touch screens too, where there's no hover.
        className="rounded border border-gray-700 bg-gray-800/60 px-1.5 text-center text-2xl font-bold tab-up:rounded-lg tab-up:py-1.5 tab-up:text-[40px] tab-up:leading-none tabular-nums text-gray-100 outline-none [appearance:textfield] hover:border-gray-500 focus:border-blue-500 focus:bg-gray-800 disabled:border-transparent disabled:bg-transparent disabled:text-gray-500 [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
      />
      <span className="text-sm font-normal text-gray-400 tab-up:text-base">BPM</span>
    </label>
  );
}
