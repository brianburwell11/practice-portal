import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { parseMusicXML, unfold, type MusicXMLStructure, type UnfoldedStep } from '../../../audio/unfoldRepeats';
import { useAudioEngine } from '../../../hooks/useAudioEngine';
import { useSheetMusicStore } from '../../../store/sheetMusicStore';
import { useTransportStore } from '../../../store/transportStore';
import { beatAtX, beatLoop, beatPointAt, beatStart, firstPlayedIndex, PAST_END, playedNear, writtenOf, type BeatPoint } from '../scorePosition';
import { useScorePosition } from '../useScorePosition';
import { useLoopSpans } from '../useLoopSpans';
import { LOOP_SHADE, spanEdges } from '../loopSpans';
import { scoreCanvasDpr } from '../canvasScale';
import type { PartInfo } from '../EngravedStripRenderer';
import { fetchSongScore, preloadScoreEngine, ScoreEngine, scorePartIds, type MeasureRect, type SongScoreFiles } from './museEncoreEngine';
import { useEngineTransposition } from '../useEngineTransposition';
import { applyScoreJumps } from '../scoreJumps';
import { useSongStore } from '../../../store/songStore';

const CSS_DPI = 96;
/** Canvas tiles are at most this tall (CSS px), so a long page never needs one huge bitmap. */
const TILE_PX = 1024;
const PAGE_GAP_PX = 16;
const GUTTER_PX = 12;
/** Fitted pages never grow past this (px per inch), so a big screen doesn't show giant notes. */
const MAX_FIT_SCALE = 1.6 * CSS_DPI;
/** Below this width, 'auto' reflows the music to the screen instead of showing pages. */
const REFLOW_BELOW_PX = 700;
/** On a screen shorter than this (a phone in landscape), 'auto' reflows too:
 *  a whole page there is tiny, and its tiles are huge. */
const SHORT_SCREEN_PX = 500;
/** Follow resumes this long after the last scroll, swipe or wheel. */
const FOLLOW_RESUME_MS = 3000;
/** A press that moves less than this is a tap (seek), not a drag. */
const TAP_SLOP_PX = 6;
/** Past this far through a measure, follow makes sure the next measure played is in view too. */
const LOOKAHEAD_FRACTION = 0.6;
/** How long a follow jump to the next system takes (ms): quick, but not a blink. */
const GLIDE_MS = 150;

export type PageLayoutMode = 'auto' | 'page' | 'fit-width';

interface Props {
  files: SongScoreFiles;
  /** MusicXML ids of the parts not to show (the strip's selection). */
  hiddenPartIds?: ReadonlySet<string>;
  /** The score's parts, once it has loaded. */
  onParts?: (parts: PartInfo[]) => void;
  repeatAfterDcDs?: boolean;
  /** Half steps to transpose the sheet music by (the audio doesn't change). */
  transpose?: number;
  /** 'page': MuseScore's own pages. 'fit-width': re-wrapped to the screen. 'auto': pages unless narrow. */
  layoutMode?: PageLayoutMode;
}

interface PageBox {
  top: number;
  left: number;
  width: number;
  height: number;
}

/** A measure's box in content px, plus where its first beat is. */
interface MeasureBox {
  left: number;
  top: number;
  width: number;
  height: number;
  beat: number;
}

interface Geometry {
  mode: 'page' | 'fit-width';
  /** CSS px per inch. */
  scale: number;
  pages: PageBox[];
  width: number;
  height: number;
  /** Written measures, in content px. */
  measures: (MeasureBox | null)[];
}

/** Where to put the reading position back after a re-layout. */
interface Anchor {
  written: number;
  /** The measure's top, in px from the top of the view. */
  viewY: number;
}

/**
 * The score as pages, drawn by MuseScore's own engine (muse-encore): exactly
 * MuseScore's pages, or re-wrapped to the screen width on narrow screens.
 * It follows playback with a measure highlight and a cursor, and lets you tap
 * a measure to jump there, scroll ahead (follow pauses, then resumes), and
 * pinch or ctrl/⌘+wheel to zoom.
 *
 * The cursor comes from the same `useScorePosition` as the scrolling strip,
 * so the two always agree.
 */
export function PageScoreView({ files, hiddenPartIds, onParts, repeatAfterDcDs = false, transpose = 0, layoutMode = 'auto' }: Props) {
  const audio = useAudioEngine();
  const playing = useTransportStore((s) => s.playing);
  const zoom = useSheetMusicStore((s) => s.pageZoom);
  const setZoom = useSheetMusicStore((s) => s.setPageZoom);
  const invert = useSheetMusicStore((s) => s.pageInvert);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const pagesLayerRef = useRef<HTMLDivElement | null>(null);
  const zoomLayerRef = useRef<HTMLDivElement | null>(null);
  const structureRef = useRef<MusicXMLStructure | null>(null);
  /** The score's MusicXML part ids, in instrument order. */
  const partIdsRef = useRef<string[]>([]);
  const onPartsRef = useRef(onParts);
  useEffect(() => { onPartsRef.current = onParts; }, [onParts]);
  /** Bumped when hidden parts or a transposition change the layout. */
  const [scoreLayout, setScoreLayout] = useState(0);
  const transposeRef = useRef(transpose);
  useEffect(() => { transposeRef.current = transpose; }, [transpose]);

  const [engine, setEngine] = useState<ScoreEngine | null>(null);
  /** The score's own playing order, repeats unfolded (empty without repeats). */
  const [scoreOrder, setUnfolded] = useState<UnfoldedStep[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState<string | null>(null);
  const [width, setWidth] = useState(0);
  const [geometry, setGeometry] = useState<Geometry | null>(null);
  const [followPaused, setFollowPaused] = useState(false);
  const lastUserScrollRef = useRef(0);
  /** The follow jump in progress, if any. */
  const glideRef = useRef<Glide | null>(null);
  useEffect(() => {
    const glide = glideRef;
    return () => cancelGlide(glide);
  }, []);
  const anchorRef = useRef<Anchor | null>(null);

  const writtenCount = geometry?.measures.length ?? 0;
  // The order the recording goes through the score: the beat map's links applied.
  const tapMap = useSongStore((s) => s.selectedSong?.tapMap);
  const unfolded = useMemo(() => applyScoreJumps(scoreOrder, writtenCount, tapMap), [scoreOrder, writtenCount, tapMap]);
  const { beatTimes, scorePosition } = useScorePosition(unfolded, writtenCount);
  const spans = useLoopSpans(unfolded, writtenCount);

  // Track the view's width (debounced: a reflow re-lays out the score).
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    let timer = 0;
    let first = true;
    const ro = new ResizeObserver(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setWidth(el.clientWidth), first ? 0 : 150);
      first = false;
    });
    ro.observe(el);
    return () => { ro.disconnect(); window.clearTimeout(timer); };
  }, []);

  // Load the score.
  const filesKey = `${files.mxlUrl}|${files.msczUrl ?? ''}|${files.modified ?? ''}`;
  useEffect(() => {
    let cancelled = false;
    setStatus('loading');
    setError(null);
    setEngine(null);
    setGeometry(null);
    (async () => {
      try {
        // The score and the engine (code and fonts) download together.
        const [{ xml, source }] = await Promise.all([fetchSongScore(files), preloadScoreEngine()]);
        if (cancelled) return;
        try {
          structureRef.current = parseMusicXML(xml);
          setUnfolded(unfold(structureRef.current, { repeatAfterDcDs }));
        } catch (e) {
          console.warn('Repeat unfold failed; following the written order', e);
          structureRef.current = null;
          setUnfolded([]);
        }
        // Already transposed (in the strip): drawn that way from the start.
        const e = await ScoreEngine.open(source, { mode: 'page' }, transposeRef.current);
        if (cancelled) return;
        const ids = scorePartIds(xml);
        partIdsRef.current = ids;
        onPartsRef.current?.(e.parts().map((p, i) => ({
          id: ids.length === e.parts().length && ids[i] ? ids[i] : `P${i + 1}`,
          name: p.name,
          index: i,
          hiddenInSource: p.hiddenInSource,
        })));
        setEngine(e);
        setStatus('ready');
      } catch (err) {
        if (cancelled) return;
        console.error('Page view failed to load', err);
        setError(err instanceof Error ? err.message : String(err));
        setStatus('error');
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filesKey]);

  // Show only the parts not hidden (at least one always stays).
  const hiddenKey = hiddenPartIds ? Array.from(hiddenPartIds).sort().join('|') : '';
  useEffect(() => {
    if (!engine) return;
    const count = engine.parts().length;
    const ids = partIdsRef.current;
    const hidden = new Set<number>();
    for (let i = 0; i < count; i++) {
      const id = ids.length === count ? ids[i] : `P${i + 1}`;
      if (hiddenPartIds?.has(id)) hidden.add(i);
    }
    if (hidden.size >= count) hidden.clear();
    if (engine.setHiddenParts(hidden)) setScoreLayout((n) => n + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, hiddenKey]);

  // Transpose (reads the score again, so it's laid out and drawn again).
  useEngineTransposition(engine, transpose, () => setScoreLayout((n) => n + 1));

  // Re-run the unfold when the per-song repeat setting flips.
  useEffect(() => {
    if (!structureRef.current) return;
    try {
      setUnfolded(unfold(structureRef.current, { repeatAfterDcDs }));
    } catch (e) {
      console.warn('Repeat unfold re-run failed', e);
    }
  }, [repeatAfterDcDs]);

  // Lay out for the width, zoom and mode, and measure everything.
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!engine || width <= 0 || !viewport) return;
    const reflow = width < REFLOW_BELOW_PX || window.innerHeight < SHORT_SCREEN_PX;
    const mode = layoutMode === 'auto' ? (reflow ? 'fit-width' : 'page') : layoutMode;
    const usable = Math.max(100, width - 2 * GUTTER_PX);

    let scale: number;
    if (mode === 'fit-width') {
      scale = CSS_DPI * zoom;
      engine.relayout({ mode: 'fit-width', widthInches: usable / scale });
    } else {
      engine.relayout({ mode: 'page' });
      scale = Math.min(usable / engine.pageSize(0).width, MAX_FIT_SCALE) * zoom;
    }

    const pages: PageBox[] = [];
    let y = GUTTER_PX;
    let contentWidth = width;
    for (let p = 0; p < engine.pageCount(); p++) {
      const size = engine.pageSize(p);
      const w = Math.ceil(size.width * scale);
      const h = Math.ceil(size.height * scale);
      pages.push({ top: y, left: Math.max(GUTTER_PX, Math.round((width - w) / 2)), width: w, height: h });
      contentWidth = Math.max(contentWidth, w + 2 * GUTTER_PX);
      y += h + PAGE_GAP_PX;
    }

    const beats = engine.measureBeatStarts();
    const measures = engine.measureRects().map((r: MeasureRect | null, i): MeasureBox | null => {
      const page = r ? pages[r.page] : undefined;
      if (!r || !page) return null;
      const left = page.left + r.x * scale;
      const right = left + r.width * scale;
      const beatIn = beats[i];
      const beat = beatIn == null ? left : Math.min(right - 2, Math.max(left, page.left + beatIn * scale));
      return { left, top: page.top + r.y * scale, width: right - left, height: r.height * scale, beat };
    });

    setGeometry((old) => {
      // Remember the measure at the top of the view, to put it back after
      // (unless a zoom gesture already chose the one under the fingers).
      if (old && !anchorRef.current) anchorRef.current = anchorAt(old, viewport.scrollTop, viewport.scrollTop);
      return { mode, scale, pages, width: contentWidth, height: y, measures };
    });
  }, [engine, width, zoom, layoutMode, scoreLayout]);

  // After a re-layout, put the measure that was in view back where it was.
  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    const anchor = anchorRef.current;
    anchorRef.current = null;
    if (zoomLayerRef.current) zoomLayerRef.current.style.transform = '';
    if (!viewport || !geometry || !anchor) return;
    const box = geometry.measures[anchor.written];
    if (box) viewport.scrollTop = Math.max(0, box.top - anchor.viewY);
  }, [geometry]);

  // Draw the tiles near the view, one per frame; clear far ones.
  useEffect(() => {
    const viewport = viewportRef.current;
    const layer = pagesLayerRef.current;
    if (!engine || !geometry || !viewport || !layer) return;
    const dpr = scoreCanvasDpr();
    const dpi = geometry.scale * dpr;
    const queue = new Set<HTMLElement>();
    let frame = 0;

    const draw = (el: HTMLElement) => {
      const p = Number(el.dataset.page);
      const t = Number(el.dataset.tile);
      const page = geometry.pages[p];
      if (!page) return;
      const h = Math.min(TILE_PX, page.height - t * TILE_PX);
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(page.width * dpr);
      canvas.height = Math.ceil(h * dpr);
      canvas.style.cssText = `display:block;width:${page.width}px;height:${h}px`;
      const ctx = canvas.getContext('2d');
      if (ctx) engine.draw(ctx, p, dpi, { x: 0, y: Math.round(t * TILE_PX * dpr), width: canvas.width, height: canvas.height });
      el.replaceChildren(canvas);
      el.dataset.drawn = '1';
    };
    const pump = () => {
      frame = 0;
      const next = queue.values().next();
      if (next.done) return;
      queue.delete(next.value);
      draw(next.value);
      if (queue.size > 0) frame = requestAnimationFrame(pump);
    };
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        const el = e.target as HTMLElement;
        if (e.isIntersecting) {
          if (el.dataset.drawn !== '1') queue.add(el);
        } else {
          queue.delete(el);
          if (el.dataset.drawn === '1') { el.replaceChildren(); delete el.dataset.drawn; }
        }
      }
      if (queue.size > 0 && !frame) frame = requestAnimationFrame(pump);
    }, { root: viewport, rootMargin: '150% 0px' });

    const tiles = Array.from(layer.querySelectorAll<HTMLElement>('[data-tile]'));
    for (const el of tiles) { el.replaceChildren(); delete el.dataset.drawn; io.observe(el); }
    return () => { io.disconnect(); if (frame) cancelAnimationFrame(frame); };
  }, [engine, geometry]);

  // The cursor: the current measure from its first beat, and a line through it.
  const cursor = useMemo(() => {
    if (!geometry || !scorePosition || scorePosition === PAST_END) return null;
    const box = geometry.measures[scorePosition.writtenIndex];
    if (!box) return null;
    const right = box.left + box.width;
    return { box, right, lineX: box.beat + scorePosition.fraction * (right - box.beat) };
  }, [geometry, scorePosition]);

  // The A/B loop, shaded measure by measure up to its beats.
  const loopRects = useMemo(() => {
    if (!geometry || !engine || spans.length === 0) return [];
    const rects = engine.measureRects();
    const out: { key: number; left: number; top: number; width: number; height: number; isStart: boolean; isEnd: boolean }[] = [];
    for (const span of spans) {
      const box = geometry.measures[span.written];
      const rect = rects[span.written];
      const page = rect ? geometry.pages[rect.page] : undefined;
      if (!box || !page) continue;
      const xs = engine.beatXs(span.written, span.beats).map((x) => (x == null ? null : page.left + x * geometry.scale));
      const { x0, x1 } = spanEdges(span, box.left, box.beat, box.left + box.width, xs);
      out.push({ key: span.written, left: x0, top: box.top, width: x1 - x0, height: box.height, isStart: span.isStart, isEnd: span.isEnd });
    }
    return out;
  }, [geometry, engine, spans]);
  const shade = invert ? LOOP_SHADE.dark : LOOP_SHADE.light;

  // Follow: keep the current system in view, near the top, and near the end
  // of a measure make sure the next one played (even a repeat or jump) is too.
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || !geometry || !cursor || !scorePosition || scorePosition === PAST_END) return;
    if (followPaused) {
      if (playing && Date.now() - lastUserScrollRef.current > FOLLOW_RESUME_MS) setFollowPaused(false);
      return;
    }
    const vh = viewport.clientHeight;
    const top = viewport.scrollTop;
    const cur = cursor.box;
    let need = cur.top < top + 0.06 * vh || cur.top + cur.height > top + 0.94 * vh;
    if (!need && scorePosition.fraction > LOOKAHEAD_FRACTION) {
      const next = geometry.measures[writtenOf(scorePosition.playedIndex + 1, unfolded)];
      if (next && next.top !== cur.top && (next.top < top || next.top + next.height > top + vh)) need = true;
    }
    // Clamped to how far the view can scroll, so a target it can't reach
    // (near the end) doesn't restart the jump on every tick.
    const maxTop = Math.max(0, viewport.scrollHeight - vh);
    const targetTop = need ? Math.min(maxTop, Math.max(0, cur.top - 0.12 * vh)) : top;

    // Pages wider than the view: keep the cursor across from the left third.
    const cw = viewport.clientWidth;
    const left = viewport.scrollLeft;
    const maxLeft = Math.max(0, viewport.scrollWidth - cw);
    const targetLeft = cursor.lineX < left + 40 || cursor.lineX > left + cw - 40
      ? Math.min(maxLeft, Math.max(0, cursor.lineX - cw / 3))
      : left;

    if (Math.abs(targetTop - top) >= 1 || Math.abs(targetLeft - left) >= 1) {
      glideTo(viewport, targetTop, targetLeft, glideRef);
    }
  }, [cursor, geometry, scorePosition, followPaused, playing, unfolded]);

  // Scrolling, swiping or wheeling pauses follow.
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const pause = () => {
      lastUserScrollRef.current = Date.now();
      setFollowPaused(true);
      // The reader takes over: stop any follow jump in progress.
      cancelGlide(glideRef);
    };
    const onWheel = (e: WheelEvent) => { if (!e.ctrlKey && !e.metaKey) pause(); };
    const onKey = (e: KeyboardEvent) => {
      if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes(e.key)) pause();
    };
    // A press on the scrollbar (outside the content box).
    const onPointerDown = (e: PointerEvent) => {
      if (e.offsetX > viewport.clientWidth || e.offsetY > viewport.clientHeight) pause();
    };
    viewport.addEventListener('wheel', onWheel, { passive: true });
    viewport.addEventListener('touchmove', pause, { passive: true });
    viewport.addEventListener('keydown', onKey);
    viewport.addEventListener('pointerdown', onPointerDown);
    return () => {
      viewport.removeEventListener('wheel', onWheel);
      viewport.removeEventListener('touchmove', pause);
      viewport.removeEventListener('keydown', onKey);
      viewport.removeEventListener('pointerdown', onPointerDown);
    };
  }, []);

  // Zoom: ctrl/⌘ + wheel (also how trackpads report a pinch) and two-finger
  // pinch. The pages are scaled with CSS while the gesture lasts, and laid
  // out again at the new zoom when it ends.
  const zoomRef = useRef(zoom);
  useEffect(() => { zoomRef.current = zoom; }, [zoom]);
  const geometryRef = useRef(geometry);
  useEffect(() => { geometryRef.current = geometry; }, [geometry]);
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    let pending = 0;
    let commitTimer = 0;
    let originY = 0;
    const preview = (next: number, clientY: number) => {
      const layer = zoomLayerRef.current;
      const rect = viewport.getBoundingClientRect();
      originY = viewport.scrollTop + (clientY - rect.top);
      pending = next;
      if (layer) {
        layer.style.transformOrigin = `50% ${originY}px`;
        layer.style.transform = `scale(${next / zoomRef.current})`;
      }
    };
    const commit = () => {
      if (!pending) return;
      const next = pending;
      pending = 0;
      if (Math.abs(next - zoomRef.current) < 0.001) {
        // No change (e.g. at a limit): just drop the preview.
        if (zoomLayerRef.current) zoomLayerRef.current.style.transform = '';
        return;
      }
      // Keep the measure under the fingers (or pointer) where it is.
      const g = geometryRef.current;
      if (g) anchorRef.current = anchorAt(g, originY, viewport.scrollTop);
      setZoom(next);
    };
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const base = pending || zoomRef.current;
      preview(clampZoom(base * Math.exp(-e.deltaY * 0.01)), e.clientY);
      window.clearTimeout(commitTimer);
      commitTimer = window.setTimeout(commit, 200);
    };
    let startDist = 0;
    let startZoom = 1;
    const dist = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2) { startDist = dist(e.touches); startZoom = zoomRef.current; }
    };
    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length !== 2 || !startDist) return;
      e.preventDefault();
      const midY = (e.touches[0].clientY + e.touches[1].clientY) / 2;
      preview(clampZoom(startZoom * (dist(e.touches) / startDist)), midY);
    };
    const onTouchEnd = (e: TouchEvent) => {
      if (startDist && e.touches.length < 2) { startDist = 0; commit(); }
    };
    viewport.addEventListener('wheel', onWheel, { passive: false });
    viewport.addEventListener('touchstart', onTouchStart, { passive: true });
    viewport.addEventListener('touchmove', onTouchMove, { passive: false });
    viewport.addEventListener('touchend', onTouchEnd);
    viewport.addEventListener('touchcancel', onTouchEnd);
    return () => {
      window.clearTimeout(commitTimer);
      viewport.removeEventListener('wheel', onWheel);
      viewport.removeEventListener('touchstart', onTouchStart);
      viewport.removeEventListener('touchmove', onTouchMove);
      viewport.removeEventListener('touchend', onTouchEnd);
      viewport.removeEventListener('touchcancel', onTouchEnd);
    };
  }, [setZoom]);

  // Tap or click a measure to jump to its first time through. Desktop:
  // click a beat, then shift-click another to loop from one through the other.
  const loopAnchorRef = useRef<BeatPoint | null>(null);
  const pressRef = useRef<{ x: number; y: number; id: number } | null>(null);
  const onPointerDown = useCallback((e: React.PointerEvent) => {
    pressRef.current = e.isPrimary ? { x: e.clientX, y: e.clientY, id: e.pointerId } : null;
  }, []);
  const onPointerUp = useCallback((e: React.PointerEvent) => {
    const press = pressRef.current;
    pressRef.current = null;
    const layer = zoomLayerRef.current;
    if (!press || press.id !== e.pointerId || !layer || !geometry || !engine) return;
    if (Math.hypot(e.clientX - press.x, e.clientY - press.y) > TAP_SLOP_PX) return;
    const rect = layer.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const p = geometry.pages.findIndex((pg) => y >= pg.top && y < pg.top + pg.height && x >= pg.left && x < pg.left + pg.width);
    if (p < 0) return;
    const page = geometry.pages[p];
    const xIn = (x - page.left) / geometry.scale;
    const written = engine.measureAt(p, xIn, (y - page.top) / geometry.scale);
    if (written < 0 || beatTimes.length === 0) return;
    // Desktop: down to the tapped beat under the pointer; shift-click loops
    // from the last clicked beat (or the playhead's) through it. Touch keeps
    // jumping to the measure's downbeat.
    const desktop = window.matchMedia('(pointer: fine)').matches;
    const anchor = e.shiftKey && desktop ? (loopAnchorRef.current ?? beatPointAt(audio.clock.currentTime, beatTimes)) : null;
    const played = Math.max(0, Math.min(
      anchor ? playedNear(written, anchor.played, unfolded) : firstPlayedIndex(written, unfolded),
      beatTimes.length - 1,
    ));
    const beat = desktop ? beatAtX(xIn, engine.beatXs(written, beatTimes[played].length)) : 0;
    const point = { played, beat };
    if (anchor) {
      const loop = beatLoop(anchor, point, beatTimes, audio.clock.duration);
      if (loop) audio.setLoop(loop.a, loop.b);
      return;
    }
    loopAnchorRef.current = point;
    const t = beatStart(point, beatTimes);
    if (t !== null) audio.seek(t);
    setFollowPaused(false);
  }, [geometry, engine, beatTimes, unfolded, audio]);

  const resumeFollow = useCallback(() => setFollowPaused(false), []);

  return (
    <div className="relative h-full w-full">
      <div
        ref={viewportRef}
        tabIndex={0}
        className="h-full w-full overflow-auto bg-gray-700 outline-none"
        style={{ touchAction: 'pan-x pan-y', overscrollBehavior: 'contain' }}
        onPointerDown={onPointerDown}
        onMouseDown={(e) => { if (e.shiftKey) e.preventDefault(); }}
        onPointerUp={onPointerUp}
      >
        <div
          ref={zoomLayerRef}
          className="relative"
          style={{ width: geometry?.width ?? '100%', height: geometry?.height ?? '100%' }}
        >
          <div ref={pagesLayerRef} style={{ position: 'absolute', inset: 0, filter: invert ? 'invert(1) hue-rotate(180deg)' : undefined }}>
            {geometry?.pages.map((page, p) => (
              <div
                key={p}
                style={{
                  position: 'absolute',
                  left: page.left,
                  top: page.top,
                  width: page.width,
                  height: page.height,
                  background: '#fff',
                  boxShadow: geometry.mode === 'page' ? '0 1px 6px rgba(0,0,0,0.45)' : undefined,
                }}
              >
                {Array.from({ length: Math.ceil(page.height / TILE_PX) }, (_, t) => (
                  <div
                    key={t}
                    data-page={p}
                    data-tile={t}
                    style={{ position: 'absolute', left: 0, top: t * TILE_PX, width: page.width, height: Math.min(TILE_PX, page.height - t * TILE_PX) }}
                  />
                ))}
              </div>
            ))}
          </div>
          {loopRects.map((r) => (
            <div
              key={r.key}
              className="pointer-events-none absolute"
              style={{
                left: r.left,
                top: r.top,
                width: r.width,
                height: r.height,
                background: shade.fill,
                mixBlendMode: shade.blend,
                borderLeft: r.isStart ? `2px solid ${shade.edge}` : undefined,
                borderRight: r.isEnd ? `2px solid ${shade.edge}` : undefined,
              }}
            />
          ))}
          {cursor && (
            <>
              <div
                className="pointer-events-none absolute rounded-sm"
                style={{
                  left: cursor.box.beat - 4,
                  top: cursor.box.top,
                  width: cursor.right - cursor.box.beat + 4,
                  height: cursor.box.height,
                  background: 'rgba(34,211,238,0.14)',
                }}
              />
              <div
                className="pointer-events-none absolute"
                style={{
                  left: cursor.lineX - 1,
                  top: cursor.box.top,
                  width: 2,
                  height: cursor.box.height,
                  background: '#22D3EE',
                  boxShadow: '0 0 6px rgba(34,211,238,0.6)',
                }}
              />
            </>
          )}
        </div>
      </div>
      {followPaused && status === 'ready' && (
        <button
          onClick={resumeFollow}
          className="absolute bottom-3 right-3 rounded-full bg-cyan-600 px-3 py-1.5 text-sm font-medium text-white shadow-lg hover:bg-cyan-500"
        >
          Follow
        </button>
      )}
      {status !== 'ready' && (
        <div className="absolute inset-0 flex items-center justify-center text-sm text-gray-300">
          {status === 'error' ? `Couldn't show this score: ${error}` : 'Loading score…'}
        </div>
      )}
    </div>
  );
}

/** A follow jump in progress: where it's heading, and its animation frame. */
interface Glide {
  top: number;
  left: number;
  frame: number;
}

/**
 * Scrolls `viewport` to (`top`, `left`) in `GLIDE_MS` with an ease-out, like a
 * page turn. Browsers' own smooth scrolling is too slow for this on phones,
 * and restarts on each call, which made follow creep to the next system. A
 * call for the target already being glided to does nothing; a new target
 * takes over from wherever the view is. Instant with reduced motion.
 */
function glideTo(viewport: HTMLElement, top: number, left: number, ref: { current: Glide | null }): void {
  const current = ref.current;
  if (current && Math.abs(current.top - top) < 1 && Math.abs(current.left - left) < 1) return;
  cancelGlide(ref);
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    viewport.scrollTop = top;
    viewport.scrollLeft = left;
    return;
  }
  const fromTop = viewport.scrollTop;
  const fromLeft = viewport.scrollLeft;
  const start = performance.now();
  const glide: Glide = { top, left, frame: 0 };
  const step = (now: number) => {
    const p = Math.min(1, (now - start) / GLIDE_MS);
    const eased = 1 - (1 - p) ** 3;
    viewport.scrollTop = fromTop + (top - fromTop) * eased;
    viewport.scrollLeft = fromLeft + (left - fromLeft) * eased;
    if (p < 1) glide.frame = requestAnimationFrame(step);
    else if (ref.current === glide) ref.current = null;
  };
  glide.frame = requestAnimationFrame(step);
  ref.current = glide;
}

function cancelGlide(ref: { current: Glide | null }): void {
  if (ref.current) cancelAnimationFrame(ref.current.frame);
  ref.current = null;
}

function clampZoom(z: number): number {
  return Math.min(3, Math.max(0.5, z));
}

/**
 * The measure at content y `pickY` (the first whose box reaches past it), and
 * where its top sits in a view scrolled to `scrollTop`.
 */
function anchorAt(g: Geometry, pickY: number, scrollTop: number): Anchor | null {
  for (let i = 0; i < g.measures.length; i++) {
    const m = g.measures[i];
    if (m && m.top + m.height > pickY) return { written: i, viewY: m.top - scrollTop };
  }
  return null;
}
