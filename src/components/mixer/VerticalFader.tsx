import { useEffect, useRef } from 'react';
import * as Slider from '@radix-ui/react-slider';
import { formatDb } from '../../audio/db';
import { CLIP_STRIPES } from './clip';

/** Top of the fader, as linear gain (+3.5 dB). */
export const MAX_GAIN = 1.5;

/** Scale marks, in dB. -∞ is the bottom of the travel. */
const TICKS: { db: number; label: string }[] = [
  { db: 3, label: '+3' },
  { db: 0, label: '0' },
  { db: -3, label: '-3' },
  { db: -6, label: '-6' },
  { db: -10, label: '-10' },
  { db: -Infinity, label: '-∞' },
];

/** Where `db` sits on the fader, 0 (bottom) to 1 (top). The travel is linear in gain. */
const position = (db: number) => (db === -Infinity ? 0 : 10 ** (db / 20) / MAX_GAIN);

/** Unlabelled marks at every whole dB between the labelled ones (+3 to -20). */
const MAJOR = new Set(TICKS.map((t) => t.db));
const SUBTICKS = Array.from({ length: 24 }, (_, i) => 3 - i).filter((db) => !MAJOR.has(db));

interface VerticalFaderProps {
  value: number;
  onChange: (value: number) => void;
  /** Double-click target, usually the stem's default volume. */
  resetValue: number;
  /** Double-click handler, when resetting does more than set `resetValue`. */
  onReset?: () => void;
  color: string;
  label: string;
  /** What it does, for the band page's control labels (`data-help`). */
  help?: string;
  /** Where that label prefers to sit (`data-help-at`). */
  helpAt?: string;
  /** The level where the track starts clipping; past it the fill above it turns to warning stripes. */
  clipAt?: number;
}

/**
 * The fader's dB marks: labelled ones plus a tick at every whole dB between.
 * Inset by half the cap's height (h-4), the way Radix keeps the cap inside
 * the track, so each mark lines up with the cap's center. Used beside each
 * fader and in the mixer's row-label column.
 */
export function FaderScale({ className = 'w-6' }: { className?: string }) {
  return (
    <div aria-hidden className={`relative h-full py-2 ${className}`}>
      <div className="relative h-full">
        {SUBTICKS.map((db) => (
          <span
            key={db}
            className="absolute right-0 block w-0.5 h-px bg-gray-500 translate-y-1/2"
            style={{ bottom: `${position(db) * 100}%` }}
          />
        ))}
        {TICKS.map(({ db, label: text }) => (
          <div
            key={text}
            className="absolute right-0 flex items-center gap-0.5 translate-y-1/2"
            style={{ bottom: `${position(db) * 100}%` }}
          >
            <span className={`text-[8px] tab:text-[10px] leading-none font-mono ${db === 0 ? 'text-gray-300' : 'text-gray-500'}`}>
              {text}
            </span>
            <span className={`block h-px ${db === 0 ? 'w-1.5 bg-gray-300' : 'w-1 bg-gray-500'}`} />
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Logic-style vertical volume fader (desktop) with a dB scale on its left.
 * Same 0 to 1.5 linear gain range as the phone slider.
 */
/**
 * Gain moved per pixel scrolled: a ~100px mouse-wheel notch moves 0.03,
 * and a trackpad's small deltas move it smoothly in proportion.
 */
const GAIN_PER_PX = 0.0003;
/** Pixels per `deltaMode` unit: pixels, lines (Firefox), pages. */
const DELTA_MODE_PX = [1, 33, 800];
/** A finger must land this close to the thumb (px, either way) to move it. */
const TOUCH_GRAB_PX = 32;

export function VerticalFader({ value, onChange, resetValue, onReset, color, label, help, helpAt, clipAt = Infinity }: VerticalFaderProps) {
  const clipping = value > clipAt;
  const root = useRef<HTMLSpanElement>(null);
  const latest = useRef({ value, onChange });
  useEffect(() => { latest.current = { value, onChange }; });

  // Scroll over the fader to move it. Native and non-passive so it doesn't
  // also scroll the page; mostly-sideways scrolls pass through so the strip
  // row can still scroll horizontally.
  useEffect(() => {
    const node = root.current;
    if (!node) return;
    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY) || e.deltaY === 0) return;
      e.preventDefault();
      const { value: v, onChange: set } = latest.current;
      const px = e.deltaY * (DELTA_MODE_PX[e.deltaMode] ?? 1);
      // Rounded to 4 places so floating-point noise doesn't pile up in the saved mix.
      const next = Math.max(0, Math.min(MAX_GAIN, Math.round((v - px * GAIN_PER_PX) * 10000) / 10000));
      if (next !== v) set(next);
    };
    node.addEventListener('wheel', onWheel, { passive: false });
    return () => node.removeEventListener('wheel', onWheel);
  }, []);

  return (
    <div className="flex h-full min-h-[100px] gap-0.5" data-help={help} data-help-at={helpAt}>
      <FaderScale />

      <Slider.Root
        ref={root}
        orientation="vertical"
        min={0}
        max={MAX_GAIN}
        step={0.01}
        value={[value]}
        onValueChange={([v]) => onChange(v)}
        // A finger has to land on the thumb, not anywhere along the track: one
        // meant for the page (reaching past a strip, say) mustn't jump the level.
        // A mouse still clicks anywhere to set it. Radix skips its own handler
        // once this one prevents the default.
        onPointerDown={(e) => {
          if (e.pointerType !== 'touch') return;
          const box = e.currentTarget.getBoundingClientRect();
          const thumbY = box.bottom - (value / MAX_GAIN) * box.height;
          if (Math.abs(e.clientY - thumbY) > TOUCH_GRAB_PX) e.preventDefault();
        }}
        onDoubleClick={() => (onReset ? onReset() : onChange(resetValue))}
        data-fader
        className="relative flex flex-col items-center select-none touch-none w-7 tab:w-11 h-full"
        title="Double-click to reset"
      >
        <Slider.Track className="relative grow w-1.5 tab:w-2 rounded-full bg-gray-900">
          <Slider.Range className="absolute w-full rounded-full" style={{ backgroundColor: color }} />
          {/* Same percentages Radix gives the range, so it covers the range's top. */}
          {clipping && (
            <span
              aria-hidden
              className="absolute w-full rounded-full"
              style={{ bottom: `${(clipAt / MAX_GAIN) * 100}%`, top: `${(1 - value / MAX_GAIN) * 100}%`, background: CLIP_STRIPES }}
            />
          )}
        </Slider.Track>
        {/* The label goes on the thumb, the element with role="slider";
            on Root it would name a wrapper, leaving the slider unnamed. */}
        <Slider.Thumb
          aria-label={label}
          aria-valuetext={`${formatDb(value)} dB${clipping ? ', clipping' : ''}`}
          className="block w-7 h-4 tab:w-11 tab:h-6 rounded-sm bg-gradient-to-b from-gray-200 to-gray-400 shadow-md border border-gray-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
        >
          <span aria-hidden className="block mx-1 mt-[7px] tab:mt-[11px] h-px bg-gray-600" />
        </Slider.Thumb>
      </Slider.Root>
    </div>
  );
}
