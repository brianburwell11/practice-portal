import { useEffect, useRef, useState } from 'react';
import { useAudioEngine } from '../../hooks/useAudioEngine';
import { usePresence } from '../../hooks/usePresence';
import { useTransportStore } from '../../store/transportStore';
import { TouchSlider } from '../ui/TouchSlider';
import { GearIcon, MetronomeIcon } from '../phone/icons';
import { usePlayingBpm } from '../../hooks/useSongBpm';
import { TapTempoPad } from './TapTempo';

const MIN = 0.25;
const MAX = 1.5;

function clampRatio(v: number): number {
  return Math.max(MIN, Math.min(MAX, v));
}

export function TempoControl() {
  const engine = useAudioEngine();
  const tempoRatio = useTransportStore((s) => s.tempoRatio);
  const setTempoRatio = useTransportStore((s) => s.setTempoRatio);
  const [editing, setEditing] = useState(false);
  const [editValue, setEditValue] = useState('');

  const handleChange = (ratio: number) => {
    const clamped = clampRatio(ratio);
    engine.setTempo(clamped);
    setTempoRatio(clamped);
  };

  const commitEdit = () => {
    const parsed = parseInt(editValue, 10);
    if (!isNaN(parsed)) {
      handleChange(parsed / 100);
    }
    setEditing(false);
  };

  return (
    <>
      <span className="flex h-5 md:h-4 tab:h-8 items-center justify-center text-gray-400" aria-hidden="true"><MetronomeIcon className="h-5 w-5 tab:h-6 tab:w-6" /></span>
      <TouchSlider
        min={MIN}
        max={MAX}
        step={0.05}
        value={tempoRatio}
        onChange={handleChange}
        onDoubleClick={() => handleChange(1.0)}
        label="Speed"
        help="Adjust playback speed"
        helpAt="right"
      />
      {editing ? (
        <input
          type="text"
          autoFocus
          value={editValue}
          onChange={(e) => setEditValue(e.target.value)}
          onBlur={commitEdit}
          aria-label="Speed, percent"
          onKeyDown={(e) => {
            if (e.key === 'Enter') commitEdit();
            if (e.key === 'Escape') setEditing(false);
          }}
          className="w-full text-xs text-gray-300 font-mono text-right bg-gray-700 border border-gray-500 rounded px-1 py-0.5 outline-none focus:border-blue-500"
        />
      ) : (
        <button
          onClick={() => {
            setEditValue(String(Math.round(tempoRatio * 100)));
            setEditing(true);
          }}
          className="text-xs tab:text-sm text-gray-300 font-mono text-right hover:text-gray-50 cursor-text"
          aria-label={`Speed ${Math.round(tempoRatio * 100)}%. Type a speed`}
        >
          {Math.round(tempoRatio * 100)}%
        </button>
      )}
    </>
  );
}

/** Whether a key press is someone typing, so a shortcut letter stays a letter. */
function typing(e: KeyboardEvent): boolean {
  const el = e.target instanceof HTMLElement ? e.target : null;
  return !!el && (el.isContentEditable || !!el.closest('input, textarea, select'));
}

/**
 * Settings for the volume and speed: a gear to their right, as tall as both
 * rows, so the block stays square. A click (or T) opens a pad to tap a
 * tempo on, or type one, and the song plays at it. `at` is where that opens:
 * under the controls, or over them when they're docked at the bottom.
 */
export function TapTempoButton({ at = 'below' }: { at?: 'below' | 'above' }) {
  const [open, setOpen] = useState(false);
  const bpm = usePlayingBpm();
  const wrapRef = useRef<HTMLSpanElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);

  // T opens and closes it. The player can show this row twice (one hidden
  // for the screen size): only the one on screen answers.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 't' || e.repeat || e.altKey || e.metaKey || e.ctrlKey || typing(e)) return;
      if (document.querySelector('[aria-modal="true"]') || !buttonRef.current?.offsetParent) return;
      e.preventDefault();
      setOpen((v) => !v);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Opened, focus goes into it, but not onto the pad: Space there would
  // press the pad as well as play or pause. B and the arrows tap.
  useEffect(() => {
    if (open) popRef.current?.focus();
  }, [open]);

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
  }, [open]);

  const { mounted, leaving } = usePresence(open, popRef);

  const place = at === 'above' ? 'bottom-full mb-2 origin-bottom-left' : 'top-full mt-2 origin-top-left';
  const words = bpm === null ? 'Tap a tempo' : `Tap a tempo. Playing at ${bpm} BPM`;
  return (
    // Spans the volume and speed rows.
    <span ref={wrapRef} className="relative row-span-2 flex self-stretch">
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={words}
        title={`${words} (T)`}
        data-help="Tap or type the tempo you want, and the song plays at it"
        data-help-at="right"
        className={`flex w-6 items-center justify-center rounded transition-colors hover:bg-gray-700 hover:text-gray-100 tab:w-8 ${
          open ? 'bg-gray-700 text-gray-100' : 'text-gray-400'
        }`}
      >
        <GearIcon className="h-4 w-4 tab:h-5 tab:w-5" />
      </button>
      {mounted && (
        <div
          ref={popRef}
          role="dialog"
          aria-labelledby="tap-tempo-title"
          tabIndex={-1}
          // Leaving, it sinks back toward the gear, out of reach (and the
          // pad's B and arrow keys with it).
          inert={leaving}
          className={`theme-default absolute left-0 z-[60] w-80 rounded-lg border border-gray-700 bg-gray-900 p-3 font-sans text-sm text-gray-100 shadow-xl focus-quiet ${place} ${leaving ? 'pointer-events-none animate-menu-out' : 'animate-menu-in'}`}
        >
          <TapTempoPad keys compact />
        </div>
      )}
    </span>
  );
}
