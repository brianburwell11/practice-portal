import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { parseMusicXML, unfold, type MusicXMLStructure, type UnfoldedStep } from '../../../audio/unfoldRepeats';
import { useAudioEngine } from '../../../hooks/useAudioEngine';
import { useSheetMusicStore } from '../../../store/sheetMusicStore';
import { useTransportStore } from '../../../store/transportStore';
import { beatPointAt, beatStart, firstPlayedIndex, measureLoop, PAST_END, playedNear, writtenOf, type ScorePosition } from '../scorePosition';
import { scorePositionFor, useScoreTiming } from '../useScorePosition';
import { useLoopSpans } from '../useLoopSpans';
import { LOOP_SHADE, spanEdges } from '../loopSpans';
import { scoreCanvasDpr } from '../canvasScale';
import type { PartInfo } from '../EngravedStripRenderer';
import type { MeasureRect } from './museEncoreEngine';
import { RemoteScore } from './scoreClient';
import { loadSongScore, logScoreTimings, scorePartIds, type SongScoreFiles } from './scoreLoad';
import { useEngineTransposition } from '../useEngineTransposition';
import { applyScoreJumps } from '../scoreJumps';
import { useSongStore } from '../../../store/songStore';
import { layoutSpread, rowScrollLeft, twoPageRoles, type SpreadPage, type TurnRole } from './pageSpread';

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
/** Two pages: how long the other page takes to fade in (ms). */
const TURN_FADE_MS = 200;
/** Two pages: the page after comes in once this many bars of the current page have played. */
const TURN_AFTER_BARS = 4;

export type PageLayoutMode = 'auto' | 'page' | 'fit-width' | 'two-up';

interface Props {
  files: SongScoreFiles;
  /** MusicXML ids of the parts not to show (the strip's selection). */
  hiddenPartIds?: ReadonlySet<string>;
  /** The score's parts, once it has loaded. */
  onParts?: (parts: PartInfo[]) => void;
  repeatAfterDcDs?: boolean;
  /** Half steps to transpose the sheet music by (the audio doesn't change). */
  transpose?: number;
  /** 'page': MuseScore's own pages. 'fit-width': re-wrapped to the screen. 'auto': pages unless narrow.
   *  'two-up': two pages at a time, the other turned a few bars into the current one. */
  layoutMode?: PageLayoutMode;
  /**
   * When given, the Follow button (shown once you've scrolled away while it
   * plays) is the caller's to draw: this hears how to resume, or null when
   * it's following. Otherwise it's drawn here, in the bottom right corner.
   */
  onFollowPaused?: (resume: (() => void) | null) => void;
}

type PageBox = SpreadPage;

/** A measure's box in content px, plus where its first beat is. */
interface MeasureBox {
  left: number;
  top: number;
  width: number;
  height: number;
  beat: number;
  page: number;
}

interface Geometry {
  /** The engine's layout this was measured from: tiles are drawn at it. */
  rev: number;
  mode: 'page' | 'fit-width' | 'two-up';
  /** CSS px per inch. */
  scale: number;
  pages: PageBox[];
  width: number;
  height: number;
  /** Written measures, in content px. */
  measures: (MeasureBox | null)[];
  /** Pages side by side (desktop pages, two pages): the view only
   *  scrolls sideways, and each page scrolls up and down on its own. */
  independent: boolean;
}

/** How a page is shown right now: moved down (`off`, up if negative), clipped, faded, stacked. */
interface PageView {
  off: number;
  clipTop: number;
  clipBottom: number;
  shown: boolean;
  z: number;
  /** The wheel or a drag over it scrolls it. */
  scrolls: boolean;
}

/** Where to put the reading position back after a re-layout. */
interface Anchor {
  written: number;
  /** The measure's top, in px from the top of the view. */
  viewY: number;
  /** The measure's left, in px from the left of the view. */
  viewX: number;
}

type LivePosition = ScorePosition | typeof PAST_END | null;

/** Same measure (the view re-renders only when this changes) */
function sameMeasure(a: LivePosition, b: LivePosition): boolean {
  if (a === b) return true;
  if (!a || !b || a === PAST_END || b === PAST_END) return false;
  return a.playedIndex === b.playedIndex && a.writtenIndex === b.writtenIndex && a.jumpsNext === b.jumpsNext;
}

/** The current measure's box from its first beat, and the line's x through it */
function cursorAt(geometry: Geometry | null, p: LivePosition) {
  if (!geometry || !p || p === PAST_END) return null;
  const box = geometry.measures[p.writtenIndex];
  if (!box) return null;
  const right = box.left + box.width;
  return { box, right, lineX: box.beat + p.fraction * (right - box.beat) };
}

/**
 * The score as pages, drawn by MuseScore's own engine (muse-encore): exactly
 * MuseScore's pages, or re-wrapped to the screen width on narrow screens.
 * It follows playback with a measure highlight and a cursor, and lets you tap
 * a measure to jump there, scroll ahead (follow pauses, then resumes), and
 * pinch or ctrl/⌘+wheel to zoom.
 *
 * The cursor comes from the same score timing as the scrolling strip,
 * so the two always agree.
 */
export function PageScoreView({ files, hiddenPartIds, onParts, repeatAfterDcDs = false, transpose = 0, layoutMode = 'auto', onFollowPaused }: Props) {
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

  const [engine, setEngine] = useState<RemoteScore | null>(null);
  /** Bumped when beat positions for the loop arrive. */
  const [beatsRev, setBeatsRev] = useState(0);
  /** The score's own playing order, repeats unfolded (empty without repeats). */
  const [scoreOrder, setUnfolded] = useState<UnfoldedStep[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState<string | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const width = size.width;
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
  const { beatTimes, measureTimes, holdAtLast } = useScoreTiming();
  const positionAt = useCallback(
    (t: number) => scorePositionFor(t, measureTimes, unfolded, writtenCount, holdAtLast),
    [measureTimes, unfolded, writtenCount, holdAtLast],
  );
  // The score position this view renders from changes only with the measure
  // (the highlight, page turns). What moves within a measure, the line
  // through it and the follow scrolling, runs every frame from the store
  // subscription below, without a re-render: a long score re-rendered 60
  // times a second made enough garbage to get an iPad's tab killed.
  const livePositionRef = useRef<LivePosition>(null);
  const [scorePosition, setScorePosition] = useState<LivePosition>(null);
  const onFrameRef = useRef<(p: LivePosition) => void>(() => {});
  useEffect(() => {
    let shown: LivePosition | undefined;
    const update = (t: number) => {
      const p = positionAt(t);
      livePositionRef.current = p;
      if (shown === undefined || !sameMeasure(shown, p)) {
        shown = p;
        setScorePosition(p);
      }
      onFrameRef.current(p);
    };
    update(useTransportStore.getState().position);
    return useTransportStore.subscribe((st, prev) => {
      if (st.position !== prev.position) update(st.position);
    });
  }, [positionAt]);
  const spans = useLoopSpans(unfolded, writtenCount);

  // Track the view's width (debounced: a reflow re-lays out the score).
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    let timer = 0;
    let first = true;
    const ro = new ResizeObserver(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setSize((s) => (
        s.width === el.clientWidth && s.height === el.clientHeight ? s : { width: el.clientWidth, height: el.clientHeight }
      )), first ? 0 : 150);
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
        const { xml, source, load } = await loadSongScore(files);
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
        const e = await RemoteScore.open(source, { mode: 'page' }, transposeRef.current);
        if (cancelled) { e.close(); return; }
        logScoreTimings('page view', load, e.timings, source.kind, e.inWorker);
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

  // Free the score in the worker when it's replaced or this goes away.
  useEffect(() => () => engine?.close(), [engine]);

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
    let cancelled = false;
    engine.setHiddenParts(hidden).then(
      (changed) => { if (changed && !cancelled) setScoreLayout((n) => n + 1); },
      (err) => console.error('Hiding parts failed', err),
    );
    return () => { cancelled = true; };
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

  // Desktop pages go in one row, as tall as the view (at zoom 1), so the
  // view's height is part of the layout there (only there: elsewhere a height
  // change, like a phone's address bar, re-lays out nothing).
  const reflow = width < REFLOW_BELOW_PX || window.innerHeight < SHORT_SCREEN_PX;
  const resolvedMode = layoutMode === 'auto' ? (reflow ? 'fit-width' : 'page') : layoutMode;
  const spreads = resolvedMode === 'page' && window.matchMedia('(pointer: fine)').matches;
  const turns = resolvedMode === 'two-up';
  const spreadHeight = spreads || turns ? size.height : 0;

  // Lay out for the width, zoom and mode, and measure everything.
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!engine || width <= 0 || !viewport) return;
    const mode: Geometry['mode'] = resolvedMode;
    const usable = Math.max(100, width - 2 * GUTTER_PX);
    const fitScale = CSS_DPI * zoom;
    let cancelled = false;
    // Laid out again in the score worker (when anything changed), then measured.
    engine.relayout(mode === 'fit-width' ? { mode: 'fit-width', widthInches: usable / fitScale } : { mode: 'page' }).then(() => {
      if (cancelled) return;
      let scale: number;
      let columns = 1;
      if (mode === 'fit-width') {
        scale = fitScale;
      } else {
        const first = engine.pageSize(0);
        if (turns) {
          // Two whole pages, as big as fit.
          const fitHeight = Math.max(1, spreadHeight - 2 * GUTTER_PX) / first.height;
          scale = Math.min(fitHeight, (usable - PAGE_GAP_PX) / 2 / first.width) * zoom;
        } else if (spreads) {
          // The whole page as tall as fits, side by side, scrolling sideways
          // past the view's width.
          const fitHeight = Math.max(1, spreadHeight - 2 * GUTTER_PX) / first.height;
          scale = Math.min(fitHeight, usable / first.width) * zoom;
          columns = engine.pageCount();
        } else {
          scale = Math.min(usable / first.width, MAX_FIT_SCALE) * zoom;
        }
      }

      const sizes = Array.from({ length: engine.pageCount() }, (_, p) => {
        const s = engine.pageSize(p);
        return { width: Math.ceil(s.width * scale), height: Math.ceil(s.height * scale) };
      });
      let { pages, width: contentWidth, height: y } = layoutSpread(sizes, columns, width, GUTTER_PX, PAGE_GAP_PX);
      if (turns) {
        // Two slots, the even pages on the left and the odd on the right, all at
        // the top. Each page its own row, so none is pinned.
        const slots = layoutSpread(sizes.slice(0, 2), 2, width, GUTTER_PX, PAGE_GAP_PX);
        const slotOf = (p: number) => slots.pages[p % 2] ?? slots.pages[0];
        pages = sizes.map((sz, p) => ({ top: GUTTER_PX, left: slotOf(p).left, width: sz.width, height: sz.height, row: p }));
        contentWidth = slots.width;
        y = GUTTER_PX + Math.max(0, ...sizes.map((sz) => sz.height)) + GUTTER_PX;
      }

      const beats = engine.measureBeatStarts();
      const measures = engine.measureRects().map((r: MeasureRect | null, i): MeasureBox | null => {
        const page = r ? pages[r.page] : undefined;
        if (!r || !page) return null;
        const left = page.left + r.x * scale;
        const right = left + r.width * scale;
        const beatIn = beats[i];
        const beat = beatIn == null ? left : Math.min(right - 2, Math.max(left, page.left + beatIn * scale));
        return { left, top: page.top + r.y * scale, width: right - left, height: r.height * scale, beat, page: r.page };
      });

      setGeometry((old) => {
        // Remember the measure at the top of the view, to put it back after
        // (unless a zoom gesture already chose the one under the fingers).
        if (old && !anchorRef.current) {
          anchorRef.current = anchorAt(old, viewport.scrollLeft + viewport.clientWidth / 2, viewport.scrollTop, viewport.scrollLeft, viewport.scrollTop);
        }
        const independent = turns || spreads;
        return { rev: engine.rev, mode, scale, pages, width: contentWidth, height: independent ? Math.max(1, spreadHeight) : y, measures, independent };
      });
    }, (err) => console.error('Laying out the score failed', err));
    return () => { cancelled = true; };
  }, [engine, width, spreadHeight, zoom, resolvedMode, spreads, turns, scoreLayout]);

  // After a re-layout, put the measure that was in view back where it was.
  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    const anchor = anchorRef.current;
    anchorRef.current = null;
    if (zoomLayerRef.current) zoomLayerRef.current.style.transform = '';
    if (!viewport || !geometry || !anchor) return;
    const box = geometry.measures[anchor.written];
    if (!box) return;
    // Pages that scroll on their own keep their places (see the page views).
    viewport.scrollTop = geometry.independent ? 0 : Math.max(0, box.top - anchor.viewY);
    viewport.scrollLeft = Math.max(0, box.left - anchor.viewX);
  }, [geometry]);

  // Draw the tiles near the view (in the score worker); clear far ones.
  useEffect(() => {
    const viewport = viewportRef.current;
    const layer = pagesLayerRef.current;
    if (!engine || !geometry || !viewport || !layer) return;
    const dpr = scoreCanvasDpr();
    const dpi = geometry.scale * dpr;
    /** Tiles asked for and not drawn yet. */
    const drawing = new Map<HTMLElement, AbortController>();

    const draw = (el: HTMLElement) => {
      const p = Number(el.dataset.page);
      const t = Number(el.dataset.tile);
      const page = geometry.pages[p];
      if (!page) return;
      const h = Math.min(TILE_PX, page.height - t * TILE_PX);
      const width = Math.ceil(page.width * dpr);
      const height = Math.ceil(h * dpr);
      const abort = new AbortController();
      drawing.set(el, abort);
      el.dataset.drawn = '1';
      engine.drawTile(geometry.rev, p, dpi, { x: 0, y: Math.round(t * TILE_PX * dpr), width, height }, abort.signal).then((bitmap) => {
        if (drawing.get(el) === abort) drawing.delete(el);
        if (!bitmap) return;
        if (!abort.signal.aborted) {
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          // Sized by its tile, so after a zoom it stretches until it's replaced.
          canvas.style.cssText = 'display:block;width:100%;height:100%';
          canvas.getContext('2d')?.drawImage(bitmap, 0, 0);
          releaseCanvases(el);
          el.replaceChildren(canvas);
        }
        bitmap.close();
      }, (err) => console.error('Drawing the score failed', err));
    };
    const clear = (el: HTMLElement) => {
      drawing.get(el)?.abort();
      drawing.delete(el);
      releaseCanvases(el);
      el.replaceChildren();
      delete el.dataset.drawn;
    };
    const io = new IntersectionObserver((entries) => {
      // Those in view first, then the ones near it.
      const sorted = [...entries].sort((a, b) => b.intersectionRatio - a.intersectionRatio);
      for (const e of sorted) {
        const el = e.target as HTMLElement;
        if (e.isIntersecting) {
          if (el.dataset.drawn !== '1') draw(el);
        } else if (el.dataset.drawn === '1' || el.firstChild) {
          clear(el);
        }
      }
    }, { root: viewport, rootMargin: '150% 50%' });

    // A new layout: the old tiles in view stay (stretched) until the new
    // ones replace them, rather than going blank; far ones are cleared.
    const tiles = Array.from(layer.querySelectorAll<HTMLElement>('[data-tile]'));
    for (const el of tiles) { delete el.dataset.drawn; io.observe(el); }
    return () => {
      io.disconnect();
      for (const abort of drawing.values()) abort.abort();
    };
  }, [engine, geometry]);

  // The cursor: the current measure from its first beat, and a line through
  // it (placed every frame by placeCursorLine, not by a re-render).
  const cursor = useMemo(() => cursorAt(geometry, scorePosition), [geometry, scorePosition]);
  const cursorLineRef = useRef<HTMLDivElement | null>(null);
  const placeCursorLine = useCallback((p: LivePosition) => {
    const el = cursorLineRef.current;
    const c = cursorAt(geometry, p);
    const page = c ? geometry?.pages[c.box.page] : undefined;
    if (el && c && page) el.style.left = `${c.lineX - 1 - page.left}px`;
  }, [geometry]);

  // The A/B loop, shaded measure by measure up to its beats.
  const loopRects = useMemo(() => {
    if (!geometry || !engine || spans.length === 0) return [];
    const rects = engine.measureRects();
    const out: { key: number; page: number; left: number; top: number; width: number; height: number; isStart: boolean; isEnd: boolean }[] = [];
    for (const span of spans) {
      const box = geometry.measures[span.written];
      const rect = rects[span.written];
      const page = rect ? geometry.pages[rect.page] : undefined;
      if (!box || !page) continue;
      const xs = engine.cachedBeatXs(span.written, span.beats)?.map((x) => (x == null ? null : page.left + x * geometry.scale)) ?? null;
      const { x0, x1 } = spanEdges(span, box.left, box.beat, box.left + box.width, xs);
      out.push({ key: span.written, page: box.page, left: x0, top: box.top, width: x1 - x0, height: box.height, isStart: span.isStart, isEnd: span.isEnd });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [geometry, engine, spans, beatsRev]);

  // Where the loop's beats are (from the worker); shaded evenly until they arrive.
  useEffect(() => {
    if (!engine || !geometry || spans.length === 0) return;
    let cancelled = false;
    engine.loadBeatXs(spans.map((span) => [span.written, span.beats])).then(
      (arrived) => { if (arrived && !cancelled) setBeatsRev((n) => n + 1); },
      () => undefined,
    );
    return () => { cancelled = true; };
  }, [engine, geometry, spans]);
  const shade = invert ? LOOP_SHADE.dark : LOOP_SHADE.light;

  // Each page's written measures (first index and count), for how far through its page playback is.
  const pageMeasures = useMemo(() => {
    const out: { first: number; count: number }[] = [];
    geometry?.measures.forEach((m, i) => {
      if (!m) return;
      const r = (out[m.page] ??= { first: i, count: 0 });
      r.count = i - r.first + 1;
    });
    return out;
  }, [geometry]);

  // How each page is shown, set straight on the elements (no re-render).
  // Pages side by side scroll up and down each on its own (`pageScrollRef`):
  // follow scrolls the current one, the wheel or a drag the one under it.
  // A page played through stays where it was left; the pages ahead start
  // from their tops. Two pages: see twoPageRoles.
  const currentPage = cursor?.box.page ?? -1;
  // Two pages: the page after comes in a few bars into this one (sooner on a
  // short page, so it's always up before it's played).
  const currentRange = pageMeasures[currentPage];
  const turned = !currentRange || !scorePosition || scorePosition === PAST_END
    || scorePosition.writtenIndex - currentRange.first >= Math.min(TURN_AFTER_BARS, currentRange.count - 1);
  const pageElsRef = useRef<(HTMLDivElement | null)[]>([]);
  const viewsRef = useRef<{ geometry: Geometry | null; page: number; views: PageView[] }>({ geometry: null, page: -1, views: [] });
  const pageScrollRef = useRef<number[]>([]);
  const pageGlidesRef = useRef(new Map<number, number>());
  const applyViewsRef = useRef<() => void>(() => {});
  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || !geometry) return;
    const scrolls = pageScrollRef.current;
    const was = viewsRef.current;
    if (was.geometry !== geometry) {
      // Laid out again (a zoom, a resize): the same places, at the new size.
      const ratio = was.geometry ? geometry.scale / was.geometry.scale : 1;
      scrolls.length = geometry.pages.length;
      for (let p = 0; p < scrolls.length; p++) scrolls[p] = (scrolls[p] ?? 0) * ratio;
    } else if (was.page !== currentPage && currentPage >= 0) {
      for (let p = currentPage + 1; p < scrolls.length; p++) {
        cancelPageGlide(pageGlidesRef.current, p);
        scrolls[p] = 0;
      }
    }
    const roles = geometry.mode === 'two-up' ? twoPageRoles(geometry.pages.length, Math.max(0, currentPage), turned) : null;
    const apply = () => {
      const vh = viewport.clientHeight;
      geometry.pages.forEach((page, p) => {
        scrolls[p] = geometry.independent ? Math.max(0, Math.min(scrolls[p] ?? 0, maxPageScroll(page, vh))) : 0;
      });
      const views = geometry.pages.map((_, p): PageView => {
        if (!roles) return { off: -scrolls[p], clipTop: 0, clipBottom: 0, shown: true, z: 0, scrolls: true };
        return { ...turnView(roles[p]), off: -scrolls[p] };
      });
      viewsRef.current = { geometry, page: currentPage, views };
      views.forEach((v, p) => {
        const el = pageElsRef.current[p];
        if (!el) return;
        el.style.transform = v.off ? `translateY(${v.off}px)` : '';
        // The page's shadow is kept on the sides not clipped.
        el.style.clipPath = v.clipTop || v.clipBottom
          ? `inset(${v.clipTop || -12}px -12px ${v.clipBottom || -12}px -12px)`
          : '';
        if (roles) {
          // A page coming in fades in over the one going; that one goes once it's covered.
          el.style.transition = v.shown ? `opacity ${TURN_FADE_MS}ms ease` : `opacity 0s linear ${TURN_FADE_MS}ms`;
          el.style.opacity = v.shown ? '1' : '0';
          el.style.zIndex = String(v.z);
          el.style.display = roles[p] === 'off' ? 'none' : '';
        } else {
          el.style.transition = el.style.opacity = el.style.zIndex = el.style.display = '';
        }
      });
    };
    applyViewsRef.current = apply;
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(viewport);
    return () => ro.disconnect();
  }, [geometry, currentPage, turned]);

  /** Scrolls page `p` to `target` (px down its page) in `GLIDE_MS`, like glideTo. */
  const glidePage = useCallback((p: number, target: number) => {
    const glides = pageGlidesRef.current;
    cancelPageGlide(glides, p);
    const scrolls = pageScrollRef.current;
    const from = scrolls[p] ?? 0;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      scrolls[p] = target;
      applyViewsRef.current();
      return;
    }
    const start = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / GLIDE_MS);
      scrolls[p] = from + (target - from) * (1 - (1 - t) ** 3);
      applyViewsRef.current();
      if (t < 1) glides.set(p, requestAnimationFrame(step));
      else glides.delete(p);
    };
    glides.set(p, requestAnimationFrame(step));
  }, []);
  useEffect(() => {
    const glides = pageGlidesRef.current;
    return () => { for (const frame of glides.values()) cancelAnimationFrame(frame); glides.clear(); };
  }, []);
  /** Where each page's follow jump is heading, so a jump isn't restarted on every tick. */
  const pageTargetsRef = useRef(new Map<number, number>());

  // Follow: keep the current system in view, near the top, and near the end
  // of a measure make sure the next one played (even a repeat or jump) is too.
  // Runs every frame from the store subscription, and when what it depends on changes.
  const follow = useCallback((scorePosition: LivePosition) => {
    const viewport = viewportRef.current;
    const cursor = cursorAt(geometry, scorePosition);
    if (!viewport || !geometry || !cursor || !scorePosition || scorePosition === PAST_END) return;
    if (followPaused) {
      if (playing && Date.now() - lastUserScrollRef.current > FOLLOW_RESUME_MS) setFollowPaused(false);
      return;
    }
    const vh = viewport.clientHeight;
    const cur = cursor.box;
    // Pages side by side: only the current page scrolls (and the next bar, on
    // another page, is on a page of its own, from its top).
    const independent = geometry.independent;
    const top = independent ? (pageScrollRef.current[cur.page] ?? 0) : viewport.scrollTop;
    let need = cur.top < top + 0.06 * vh || cur.top + cur.height > top + 0.94 * vh;
    if (!need && scorePosition.fraction > LOOKAHEAD_FRACTION) {
      const next = geometry.measures[writtenOf(scorePosition.playedIndex + 1, unfolded)];
      const elsewhere = independent && next && next.page !== cur.page;
      if (next && !elsewhere && next.top !== cur.top && (next.top < top || next.top + next.height > top + vh)) need = true;
    }
    // Clamped to how far it can scroll, so a target it can't reach (near the
    // end) doesn't restart the jump on every tick.
    const page = geometry.pages[cur.page];
    const maxTop = independent ? (page ? maxPageScroll(page, vh) : 0) : Math.max(0, viewport.scrollHeight - vh);
    const target = need ? Math.min(maxTop, Math.max(0, cur.top - 0.12 * vh)) : top;
    if (independent) {
      const heading = pageTargetsRef.current.get(cur.page);
      const gliding = pageGlidesRef.current.has(cur.page);
      if (Math.abs(target - top) >= 1 && !(gliding && heading !== undefined && Math.abs(heading - target) < 1)) {
        pageTargetsRef.current.set(cur.page, target);
        glidePage(cur.page, target);
      }
    }
    const targetTop = independent ? viewport.scrollTop : target;

    const cw = viewport.clientWidth;
    const left = viewport.scrollLeft;
    const maxLeft = Math.max(0, viewport.scrollWidth - cw);
    const range = pageMeasures[cur.page];
    let targetLeft = left;
    const inRow = geometry.pages.length > 1 && geometry.pages[0].row === geometry.pages[geometry.pages.length - 1].row;
    if (page && range && inRow && page.width + 2 * GUTTER_PX <= cw) {
      // A row of pages: slide steadily with playback, so the next page is in
      // view before it's reached (see rowScrollLeft). Never past the current
      // measure, though, in a view too narrow for two pages.
      const t = (scorePosition.writtenIndex - range.first + scorePosition.fraction) / range.count;
      const slide = Math.min(rowScrollLeft(geometry.pages, cur.page + t, cw, GUTTER_PX), cur.left - GUTTER_PX);
      targetLeft = Math.min(maxLeft, Math.max(0, slide));
    } else if (cursor.lineX < left + 40 || cursor.lineX > left + cw - 40) {
      // Pages wider than the view: keep the cursor across from the left third.
      targetLeft = Math.min(maxLeft, Math.max(0, cursor.lineX - cw / 3));
    }

    if (Math.abs(targetTop - top) >= 1) {
      glideTo(viewport, targetTop, targetLeft, glideRef);
    } else if (Math.abs(targetLeft - left) >= 1) {
      // The steady slide moves a little each frame: straight there, no glide.
      // A big move (a seek, a repeat) still glides.
      if (Math.abs(targetLeft - left) < 48 && !glideRef.current) viewport.scrollLeft = targetLeft;
      else glideTo(viewport, targetTop, targetLeft, glideRef);
    }
  }, [geometry, followPaused, playing, unfolded, pageMeasures, glidePage]);
  useLayoutEffect(() => {
    onFrameRef.current = (p) => { placeCursorLine(p); follow(p); };
    placeCursorLine(livePositionRef.current);
    follow(livePositionRef.current);
  }, [follow, placeCursorLine, cursor]);

  // Scrolling, swiping or wheeling pauses follow.
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const pause = () => {
      lastUserScrollRef.current = Date.now();
      setFollowPaused(true);
      // The reader takes over: stop any follow jump in progress.
      cancelGlide(glideRef);
      for (const p of Array.from(pageGlidesRef.current.keys())) cancelPageGlide(pageGlidesRef.current, p);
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

  // Pages side by side: the wheel, a one-finger drag or the keys scroll one
  // page up and down (the one under the pointer; the keys, the current one).
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const pageAt = (clientX: number): number => {
      const g = geometryRef.current;
      const layer = zoomLayerRef.current;
      if (!g?.independent || !layer) return -1;
      const x = clientX - layer.getBoundingClientRect().left;
      const views = viewsRef.current.views;
      let best = -1;
      g.pages.forEach((pg, i) => {
        const v = views[i];
        if (!v?.shown || !v.scrolls || x < pg.left || x >= pg.left + pg.width) return;
        if (best < 0 || v.z > views[best].z) best = i;
      });
      return best;
    };
    const scrollPage = (p: number, dy: number) => {
      cancelPageGlide(pageGlidesRef.current, p);
      const scrolls = pageScrollRef.current;
      scrolls[p] = (scrolls[p] ?? 0) + dy;
      applyViewsRef.current();
    };
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      const p = pageAt(e.clientX);
      if (p < 0) return;
      e.preventDefault();
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? viewport.clientHeight : 1;
      scrollPage(p, e.deltaY * unit);
    };
    let drag: { page: number; x: number; y: number; vertical: boolean | null } | null = null;
    const onTouchStart = (e: TouchEvent) => {
      const t = e.touches[0];
      drag = e.touches.length === 1 && t ? { page: pageAt(t.clientX), x: t.clientX, y: t.clientY, vertical: null } : null;
    };
    const onTouchMove = (e: TouchEvent) => {
      const t = e.touches[0];
      if (!drag || drag.page < 0 || e.touches.length !== 1 || !t) return;
      if (drag.vertical === null) {
        const dx = Math.abs(t.clientX - drag.x);
        const dy = Math.abs(t.clientY - drag.y);
        if (Math.max(dx, dy) < TAP_SLOP_PX) return;
        drag.vertical = dy > dx;
      }
      if (!drag.vertical) return;
      e.preventDefault();
      scrollPage(drag.page, drag.y - t.clientY);
      drag.y = t.clientY;
    };
    const onTouchEnd = () => { drag = null; };
    const onKey = (e: KeyboardEvent) => {
      const g = geometryRef.current;
      if (!g?.independent) return;
      const vh = viewport.clientHeight;
      const steps: Record<string, number> = { ArrowDown: 40, ArrowUp: -40, PageDown: 0.9 * vh, PageUp: -0.9 * vh, End: Infinity, Home: -Infinity };
      const dy = steps[e.key];
      if (dy === undefined) return;
      e.preventDefault();
      const p = Math.max(0, viewsRef.current.page);
      if (!g.pages[p]) return;
      const now = pageScrollRef.current[p] ?? 0;
      scrollPage(p, Number.isFinite(dy) ? dy : (dy > 0 ? maxPageScroll(g.pages[p], vh) - now : -now));
    };
    viewport.addEventListener('wheel', onWheel, { passive: false });
    viewport.addEventListener('touchstart', onTouchStart, { passive: true });
    viewport.addEventListener('touchmove', onTouchMove, { passive: false });
    viewport.addEventListener('touchend', onTouchEnd);
    viewport.addEventListener('touchcancel', onTouchEnd);
    viewport.addEventListener('keydown', onKey);
    return () => {
      viewport.removeEventListener('wheel', onWheel);
      viewport.removeEventListener('touchstart', onTouchStart);
      viewport.removeEventListener('touchmove', onTouchMove);
      viewport.removeEventListener('touchend', onTouchEnd);
      viewport.removeEventListener('touchcancel', onTouchEnd);
      viewport.removeEventListener('keydown', onKey);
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
    let originX = 0;
    let originY = 0;
    const preview = (next: number, clientX: number, clientY: number) => {
      const layer = zoomLayerRef.current;
      const rect = viewport.getBoundingClientRect();
      originX = viewport.scrollLeft + (clientX - rect.left);
      originY = viewport.scrollTop + (clientY - rect.top);
      pending = next;
      if (layer) {
        layer.style.transformOrigin = `${originX}px ${originY}px`;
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
      if (g) anchorRef.current = anchorAt(g, originX, originY, viewport.scrollLeft, viewport.scrollTop);
      setZoom(next);
    };
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const base = pending || zoomRef.current;
      preview(clampZoom(base * Math.exp(-e.deltaY * 0.01)), e.clientX, e.clientY);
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
      const midX = (e.touches[0].clientX + e.touches[1].clientX) / 2;
      const midY = (e.touches[0].clientY + e.touches[1].clientY) / 2;
      preview(clampZoom(startZoom * (dist(e.touches) / startDist)), midX, midY);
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
  const loopAnchorRef = useRef<number | null>(null);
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
    // The page on top where it was pressed, as it's shown: moved by `off`
    // scrolled on its own, faded out (two pages).
    const views = viewsRef.current.geometry === geometry ? viewsRef.current.views : [];
    let p = -1;
    geometry.pages.forEach((pg, i) => {
      const v = views[i] ?? { off: 0, clipTop: 0, clipBottom: 0, shown: true, z: 0, scrolls: true };
      const inside = v.shown && x >= pg.left && x < pg.left + pg.width
        && y >= pg.top + v.off + v.clipTop && y < pg.top + v.off + pg.height - v.clipBottom;
      if (inside && (p < 0 || v.z > (views[p]?.z ?? 0))) p = i;
    });
    if (p < 0) return;
    const page = geometry.pages[p];
    const xIn = (x - page.left) / geometry.scale;
    const written = engine.measureAt(p, xIn, (y - (views[p]?.off ?? 0) - page.top) / geometry.scale);
    if (written < 0 || beatTimes.length === 0) return;
    // To the start of the measure. Desktop: shift-click loops from the last
    // clicked measure (or the playhead's) through it.
    const desktop = window.matchMedia('(pointer: fine)').matches;
    const anchor = e.shiftKey && desktop ? (loopAnchorRef.current ?? beatPointAt(audio.clock.currentTime, beatTimes).played) : null;
    const played = Math.max(0, Math.min(
      anchor !== null ? playedNear(written, anchor, unfolded) : firstPlayedIndex(written, unfolded),
      beatTimes.length - 1,
    ));
    if (anchor !== null) {
      const loop = measureLoop(anchor, played, beatTimes, audio.clock.duration);
      if (loop) audio.setLoop(loop.a, loop.b);
      return;
    }
    loopAnchorRef.current = played;
    const t = beatStart({ played, beat: 0 }, beatTimes);
    if (t !== null) audio.seek(t);
    setFollowPaused(false);
  }, [geometry, engine, beatTimes, unfolded, audio]);

  const resumeFollow = useCallback(() => setFollowPaused(false), []);
  const showFollow = followPaused && status === 'ready';
  useEffect(() => { onFollowPaused?.(showFollow ? resumeFollow : null); }, [onFollowPaused, showFollow, resumeFollow]);

  return (
    <div className="relative h-full w-full">
      <div
        ref={viewportRef}
        tabIndex={0}
        className="h-full w-full overflow-auto bg-gray-700 outline-none"
        // Pages side by side scroll up and down each on its own (see the page views).
        style={{
          touchAction: geometry?.independent ? 'pan-x' : 'pan-x pan-y',
          overscrollBehavior: 'contain',
          overflowY: geometry?.independent ? 'hidden' : undefined,
        }}
        onPointerDown={onPointerDown}
        onMouseDown={(e) => { if (e.shiftKey) e.preventDefault(); }}
        onPointerUp={onPointerUp}
      >
        <div
          ref={zoomLayerRef}
          className="relative"
          style={{ width: geometry?.width ?? '100%', height: geometry?.height ?? '100%' }}
        >
          <div ref={pagesLayerRef} style={{ position: 'absolute', inset: 0 }}>
            {geometry?.pages.map((page, p) => (
              <div
                key={p}
                ref={(el) => { pageElsRef.current[p] = el; }}
                style={{ position: 'absolute', left: page.left, top: page.top, width: page.width, height: page.height }}
              >
                {/* The paper. Inverted pages are black paper, not a filter over the page:
                    a filter (or a blend) on something this big makes iOS
                    composite it whole, and a long score in Fit width is one
                    very tall page. */}
                <div
                  style={{
                    position: 'absolute',
                    inset: 0,
                    background: invert ? '#000' : '#fff',
                    boxShadow: geometry.mode !== 'fit-width' ? '0 1px 6px rgba(0,0,0,0.45)' : undefined,
                  }}
                />
                {/* Loop and cursor ride on their page, so a scrolled page takes them along.
                    The loop is on the paper, under the ink (the tiles have no paper of their own). */}
                {loopRects.filter((r) => r.page === p).map((r) => (
                  <div
                    key={r.key}
                    className="pointer-events-none absolute"
                    style={{
                      left: r.left - page.left,
                      top: r.top - page.top,
                      width: r.width,
                      height: r.height,
                      background: shade.fill,
                      borderLeft: r.isStart ? `2px solid ${shade.edge}` : undefined,
                      borderRight: r.isEnd ? `2px solid ${shade.edge}` : undefined,
                    }}
                  />
                ))}
                {Array.from({ length: Math.ceil(page.height / TILE_PX) }, (_, t) => (
                  <div
                    key={t}
                    data-page={p}
                    data-tile={t}
                    style={{
                      position: 'absolute',
                      left: 0,
                      top: t * TILE_PX,
                      width: page.width,
                      height: Math.min(TILE_PX, page.height - t * TILE_PX),
                      // Each tile inverts its own ink: white on the black paper.
                      filter: invert ? 'invert(1) hue-rotate(180deg)' : undefined,
                    }}
                  />
                ))}
                {cursor && cursor.box.page === p && (
                  <>
                    <div
                      className="pointer-events-none absolute rounded-sm"
                      style={{
                        left: cursor.box.beat - 4 - page.left,
                        top: cursor.box.top - page.top,
                        width: cursor.right - cursor.box.beat + 4,
                        height: cursor.box.height,
                        background: 'rgba(34,211,238,0.14)',
                      }}
                    />
                    <div
                      ref={cursorLineRef}
                      className="pointer-events-none absolute"
                      style={{
                        left: cursor.lineX - 1 - page.left,
                        top: cursor.box.top - page.top,
                        width: 2,
                        height: cursor.box.height,
                        background: '#22D3EE',
                        boxShadow: '0 0 6px rgba(34,211,238,0.6)',
                      }}
                    />
                  </>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
      {showFollow && !onFollowPaused && (
        <button
          onClick={resumeFollow}
          // On a tablet held upright, top center: the bottom corner holds the notes' Add button.
          className="absolute bottom-3 right-3 z-20 rounded-full bg-cyan-600 px-3 py-1.5 text-sm font-medium text-white shadow-lg hover:bg-cyan-500 tab-up:bottom-auto tab-up:right-auto tab-up:left-1/2 tab-up:top-3 tab-up:-translate-x-1/2 tab-up:px-4 tab-up:py-2 tab-up:text-[15px]"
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

/**
 * Frees the pixels of the canvases in `el` now. iOS keeps a canvas's memory
 * until it's collected, which can be long after it's dropped, and tiles come
 * and go fast while the view jumps around a long score.
 */
function releaseCanvases(el: HTMLElement): void {
  for (const c of Array.from(el.getElementsByTagName('canvas'))) {
    c.width = 0;
    c.height = 0;
  }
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
 * The measure at content (`pickX`, `pickY`): on the page across from `pickX`
 * (the nearest, between pages), the first whose box reaches past `pickY`;
 * and where it sits in a view scrolled to (`scrollLeft`, `scrollTop`).
 */
function anchorAt(g: Geometry, pickX: number, pickY: number, scrollLeft: number, scrollTop: number): Anchor | null {
  let page = -1;
  let best = Infinity;
  g.pages.forEach((pg, i) => {
    const d = pickX < pg.left ? pg.left - pickX : pickX > pg.left + pg.width ? pickX - pg.left - pg.width : 0;
    if (d < best) { best = d; page = i; }
  });
  const row = g.pages[page]?.row;
  for (let i = 0; i < g.measures.length; i++) {
    const m = g.measures[i];
    // Stacked pages share a column, so any page will do; in a row, only this one.
    if (!m || (g.pages[m.page]?.row === row && m.page !== page)) continue;
    if (m.top + m.height > pickY) return { written: i, viewY: m.top - scrollTop, viewX: m.left - scrollLeft };
  }
  return null;
}

/** A page's view with two pages on screen: a page coming in is stacked over the one going. */
function turnView(role: TurnRole): PageView {
  switch (role) {
    case 'current':
      return { off: 0, clipTop: 0, clipBottom: 0, shown: true, z: 1, scrolls: true };
    case 'other':
      return { off: 0, clipTop: 0, clipBottom: 0, shown: true, z: 3, scrolls: true };
    case 'leaving':
      return { off: 0, clipTop: 0, clipBottom: 0, shown: false, z: 2, scrolls: false };
    default:
      return { off: 0, clipTop: 0, clipBottom: 0, shown: false, z: 0, scrolls: false };
  }
}

/** How far page `page` can scroll down on its own in a view `viewHeight` tall (a gutter below it). */
function maxPageScroll(page: SpreadPage, viewHeight: number): number {
  return Math.max(0, page.top + page.height + GUTTER_PX - viewHeight);
}

function cancelPageGlide(glides: Map<number, number>, p: number): void {
  const frame = glides.get(p);
  if (frame !== undefined) cancelAnimationFrame(frame);
  glides.delete(p);
}
