import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAudioEngine } from '../../hooks/useAudioEngine';
import { useFlash } from '../../hooks/useFlash';
import { useTransportStore } from '../../store/transportStore';
import { useSongStore } from '../../store/songStore';
import { useChordsEditorStore } from '../../store/chordsEditorStore';
import { beatGrid, cellFor, snapTime, type GridLine, type Snap } from '../../audio/chordGrid';
import { chordsFromText, displayChord, normalizeChord } from '../../audio/chordSymbols';

export const NUDGE = 0.05;
/** Replay starts this many seconds before the chord. */
const REPLAY_LEAD = 1;

export const SNAP_OPTIONS: { value: Snap; label: string }[] = [
  { value: 'off', label: 'Off' },
  { value: 'beat', label: 'Beat' },
  { value: 'half', label: '½' },
  { value: 'quarter', label: '¼' },
];

/** "5.3" (bar 5, beat 3), "›5.1" for a push, or "free" where there's no grid. */
export function barBeat(t: number, grid: GridLine[]): string {
  const cell = cellFor(t, grid);
  if (!cell) return 'free';
  let bar = 0;
  let barStart = 0;
  for (let i = 0; i <= cell.index; i++) {
    if (grid[i].bar) {
      bar++;
      barStart = i;
    }
  }
  return `${cell.push ? '›' : ''}${Math.max(1, bar)}.${cell.index - barStart + 1}`;
}

/**
 * Everything Stamp mode does, whichever way it's laid out. Its shortcuts
 * only listen while it's `active`.
 */
export function useChordStamping(active = true) {
  const engine = useAudioEngine();
  const playing = useTransportStore((s) => s.playing);
  const tapMap = useSongStore((s) => s.selectedSong?.tapMap);
  const timeSignatureMap = useSongStore((s) => s.selectedSong?.timeSignatureMap);
  const {
    chords, queue, stamped, selected, snap,
    setQueue, stamp, takeBack, nudge, select, applyEdit, setSnap, undo, redo,
  } = useChordsEditorStore();
  const grid = useMemo(() => beatGrid(tapMap, timeSignatureMap), [tapMap, timeSignatureMap]);

  const [text, setText] = useState('');
  const [bad, setBad] = useState<string[]>([]);
  /** The first chord (time) of a Shift-clicked range; `selected` is the other end. */
  const [rangeAnchor, setRangeAnchor] = useState<number | null>(null);
  const rangeTimes = useMemo(() => {
    if (rangeAnchor === null || selected === null) return [];
    const lo = Math.min(rangeAnchor, selected);
    const hi = Math.max(rangeAnchor, selected);
    return chords.filter((c) => c.time >= lo && c.time <= hi).map((c) => c.time);
  }, [rangeAnchor, selected, chords]);
  const { active: pressed, flash } = useFlash();

  // The quick box is a one-line list (`G Em7 | C D`, or `[G]…[C]`); whole
  // sheets go through Import sheet, which keeps their lines and sections.
  const addToQueue = () => {
    const good: string[] = [];
    const rejected: string[] = [];
    for (const r of chordsFromText(text)) {
      const n = normalizeChord(r);
      if (n) good.push(n);
      else rejected.push(r);
    }
    setQueue([...queue, ...good.map((symbol) => ({ symbol }))]);
    setBad(rejected);
    if (rejected.length === 0) setText('');
  };

  // Read the engine clock directly so the stamp matches the keypress or
  // finger-down, not the last UI tick.
  const stampNext = useCallback(() => {
    stamp(snapTime(engine.clock.audibleTime, grid, snap));
  }, [engine, stamp, grid, snap]);

  const replay = useCallback(() => {
    if (selected === null) return;
    engine.seek(Math.max(0, selected - REPLAY_LEAD));
    if (!playing) engine.play();
  }, [selected, engine, playing]);

  const remove = useCallback(() => {
    if (rangeTimes.length > 0) applyEdit(rangeTimes, [], null);
    else if (selected !== null) applyEdit([selected], [], null);
    setRangeAnchor(null);
  }, [rangeTimes, selected, applyEdit]);

  // Keys. Space (play/pause) is the transport's. Typing in the queue box is left alone.
  useEffect(() => {
    if (!active) return;
    const handler = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      // A sheet or dialog on top has the keyboard.
      if (document.querySelector('[aria-modal="true"]')) return;
      const mod = e.metaKey || e.ctrlKey;
      if (e.key === 'Tab') {
        e.preventDefault();
        if (e.shiftKey) { takeBack(); flash('back'); } else { stampNext(); flash('stamp'); }
      } else if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        e.preventDefault();
        if (selected !== null) nudge(selected, e.key === 'ArrowLeft' ? -NUDGE : NUDGE);
        flash(e.key === 'ArrowLeft' ? 'nudge-' : 'nudge+');
      } else if (!mod && !e.altKey && (e.key === 'r' || e.key === 'R')) {
        e.preventDefault();
        replay();
        flash('replay');
      } else if (!mod && (e.key === 'Delete' || e.key === 'Backspace')) {
        e.preventDefault();
        remove();
      } else if (mod && (e.key === 'z' || e.key === 'Z')) {
        e.preventDefault();
        if (e.shiftKey) redo(); else undo();
      } else if (mod && (e.key === 'a' || e.key === 'A') && chords.length > 0) {
        e.preventDefault();
        setRangeAnchor(chords[0].time);
        select(chords[chords.length - 1].time);
      } else if (e.key === 'Escape') {
        setRangeAnchor(null);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [active, stampNext, takeBack, nudge, selected, replay, remove, undo, redo, flash, chords, select]);

  const next = queue[0];
  const stampLabel = next ? `Stamp ${displayChord(next.symbol)}${next.section ? ` (${next.section})` : ''}` : 'Queue is empty';

  return {
    engine, grid, chords, queue, stamped, selected, snap,
    setQueue, takeBack, nudge, select, setSnap,
    text, setText, bad, addToQueue, rangeAnchor, setRangeAnchor, rangeTimes,
    next, stampLabel, stampNext, replay, remove, pressed,
  };
}
