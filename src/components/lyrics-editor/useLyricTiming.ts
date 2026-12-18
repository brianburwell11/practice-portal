import { useCallback, useEffect } from 'react';
import { useAudioEngine } from '../../hooks/useAudioEngine';
import { useFlash } from '../../hooks/useFlash';
import { useTransportStore } from '../../store/transportStore';
import { useLyricsEditorStore, nextNonBlankIndex } from '../../store/lyricsEditorStore';
import { isEndMarker, isInstrumentalAnnotation } from '../../audio/lyricSections';
import type { LyricsLine } from '../../audio/lyricsTypes';

export const NUDGE = 0.1;
/** Replay starts this many seconds before the line. */
const REPLAY_LEAD = 1;

export function formatPrecise(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = (seconds % 60).toFixed(2).padStart(5, '0');
  return `${m}:${s}`;
}

/** How many of the lines that can carry a time have one (the end marker aside). */
export function timedCount(lines: LyricsLine[]): { timed: number; total: number } {
  const counted = lines.filter((l, i) => nextNonBlankIndex(lines, i) === i && !isEndMarker(l.text));
  return { timed: counted.filter((l) => l.time !== null).length, total: counted.length };
}

/**
 * Everything Timing mode does, keyboard shortcuts included, whichever way
 * it's laid out: stamp the next line, step back, and tune the selected one.
 * The shortcuts only listen while it's `active`.
 */
export function useLyricTiming(active = true) {
  const engine = useAudioEngine();
  const playing = useTransportStore((s) => s.playing);
  const {
    lines, currentSyncIndex, reviewIndex,
    syncLine, cueEnd, stepBack, nudgeLine, selectLine, undo, redo,
  } = useLyricsEditorStore();
  // Lights up the desktop button whose shortcut was just pressed.
  const { active: pressed, flash } = useFlash();

  // Read the engine clock directly so the stamp matches the keypress or
  // finger-down, not the last UI tick.
  // Past the last line with no end marker yet, the same control adds one.
  const hasEnd = lines.some((l) => isEndMarker(l.text));
  const stampNext = useCallback(() => {
    if (currentSyncIndex < lines.length) syncLine(currentSyncIndex, engine.clock.audibleTime);
    else if (!hasEnd && lines.length > 0) cueEnd(engine.clock.audibleTime);
  }, [currentSyncIndex, lines.length, hasEnd, syncLine, cueEnd, engine]);

  const reviewTime = (reviewIndex !== null ? lines[reviewIndex]?.time : null) ?? null;

  const nudge = useCallback((delta: number) => {
    if (reviewIndex !== null) nudgeLine(reviewIndex, delta);
  }, [reviewIndex, nudgeLine]);

  const replay = useCallback(() => {
    if (reviewTime === null) return;
    engine.seek(Math.max(0, reviewTime - REPLAY_LEAD));
    if (!playing) engine.play();
  }, [reviewTime, engine, playing]);

  /** Point at a line: the next stamp lands on it, and the song goes to its time. */
  const pick = (index: number) => {
    if (nextNonBlankIndex(lines, index) !== index) return;
    selectLine(index);
    const { time } = lines[index];
    if (time !== null) engine.seek(time);
  };

  // Keys. Space (play/pause) is handled by the transport.
  useEffect(() => {
    if (!active) return;
    const handler = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      // A sheet or dialog on top has the keyboard.
      if (document.querySelector('[aria-modal="true"]')) return;
      const mod = e.metaKey || e.ctrlKey;
      if (e.key === 'Tab') {
        e.preventDefault();
        if (e.shiftKey) { stepBack(); flash('back'); } else { stampNext(); flash('cue'); }
      } else if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        e.preventDefault();
        const left = e.key === 'ArrowLeft';
        nudge(left ? -NUDGE : NUDGE);
        flash(left ? 'nudge-' : 'nudge+');
      } else if (!mod && !e.altKey && (e.key === 'r' || e.key === 'R')) {
        e.preventDefault();
        replay();
        flash('replay');
      } else if (mod && (e.key === 'z' || e.key === 'Z')) {
        e.preventDefault();
        if (e.shiftKey) redo(); else undo();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [active, stampNext, stepBack, nudge, replay, undo, redo, flash]);

  const pastLast = currentSyncIndex >= lines.length;
  const canCueEnd = pastLast && !hasEnd && lines.length > 0;
  const done = pastLast && !canCueEnd;
  const next = lines[currentSyncIndex];
  const cueingEnd = canCueEnd || (!!next && isEndMarker(next.text));
  const nextLabel = canCueEnd
    ? 'Optional: clears the lyrics after the last line'
    : !next
      ? undefined
      : isEndMarker(next.text)
        ? 'Clears the lyrics after the last line'
        : next.instrumental || isInstrumentalAnnotation(next.text)
          ? '🎶 Instrumental'
          : next.text.trim();
  const cueLabel = done ? 'All lines synced' : cueingEnd ? 'Cue end of lyrics' : 'Cue next line';

  return {
    lines, currentSyncIndex, reviewIndex, reviewTime,
    stampNext, stepBack, nudge, replay, pick,
    done, cueLabel, nextLabel, pressed,
  };
}
