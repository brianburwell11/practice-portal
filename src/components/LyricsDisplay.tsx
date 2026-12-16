import { useMemo, useRef, useState, useEffect, useLayoutEffect, useCallback } from 'react';
import { focusEdgeLeft } from '../utils/focusEdge';
import { useAudioEngine } from '../hooks/useAudioEngine';
import { useTransportStore } from '../store/transportStore';
import { useLyricsStore } from '../store/lyricsStore';
import { usePanelMinimizeStore } from '../store/panelMinimizeStore';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { usePanelShortcut } from '../hooks/usePanelShortcut';
import { isSectionMarker, isInstrumentalAnnotation, isEndMarker } from '../audio/lyricSections';
import type { LyricsLine } from '../audio/lyricsTypes';

const PRE_SHIFT_MS = 500;

function isInstrumentalLine(line: LyricsLine): boolean {
  return !!line.instrumental || isInstrumentalAnnotation(line.text);
}

/** Pixels to nudge the lyric reading point right of the waveform's left
 *  edge. Keep in sync with the same constant in
 *  `src/components/sheet/ScrollingScore.tsx` so the lyric reading point,
 *  karaoke playhead, and window-mode first bar all line up vertically. */
const FOCUS_LEFT_NUDGE_PX = 24;

interface LyricsDisplayProps {
  overrideLines?: LyricsLine[];
  /** Render just one of the tracks. The lyrics editor shows the desktop
   *  track above itself and the phone track (always on, whatever the
   *  listener's lyrics toggle) inside, under its toolbar. `fill` is the
   *  phone's reading view: the phone track, large, filling its parent. */
  only?: 'desktop' | 'mobile' | 'fill';
}

export function LyricsDisplay({ overrideLines, only }: LyricsDisplayProps) {
  const position = useTransportStore((s) => s.position);
  const storeLines = useLyricsStore((s) => s.lines);
  const mobileToggled = useLyricsStore((s) => s.mobileVisible);
  const mobileVisible = only === 'mobile' || only === 'fill' || (only !== 'desktop' && mobileToggled);
  const desktopMinimized = usePanelMinimizeStore((s) =>
    s.items.some((x) => x.kind === 'panel' && x.id === 'lyrics'),
  );

  // Use override lines (from editor) or store lines, excluding blank lines
  // and section markers, any `#HEADING` or `[heading]` line. These are
  // notes for the editor, never shown in the song view. `[Instrumental]` is the exception: it survives
  // the filter and renders as the music-note icon, same as an
  // `instrumental: true` line.
  const lines = useMemo(() => {
    const raw = overrideLines ?? storeLines;
    return raw.filter((l) => {
      if (l.instrumental) return true;
      if (l.text === '') return false;
      if (isInstrumentalAnnotation(l.text)) return true;
      if (isSectionMarker(l.text)) return false;
      return true;
    });
  }, [overrideLines, storeLines]);

  // `l` shows or hides the lyrics on desktop. Only the instance that draws
  // the desktop lyrics listens (the lyrics editor mounts a phone-only copy).
  const isDesktop = useMediaQuery('(min-width: 768px)');
  usePanelShortcut('l', 'lyrics', isDesktop && only !== 'mobile' && only !== 'fill' && lines.length > 0);

  // Compute which lyric should be bolded based on playback position
  const computeTarget = useCallback(() => {
    if (lines.length === 0) return -1;
    let idx = -1;
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].time !== null && lines[i].time! <= position) idx = i;
    }
    // Pre-shift: if we're within 500ms of the next synced line, shift early
    const next = lines.find((l, j) => j > idx && l.time !== null);
    if (next && position >= next.time! - PRE_SHIFT_MS / 1000) {
      idx = lines.indexOf(next);
    }
    return idx;
  }, [lines, position]);

  const [targetIndex, setTargetIndex] = useState(-1);

  // Update target index (always tracks playback, even during manual scroll)
  useEffect(() => {
    const next = computeTarget();
    if (next !== targetIndex) setTargetIndex(next);
  }, [computeTarget, targetIndex]);

  if (lines.length === 0) return null;

  return (
    <>
      {!desktopMinimized && only !== 'mobile' && only !== 'fill' && (
        <HorizontalTrack lines={lines} targetIndex={targetIndex} className="hidden md:block" />
      )}
      <VerticalTrack
        lines={lines}
        targetIndex={targetIndex}
        visible={mobileVisible}
        compact={only === 'mobile'}
        fill={only === 'fill'}
        className={mobileVisible ? 'md:hidden' : 'hidden'}
      />
    </>
  );
}

interface TrackProps {
  lines: LyricsLine[];
  targetIndex: number;
  className?: string;
}

/* ---------- Horizontal (desktop) ---------- */

function HorizontalTrack({ lines, targetIndex, className }: TrackProps) {
  const engine = useAudioEngine();
  const playing = useTransportStore((s) => s.playing);

  const containerRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const [translateX, setTranslateX] = useState(0);
  const manualOffsetRef = useRef(0);
  const scrollLockedRef = useRef(false);
  const resumeAtIndexRef = useRef(-1);
  const [resizeTick, setResizeTick] = useState(0);

  // Re-measure the reading point when the waveform / container resizes
  // (browser resize, orientation change, layout shift). Cheap: just bumps
  // a tick that invalidates the `getAutoTranslateX` callback.
  useEffect(() => {
    const bump = () => setResizeTick((n) => n + 1);
    const ro = new ResizeObserver(bump);
    if (containerRef.current) ro.observe(containerRef.current);
    const waveformEl = document.querySelector('[data-waveform-timeline]');
    if (waveformEl) ro.observe(waveformEl);
    return () => ro.disconnect();
  }, []);

  /**
   * Reading point in the container's local px: matches the waveform's left
   * edge so the current lyric sits directly above where the waveform and
   * the sheet-music playhead also focus. Falls back to 22% of the
   * container width if the waveform isn't in the DOM yet.
   */
  const computeReadingX = useCallback((): number => {
    const container = containerRef.current;
    if (!container) return 0;
    const edge = focusEdgeLeft();
    if (edge === null) return container.offsetWidth * 0.22 + FOCUS_LEFT_NUDGE_PX;
    const containerRect = container.getBoundingClientRect();
    return Math.max(0, edge - containerRect.left) + FOCUS_LEFT_NUDGE_PX;
  }, []);

  // Compute autoscroll translateX for a given index
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const getAutoTranslateX = useCallback((idx: number) => {
    const elIdx = idx >= 0 ? idx : 0;
    const el = itemRefs.current[elIdx];
    if (!el) return 0;
    return computeReadingX() - el.offsetLeft;
  }, [computeReadingX, resizeTick]);

  // Check if scroll lock should be released
  useEffect(() => {
    if (!scrollLockedRef.current || resumeAtIndexRef.current < 0) return;
    if (targetIndex >= resumeAtIndexRef.current) {
      scrollLockedRef.current = false;
      resumeAtIndexRef.current = -1;
      manualOffsetRef.current = 0;
    }
  }, [targetIndex]);

  // On pause, clear scroll lock and snap to current lyric
  useEffect(() => {
    if (!playing) {
      scrollLockedRef.current = false;
      resumeAtIndexRef.current = -1;
      manualOffsetRef.current = 0;
      setTranslateX(getAutoTranslateX(targetIndex));
    }
  }, [playing, targetIndex, getAutoTranslateX]);

  // Compute translateX — autoscroll unless manually scrolled
  useEffect(() => {
    if (scrollLockedRef.current) return;
    const tx = getAutoTranslateX(targetIndex);
    setTranslateX(tx);
  }, [targetIndex, lines, getAutoTranslateX]);

  // Find which lyric is closest to the reading point at current translateX
  const findIndexAtReadingPoint = useCallback((tx: number) => {
    const container = containerRef.current;
    if (!container) return -1;
    const readingX = computeReadingX();
    let closest = 0;
    let closestDist = Infinity;
    for (let i = 0; i < lines.length; i++) {
      const el = itemRefs.current[i];
      if (!el) continue;
      const elLeft = el.offsetLeft + tx;
      const dist = Math.abs(elLeft - readingX);
      if (dist < closestDist) {
        closestDist = dist;
        closest = i;
      }
    }
    return closest;
  }, [lines]);

  // Shift+scroll handler
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const handleWheel = (e: WheelEvent) => {
      if (!e.shiftKey) return;
      e.preventDefault();

      // Enter scroll lock mode
      if (!scrollLockedRef.current) {
        scrollLockedRef.current = true;
        manualOffsetRef.current = 0;
      }

      // Apply scroll delta
      const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      manualOffsetRef.current -= delta;

      const autoTx = getAutoTranslateX(targetIndex);
      const newTx = autoTx + manualOffsetRef.current;
      setTranslateX(newTx);

      // Find which lyric is at the reading point and set as resume target
      resumeAtIndexRef.current = findIndexAtReadingPoint(newTx);
    };

    container.addEventListener('wheel', handleWheel, { passive: false });
    return () => container.removeEventListener('wheel', handleWheel);
  }, [targetIndex, getAutoTranslateX, findIndexAtReadingPoint]);

  return (
    <div className={`relative ${className ?? ''}`}>
      <div
        ref={containerRef}
        className="relative overflow-hidden py-2 h-10 tab:h-14 tab:[--fade-from:calc(15vw-88px)] tab:[--fade-to:calc(15vw-32px)]"
        style={{
          maskImage: 'linear-gradient(to right, transparent var(--fade-from, 112px), black var(--fade-to, 160px), black calc(100% - 160px), transparent calc(100% - 112px))',
          WebkitMaskImage: 'linear-gradient(to right, transparent var(--fade-from, 112px), black var(--fade-to, 160px), black calc(100% - 160px), transparent calc(100% - 112px))',
        }}
      >
        {/* Scrolling lyrics */}
        <div
          ref={trackRef}
          className="flex items-center gap-4 tab:gap-6 whitespace-nowrap h-full"
          style={{
            transform: `translateX(${translateX}px)`,
            transition: scrollLockedRef.current ? 'none' : 'transform 500ms ease',
          }}
        >
          {lines.map((line, i) => {
            const isCurrent = i === targetIndex;
            const isPast = i < targetIndex;
            const instrumental = isInstrumentalLine(line);

            return (
              <span
                key={i}
                ref={(el) => { itemRefs.current[i] = el; }}
                onClick={() => { if (line.time !== null) engine.seek(line.time); }}
                className={`text-sm tab:text-xl transition-all duration-300 shrink-0 cursor-pointer hover:text-gray-100 ${isEndMarker(line.text) ? 'inline-block w-24' : ''} ${
                  instrumental
                    ? isCurrent
                      ? 'mx-3 text-gray-100 font-medium'
                      : isPast
                        ? 'mx-3 text-gray-600'
                        : 'mx-3 text-gray-500'
                    : isCurrent
                      ? 'text-gray-100 font-medium'
                      : isPast
                        ? 'text-gray-600'
                        : 'text-gray-500'
                }`}
              >
                {instrumental ? <InstrumentalIcon /> : isEndMarker(line.text) ? null : line.text}
              </span>
            );
          })}
        </div>
      </div>
      <button
        onClick={() => usePanelMinimizeStore.getState().minimizePanel('lyrics')}
        className="absolute top-1 right-1 z-10 flex items-center justify-center rounded p-1 text-gray-500 hover:bg-gray-800 hover:text-gray-200"
        title="Minimize lyrics"
        aria-label="Minimize lyrics"
        data-help="Show/hide lyrics {L}"
        data-help-at="left"
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
          <line x1="5" y1="19" x2="19" y2="19" />
        </svg>
      </button>
    </div>
  );
}

/* ---------- Vertical (mobile) ---------- */

const MOBILE_LINE_HEIGHT = 40;
const MOBILE_VISIBLE_LINES = 6;
const MOBILE_CONTAINER_HEIGHT = MOBILE_LINE_HEIGHT * MOBILE_VISIBLE_LINES;
/** The editor's preview: previous, current and next line only, so the
 *  timing controls stay on screen. */
const MOBILE_COMPACT_HEIGHT = MOBILE_LINE_HEIGHT * 3;

/** Filling the screen: just the edges fade. */
const FILL_FADE = 'linear-gradient(to bottom, transparent 0%, black 12%, black 88%, transparent 100%)';

function VerticalTrack({ lines, targetIndex, visible = true, compact = false, fill = false, className }: TrackProps & { visible?: boolean; compact?: boolean; fill?: boolean }) {
  const engine = useAudioEngine();
  const playing = useTransportStore((s) => s.playing);

  const containerRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<(HTMLDivElement | null)[]>([]);
  const [translateY, setTranslateY] = useState(0);
  const [animate, setAnimate] = useState(true);
  const prevVisibleRef = useRef(visible);

  // Manual scroll state — mirrors desktop shift+scroll
  const scrollLockedRef = useRef(false);
  const resumeAtIndexRef = useRef(-1);
  const pointerDownYRef = useRef<number | null>(null);
  const dragStartTyRef = useRef(0);
  const draggingRef = useRef(false);
  const suppressClickRef = useRef(false);

  // Where the current lyric sits: the second line, or filling the screen, a
  // third of the way down, so there's more to read ahead than behind.
  const [height, setHeight] = useState(0);
  useEffect(() => {
    const el = containerRef.current;
    if (!el || !fill) return;
    const ro = new ResizeObserver(() => setHeight(el.clientHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, [fill]);
  const readingY = fill ? Math.max(MOBILE_LINE_HEIGHT, height * 0.3) : MOBILE_LINE_HEIGHT;

  // Compute autoscroll translateY for a given index — current lyric's top edge sits at reading point
  const getAutoTranslateY = useCallback((idx: number) => {
    const container = containerRef.current;
    const elIdx = idx >= 0 ? idx : 0;
    const el = itemRefs.current[elIdx];
    if (!container || !el) return 0;
    return readingY - el.offsetTop;
  }, [readingY]);

  // Find which lyric is closest to the reading point at a given translateY
  const findIndexAtReadingPoint = useCallback((ty: number) => {
    let closest = 0;
    let closestDist = Infinity;
    for (let i = 0; i < lines.length; i++) {
      const el = itemRefs.current[i];
      if (!el) continue;
      const elTop = el.offsetTop + ty;
      const dist = Math.abs(elTop - readingY);
      if (dist < closestDist) {
        closestDist = dist;
        closest = i;
      }
    }
    return closest;
  }, [lines, readingY]);

  // Autoscroll on target change (only when visible and not scroll-locked)
  useEffect(() => {
    if (!visible) return;
    if (scrollLockedRef.current) return;
    setTranslateY(getAutoTranslateY(targetIndex));
  }, [targetIndex, lines, getAutoTranslateY, visible]);

  // Release scroll lock when playback catches up to the scrolled-to index
  useEffect(() => {
    if (!scrollLockedRef.current || resumeAtIndexRef.current < 0) return;
    if (targetIndex >= resumeAtIndexRef.current) {
      scrollLockedRef.current = false;
      resumeAtIndexRef.current = -1;
    }
  }, [targetIndex]);

  // On pause, clear scroll lock and snap to current lyric
  useEffect(() => {
    if (!visible) return;
    if (!playing) {
      scrollLockedRef.current = false;
      resumeAtIndexRef.current = -1;
      setTranslateY(getAutoTranslateY(targetIndex));
    }
  }, [playing, targetIndex, getAutoTranslateY, visible]);

  // On reveal (hidden → visible), snap to current position without animating
  useLayoutEffect(() => {
    if (visible && !prevVisibleRef.current) {
      setAnimate(false);
      setTranslateY(getAutoTranslateY(targetIndex));
    }
    prevVisibleRef.current = visible;
  }, [visible, targetIndex, getAutoTranslateY]);

  // Re-enable animation on the next frame after a reveal snap
  useEffect(() => {
    if (!animate) {
      const raf = requestAnimationFrame(() => setAnimate(true));
      return () => cancelAnimationFrame(raf);
    }
  }, [animate]);

  // Touch drag handlers — enter scroll lock, let playback catch up to resume autoscroll
  const DRAG_THRESHOLD = 3;
  const handlePointerDown = useCallback((e: React.PointerEvent) => {
    pointerDownYRef.current = e.clientY;
    dragStartTyRef.current = translateY;
    draggingRef.current = false;
  }, [translateY]);
  const handlePointerMove = useCallback((e: React.PointerEvent) => {
    if (pointerDownYRef.current === null) return;
    const delta = e.clientY - pointerDownYRef.current;
    if (!draggingRef.current && Math.abs(delta) < DRAG_THRESHOLD) return;
    if (!draggingRef.current) {
      draggingRef.current = true;
      scrollLockedRef.current = true;
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    }
    const newTy = dragStartTyRef.current + delta;
    setTranslateY(newTy);
    resumeAtIndexRef.current = findIndexAtReadingPoint(newTy);
  }, [findIndexAtReadingPoint]);
  const handlePointerUp = useCallback((e: React.PointerEvent) => {
    if (draggingRef.current) {
      suppressClickRef.current = true;
      // clear the suppression on the next tick so a fresh click goes through
      setTimeout(() => { suppressClickRef.current = false; }, 0);
      try { (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId); } catch { /* ignore */ }
    }
    pointerDownYRef.current = null;
    draggingRef.current = false;
  }, []);

  return (
    <div
      ref={containerRef}
      className={`relative overflow-hidden ${className ?? ''}`}
      style={{
        height: fill ? '100%' : compact ? MOBILE_COMPACT_HEIGHT : MOBILE_CONTAINER_HEIGHT,
        maskImage: fill ? FILL_FADE : compact
          ? 'linear-gradient(to bottom, transparent 0%, black 25%, black 75%, transparent 100%)'
          : 'linear-gradient(to bottom, transparent 0%, black 16.67%, black 83.33%, transparent 100%)',
        WebkitMaskImage: fill ? FILL_FADE : compact
          ? 'linear-gradient(to bottom, transparent 0%, black 25%, black 75%, transparent 100%)'
          : 'linear-gradient(to bottom, transparent 0%, black 16.67%, black 83.33%, transparent 100%)',
        touchAction: 'none',
      }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
    >
      <div
        className="flex flex-col items-center"
        style={{
          transform: `translateY(${translateY}px)`,
          transition: scrollLockedRef.current || !animate ? 'none' : 'transform 500ms ease',
        }}
      >
        {lines.map((line, i) => {
          const isCurrent = i === targetIndex;
          const isPast = i < targetIndex;

          return (
            <div
              key={i}
              ref={(el) => { itemRefs.current[i] = el; }}
              onClick={() => {
                if (suppressClickRef.current) return;
                if (line.time !== null) engine.seek(line.time);
              }}
              className={`w-full flex items-center justify-center text-center transition-all duration-300 cursor-pointer px-4 ${fill ? 'py-2 text-xl leading-snug text-balance' : 'text-base'} ${
                isCurrent
                  ? 'text-gray-100 font-medium'
                  : isPast
                    ? 'text-gray-600'
                    : 'text-gray-500'
              }`}
              style={fill ? { minHeight: MOBILE_LINE_HEIGHT } : { height: MOBILE_LINE_HEIGHT }}
            >
              {isInstrumentalLine(line) ? <InstrumentalIcon /> : isEndMarker(line.text) ? null : line.text}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ---------- Shared instrumental icon ---------- */

function InstrumentalIcon() {
  return (
    <svg className="inline-block w-7 h-7" viewBox="-5.5 0 32 32" fill="currentColor">
      <path d="M5.688 9.656v10.906c-0.469-0.125-0.969-0.219-1.406-0.219-1 0-2.031 0.344-2.875 0.906s-1.406 1.469-1.406 2.531c0 1.125 0.563 1.969 1.406 2.531s1.875 0.875 2.875 0.875c0.938 0 2-0.313 2.844-0.875s1.375-1.406 1.375-2.531v-11.438l9.531-2.719v7.531c-0.438-0.125-0.969-0.188-1.438-0.188-0.969 0-2.031 0.281-2.875 0.844s-1.375 1.469-1.375 2.531c0 1.125 0.531 2 1.375 2.531 0.844 0.563 1.906 0.906 2.875 0.906 0.938 0 2.031-0.344 2.875-0.906 0.875-0.531 1.406-1.406 1.406-2.531v-14.406c0-0.688-0.469-1.156-1.156-1.156-0.063 0-0.438 0.125-1.031 0.281-1.25 0.344-3.125 0.875-5.25 1.5-1.094 0.281-2.063 0.594-3.031 0.844-0.938 0.281-1.75 0.563-2.469 0.75-0.75 0.219-1.219 0.344-1.406 0.406-0.5 0.156-0.844 0.594-0.844 1.094z" />
    </svg>
  );
}
