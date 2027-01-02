import { lazy, memo, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { GearIcon } from '../phone/icons';
import { focusEdgeLeft } from '../../utils/focusEdge';
import { useTransportStore } from '../../store/transportStore';
import { useSongStore } from '../../store/songStore';
import { useBandStore } from '../../store/bandStore';
import { useSheetMusicStore } from '../../store/sheetMusicStore';
import { usePanelMinimizeStore } from '../../store/panelMinimizeStore';
import { useMarkerEditorStore } from '../../store/markerEditorStore';
import { useAudioEngine } from '../../hooks/useAudioEngine';
import { useIsTabletPortrait, useMediaQuery } from '../../hooks/useMediaQuery';
import { songScoreFiles } from './scoreFiles';
import {
  initialHiddenPartIds, loadSheetMusicSongState, saveSheetMusicSongState, type SavedSheetMusicSongState,
} from '../../utils/sheetMusicSongStorage';
import type { UnfoldedStep } from '../../audio/unfoldRepeats';
import { beatPointAt, beatStart, firstPlayedIndex, measureLoop, PAST_END, playedNear } from './scorePosition';
import { scorePositionFor, useScoreTiming } from './useScorePosition';
import { useLoopSpans } from './useLoopSpans';
import { applyScoreJumps, tapScoreMeasures } from './scoreJumps';
import type { ContinuousPanel, PartInfo } from './EngravedStripRenderer';
import { placePanel, type PanelBox } from './continuousPanelPlacement';
import { PartsPicker } from './PartsMenu';
import { TransposeControl } from './TransposeControl';

// Drawn by MuseScore's own engraving engine, loaded on demand.
const EngravedStripRenderer = lazy(() => import('./EngravedStripRenderer').then((m) => ({ default: m.EngravedStripRenderer })));

// Sheet music full screen (the page view with a docked transport), loaded when opened.
const ScoreFullView = lazy(() => import('./page/ScoreFullView').then((m) => ({ default: m.ScoreFullView })));

/** Pixels to nudge the left focus point right of the waveform's left edge.
 *  Keep in sync with the same constant in `LyricsDisplay.tsx` so the
 *  lyric reading point, karaoke playhead, and window-mode first bar all
 *  line up vertically. */
const FOCUS_LEFT_NUDGE_PX = 24;

/** Pixels to extend the window-mode right boundary beyond the waveform's
 *  right edge. Only affects window mode; karaoke doesn't use the right
 *  boundary. Clamped to the scroll-host viewport. */
const FOCUS_RIGHT_NUDGE_PX = 32;

/** Fixed leading pad (px) reserved inside the scroll host before the
 *  first note. Passed to the renderer as `leadingPadPx`. Using a viewport fraction would shrink on
 *  resize and shift every cached `measureXs` value — so every measure
 *  in the score is a fixed px constant. */
const LEADING_PAD_PX = 180;

const PLAYHEAD_COLOR = '#22D3EE';

interface OverlayState {
  /** Playhead x in the viewport; null hides it (past the score's end) */
  cursorPx: number | null;
  /** Window mode's current-measure box */
  bbox: { leftPx: number; widthPx: number } | null;
  /** Window mode's grayed left edge, and where its grayed right part starts */
  grayLeftPx: number;
  grayRightStartPx: number | null;
  panelBox: PanelBox | null;
}

/** Latest overlay state, with setters that skip unchanged values, for
 *  ScrollingScore to write from its sync and StripOverlay to show. */
function createOverlayStore() {
  const store = {
    state: { cursorPx: 0, bbox: null, grayLeftPx: 0, grayRightStartPx: null, panelBox: null } as OverlayState,
    listener: null as ((s: OverlayState) => void) | null,
    /** StripOverlay listens while it's mounted */
    listen(fn: (s: OverlayState) => void) {
      store.listener = fn;
      fn(store.state);
      return () => { if (store.listener === fn) store.listener = null; };
    },
    put(patch: Partial<OverlayState>) {
      const prev = store.state;
      const keys = Object.keys(patch) as (keyof OverlayState)[];
      if (keys.every((k) => sameValue(prev[k], patch[k]))) return;
      store.state = { ...prev, ...patch };
      store.listener?.(store.state);
    },
    setCursorPx: (cursorPx: number | null) => store.put({ cursorPx }),
    setBbox: (bbox: OverlayState['bbox']) => store.put({ bbox }),
    setTrainGrayLeftPx: (grayLeftPx: number) => store.put({ grayLeftPx }),
    setTrainGrayRightStartPx: (grayRightStartPx: number | null) => store.put({ grayRightStartPx }),
    setPanelBox: (panelBox: PanelBox | null) => store.put({ panelBox }),
  };
  return store;
}
type OverlayStore = ReturnType<typeof createOverlayStore>;

/** Equal values, or flat objects with equal fields */
function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  const ka = Object.keys(a);
  if (ka.length !== Object.keys(b).length) return false;
  return ka.every((k) => (a as Record<string, unknown>)[k] === (b as Record<string, unknown>)[k]);
}

/** What moves with the playhead, re-rendering alone as the song plays.
 *  All children use `top: 0; bottom: 0` so they stretch to the wrapper's
 *  auto-sized height: the playhead line and bbox span the full rendered
 *  score, however tall it ends up. */
const StripOverlay = memo(function StripOverlay({ store, showPlayhead, setPanelHost }: {
  store: OverlayStore;
  showPlayhead: boolean;
  setPanelHost: (el: HTMLDivElement | null) => void;
}) {
  const [s, setS] = useState(store.state);
  useLayoutEffect(() => store.listen(setS), [store]);
  return (
    <>
      {/* Playhead line — full-system height, toggleable. Hidden (cursorPx
          null) when playback has advanced past the last rendered measure.
          Above the sticky preamble, so nothing can cover it. */}
      {showPlayhead && s.cursorPx !== null && (
        <div style={{
          position: 'absolute', top: 0, bottom: 0,
          left: s.cursorPx - 1, width: 2,
          background: PLAYHEAD_COLOR, opacity: 0.9,
          boxShadow: `0 0 6px rgba(34,211,238,0.6)`,
          pointerEvents: 'none', zIndex: 7,
        }} />
      )}
      {/* Window-mode bbox — spans the current measure */}
      {s.bbox && (
        <div style={{
          position: 'absolute', top: 4, bottom: 4,
          left: s.bbox.leftPx, width: s.bbox.widthPx,
          background: 'rgba(34,211,238,0.15)',
          borderRadius: 2, pointerEvents: 'none', zIndex: 4,
        }} />
      )}
      {/* Window-mode grayed prev-bar tail on the left */}
      {s.grayLeftPx > 0 && (
        <div style={{
          position: 'absolute', top: 0, bottom: 0,
          left: 0, width: s.grayLeftPx,
          background: 'rgba(255,255,255,0.5)',
          borderRight: '1px dashed rgba(107,159,214,0.5)',
          pointerEvents: 'none', zIndex: 3,
        }} />
      )}
      {/* Window-mode grayed next-page region on the right */}
      {s.grayRightStartPx != null && (
        <div style={{
          position: 'absolute', top: 0, bottom: 0,
          left: Math.max(0, s.grayRightStartPx), right: 0,
          background: 'rgba(255,255,255,0.5)',
          borderLeft: '1px dashed rgba(107,159,214,0.5)',
          pointerEvents: 'none', zIndex: 3,
        }} />
      )}
      {/* MuseScore's continuous panel: the staff names, then the clef, key
          and time signature in force, changing as the music does. Sticky:
          it rides over the score's own header as it scrolls, then stays at
          the strip's left edge. It never reaches the reading point (if it's
          too wide, the start of the names is cut off). */}
      {s.panelBox && (
        <div style={{
          position: 'absolute', top: 0, bottom: 0,
          left: s.panelBox.left, width: s.panelBox.width,
          overflow: 'hidden', pointerEvents: 'none', zIndex: 6,
          background: '#fff',
        }}>
          <div ref={setPanelHost} style={{ position: 'absolute', top: 0, left: s.panelBox.offset }} />
        </div>
      )}
    </>
  );
});


/**
 * Scrolling-sheet-music panel. Renders the current song's MusicXML if the
 * song config carries a `sheetMusicUrl`; otherwise renders nothing.
 *
 * Sync model (decided in the docs-site UX post):
 *   - Cursor granularity is **always measure**: we lerp linearly between
 *     consecutive measure taps, ignoring beat-level tap jitter.
 *   - Two user-facing tracking modes: karaoke (fixed playhead, scrolling
 *     score, no bbox) and window (static N-bar page with grayed prev/next
 *     margins, bbox spans the current measure).
 *   - Playhead line is always rendered full-system height, 2 px wide,
 *     colored with a soft glow so it's visible with or without the bbox.
 *
 * Sync plumbing mirrors `LyricsDisplay`: `useScorePosition` reads the
 * transport position via a Zustand selector (no RAF loop) and turns it into
 * a measure and a fraction through it; scroll / bbox state follows in a
 * useEffect on that.
 *
 * `inEditor`: shown inside the beat map editor (desktop). The cursor follows
 * the editor's draft beat map, so each measure tapped moves it on; the strip
 * uses its own, smaller zoom and a capped height, and has no full screen.
 *
 * `noStrip`: only the full screen view, as on a phone (a tablet held upright,
 * whose player has the sheet music button).
 */
export function ScrollingScore({ inEditor = false, noStrip = false }: { inEditor?: boolean; noStrip?: boolean } = {}) {
  const song = useSongStore((s) => s.selectedSong);
  const currentBand = useBandStore((s) => s.currentBand);
  const playing = useTransportStore((s) => s.playing);
  const engine = useAudioEngine();
  const trackingMode = useSheetMusicStore((s) => s.trackingMode);
  const mainZoom = useSheetMusicStore((s) => s.scoreZoom);
  const editorZoom = useSheetMusicStore((s) => s.editorScoreZoom);
  const scoreZoom = inEditor ? editorZoom : mainZoom;
  const showPlayhead = useSheetMusicStore((s) => s.showPlayhead);
  const setTrackingMode = useSheetMusicStore((s) => s.setTrackingMode);
  const setMainZoom = useSheetMusicStore((s) => s.setScoreZoom);
  const setEditorZoom = useSheetMusicStore((s) => s.setEditorScoreZoom);
  const setScoreZoom = inEditor ? setEditorZoom : setMainZoom;
  // In the beat map editor the draft beat map drives the cursor.
  const draftTapMap = useMarkerEditorStore((s) => s.tapMap);
  const tapMapOverride = inEditor ? draftTapMap : undefined;
  const setShowPlayhead = useSheetMusicStore((s) => s.setShowPlayhead);

  const [measureXs, setMeasureXs] = useState<number[]>([]);
  /** Unfolded playback order derived from the MusicXML's repeat / jump
   *  markers. Maps the "audio-side" unfolded index `u` → the written
   *  measure `srcIndex` we should use to look up an x-pixel in `measureXs`.
   *  Empty array when the score has no repeats (or the parser failed) —
   *  in that case callers fall back to `srcIdx = u`. */
  const [scoreOrder, setUnfolded] = useState<UnfoldedStep[]>([]);
  /** The order the recording goes through the score: `scoreOrder` with the
   *  beat map's links (vamps, cuts) applied. What everything below follows. */
  const unfolded = useMemo(
    () => applyScoreJumps(scoreOrder, Math.max(0, measureXs.length - 1), tapMapOverride ?? song?.tapMap),
    [scoreOrder, measureXs.length, tapMapOverride, song?.tapMap],
  );
  // In the beat map editor the timeline numbers its measure markers by the score's order.
  const setEditorScoreOrder = useMarkerEditorStore((s) => s.setScoreOrder);
  const writtenCount = Math.max(0, measureXs.length - 1);
  useEffect(() => {
    if (!inEditor || writtenCount === 0) return;
    setEditorScoreOrder({ steps: scoreOrder, writtenCount });
    return () => setEditorScoreOrder(null);
  }, [inEditor, scoreOrder, writtenCount, setEditorScoreOrder]);
  // ...and highlights the score measure the selected marker shows.
  const editorSelected = useMarkerEditorStore((s) => s.selectedIndex);
  const highlightMeasure = useMemo(() => {
    if (!inEditor || editorSelected === null || writtenCount === 0) return null;
    const n = tapScoreMeasures(draftTapMap, { steps: scoreOrder, writtenCount })[editorSelected];
    return n == null ? null : n - 1;
  }, [inEditor, editorSelected, draftTapMap, scoreOrder, writtenCount]);
  const { measureTimes, beatTimes, holdAtLast } = useScoreTiming(tapMapOverride);
  const loopSpans = useLoopSpans(unfolded, Math.max(0, measureXs.length - 1), tapMapOverride);
  const [scrollHost, setScrollHost] = useState<HTMLDivElement | null>(null);
  // What moves with the playhead (the playhead, the measure box, the grayed
  // edges, the panel) lives in StripOverlay, so each frame re-renders only
  // that and not this whole component.
  const [overlay] = useState(createOverlayStore);
  const { setCursorPx, setBbox, setTrainGrayLeftPx, setTrainGrayRightStartPx, setPanelBox } = overlay;
  const [windowAnchor, setWindowAnchor] = useState(0);
  /** MuseScore's continuous panel (staff names, then the clef, key and time
   *  signature in force), from the renderer, and where it's shown. */
  const [panel, setPanel] = useState<ContinuousPanel | null>(null);
  const panelRef = useRef<ContinuousPanel | null>(null);
  useEffect(() => { panelRef.current = panel; }, [panel]);
  const panelWidthRef = useRef(0);
  /** Host div for the panel's canvas. Stored via a ref callback so we get a
   *  re-render when it mounts/unmounts (the overlay is conditionally
   *  rendered, so it can appear after the panel arrived). */
  const [panelHost, setPanelHost] = useState<HTMLDivElement | null>(null);
  /** Incremented on window resize / scroll-host resize. Used as a sync-effect
   *  dependency so window-mode re-derives how many bars fit when the
   *  viewport changes (browser resize, mobile rotate, etc.). */
  const [resizeTick, setResizeTick] = useState(0);
  /** Last `resizeTick` value the sync effect acted on. Used to detect a
   *  viewport reflow and release the scroll lock — the user's "intentional
   *  scroll position" is measured in pixels on a specific layout, so it
   *  no longer applies after a resize. Without this, a manual scroll
   *  mid-playback freezes the playhead / bbox in their pre-resize
   *  viewport coordinates even after the window changes size. */
  const lastResizeTickRef = useRef(0);
  /** Instrument parts discovered from the MusicXML. */
  const [parts, setParts] = useState<PartInfo[]>([]);
  /** Subset of part ids the user has hidden. Empty = show all. */
  const [hiddenPartIds, setHiddenPartIds] = useState<Set<string>>(new Set());
  /** Half steps the sheet music is transposed by (not the audio). Not saved: each song opens as written. */
  const [transpose, setTranspose] = useState(0);
  // Full screen open state is shared: on phones the transport's sheet music button opens it.
  const fullViewOpen = useSheetMusicStore((s) => s.fullViewOpen);
  const setFullViewOpen = useSheetMusicStore((s) => s.setFullViewOpen);
  /** Wide enough for the scrolling strip (Tailwind's md). Narrower, there
   *  is no strip (it's never loaded): the transport's sheet music button
   *  opens the full screen view instead. */
  const wide = useMediaQuery('(min-width: 768px)');
  /** Touch screens (phones, tablets) don't load the strip under an open full
   *  screen view: rotating a phone to landscape made it "wide" and started
   *  the strip loading behind the overlay. Mouse-driven screens keep it, so
   *  closing full screen there is instant. */
  const touchScreen = useMediaQuery('(pointer: coarse)');
  // Held upright, a tablet shows and hides the strip from the player's sheet music button.
  const tabletPortrait = useIsTabletPortrait();
  // The strip under an open full screen view isn't seen, so it waits and
  // catches up on close, rather than transposing a second score each click.
  const [stripTranspose, setStripTranspose] = useState(transpose);
  if (!fullViewOpen && stripTranspose !== transpose) setStripTranspose(transpose);
  // Close it if the panel goes away (an editor opened), so it doesn't pop up again later.
  useEffect(() => () => setFullViewOpen(false), [setFullViewOpen]);
  const fullViewOpenRef = useRef(false);
  useEffect(() => { fullViewOpenRef.current = fullViewOpen; }, [fullViewOpen]);
  const expandButtonRef = useRef<HTMLButtonElement | null>(null);
  const closeFullView = useCallback(() => {
    setFullViewOpen(false);
    // Give focus back to what opened it.
    requestAnimationFrame(() => expandButtonRef.current?.focus());
  }, [setFullViewOpen]);
  // F opens or closes it (not while typing, and not with modifier keys).
  // Not in the beat map editor, which has no full screen.
  useEffect(() => {
    if (inEditor) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'f' && e.key !== 'F') return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target;
      if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement) return;
      if (t instanceof HTMLElement && t.isContentEditable) return;
      e.preventDefault();
      if (fullViewOpenRef.current) closeFullView();
      else setFullViewOpen(true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [closeFullView, setFullViewOpen, inEditor]);
  /** Gear-panel open state + click-outside container ref. */
  const [settingsMenuOpen, setSettingsMenuOpen] = useState(false);
  const settingsMenuRef = useRef<HTMLDivElement | null>(null);
  /** The part selection saved for the current song (null: none saved),
   *  waiting for the score's parts to be known in `handleParts`. Null when
   *  nothing is pending. While non-null, the save effect is paused so the
   *  initial empty-Set reset can't overwrite stored state. */
  const pendingSavedPartsRef = useRef<{ saved: SavedSheetMusicSongState | null } | null>(null);

  // --- Scroll-ahead + click-to-jump refs (mirrors LyricsDisplay's pattern) ---
  /** Last `scrollLeft` we wrote programmatically. The scroll listener
   *  compares actual-vs-expected to tell our own writes from user input. */
  const expectedScrollLeftRef = useRef(0);
  /** True while the user has scrolled ahead/behind and auto-scroll is frozen. */
  const scrollLockedRef = useRef(false);
  /** Release the lock once live playback reaches this measure index. */
  const resumeAtMeasureRef = useRef(-1);
  /** Window-mode only: frozen anchor during the lock so the page doesn't
   *  auto-advance while the user is looking ahead. */
  const lockedAnchorRef = useRef(0);
  /** Latest `focusLeftPx` computed inside the sync effect, mirrored so the
   *  scroll listener can derive the reading-point content-x without
   *  re-querying the waveform rect. */
  const focusLeftPxRef = useRef(0);
  /** Latest `cursorContentX` (playhead in scroll-host content coords) and
   *  current-measure range, mirrored so the scroll listener can refresh
   *  viewport-local state (playhead, bbox) when the user scrolls while
   *  paused — the sync effect is keyed on `position` and doesn't re-run
   *  on pause-scrolls. */
  const cursorContentXRef = useRef(0);
  const measureRangeRef = useRef<{ left: number; width: number } | null>(null);
  /** True when the live playback position has advanced past the last
   *  rendered measure (tapMap has more measures than the score). Read by
   *  the scroll listener so a pause-scroll past the end doesn't restore
   *  the playhead / bbox from their stale content-x refs. */
  const pastEndRef = useRef(false);
  /** Mirror of `playing` so listeners read the latest value without
   *  re-subscribing on every flip. */
  const playingRef = useRef(false);
  useEffect(() => { playingRef.current = playing; }, [playing]);

  // Click-vs-drag bookkeeping for click-to-jump.
  const pointerDownXRef = useRef<number | null>(null);
  const draggingRef = useRef(false);
  const suppressClickRef = useRef(false);
  /** The beat last clicked: the in point a shift-click loops from. */
  /** The last clicked measure (played index): a shift-click loops from it. */
  const loopAnchorRef = useRef<number | null>(null);
  /** Where a measure's beats sit on the strip, from the renderer. */

  // The song's score files (bare filenames in its own folder only, so a song
  // config can't point the player at another host). The original MuseScore
  // file, when the song keeps one, is what gets drawn; the .mxl gives the
  // repeat structure.
  const scoreFiles = useMemo(() => songScoreFiles(currentBand?.id, song), [song, currentBand]);
  const sheetMusicUrl = scoreFiles?.mxlUrl;

  const handleMeasureXs = useCallback((xs: number[]) => setMeasureXs(xs), []);
  const handleUnfoldedOrder = useCallback((steps: UnfoldedStep[]) => setUnfolded(steps), []);
  const handleParts = useCallback((ps: PartInfo[]) => {
    setParts(ps);
    const pending = pendingSavedPartsRef.current;
    if (!pending || ps.length === 0) return;
    pendingSavedPartsRef.current = null;
    setHiddenPartIds(initialHiddenPartIds(ps, pending.saved));
  }, []);

  // Compute the visible-part set that drives the renderer. Memoized so
  // the renderer's visibility effect only re-fires when selection
  // genuinely changes, not on every parent re-render.
  const visiblePartIds = useMemo(() => {
    const s = new Set<string>();
    for (const p of parts) if (!hiddenPartIds.has(p.id)) s.add(p.id);
    return s;
  }, [parts, hiddenPartIds]);

  // Mount the panel's canvas in its overlay.
  useEffect(() => {
    if (!panelHost) return;
    if (panel) panelHost.replaceChildren(panel.canvas);
    else panelHost.replaceChildren();
  }, [panelHost, panel]);

  // Place a new panel (a new score, zoom or part selection) right away,
  // not only on the next tick or scroll.
  useEffect(() => {
    if (!scrollHost) return;
    panelWidthRef.current = 0;
    setPanelBox(placePanel(panel, scrollHost.scrollLeft, focusLeftPxRef.current, panelWidthRef));
    // It's drawn in the score worker: place it again when an answer changes its width.
    return panel?.subscribe(() => {
      setPanelBox(placePanel(panel, scrollHost.scrollLeft, focusLeftPxRef.current, panelWidthRef));
    });
  }, [panel, scrollHost, setPanelBox]);

  // Reset the window anchor whenever the song changes
  useEffect(() => { setWindowAnchor(0); }, [sheetMusicUrl]);

  // On pause or mode-switch, drop any scroll lock so the next sync tick
  // snaps the viewport back to the live playback position. Mirrors
  // LyricsDisplay's pause-clear behavior.
  useEffect(() => {
    if (playing) return;
    scrollLockedRef.current = false;
    resumeAtMeasureRef.current = -1;
  }, [playing]);
  useEffect(() => {
    scrollLockedRef.current = false;
    resumeAtMeasureRef.current = -1;
  }, [trackingMode]);

  // Reset the parts list + selection on song change so stale part ids
  // from the previous score don't leak into the new one's visibility.
  // Also seed `pendingSavedPartsRef` from localStorage so `handleParts`
  // can re-apply the user's last selection for this song once the renderer
  // finishes discovering the parts.
  useEffect(() => {
    setParts([]);
    setHiddenPartIds(new Set());
    setTranspose(0);
    setUnfolded([]);
    const songId = song?.id;
    pendingSavedPartsRef.current = { saved: songId ? loadSheetMusicSongState(songId) : null };
  }, [sheetMusicUrl, song?.id]);

  // Debounced save of the per-song parts selection. Skipped while a
  // load is pending (ref non-null) so the transient empty-Set state
  // from the reset doesn't overwrite the stored value, and skipped
  // before parts are discovered so we don't persist a meaningless
  // empty state on first mount.
  useEffect(() => {
    const songId = song?.id;
    if (!songId) return;
    if (pendingSavedPartsRef.current) return;
    if (parts.length === 0) return;
    const handle = setTimeout(() => {
      saveSheetMusicSongState(songId, {
        hiddenPartIds: Array.from(hiddenPartIds),
        sourceHiddenPartIds: parts.filter((p) => p.hiddenInSource).map((p) => p.id),
      });
    }, 500);
    return () => clearTimeout(handle);
  }, [song?.id, hiddenPartIds, parts]);

  // Close the settings (gear) dropdown when clicking outside it.
  useEffect(() => {
    if (!settingsMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      const el = settingsMenuRef.current;
      if (el && !el.contains(e.target as Node)) setSettingsMenuOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [settingsMenuOpen]);

  // Track scroll-host + waveform sizes so the window-bars-per-page
  // calculation updates on browser resize / device rotation / layout shift.
  // The waveform is the source of truth for the window's left/right edges —
  // we align the sheet-music window to it so bars sit directly above their
  // corresponding region in the waveform.
  //
  // Three triggers: a ResizeObserver on scrollHost + the waveform (catches
  // element-level reflows), a window `resize` listener (catches viewport
  // reflows that don't change the observed elements' box sizes — some
  // browsers don't re-fire RO on those), and an `orientationchange` for
  // mobile rotation. Without the window listener, paused playback after
  // a resize leaves the playhead and bbox stuck at their old viewport
  // coords because the sync effect is keyed on `resizeTick`.
  useEffect(() => {
    if (!scrollHost) return;
    let waveformEl: Element | null = null;
    const bump = () => {
      // Re-query the waveform on every bump so if it re-mounts we pick
      // up the new element (and re-observe it below).
      const fresh = document.querySelector('[data-waveform-timeline]');
      if (fresh && fresh !== waveformEl) {
        if (waveformEl) ro.unobserve(waveformEl);
        ro.observe(fresh);
        waveformEl = fresh;
      }
      setResizeTick((n) => n + 1);
    };
    const ro = new ResizeObserver(bump);
    ro.observe(scrollHost);
    bump();
    window.addEventListener('resize', bump);
    window.addEventListener('orientationchange', bump);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', bump);
      window.removeEventListener('orientationchange', bump);
    };
  }, [scrollHost]);

  // Sync: runs on every transport position update, from a store
  // subscription rather than a re-render, and writes only to the scroll
  // position and StripOverlay.
  useEffect(() => {
    if (!scrollHost || measureXs.length < 2) return;
    const writtenCount = measureXs.length - 1;
    const sync = (position: number) => {
    const scorePosition = scorePositionFor(position, measureTimes, unfolded, writtenCount, holdAtLast);

    // `mIdx` is the PLAYED (unfolded) measure index, which the tapMap is
    // keyed to; `srcIdx` is the WRITTEN measure it shows, which `measureXs`
    // is keyed to (see `scorePosition.ts`).
    let mIdx = 0;
    let srcIdx = 0;
    let cursorContentX: number;
    if (scorePosition === PAST_END) {
      // Past the end of the rendered score (the tapMap has more measures
      // than the score). Leave scroll where it is, hide the playhead, and
      // drop the window-mode bbox, rather than snapping to the top.
      pastEndRef.current = true;
      setCursorPx(null);
      setBbox(null);
      measureRangeRef.current = null;
      setPanelBox(placePanel(panelRef.current, scrollHost.scrollLeft, focusLeftPxRef.current, panelWidthRef));
      return;
    }
    if (scorePosition) {
      pastEndRef.current = false;
      mIdx = scorePosition.playedIndex;
      srcIdx = scorePosition.writtenIndex;
      // Slide across the current written measure, to its closing barline.
      // On a repeat or jump the cursor then snaps to the next played measure
      // at its downbeat, instead of sliding through the music in between.
      const x0 = measureXs[srcIdx] ?? 0;
      const x1 = measureXs[srcIdx + 1] ?? x0;
      cursorContentX = x0 + scorePosition.fraction * (x1 - x0);
    } else {
      // No tapMap measures: fall back to the first measure's x and freeze
      cursorContentX = measureXs[0] ?? 0;
    }

    cursorContentXRef.current = cursorContentX;

    // A viewport reflow (browser resize / rotate / layout shift) breaks
    // the user's "intentional scroll position" — whatever pixel offset
    // they scrolled to no longer anchors the same measure. Clear the
    // lock so the non-locked branch below re-centers on the live
    // playhead against the new waveform edges.
    if (lastResizeTickRef.current !== resizeTick) {
      lastResizeTickRef.current = resizeTick;
      scrollLockedRef.current = false;
      resumeAtMeasureRef.current = -1;
    }

    // Release scroll lock once live playback reaches the scrolled-to measure.
    // Backward scroll releases immediately (live mIdx already >= resume).
    if (scrollLockedRef.current && mIdx >= resumeAtMeasureRef.current) {
      scrollLockedRef.current = false;
      resumeAtMeasureRef.current = -1;
    }
    const locked = scrollLockedRef.current;

    const viewport = scrollHost.clientWidth;

    // The waveform's bounding rect is the source of truth for the focus
    // point in *both* modes: karaoke uses its left edge as the playhead
    // position; window mode uses its left and right edges as the bar
    // window's boundaries. Falls back to sensible defaults if the
    // waveform isn't in the DOM yet (initial render / no song selected).
    //
    // A small rightward offset (FOCUS_LEFT_NUDGE_PX) is applied to the
    // LEFT edge only — the karaoke playhead / first bar sits just right
    // of the waveform's left edge, giving some breathing room before the
    // first measure. Must stay in sync with LyricsDisplay's identical
    // nudge so the two focus points still line up vertically.
    const waveformEl = document.querySelector('[data-waveform-timeline]') as HTMLElement | null;
    const hostRect = scrollHost.getBoundingClientRect();
    let focusLeftPx = LEADING_PAD_PX;
    let focusRightPx = viewport;
    if (waveformEl) {
      const wfRect = waveformEl.getBoundingClientRect();
      // The waveform's left edge on desktop; further left on tablets.
      focusLeftPx = Math.max(0, (focusEdgeLeft() ?? wfRect.left) - hostRect.left);
      focusRightPx = Math.min(viewport, wfRect.right - hostRect.left + FOCUS_RIGHT_NUDGE_PX);
    }
    focusLeftPx = Math.min(focusLeftPx + FOCUS_LEFT_NUDGE_PX, focusRightPx - 40);
    // Mirror focusLeftPx into the ref so the scroll listener can derive the
    // reading-point content-x without re-querying the waveform rect.
    focusLeftPxRef.current = focusLeftPx;

    if (trackingMode === 'karaoke') {
      // Fixed playhead at the waveform's left edge; score scrolls under it.
      // When the user has scrolled ahead, freeze the viewport and let the
      // playhead drift across it (same formula window mode uses below).
      if (!locked) {
        const nextScrollLeft = Math.max(0, cursorContentX - focusLeftPx);
        expectedScrollLeftRef.current = nextScrollLeft;
        scrollHost.scrollLeft = nextScrollLeft;
        setCursorPx(focusLeftPx);
      } else {
        setCursorPx(cursorContentX - scrollHost.scrollLeft);
      }
      setBbox(null); // karaoke: no bbox, just the playhead line
      measureRangeRef.current = null;
      setTrainGrayLeftPx(0);
      setTrainGrayRightStartPx(null);
    } else {
      // Window mode:
      // - The first bar's left barline is anchored at the waveform's left
      //   edge (converted into scroll-host-local viewport coords). The
      //   last fully-fit measure ends at or before the waveform's right
      //   edge. Everything outside that window is grayed.
      //
      // Indexing: `anchor`, `bars`, and `mIdx` are all in UNFOLDED space.
      // `measureXs` lookups convert through the unfold table so a repeat
      // revisits the same on-screen measure when the audio loops.
      const usableWidth = Math.max(1, focusRightPx - focusLeftPx);

      let anchor = locked ? lockedAnchorRef.current : windowAnchor;
      let bars = barsFittingFromAnchor(anchor, usableWidth, measureXs, unfolded);

      if (!locked) {
        if (mIdx < anchor) {
          // Seek backward — jump to a page that starts at mIdx
          anchor = mIdx;
          bars = barsFittingFromAnchor(anchor, usableWidth, measureXs, unfolded);
          setWindowAnchor(anchor);
        } else if (mIdx >= anchor + bars) {
          // Forward progress — walk page-by-page because each page has its
          // own bars-count (real measures vary in rendered width)
          let safety = 200;
          const totalLen = unfolded.length > 0 ? unfolded.length : measureXs.length - 1;
          while (mIdx >= anchor + bars && safety-- > 0 && anchor + bars < totalLen) {
            anchor = anchor + bars;
            bars = barsFittingFromAnchor(anchor, usableWidth, measureXs, unfolded);
          }
          setWindowAnchor(anchor);
        }
      }

      const srcAnchor = unfolded.length > 0 ? (unfolded[anchor]?.srcIndex ?? anchor) : anchor;
      const srcAnchorEnd = unfolded.length > 0
        ? (unfolded[anchor + bars]?.srcIndex ?? (srcAnchor + bars))
        : (anchor + bars);
      const anchorX = measureXs[srcAnchor] ?? 0;
      if (!locked) {
        // Scroll so the first bar's barline sits at the waveform's left edge
        const nextScrollLeft = Math.max(0, anchorX - focusLeftPx);
        expectedScrollLeftRef.current = nextScrollLeft;
        scrollHost.scrollLeft = nextScrollLeft;
      }
      setCursorPx(cursorContentX - scrollHost.scrollLeft);
      // Bbox spans the current written measure (snappiness: measure,
      // anchor: start). Always uses `srcIdx + 1` for the right edge
      // rather than `srcIdxNext` — on a jump those disagree and the
      // bbox would collapse or invert.
      const measureLeft = measureXs[srcIdx] ?? cursorContentX;
      const measureRight = measureXs[srcIdx + 1] ?? (measureLeft + 120);
      const measureWidth = Math.max(20, measureRight - measureLeft);
      measureRangeRef.current = { left: measureLeft, width: measureWidth };
      setBbox({
        leftPx: measureLeft - scrollHost.scrollLeft,
        widthPx: measureWidth,
      });
      // Grayed left: 0 → waveform's left edge
      setTrainGrayLeftPx(focusLeftPx);
      // Grayed right: from the right edge of the last full-fit bar to the
      // viewport's right edge — also clamped to start no earlier than the
      // waveform's right edge so it shows any content that bleeds past.
      const rightEndX = measureXs[srcAnchorEnd];
      const rightEndInViewport = rightEndX != null ? rightEndX - scrollHost.scrollLeft : focusRightPx;
      setTrainGrayRightStartPx(Math.min(rightEndInViewport, focusRightPx));
    }

    // The continuous panel: sticky at the strip's left edge, never reaching
    // the reading point (the karaoke playhead, or the window's first bar).
    setPanelBox(placePanel(panelRef.current, scrollHost.scrollLeft, focusLeftPxRef.current, panelWidthRef));
    };
    sync(useTransportStore.getState().position);
    return useTransportStore.subscribe((st, prev) => {
      if (st.position !== prev.position) sync(st.position);
    });
  }, [
    scrollHost, measureXs, measureTimes, holdAtLast,
    trackingMode, windowAnchor, resizeTick, playing, unfolded,
    setCursorPx, setBbox, setTrainGrayLeftPx, setTrainGrayRightStartPx, setPanelBox,
  ]);

  // Latest-value refs so the scroll-host event handlers (attached once per
  // scrollHost) always see fresh `measureXs`, `measureTimes`, `trackingMode`,
  // and `engine` without needing to re-subscribe on every render.
  const measureXsRef = useRef(measureXs);
  const measureTimesRef = useRef(measureTimes);
  const beatTimesRef = useRef(beatTimes);
  useEffect(() => { beatTimesRef.current = beatTimes; }, [beatTimes]);
  const unfoldedRef = useRef(unfolded);
  const trackingModeRef = useRef(trackingMode);
  const engineRef = useRef(engine);
  useEffect(() => { unfoldedRef.current = unfolded; }, [unfolded]);
  useEffect(() => { measureXsRef.current = measureXs; }, [measureXs]);
  useEffect(() => { measureTimesRef.current = measureTimes; }, [measureTimes]);
  useEffect(() => { trackingModeRef.current = trackingMode; }, [trackingMode]);
  useEffect(() => { engineRef.current = engine; }, [engine]);

  // Detect user scroll (wheel, trackpad, scrollbar drag, keyboard, touch).
  // We can't distinguish source, so we compare actual scrollLeft against
  // the last value we wrote programmatically. A mismatch > 1 px means the
  // user scrolled.
  //
  // While playing: enter the lock and record the "resume at" measure from
  // the current reading point so auto-scroll resumes once playback catches
  // up. The sync effect's locked branch handles viewport updates.
  //
  // While paused: the sync effect is keyed on `position` and won't re-run
  // for a scroll, so imperatively refresh the sticky preamble, playhead,
  // and bbox from `scrollLeft` + the mirrored content-space refs. No lock —
  // pause → play re-runs the sync effect and snaps back to the live position.
  useEffect(() => {
    if (!scrollHost) return;
    const onScroll = () => {
      const delta = Math.abs(scrollHost.scrollLeft - expectedScrollLeftRef.current);
      const isUserScroll = delta >= 1;
      if (isUserScroll && playingRef.current) {
        scrollLockedRef.current = true;
        const xs = measureXsRef.current;
        if (xs.length >= 2) {
          const contentX = scrollHost.scrollLeft + focusLeftPxRef.current;
          const writtenIdx = findMeasureAtX(contentX, xs);
          // resumeAtMeasureRef and lockedAnchorRef are compared against
          // `mIdx` (PLAYED index) in the sync effect, so convert the
          // scrolled-to WRITTEN measure to its first played occurrence.
          const unfoldedIdx = firstPlayedIndex(writtenIdx, unfoldedRef.current);
          resumeAtMeasureRef.current = unfoldedIdx;
          if (trackingModeRef.current === 'window') lockedAnchorRef.current = unfoldedIdx;
        }
      }
      if (!playingRef.current) {
        setPanelBox(placePanel(panelRef.current, scrollHost.scrollLeft, focusLeftPxRef.current, panelWidthRef));
        if (!pastEndRef.current) {
          setCursorPx(cursorContentXRef.current - scrollHost.scrollLeft);
          const range = measureRangeRef.current;
          if (range) {
            setBbox({
              leftPx: range.left - scrollHost.scrollLeft,
              widthPx: range.width,
            });
          }
        }
      }
    };
    scrollHost.addEventListener('scroll', onScroll, { passive: true });
    return () => scrollHost.removeEventListener('scroll', onScroll);
  }, [scrollHost, setCursorPx, setBbox, setPanelBox]);

  // Click-to-jump: click anywhere inside the scroll host → seek to the
  // start (downbeat) of the clicked measure. Distinguishes click from drag
  // with a 4-px move threshold, mirroring LyricsDisplay's VerticalTrack so
  // a user-initiated scroll that ends with a release doesn't fire a seek.
  const CLICK_DRAG_THRESHOLD_PX = 4;
  useEffect(() => {
    if (!scrollHost) return;
    const onPointerDown = (e: PointerEvent) => {
      pointerDownXRef.current = e.clientX;
      draggingRef.current = false;
    };
    const onPointerMove = (e: PointerEvent) => {
      if (pointerDownXRef.current === null) return;
      if (Math.abs(e.clientX - pointerDownXRef.current) > CLICK_DRAG_THRESHOLD_PX) {
        draggingRef.current = true;
      }
    };
    const onPointerUp = () => {
      if (draggingRef.current) {
        suppressClickRef.current = true;
        setTimeout(() => { suppressClickRef.current = false; }, 0);
      }
      pointerDownXRef.current = null;
      draggingRef.current = false;
    };
    const onClick = (e: MouseEvent) => {
      if (suppressClickRef.current) return;
      const xs = measureXsRef.current;
      const times = measureTimesRef.current;
      const uf = unfoldedRef.current;
      if (xs.length < 2 || times.length === 0) return;
      const hostRect = scrollHost.getBoundingClientRect();
      const contentX = (e.clientX - hostRect.left) + scrollHost.scrollLeft;
      const writtenIdx = findMeasureAtX(contentX, xs);
      // Beat map editor, linking: the click picks the score measure the
      // selected tap shows, instead of seeking.
      const editor = useMarkerEditorStore.getState();
      if (inEditor && editor.linkingScore && editor.selectedIndex !== null) {
        editor.setScoreMeasure(editor.selectedIndex, writtenIdx);
        return;
      }
      const eng = engineRef.current;
      const bt = beatTimesRef.current;
      if (!eng || bt.length === 0) return;
      // `findMeasureAtX` returns a WRITTEN measure index; the tapMap is keyed
      // in PLAYED order, so resolve it to a played occurrence: the first one
      // for a click (otherwise clicking m.9 on a score with repeats seeks to
      // the 9th *played* measure), the one nearest the in point for a
      // shift-click.
      const desktop = window.matchMedia('(pointer: fine)').matches;
      const looping = e.shiftKey && desktop;
      const anchor = looping ? (loopAnchorRef.current ?? beatPointAt(eng.clock.currentTime, bt).played) : null;
      const played = Math.max(0, Math.min(
        anchor !== null ? playedNear(writtenIdx, anchor, uf) : firstPlayedIndex(writtenIdx, uf),
        bt.length - 1,
      ));
      if (anchor !== null) {
        // Loop from the last clicked measure (or the playhead's) through this one.
        const loop = measureLoop(anchor, played, bt, eng.clock.duration);
        if (loop) eng.setLoop(loop.a, loop.b);
        return;
      }
      // To the start of the measure.
      loopAnchorRef.current = played;
      const t = beatStart({ played, beat: 0 }, bt);
      if (t !== null) eng.seek(t);
    };
    scrollHost.addEventListener('pointerdown', onPointerDown);
    scrollHost.addEventListener('pointermove', onPointerMove);
    scrollHost.addEventListener('pointerup', onPointerUp);
    scrollHost.addEventListener('pointercancel', onPointerUp);
    scrollHost.addEventListener('click', onClick);
    // A shift-click (loop out point) shouldn't also extend a text selection.
    const onMouseDown = (e: MouseEvent) => { if (e.shiftKey) e.preventDefault(); };
    scrollHost.addEventListener('mousedown', onMouseDown);
    return () => {
      scrollHost.removeEventListener('mousedown', onMouseDown);
      scrollHost.removeEventListener('pointerdown', onPointerDown);
      scrollHost.removeEventListener('pointermove', onPointerMove);
      scrollHost.removeEventListener('pointerup', onPointerUp);
      scrollHost.removeEventListener('pointercancel', onPointerUp);
      scrollHost.removeEventListener('click', onClick);
    };
  }, [scrollHost, inEditor]);

  if (!sheetMusicUrl) return null;

  const fullView = !inEditor && fullViewOpen && scoreFiles && song && (
    <Suspense fallback={null}>
      <ScoreFullView
        title={song.title}
        files={scoreFiles}
        parts={parts}
        hiddenPartIds={hiddenPartIds}
        onHiddenPartIdsChange={setHiddenPartIds}
        transpose={transpose}
        onTransposeChange={setTranspose}
        onParts={handleParts}
        repeatAfterDcDs={song.repeatAfterDcDs ?? false}
        onClose={closeFullView}
      />
    </Suspense>
  );

  // Phones: no strip. The transport's sheet music button opens the full
  // screen view (pages re-wrapped to the screen). The full screen view is
  // always the last child, in the same place whichever way it goes, so
  // rotating a phone (which flips `wide`) doesn't rebuild it.
  const showStrip = wide && !noStrip && !(fullViewOpen && touchScreen);
  if (!showStrip) return <>{null}{fullView}</>;

  // Loading-only placeholder height. Once the score is rendered the
  // scroll host auto-sizes to the SVG, so this only controls the
  // height of the "loading…" spinner area, not the final layout.
  const minRenderHeight = Math.max(80, 100 * scoreZoom);
  const overlayEls = <StripOverlay store={overlay} showPlayhead={showPlayhead} setPanelHost={setPanelHost} />;

  return (
    <>
    {/* On wider screens the score sits on the band's color as a sheet,
        inset with rounded corners, not a white band cut edge to edge. */}
    <div className={`relative border-b border-gray-800 shrink-0 md:border-0 md:mx-3 md:rounded-lg md:shadow-[0_2px_10px_rgb(0_0_0/0.25)] ${inEditor ? 'md:mt-0 md:mb-0' : 'md:mt-1 md:mb-3'}`}>
      {/* The strip's buttons — absolutely positioned in the top-right so
          the score renders flush with the top of the panel. The
          wrapper itself sits above the score (z-index) and does NOT
          scroll with it — it's a sibling of the scroll host, not a
          child. */}
        <div className="absolute top-1 right-1 z-40 flex items-center gap-1 text-xs tab:top-2 tab:right-2 tab:gap-2">
          {scoreFiles && song && !inEditor && (
            <button
              ref={expandButtonRef}
              onClick={() => setFullViewOpen(true)}
              // On a tablet, a named pill that stands out against the page.
              className="flex items-center justify-center gap-2 rounded p-1 text-gray-400 hover:bg-gray-800 hover:text-gray-200 tab:h-11 tab:rounded-full tab:bg-gray-900 tab:px-4 tab:text-sm tab:font-semibold tab:text-gray-50 tab:shadow-[0_2px_8px_rgb(0_0_0/0.35)] tab:active:bg-gray-800"
              title="Full screen sheet music (F)"
              aria-label="Full screen sheet music"
              data-help="View in full screen {F}"
              data-help-at="left"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="15 3 21 3 21 9" /><polyline points="9 21 3 21 3 15" />
                <line x1="21" y1="3" x2="14" y2="10" /><line x1="3" y1="21" x2="10" y2="14" />
              </svg>
              <span aria-hidden="true" className="hidden tab:inline">Full screen</span>
            </button>
          )}
          <div ref={settingsMenuRef} className="relative">
            <button
              onClick={() => setSettingsMenuOpen((v) => !v)}
              className="flex items-center justify-center rounded p-1 text-gray-400 hover:bg-gray-800 hover:text-gray-200 tab:h-11 tab:w-11 tab:rounded-full tab:bg-gray-900 tab:text-gray-50 tab:shadow-[0_2px_8px_rgb(0_0_0/0.35)] tab:active:bg-gray-800"
              title="Sheet music settings"
              aria-label="Sheet music settings"
              aria-expanded={settingsMenuOpen}
              data-help="Parts, transpose and zoom"
            >
              <GearIcon />
            </button>
            {settingsMenuOpen && (
              <div
                className="theme-default absolute right-0 top-full mt-1 z-50 w-56 rounded border border-gray-700 bg-gray-900 p-2 shadow-lg text-gray-200 tab:w-80 tab:rounded-xl tab:p-3 tab:text-[15px]"
                role="menu"
              >
                {/* Tracking mode */}
                <div className="mb-2 tab:mb-4">
                  <div className="mb-1 text-[10px] uppercase tracking-wide text-gray-500 tab:text-xs tab:text-gray-400">Tracking mode</div>
                  <div className="flex gap-1">
                    <button
                      onClick={() => setTrackingMode('karaoke')}
                      className={`flex-1 px-2 py-0.5 tab:py-2.5 tab:min-h-11 rounded tab:rounded-lg ${trackingMode === 'karaoke' ? 'bg-blue-600 text-accent-ink' : 'bg-gray-800 text-gray-300 hover:bg-gray-700'}`}
                      title="Score scrolls smoothly under a fixed playback cursor"
                    >continuous</button>
                    <button
                      onClick={() => setTrackingMode('window')}
                      className={`flex-1 px-2 py-0.5 tab:py-2.5 tab:min-h-11 rounded tab:rounded-lg ${trackingMode === 'window' ? 'bg-blue-600 text-accent-ink' : 'bg-gray-800 text-gray-300 hover:bg-gray-700'}`}
                      title="Show a page of measures at a time; advance when filled"
                    >windowed</button>
                  </div>
                </div>

                {/* Playhead */}
                <div className="mb-2 tab:mb-4">
                  <div className="mb-1 text-[10px] uppercase tracking-wide text-gray-500 tab:text-xs tab:text-gray-400">Playhead</div>
                  <div className="flex gap-1">
                    <button
                      onClick={() => setShowPlayhead(true)}
                      className={`flex-1 px-2 py-0.5 tab:py-2.5 tab:min-h-11 rounded tab:rounded-lg ${showPlayhead ? 'bg-blue-600 text-accent-ink' : 'bg-gray-800 text-gray-300 hover:bg-gray-700'}`}
                      title="Show the vertical line marking current playback"
                    >show</button>
                    <button
                      onClick={() => setShowPlayhead(false)}
                      className={`flex-1 px-2 py-0.5 tab:py-2.5 tab:min-h-11 rounded tab:rounded-lg ${!showPlayhead ? 'bg-blue-600 text-accent-ink' : 'bg-gray-800 text-gray-300 hover:bg-gray-700'}`}
                      title="Hide the vertical line marking current playback"
                    >hide</button>
                  </div>
                </div>

                {/* Transpose */}
                <div className="mb-2 tab:mb-4">
                  <div className="mb-1 text-[10px] uppercase tracking-wide text-gray-500 tab:text-xs tab:text-gray-400">Transpose (sheet music only)</div>
                  <TransposeControl
                    value={transpose}
                    onChange={setTranspose}
                    buttonClass="px-2 py-0.5 tab:py-2.5 tab:min-h-11 rounded tab:rounded-lg bg-gray-800 text-gray-300 hover:bg-gray-700"
                    stretch
                  />
                </div>

                {/* Zoom */}
                <div>
                  <div className="mb-1 flex items-center justify-between text-[10px] uppercase tracking-wide text-gray-500 tab:text-xs tab:text-gray-400">
                    <span>Zoom</span>
                    <span className="tabular-nums text-gray-300">{(scoreZoom * 100).toFixed(0)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0.6}
                    max={1.5}
                    step={0.05}
                    value={scoreZoom}
                    onChange={(e) => setScoreZoom(parseFloat(e.target.value))}
                    className="w-full tab:h-11"
                    title="Scale the score"
                  />
                </div>

                {/* Parts */}
                {parts.length > 0 && (
                  <div className="mt-2">
                    <div className="mb-1 flex items-center justify-between text-[10px] uppercase tracking-wide text-gray-500 tab:text-xs tab:text-gray-400">
                      <span>Parts</span>
                      <span className="tabular-nums text-gray-300">{parts.length - hiddenPartIds.size}/{parts.length}</span>
                    </div>
                    <PartsPicker parts={parts} hiddenPartIds={hiddenPartIds} onApply={setHiddenPartIds} />
                  </div>
                )}
              </div>
            )}
          </div>
          {!(tabletPortrait && !inEditor) && <button
            onClick={() => inEditor
              ? useSheetMusicStore.getState().setEditorScoreVisible(false)
              : usePanelMinimizeStore.getState().minimizePanel('sheet')}
            className="flex items-center justify-center rounded p-1 text-gray-400 hover:bg-gray-800 hover:text-gray-200"
            title={inEditor ? 'Hide sheet music' : 'Minimize sheet music'}
            aria-label={inEditor ? 'Hide sheet music' : 'Minimize sheet music'}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <line x1="5" y1="19" x2="19" y2="19" />
            </svg>
          </button>}
        </div>
      {/* The rounded corners clip here, not on the wrapper above, so the
          settings menu can drop below a short score. In the
          editor a tall score (many staves) scrolls inside a capped height
          instead of pushing the section list and tap pads away. */}
      <div className={`md:rounded-lg md:overflow-hidden ${inEditor ? 'max-h-[32vh] !overflow-y-auto overscroll-contain' : ''}`}>
      <div style={{ position: 'relative' }}>
        {scoreFiles && (
          <Suspense fallback={<div style={{ minHeight: minRenderHeight, background: '#fff', borderRadius: 6 }} />}>
            <EngravedStripRenderer
              files={scoreFiles}
              height={minRenderHeight}
              zoom={scoreZoom}
              leadingPadPx={LEADING_PAD_PX}
              onScrollHost={setScrollHost}
              onMeasureXs={handleMeasureXs}
              onPanel={setPanel}
              onParts={handleParts}
              onUnfoldedOrder={handleUnfoldedOrder}
              visiblePartIds={visiblePartIds}
              repeatAfterDcDs={song?.repeatAfterDcDs ?? false}
              transpose={stripTranspose}
              loopSpans={loopSpans}
              measureNumbers={inEditor}
              highlightMeasure={highlightMeasure}
            />
          </Suspense>
        )}
        {/* Overlay — sibling of the scroll host (NOT inside it) so the
            playhead stays fixed to the viewport instead of scrolling with
            the score content. `inset: 0` stretches it to the wrapper's
            auto-sized height so the playhead line + bbox span the full
            rendered score, no matter how many staves it has. */}
        <div style={{
          position: 'absolute',
          inset: 0,
          pointerEvents: 'none',
        }}>
          {overlayEls}
        </div>
      </div>
      </div>
    </div>
    {fullView}
    </>
  );
}

/**
 * Binary search `measureXs` for the measure that contains content-x `x`:
 * the largest index `i` where `measureXs[i] <= x`. Clamped to valid measure
 * indices — preamble clicks (x before the first barline) map to 0; trailing
 * clicks (x past the last barline) map to the last measure.
 *
 * `measureXs` has length `numMeasures + 1` — the final entry is the
 * end-of-last-measure, so valid start-indices are `[0, length - 2]`.
 */
function findMeasureAtX(x: number, measureXs: number[]): number {
  if (measureXs.length < 2) return 0;
  const lastStart = measureXs.length - 2;
  if (x <= measureXs[0]) return 0;
  if (x >= measureXs[lastStart]) return lastStart;
  let lo = 0;
  let hi = lastStart;
  while (lo < hi) {
    const mid = (lo + hi + 1) >>> 1;
    if (measureXs[mid] <= x) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/**
 * How many measures starting at `anchor` fully fit inside `usablePx`?
 * A measure fits if its right barline is within `usablePx` of its left.
 * The first measure that doesn't fully fit becomes the anchor of the next
 * page — it is **not** included in this page. Always returns at least 1
 * so pathologically narrow viewports still render something.
 *
 * `anchor` is indexed in UNFOLDED space when `unfolded` is non-empty;
 * otherwise it's a written-measure index (back-compat). Width for each
 * step is derived from the written-measure x-pixels by translating each
 * unfolded step's `srcIndex` through `measureXs`.
 */
function barsFittingFromAnchor(
  anchor: number,
  usablePx: number,
  measureXs: number[],
  unfolded: UnfoldedStep[],
): number {
  if (measureXs.length < 2) return 1;
  const useUnfold = unfolded.length > 0;
  const total = useUnfold ? unfolded.length : measureXs.length - 1;
  if (anchor >= total) return 1;
  const srcAt = (u: number): number => useUnfold
    ? (unfolded[u]?.srcIndex ?? u)
    : u;
  const anchorX = measureXs[srcAt(anchor)] ?? 0;
  const available = Math.max(1, usablePx);
  let fits = 0;
  for (let n = 1; anchor + n <= total; n++) {
    const srcNext = srcAt(anchor + n);
    const rightX = measureXs[srcNext];
    if (rightX == null) break;
    if (rightX - anchorX > available) break;
    fits = n;
  }
  const remaining = total - anchor;
  return Math.max(1, Math.min(fits, remaining));
}
