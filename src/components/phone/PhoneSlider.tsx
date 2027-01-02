import { useRef, useState } from 'react';
import { CLIP_STRIPES } from '../mixer/clip';

interface Props {
  min: number;
  max: number;
  /** Values land on multiples of this. */
  step?: number;
  value: number;
  onChange: (value: number) => void;
  /** Double-tap, or Home on a keyboard, goes back to this. */
  resetTo: number;
  label: string;
  /** The value in words, for screen readers. */
  valueText: string;
  /** Where the fill starts: the left end, or (pan) this value. */
  origin?: number;
  /** Drawn gray: the track is muted. */
  quiet?: boolean;
  /** The pan slider: a center tick, and a bubble and halo while dragging. */
  centered?: boolean;
  onDragging?: (dragging: boolean) => void;
  /** Volume sliders: the level where the track starts clipping. Past it, the fill beyond it turns to warning stripes. */
  clipAt?: number;
  className?: string;
}

/** Moving this far sideways starts a drag. Up or down first scrolls the list. */
const DRAG_PX = 4;
const DOUBLE_TAP_MS = 320;
/** A touch this soon after the list last moved is there to stop it, not to set a slider. */
const SCROLL_STOP_MS = 120;
let lastScroll = -Infinity;
window.addEventListener('scroll', (e) => { lastScroll = e.timeStamp; }, { capture: true, passive: true });

/**
 * A slider for a scrolling list. A drag moves the value by how far the finger
 * goes, not to where it landed, so brushing a slider while scrolling past
 * changes nothing. A tap goes to that spot, and a double-tap resets it.
 */
export function PhoneSlider({
  min, max, step = 0.01, value, onChange, resetTo, label, valueText, origin = min, quiet = false, centered = false, onDragging, clipAt = Infinity, className = '',
}: Props) {
  const trackRef = useRef<HTMLDivElement>(null);
  const press = useRef<{ x: number; value: number; moving: boolean } | null>(null);
  const lastTap = useRef(0);
  const [dragging, setDragging] = useState(false);

  const clamp = (v: number) => Math.min(max, Math.max(min, Math.round(Math.round(v / step) * step * 100) / 100));
  const pct = (v: number) => ((v - min) / (max - min)) * 100;
  const drag = (on: boolean) => { setDragging(on); onDragging?.(on); };

  const end = (e: React.PointerEvent, cancelled = false) => {
    const p = press.current;
    press.current = null;
    if (!p) return;
    if (p.moving) {
      drag(false);
      return;
    }
    if (cancelled || !trackRef.current) return;
    const now = e.timeStamp;
    if (now - lastTap.current < DOUBLE_TAP_MS) {
      lastTap.current = 0;
      onChange(resetTo);
      return;
    }
    lastTap.current = now;
    const r = trackRef.current.getBoundingClientRect();
    onChange(clamp(min + ((e.clientX - r.left) / r.width) * (max - min)));
  };

  const at = pct(value);
  const from = pct(origin);
  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={Math.round(min * 100)}
      aria-valuemax={Math.round(max * 100)}
      aria-valuenow={Math.round(value * 100)}
      aria-valuetext={valueText}
      onPointerDown={(e) => {
        if (e.button !== 0 || e.timeStamp - lastScroll < SCROLL_STOP_MS) return;
        press.current = { x: e.clientX, value, moving: false };
      }}
      onPointerMove={(e) => {
        const p = press.current;
        if (!p || !trackRef.current) return;
        const dx = e.clientX - p.x;
        if (!p.moving) {
          if (Math.abs(dx) < DRAG_PX) return;
          p.moving = true;
          p.x = e.clientX;
          e.currentTarget.setPointerCapture(e.pointerId);
          drag(true);
          return;
        }
        onChange(clamp(p.value + (dx / trackRef.current.offsetWidth) * (max - min)));
      }}
      onPointerUp={(e) => end(e)}
      onPointerCancel={(e) => end(e, true)}
      onKeyDown={(e) => {
        const by = { ArrowLeft: -step, ArrowDown: -step, ArrowRight: step, ArrowUp: step, PageDown: -0.1, PageUp: 0.1 }[e.key];
        if (by) onChange(clamp(value + by));
        else if (e.key === 'Home') onChange(resetTo);
        else return;
        e.preventDefault();
        e.stopPropagation();
      }}
      className={`relative flex min-w-0 flex-1 touch-pan-y select-none items-center rounded-lg outline-offset-2 focus-visible:outline-2 focus-visible:outline-blue-500 h-9 ${className}`}
    >
      {/* Inset by half the thumb, so it stays inside at both ends. */}
      <div ref={trackRef} className="relative mx-3 h-1.5 w-full rounded-full bg-gray-600">
        {centered && <span className="absolute -top-[9px] left-1/2 -ml-px h-6 w-0.5 rounded-full bg-gray-500" />}
        <span
          className={`absolute inset-y-0 rounded-full ${quiet ? 'bg-gray-500' : 'bg-blue-500'}`}
          style={{ left: `${Math.min(at, from)}%`, width: `${Math.abs(at - from)}%` }}
        />
        {value > clipAt && !quiet && (
          <span
            aria-hidden
            className="absolute inset-y-0 rounded-full"
            style={{ left: `${pct(clipAt)}%`, width: `${at - pct(clipAt)}%`, background: CLIP_STRIPES }}
          />
        )}
        <span className="absolute top-1/2 h-0 w-0" style={{ left: `${at}%` }}>
          {centered && dragging && (
            <>
              <span className="absolute -left-5 -top-5 h-10 w-10 rounded-full bg-blue-500/20" />
              <span className="absolute -left-6 -top-[50px] flex h-[26px] w-12 items-center justify-center rounded-full bg-gray-50 text-[13px] font-bold tabular-nums text-gray-900">
                {valueText}
              </span>
            </>
          )}
          <span className="absolute -left-3 -top-3 h-6 w-6 rounded-full bg-white shadow-[0_1px_3px_rgb(0_0_0/0.4)]" />
        </span>
      </div>
    </div>
  );
}
