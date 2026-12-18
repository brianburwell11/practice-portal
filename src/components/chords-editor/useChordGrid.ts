import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { flushSync } from 'react-dom';
import { useAudioEngine } from '../../hooks/useAudioEngine';
import { useTransportStore } from '../../store/transportStore';
import { useSongStore } from '../../store/songStore';
import { useChordsEditorStore } from '../../store/chordsEditorStore';
import { beatGrid, cellFor, isOffGrid, lastAtOrBefore, pushTimeFor, type GridLine } from '../../audio/chordGrid';
import { normalizeChord } from '../../audio/chordSymbols';
import type { ChordEvent } from '../../audio/chordsTypes';
import { chordsInRange, copyRange, pasteEdit } from './gridRange';

/** Playing from the cursor starts this many seconds early. */
const PLAY_LEAD = 1;

export interface Bar {
  /** Grid indexes of this bar's beats. */
  cells: number[];
  /** Section name when a section starts on this bar. */
  label?: string;
}

export interface Placed {
  chord: ChordEvent;
  push: boolean;
  offGrid: boolean;
}

/** Group the beat grid into bars: a new bar at every bar line. */
function toBars(grid: GridLine[]): Bar[] {
  const bars: Bar[] = [];
  grid.forEach((line, i) => {
    if (line.bar || bars.length === 0) bars.push({ cells: [], label: line.label });
    bars[bars.length - 1].cells.push(i);
  });
  return bars;
}

/**
 * Everything Grid mode does, keys included, whichever way it's laid out.
 * Rows hold `beatsPerRow` beats, chart style, so every beat box is the same
 * width whether a bar has 2 beats or 8. A longer bar gets a row of its own.
 */
export function useChordGrid({ beatsPerRow, phone = false }: { beatsPerRow: number; phone?: boolean }) {
  const engine = useAudioEngine();
  const position = useTransportStore((s) => s.position);
  const playing = useTransportStore((s) => s.playing);
  const tapMap = useSongStore((s) => s.selectedSong?.tapMap);
  const timeSignatureMap = useSongStore((s) => s.selectedSong?.timeSignatureMap);
  const { chords, applyEdit, undo, redo, clipboard, setClipboard } = useChordsEditorStore();

  const grid = useMemo(() => beatGrid(tapMap, timeSignatureMap), [tapMap, timeSignatureMap]);
  const bars = useMemo(() => toBars(grid), [grid]);
  const barOf = useMemo(() => {
    const out: number[] = [];
    bars.forEach((b, bi) => b.cells.forEach((c) => { out[c] = bi; }));
    return out;
  }, [bars]);

  // Bars wrap into rows by beat count; `cols` is the row's width in beats.
  const { rows, rowOf } = useMemo(() => {
    const rows: { bars: number[]; cols: number }[] = [];
    let current: number[] = [];
    let used = 0;
    bars.forEach((b, bi) => {
      if (current.length > 0 && used + b.cells.length > beatsPerRow) {
        rows.push({ bars: current, cols: Math.max(beatsPerRow, used) });
        current = [];
        used = 0;
      }
      current.push(bi);
      used += b.cells.length;
    });
    if (current.length > 0) rows.push({ bars: current, cols: Math.max(beatsPerRow, used) });
    const rowOf: number[] = [];
    rows.forEach((r, ri) => r.bars.forEach((bi) => { rowOf[bi] = ri; }));
    return { rows, rowOf };
  }, [bars, beatsPerRow]);

  // Which chord is written in which cell; free-time chords are listed apart.
  const { byCell, free } = useMemo(() => {
    const byCell = new Map<number, Placed>();
    const free: ChordEvent[] = [];
    for (const chord of chords) {
      const cell = cellFor(chord.time, grid);
      if (!cell) free.push(chord);
      else byCell.set(cell.index, { chord, push: cell.push, offGrid: isOffGrid(chord.time, grid) });
    }
    return { byCell, free };
  }, [chords, grid]);

  const [cursor, setCursor] = useState(0);
  /** The other end of a Shift-selected range (the cursor is this end), or null. */
  const [anchor, setAnchor] = useState<number | null>(null);
  const [buffer, setBuffer] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [lastTyped, setLastTyped] = useState<{ typed: string; stored: string } | null>(null);
  /** On a phone the keyboard comes up only once a beat is tapped, and stays up from beat to beat. */
  const [typing, setTyping] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const rowRefs = useRef<(HTMLDivElement | null)[]>([]);

  const playIdx = lastAtOrBefore(grid, position);
  const cursorRow = rowOf[barOf[cursor] ?? 0] ?? 0;
  const playRow = playIdx >= 0 ? rowOf[barOf[playIdx] ?? 0] ?? -1 : -1;

  // Keep the cursor's row in view, and the playing row while playing.
  useEffect(() => {
    rowRefs.current[cursorRow]?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [cursorRow]);
  useEffect(() => {
    if (playing && playRow >= 0) rowRefs.current[playRow]?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [playing, playRow]);

  const cellTime = (i: number) => grid[i].time;
  const placedTime = (i: number, push: boolean) => (push ? pushTimeFor(i, grid) : cellTime(i));
  const clamp = (i: number) => Math.max(0, Math.min(grid.length - 1, i));
  const barStart = (i: number) => bars[barOf[i]].cells[0];

  /** Store the typed chord at the cursor. False (and an error) if it isn't a chord. */
  const commit = (): boolean => {
    if (!buffer.trim()) {
      setBuffer('');
      return true;
    }
    const stored = normalizeChord(buffer);
    if (!stored) {
      setError(`"${buffer.trim()}" isn't a chord name I know`);
      return false;
    }
    const existing = byCell.get(cursor);
    applyEdit(existing ? [existing.chord.time] : [], [{ symbol: stored, time: placedTime(cursor, existing?.push ?? false) }]);
    setLastTyped({ typed: buffer.trim(), stored });
    setBuffer('');
    setError(null);
    return true;
  };

  /** Move the cursor; a plain move drops any selection. */
  const moveTo = (i: number) => {
    setAnchor(null);
    setCursor(clamp(i));
    if (!phone || typing) inputRef.current?.focus();
  };

  /** Move the cursor, growing the selection from where it started. */
  const extendTo = (i: number) => {
    setAnchor((a) => (a === null ? cursor : a));
    setCursor(clamp(i));
    inputRef.current?.focus();
  };

  const rangeLo = anchor === null ? cursor : Math.min(anchor, cursor);
  const rangeHi = anchor === null ? cursor : Math.max(anchor, cursor);

  const copySelection = () => setClipboard(copyRange(chords, grid, rangeLo, rangeHi));

  const deleteSelection = () => {
    const times = chordsInRange(chords, grid, rangeLo, rangeHi);
    if (times.length) applyEdit(times, []);
  };

  /** Paste over the span starting at the selection (or cursor), beat for beat. */
  const paste = () => {
    if (!clipboard) return;
    const { remove, add, end } = pasteEdit(chords, grid, clipboard, rangeLo);
    applyEdit(remove, add);
    setAnchor(rangeLo);
    setCursor(end);
    inputRef.current?.focus();
  };

  const prevChordBefore = (t: number) => {
    const i = lastAtOrBefore(chords, t - 0.001);
    return i >= 0 ? chords[i].symbol : null;
  };

  // Reads the store, not this render's `byCell`: `<` right after typing a
  // chord pushes the chord that commit just placed.
  const togglePush = () => {
    const existing = useChordsEditorStore.getState().chords.find((c) => cellFor(c.time, grid)?.index === cursor);
    if (!existing) return;
    const pushed = cellFor(existing.time, grid)!.push;
    applyEdit([existing.time], [{ symbol: existing.symbol, time: placedTime(cursor, !pushed) }]);
  };

  const removeAtCursor = () => {
    const existing = byCell.get(cursor);
    if (existing) applyEdit([existing.chord.time], []);
  };

  /** `%`: this bar becomes a copy of the previous one, beat for beat. */
  const copyPreviousBar = () => {
    const bi = barOf[cursor];
    if (bi === 0) return;
    const from = bars[bi - 1].cells;
    const to = bars[bi].cells;
    const clip = copyRange(chords, grid, from[0], from[from.length - 1]);
    // A bar of a different length takes what fits.
    const { remove, add } = pasteEdit(chords, grid, { ...clip, length: to.length, items: clip.items.filter((it) => it.offset < to.length) }, to[0]);
    applyEdit(remove, add);
    moveTo(bars[bi + 1]?.cells[0] ?? cursor);
  };

  const playFromCursor = () => {
    if (playing) {
      engine.pause();
      return;
    }
    engine.seek(Math.max(0, cellTime(cursor) - PLAY_LEAD));
    engine.play();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    const mod = e.metaKey || e.ctrlKey;
    if (mod && (e.key === 'z' || e.key === 'Z')) {
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
      return;
    }
    if (mod && e.key === 'Enter') {
      e.preventDefault();
      if (commit()) playFromCursor();
      return;
    }
    // Select all / copy / cut / paste act on the grid unless there's typed
    // text, which keeps the input's own behaviour.
    if (mod && !buffer && ['a', 'c', 'x', 'v'].includes(e.key.toLowerCase())) {
      const k = e.key.toLowerCase();
      if (k === 'v' && !clipboard) return;
      e.preventDefault();
      if (k === 'a') {
        setAnchor(0);
        setCursor(grid.length - 1);
      } else if (k === 'c') {
        copySelection();
      } else if (k === 'x') {
        copySelection();
        deleteSelection();
      } else {
        paste();
      }
      return;
    }
    if (mod || e.altKey) return;

    switch (e.key) {
      case ' ':
        e.preventDefault();
        if (commit()) moveTo(cursor + (e.shiftKey ? -1 : 1));
        return;
      case 'Tab': {
        e.preventDefault();
        if (!commit()) return;
        const start = barStart(cursor);
        const bi = barOf[cursor];
        if (e.shiftKey) moveTo(cursor === start ? (bars[bi - 1]?.cells[0] ?? 0) : start);
        else moveTo(bars[bi + 1]?.cells[0] ?? cursor);
        return;
      }
      case 'ArrowRight':
      case 'ArrowLeft': {
        if (buffer) return; // move the caret inside the typed name
        e.preventDefault();
        const to = cursor + (e.key === 'ArrowRight' ? 1 : -1);
        if (e.shiftKey) extendTo(to);
        else moveTo(to);
        return;
      }
      case 'ArrowDown':
      case 'ArrowUp': {
        e.preventDefault();
        if (!commit()) return;
        // Same beat column in the row above or below (or that row's last beat).
        const row = rows[Math.max(0, Math.min(rows.length - 1, cursorRow + (e.key === 'ArrowDown' ? 1 : -1)))];
        let want = 0;
        for (const bi of rows[cursorRow].bars) {
          if (bi === barOf[cursor]) break;
          want += bars[bi].cells.length;
        }
        want += cursor - barStart(cursor);
        const lastBar = bars[row.bars[row.bars.length - 1]];
        let to = lastBar.cells[lastBar.cells.length - 1];
        let col = 0;
        for (const bi of row.bars) {
          const n = bars[bi].cells.length;
          if (want < col + n) {
            to = bars[bi].cells[want - col];
            break;
          }
          col += n;
        }
        if (e.shiftKey) extendTo(to);
        else moveTo(to);
        return;
      }
      case 'Enter':
        e.preventDefault();
        // A phone's keyboard has this key as Next.
        if (commit() && phone) moveTo(cursor + 1);
        return;
      case 'Escape':
        e.preventDefault();
        setBuffer('');
        setError(null);
        setAnchor(null);
        return;
      case 'Backspace':
      case 'Delete':
        if (buffer) return;
        e.preventDefault();
        if (anchor !== null) deleteSelection();
        else removeAtCursor();
        return;
      case '/':
        if (buffer) return; // a slash chord: D/F#
        e.preventDefault();
        {
          const prev = prevChordBefore(cellTime(cursor));
          if (prev) applyEdit(byCell.get(cursor) ? [byCell.get(cursor)!.chord.time] : [], [{ symbol: prev, time: cellTime(cursor) }]);
        }
        moveTo(cursor + 1);
        return;
      case '%':
        if (buffer) return;
        e.preventDefault();
        copyPreviousBar();
        return;
      case '<':
        e.preventDefault();
        if (commit()) togglePush();
        return;
    }
  };

  const onCellDown = (i: number) => (e: React.PointerEvent) => {
    e.preventDefault();
    if (!commit()) {
      inputRef.current?.focus();
      return;
    }
    // Shift+click selects up to here and leaves the playhead alone.
    if (e.shiftKey) {
      extendTo(i);
      return;
    }
    moveTo(i);
    engine.seek(cellTime(i));
  };

  /** A phone's tap on a beat: type there, and play from there. */
  const tapCell = (i: number) => {
    if (commit()) {
      // Done before the tap ends, or the phone won't bring up its keyboard.
      flushSync(() => {
        setTyping(true);
        setAnchor(null);
        setCursor(i);
      });
      engine.seek(cellTime(i));
    }
    inputRef.current?.focus();
  };

  /** A phone's step from beat to beat. The playhead goes along unless the song is playing, so Play starts from here. */
  const stepTo = (i: number) => {
    if (!commit()) return;
    moveTo(i);
    if (!playing) engine.seek(cellTime(clamp(i)));
  };

  const type = (value: string) => {
    setBuffer(value);
    setError(null);
    setAnchor(null);
  };

  return {
    grid, bars, rows, barOf, byCell, free, playing, playIdx,
    cursor, anchor, rangeLo, rangeHi, buffer, error, lastTyped, typing, setTyping,
    inputRef, rowRefs, cellTime, barStart,
    commit, moveTo, stepTo, togglePush, removeAtCursor, playFromCursor, type, onKeyDown, onCellDown, tapCell,
  };
}

export type ChordGrid = ReturnType<typeof useChordGrid>;
