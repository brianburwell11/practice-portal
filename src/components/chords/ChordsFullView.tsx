import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { buildChart, pdfTitle, type ChartItem } from '../../audio/chordChart';
import { foldChart, foldRows, slotKey, type ChartRow, type ChartSlot, type FoldedChart } from '../../audio/chordFold';
import { chartLoopShades, type BarShade } from '../../audio/chordLoop';
import { LOOP_SHADE } from '../sheet/loopSpans';
import { displayChord } from '../../audio/chordSymbols';
import { ChordName } from './ChordName';
import type { ChordEvent } from '../../audio/chordsTypes';
import { useAudioEngine } from '../../hooks/useAudioEngine';
import { useBandTheme } from '../../hooks/useBandTheme';
import { useIsTabletPortrait, useMediaQuery } from '../../hooks/useMediaQuery';
import { useWakeLock } from '../../hooks/useWakeLock';
import { useSongStore } from '../../store/songStore';
import { useTransportStore } from '../../store/transportStore';
import { MAX_SHEET_ZOOM, MIN_SHEET_ZOOM, useChordsStore } from '../../store/chordsStore';
import { useLyricsStore } from '../../store/lyricsStore';
import { CompactTransport } from '../transport/CompactTransport';
import { IrealExportPanel } from './IrealExportPanel';
import { ChordLyricsSheet } from './ChordLyricsSheet';
import { NotesLayer } from '../notes/NotesLayer';
import { CheckIcon } from '../phone/icons';
import { PhoneSpeed } from '../phone/PhoneSpeed';
import { Sheet, SHEET_ROW, SheetDivider } from '../phone/Sheet';
import { TabletMixerTray } from '../phone/TabletMixerTray';
import { PhoneScoreHeader, PhoneScorePlayer } from '../sheet/page/PhoneScoreChrome';

const isTouchScreen = () => typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;

/**
 * Chords full screen: the whole song as a chart, opened from the chord lane
 * the way the sheet music strip opens its page view. The compact transport
 * stays docked at the bottom; Escape closes. Print (or save as PDF) prints
 * the chart black on white, without the app around it.
 *
 * On a tablet held upright it's laid out like the phone's full screen sheet
 * music: close, the song and its options on top, the options in a sheet, and
 * the player docked below, with the speed and the mixer in trays over it.
 */
export function ChordsFullView({ chords, onClose }: { chords: ChordEvent[]; onClose: () => void }) {
  const song = useSongStore((s) => s.selectedSong);
  const [touch] = useState(isTouchScreen);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  useWakeLock(useTransportStore((s) => s.playing));
  useDialogKeys(dialogRef, onClose);

  const items = useMemo(
    () => buildChart(chords, song?.tapMap, song?.timeSignatureMap),
    [chords, song?.tapMap, song?.timeSignatureMap],
  );
  const title = song?.title ?? 'Chords';
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const { follow, resume } = useFollow(scrollRef);
  const [exportOpen, setExportOpen] = useState(false);
  const lyrics = useLyricsStore((s) => s.lines);
  const hasLyrics = lyrics.some((l) => l.text.trim() && !l.instrumental);
  const savedLayout = useChordsStore((s) => s.layout);
  const setLayout = useChordsStore((s) => s.setLayout);
  const layout = hasLyrics ? savedLayout : 'chart';
  usePrintTitle(pdfTitle(song?.title, song?.artist, layout === 'lyrics'));
  const fold = useChordsStore((s) => s.fold);
  const setFold = useChordsStore((s) => s.setFold);
  const zoom = useChordsStore((s) => s.zoom);
  const setZoom = useChordsStore((s) => s.setZoom);
  const folded = useMemo(() => foldChart(items, fold), [items, fold]);
  const tablet = useIsTabletPortrait();
  // Opened outside the page, so on a tablet it puts the band's colors on itself.
  const theme = useBandTheme();
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [speedOpen, setSpeedOpen] = useState(false);
  const [mixerOpen, setMixerOpen] = useState(false);
  const closeSpeed = useCallback(() => setSpeedOpen(false), []);

  const btn = 'rounded px-2 py-1 bg-gray-800 text-gray-200 hover:bg-gray-700';

  return createPortal(
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={`Chords: ${title}`}
      tabIndex={-1}
      data-help-scope
      data-chords-print-root
      // On a tablet its own sheets (z-50) open over it.
      className={`fixed inset-0 flex flex-col outline-none animate-screen-in ${tablet ? 'z-[45]' : 'z-[90] bg-gray-950 text-sm text-gray-200'}`}
      style={tablet ? { ...(theme?.vars as CSSProperties | undefined), backgroundColor: 'var(--band-bg, var(--color-page))', color: theme?.ink } : undefined}
    >
      <PrintPage />
      {tablet ? (
        <div data-print-hide className="relative">
          <PhoneScoreHeader title={title} what="chords" onClose={onClose} onOptions={() => setOptionsOpen(true)} />
          {exportOpen && <IrealExportPanel items={items} fold={fold} onClose={() => setExportOpen(false)} />}
        </div>
      ) : <div
        data-print-hide
        className="relative flex flex-wrap items-center gap-2 border-b border-gray-800 px-3 py-1.5"
        style={{ paddingTop: 'max(0.375rem, env(safe-area-inset-top))' }}
      >
        {/* On a phone the title has its own line (cut short with … if long),
            and the controls wrap onto the lines below it. */}
        <h2 className="w-full min-w-0 truncate font-medium text-gray-100 sm:mr-auto sm:w-auto" data-sheet-title>{title}</h2>
        {layout === 'chart' && (
          <label className="flex cursor-pointer items-center gap-1.5 text-gray-300" data-help="Fold repeats, or show every bar as played">
            <input type="checkbox" checked={fold} onChange={(e) => setFold(e.target.checked)} className="accent-blue-500" />
            Fold repeats
          </label>
        )}
        <ZoomControl zoom={zoom} onZoom={setZoom} />
        {hasLyrics && (
          <div className="flex overflow-hidden rounded bg-gray-800" role="group" aria-label="Layout" data-help="Bars, or chords over the lyrics">
            {(['chart', 'lyrics'] as const).map((l) => (
              <button
                key={l}
                className={`px-2 py-1 ${layout === l ? 'bg-gray-600 text-gray-50' : 'text-gray-300 hover:bg-gray-700'}`}
                onClick={() => setLayout(l)}
                aria-pressed={layout === l}
              >
                {l === 'chart' ? 'Chart' : 'Lyrics'}
              </button>
            ))}
          </div>
        )}
        <ExportMenu
          buttonClass={btn}
          irealOpen={exportOpen}
          onIreal={() => setExportOpen(true)}
          onCloseIreal={() => setExportOpen(false)}
        />
        <button
          className="rounded p-1.5 text-gray-400 hover:bg-gray-800 hover:text-gray-100"
          onClick={onClose}
          aria-label="Close full screen chords"
          title="Close (Esc)"
          data-help="Close full screen {Esc}"
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
            <line x1="6" y1="6" x2="18" y2="18" /><line x1="18" y1="6" x2="6" y2="18" />
          </svg>
        </button>
        {exportOpen && <IrealExportPanel items={items} fold={fold} onClose={() => setExportOpen(false)} />}
      </div>}

      <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={scrollRef}
        data-print-scroll
        className="min-h-0 flex-1 overflow-auto px-3 py-4 sm:px-6"
        // Playing from a bar or line brings follow back.
        onClickCapture={(e) => {
          if ((e.target as HTMLElement).closest('[data-chart-bar], [data-lyric-line]')) resume();
        }}
      >
        {/* Zoom scales the chart or lyrics, on screen and printed; the width it
            fills stays the page's, so zooming in fits fewer words a line. */}
        <div className="mx-auto max-w-5xl" style={{ zoom }} data-sheet-zoom={zoom}>
          <header className="mb-4">
            <h1 className="text-xl font-semibold text-gray-100">{title}</h1>
            <p className="text-gray-400">
              {[song?.artist, song?.key && `Key of ${song.key}`].filter(Boolean).join(' · ')}
            </p>
          </header>
          {layout === 'lyrics'
            ? <ChordLyricsSheet chords={chords} lines={lyrics} tapMap={song?.tapMap} follow={follow} />
            : <ChordChart items={items} folded={folded} fold={fold} follow={follow} />}
        </div>
      </div>
      {!follow && (
        <button
          type="button"
          onClick={resume}
          // On a tablet held upright, top center: the bottom corner holds the notes' Add button.
          className="absolute bottom-3 right-3 z-20 rounded-full bg-cyan-600 px-3 py-1.5 text-sm font-medium text-white shadow-lg hover:bg-cyan-500 tab-up:bottom-auto tab-up:right-auto tab-up:left-1/2 tab-up:top-3 tab-up:-translate-x-1/2 tab-up:px-4 tab-up:py-2 tab-up:text-[15px]"
          data-print-hide
          data-follow
        >
          Follow
        </button>
      )}
      {/* The phone's notes, as on the tablet's other pages; not printed. */}
      {tablet && <div data-print-hide className="contents"><NotesLayer floating /></div>}
      {tablet && <PhoneSpeed open={speedOpen} onClose={closeSpeed} />}
      {tablet && <TabletMixerTray open={mixerOpen} onClose={() => setMixerOpen(false)} />}
      </div>

      {tablet ? (
        <div data-print-hide>
          <PhoneScorePlayer
            speedOpen={speedOpen}
            onSpeed={() => { setMixerOpen(false); setSpeedOpen((v) => !v); }}
            trayMixer={{ open: mixerOpen, onToggle: () => { setSpeedOpen(false); setMixerOpen((v) => !v); } }}
          />
        </div>
      ) : (
        <div
          data-print-hide
          className="border-t border-gray-800 bg-gray-900"
          style={{ paddingBottom: 'env(safe-area-inset-bottom)', paddingLeft: 'env(safe-area-inset-left)', paddingRight: 'env(safe-area-inset-right)' }}
        >
          <CompactTransport touch={touch} />
        </div>
      )}
      {tablet && optionsOpen && (
        <ChordsOptionsSheet
          layout={hasLyrics ? layout : null}
          onLayout={setLayout}
          fold={fold}
          onFold={setFold}
          zoom={zoom}
          onZoom={setZoom}
          onPrint={() => requestAnimationFrame(() => window.print())}
          onIreal={() => setExportOpen(true)}
          onClose={() => setOptionsOpen(false)}
        />
      )}
    </div>,
    document.body,
  );
}

const STEP = 'h-11 min-w-11 rounded-xl bg-gray-800 text-[17px] font-semibold tabular-nums active:bg-gray-700 disabled:opacity-40';

/** How the chords look, and printing or sending them: what the toolbar holds on bigger screens. */
function ChordsOptionsSheet({ layout, onLayout, fold, onFold, zoom, onZoom, onPrint, onIreal, onClose }: {
  /** Chart or lyrics, or null when there are no lyrics to choose. */
  layout: 'chart' | 'lyrics' | null;
  onLayout: (layout: 'chart' | 'lyrics') => void;
  fold: boolean;
  onFold: (fold: boolean) => void;
  zoom: number;
  onZoom: (zoom: number) => void;
  onPrint: () => void;
  onIreal: () => void;
  onClose: () => void;
}) {
  return (
    <Sheet label="Chords options" onClose={onClose}>
      {(close) => (
        <>
          <h2 className="px-3 pt-1 text-xl font-bold">Chords</h2>
          {layout && (
            <div className="px-3 py-2">
              <div className="pb-1.5 text-sm text-gray-400">Layout</div>
              <div role="group" aria-label="Layout" className="grid h-11 grid-cols-2 gap-1 rounded-full bg-gray-800 p-1">
                {(['chart', 'lyrics'] as const).map((l) => (
                  <button
                    key={l}
                    type="button"
                    aria-pressed={layout === l}
                    onClick={() => onLayout(l)}
                    className={`rounded-full text-[15px] font-semibold ${layout === l ? 'bg-blue-600 text-accent-ink' : 'text-gray-300 active:bg-gray-700'}`}
                  >
                    {l === 'chart' ? 'Chart' : 'Over the lyrics'}
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="px-3 py-2">
            <div className="pb-1.5 text-sm text-gray-400">Zoom</div>
            <div className="flex items-center gap-1">
              <button type="button" onClick={() => onZoom(zoom - 0.1)} disabled={zoom <= MIN_SHEET_ZOOM} aria-label="Zoom out" className={STEP}>−</button>
              <button type="button" onClick={() => onZoom(1)} aria-label={`Zoom ${Math.round(zoom * 100)}%, back to 100%`} className={`${STEP} flex-1`}>{Math.round(zoom * 100)}%</button>
              <button type="button" onClick={() => onZoom(zoom + 0.1)} disabled={zoom >= MAX_SHEET_ZOOM} aria-label="Zoom in" className={STEP}>+</button>
            </div>
          </div>
          {layout !== 'lyrics' && (
            <button type="button" aria-pressed={fold} onClick={() => onFold(!fold)} className={SHEET_ROW}>
              <span className="flex-1">Fold repeats</span>
              {fold && <CheckIcon />}
            </button>
          )}
          <SheetDivider />
          <button type="button" onClick={() => { close(false); onPrint(); }} className={SHEET_ROW}>
            <span className="flex-1">Print or save as PDF</span>
          </button>
          <button type="button" onClick={() => { close(false); onIreal(); }} className={SHEET_ROW}>
            <span className="flex-1">Send to iReal Pro</span>
          </button>
        </>
      )}
    </Sheet>
  );
}

/** The chart on its own, scrolling with the song: the phone's chords view. */
export function ChordChartPane({ chords, className }: { chords: ChordEvent[]; className: string }) {
  const song = useSongStore((s) => s.selectedSong);
  const fold = useChordsStore((s) => s.fold);
  const items = useMemo(
    () => buildChart(chords, song?.tapMap, song?.timeSignatureMap),
    [chords, song?.tapMap, song?.timeSignatureMap],
  );
  const folded = useMemo(() => foldChart(items, fold), [items, fold]);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const { follow, resume } = useFollow(scrollRef);
  return (
    <div
      ref={scrollRef}
      className={className}
      onClickCapture={(e) => { if ((e.target as HTMLElement).closest('[data-chart-bar]')) resume(); }}
    >
      <ChordChart items={items} folded={folded} fold={fold} follow={follow} ahead={2} scrollRef={scrollRef} />
    </div>
  );
}

/** Room kept between what's in sight and the edge of the view. */
const SCROLL_MARGIN = 12;

/**
 * Scroll `scroller` as little as it takes to show `row` and the `ahead` rows
 * after it. When they can't all fit, `row` stays in sight.
 */
function revealAhead(scroller: HTMLElement, row: HTMLElement, ahead: number) {
  const rows = [...scroller.querySelectorAll<HTMLElement>('[data-chart-row]')];
  const at = rows.indexOf(row);
  if (at < 0) return;
  const last = rows[Math.min(at + ahead, rows.length - 1)];
  const box = scroller.getBoundingClientRect();
  const top = row.getBoundingClientRect().top - box.top + scroller.scrollTop;
  const bottom = last.getBoundingClientRect().bottom - box.top + scroller.scrollTop;
  let want = scroller.scrollTop;
  if (bottom + SCROLL_MARGIN > want + scroller.clientHeight) want = bottom + SCROLL_MARGIN - scroller.clientHeight;
  if (top - SCROLL_MARGIN < want) want = top - SCROLL_MARGIN;
  want = Math.max(0, want);
  if (Math.abs(want - scroller.scrollTop) > 1) scroller.scrollTo({ top: want, behavior: 'smooth' });
}

/** Escape closes (unless typing), and focus stays inside while open. */
function useDialogKeys(ref: React.RefObject<HTMLDivElement | null>, onClose: () => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) return;
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    dialog.focus();
    const onFocusIn = (e: FocusEvent) => {
      if (!dialog.contains(e.target as Node)) dialog.focus();
    };
    document.addEventListener('focusin', onFocusIn);
    return () => document.removeEventListener('focusin', onFocusIn);
  }, [ref]);
}

/** The most common bar length, in beats. */
function usualBeats(items: ChartItem[]): number {
  const counts = new Map<number, number>();
  for (const it of items) if (it.kind === 'bar') counts.set(it.bar.cells.length, (counts.get(it.bar.cells.length) ?? 0) + 1);
  let best = 4;
  let most = 0;
  for (const [n, c] of counts) if (c > most) { best = n; most = c; }
  return best;
}

function ChordChart({ items, folded, fold, follow = true, ahead, scrollRef }: {
  items: ChartItem[];
  folded: FoldedChart;
  fold: boolean;
  follow?: boolean;
  /** Keep this many rows after the one playing in sight too, scrolling `scrollRef`. */
  ahead?: number;
  scrollRef?: React.RefObject<HTMLDivElement | null>;
}) {
  const engine = useAudioEngine();
  const wide = useMediaQuery('(min-width: 640px)');
  const columns = usualBeats(items) * (wide ? 4 : 2);
  // Folded, long one-chord runs are one slot too.
  const rows = useMemo(() => foldRows(folded.items, columns, fold), [folded, columns, fold]);
  const position = useTransportStore((s) => s.position);
  const playing = useTransportStore((s) => s.playing);
  const currentRef = useRef<HTMLButtonElement | null>(null);
  const loopA = useTransportStore((s) => s.loopA);
  const loopB = useTransportStore((s) => s.loopB);
  const loopOn = useTransportStore((s) => s.loopEnabled);
  const shades = useMemo(
    () => (loopOn ? chartLoopShades(items, folded, loopA, loopB) : new Map<string, BarShade>()),
    [items, folded, loopA, loopB, loopOn],
  );

  const current = items.find((it) => it.kind === 'bar' && position >= it.bar.start && position < it.bar.end);
  const spot = current?.kind === 'bar' ? folded.at.get(current.bar.number) : undefined;
  const currentKey = spot ? slotKey(spot) : null;

  // Keep the bar being played in view (and, with `ahead`, the rows coming
  // up), unless the reader has scrolled away.
  useEffect(() => {
    if (!playing || !follow) return;
    const bar = currentRef.current;
    const row = bar?.closest<HTMLElement>('[data-chart-row]');
    const scroller = scrollRef?.current;
    if (ahead && row && scroller) revealAhead(scroller, row, ahead);
    else bar?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [currentKey, playing, follow, ahead, scrollRef]);

  if (items.length === 0) return <p className="text-gray-400">No chords yet.</p>;

  return (
    <div className="flex flex-col gap-5" data-chord-chart>
      {sectionsOf(rows).map((block, b) => (
        // A section's rows together, so a page break falls between sections.
        <div key={b} data-print-section className="flex flex-col gap-1.5">
        {block.map(({ row, r }) => (
        <div key={r} data-chart-row className="flex flex-col gap-0.5 sm:flex-row sm:items-stretch sm:gap-2">
          <div className="shrink-0 sm:w-20 sm:pt-2 sm:text-right" data-chart-section>
            {row.kind === 'free' ? (
              <span className="text-xs font-semibold uppercase tracking-wide text-amber-300">Free time</span>
            ) : row.first ? (
              <>
                <span className="text-xs font-semibold uppercase tracking-wide text-amber-300">{row.section ?? ''}</span>
                {row.times > 1 && spot?.group === row.group && (
                  <span className="ml-2 text-[11px] text-gray-400 sm:ml-0 sm:block" data-print-hide data-pass>
                    pass {spot.pass} of {row.times}
                  </span>
                )}
              </>
            ) : null}
          </div>
          {row.kind === 'free' ? (
            <div className="flex flex-1 flex-wrap items-center gap-x-4 gap-y-1 rounded border border-dashed border-gray-700 px-3 py-2 text-lg font-semibold text-gray-100">
              {row.chords.map((c) => (
                <button key={c.time} type="button" onClick={() => engine.seek(c.time)} title={`Play from ${displayChord(c.symbol)}`} className="hover:text-white">
                  {displayChord(c.symbol)}
                </button>
              ))}
            </div>
          ) : (
            <div className="grid flex-1 pr-6" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
              {row.slots.map((slot) => {
                const isCurrent = slot.key === currentKey || (!!currentKey && !!slot.run?.keys.includes(currentKey));
                return (
                  <Bar
                    key={slot.key}
                    slot={slot}
                    current={isCurrent}
                    runIndex={isCurrent && slot.run && currentKey ? slot.run.keys.indexOf(currentKey) : undefined}
                    span={Math.min(columns, slot.bar.cells.length)}
                    shade={slotShade(slot, shades)}
                    buttonRef={isCurrent ? currentRef : undefined}
                    onSeek={() => engine.seek(slot.bar.start)}
                  />
                );
              })}
            </div>
          )}
        </div>
      ))}
        </div>
      ))}
    </div>
  );
}

/** A slot's share of the loop; a run's bars are laid end to end across it. */
function slotShade(slot: ChartSlot, shades: Map<string, BarShade>): BarShade | undefined {
  if (!slot.run) return shades.get(slot.key);
  let out: BarShade | undefined;
  const n = slot.run.keys.length;
  slot.run.keys.forEach((key, j) => {
    const s = shades.get(key);
    if (!s) return;
    const from = (j + s.from) / n;
    const to = (j + s.to) / n;
    out = out
      ? { from: Math.min(out.from, from), to: Math.max(out.to, to), isStart: out.isStart || s.isStart, isEnd: out.isEnd || s.isEnd }
      : { from, to, isStart: s.isStart, isEnd: s.isEnd };
  });
  return out;
}

/** The A/B loop over a bar, in the sheet music's yellow (its dark-theme shade). Not printed. */
function LoopShade({ shade }: { shade: BarShade }) {
  const look = LOOP_SHADE.dark;
  return (
    <span
      aria-hidden="true"
      data-print-hide
      data-loop-shade
      className="pointer-events-none absolute inset-y-0"
      style={{
        left: `${shade.from * 100}%`,
        width: `${(shade.to - shade.from) * 100}%`,
        background: look.fill,
        mixBlendMode: look.blend,
        borderLeft: shade.isStart ? `2px solid ${look.edge}` : undefined,
        borderRight: shade.isEnd ? `2px solid ${look.edge}` : undefined,
      }}
    />
  );
}

function Bar({ slot, current, runIndex, span, shade, buttonRef, onSeek }: {
  slot: ChartSlot;
  current: boolean;
  /** In a run being played: which of its bars (0-based). */
  runIndex?: number;
  span: number;
  /** The part of it inside the A/B loop. */
  shade?: BarShade;
  buttonRef?: React.Ref<HTMLButtonElement>;
  onSeek: () => void;
}) {
  const { bar } = slot;
  const n = bar.cells.length;
  if (slot.run) return <RunBar slot={slot} run={slot.run} current={current} runIndex={runIndex} span={span} shade={shade} buttonRef={buttonRef} onSeek={onSeek} />;
  // Each chord starts on its beat and has the room up to the next chord.
  const starts = bar.cells.flatMap((c, i) => (c.symbol || (i === 0 && bar.held) ? [i] : []));
  return (
    <button
      ref={buttonRef}
      type="button"
      onClick={onSeek}
      title={`Play from bar ${bar.number}`}
      data-chart-bar={bar.number}
      data-current={current || undefined}
      className={`relative grid h-14 border-l-2 border-gray-600 text-left transition-colors ${slot.repeatStart ? REPEAT_PAD : ''} ${slot.repeatEnd ? REPEAT_PAD_END : ''} ${current ? 'bg-gray-700/70' : 'hover:bg-gray-800/60'}`}
      style={{ gridColumn: `span ${span}`, gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}
    >
      {shade && <LoopShade shade={shade} />}
      {slot.ending && (
        // An ending: its pass numbers under a bracket across the top.
        <span className="absolute inset-x-0 top-0 h-3 border-t border-l border-gray-400 pl-1 text-[10px] font-semibold leading-3 text-gray-300" data-ending>{slot.ending}</span>
      )}
      {slot.repeatStart && <RepeatSign side="start" />}
      {slot.repeatEnd && <RepeatSign side="end" />}
      {slot.times && <Times slot={slot} />}
      {starts.map((i, k) => {
        const cell = bar.cells[i];
        const held = !cell.symbol;
        return (
          <span
            key={i}
            className="flex min-w-0 items-end overflow-hidden pb-1.5 pl-1.5 [container-type:inline-size]"
            style={{ gridColumn: `${i + 1} / ${(starts[k + 1] ?? n) + 1}`, gridRow: 1 }}
          >
            <ChordName symbol={held ? bar.held! : cell.symbol!} push={cell.push} held={held} fit />
          </span>
        );
      })}
    </button>
  );
}

/**
 * A long run of bars holding one chord, as one slot: the chord and how many
 * bars, "E ×12", as gig charts write it. Lit while any of its bars
 * plays, with which one.
 */
function RunBar({ slot, run, current, runIndex, span, shade, buttonRef, onSeek }: {
  slot: ChartSlot;
  run: NonNullable<ChartSlot['run']>;
  current: boolean;
  runIndex?: number;
  span: number;
  shade?: BarShade;
  buttonRef?: React.Ref<HTMLButtonElement>;
  onSeek: () => void;
}) {
  const { bar } = slot;
  const symbol = bar.cells[0].symbol ?? bar.held ?? '';
  return (
    <button
      ref={buttonRef}
      type="button"
      onClick={onSeek}
      title={`Play from bar ${bar.number}`}
      data-chart-bar={bar.number}
      data-run={run.bars}
      data-current={current || undefined}
      className={`relative flex h-14 items-end gap-3 border-l-2 border-gray-600 pb-1.5 pl-1.5 text-left transition-colors ${slot.repeatStart ? REPEAT_PAD : ''} ${slot.repeatEnd ? `${REPEAT_PAD_END} pr-6` : 'pr-3'} ${current ? 'bg-gray-700/70' : 'hover:bg-gray-800/60'}`}
      style={{ gridColumn: `span ${span}` }}
    >
      {shade && <LoopShade shade={shade} />}
      {slot.repeatStart && <RepeatSign side="start" />}
      {slot.repeatEnd && <RepeatSign side="end" />}
      <span className="flex items-baseline gap-2 whitespace-nowrap">
        <span className="text-xl"><ChordName symbol={symbol} held={!bar.cells[0].symbol} /></span>
        <span className="text-base font-bold text-gray-300" data-run-count>×{run.bars}</span>
      </span>
      {/* While it plays, which bar (not printed). */}
      {runIndex !== undefined && (
        <span className="absolute top-0.5 left-1.5 text-[11px] text-gray-400" data-print-hide data-run-progress>
          bar {runIndex + 1} of {run.bars}
        </span>
      )}
      {slot.times && <Times slot={slot} />}
    </button>
  );
}

/**
 * Played more than twice: how many times, just right of the end repeat, at
 * the top of the next bar (clear of its chord, which sits low). When the
 * next bar is an ending, past its bracket's number.
 */
function Times({ slot }: { slot: ChartSlot }) {
  return (
    <span
      className={`pointer-events-none absolute top-0 left-full z-10 text-base font-bold leading-6 text-gray-100 ${slot.ending ? 'ml-5' : 'ml-1'}`}
      data-times
    >
      ×{slot.times}
    </span>
  );
}

/** Room kept clear for a repeat sign, so chords never run into it. */
const REPEAT_PAD = 'pl-4';
const REPEAT_PAD_END = 'pr-4';

/**
 * A winged repeat sign, Real Book style: a heavy line on the barline, a thin
 * one, two dots, and wings curving from the top and bottom toward the
 * repeated bars. The end sign is the start sign mirrored. Drawn in the text
 * color, so it prints black.
 */
function RepeatSign({ side }: { side: 'start' | 'end' }) {
  return (
    <svg
      aria-hidden="true"
      data-repeat={side}
      width="15"
      height="56"
      viewBox="0 0 15 56"
      className={`pointer-events-none absolute inset-y-0 text-gray-200 ${side === 'start' ? '-left-[2px]' : 'right-0 -scale-x-100'}`}
      fill="currentColor"
      stroke="currentColor"
    >
      <rect x="0" y="4" width="4.5" height="48" stroke="none" />
      <rect x="6.5" y="4" width="1.5" height="48" stroke="none" />
      <circle cx="11.5" cy="22" r="2" stroke="none" />
      <circle cx="11.5" cy="34" r="2" stroke="none" />
      <path d="M1 5 Q8 4.5 14 0.75" fill="none" strokeWidth="2.25" strokeLinecap="round" />
      <path d="M1 51 Q8 51.5 14 55.25" fill="none" strokeWidth="2.25" strokeLinecap="round" />
    </svg>
  );
}

/**
 * Export: a menu of the ways out, for anyone who can open the song: Print
 * (or save as PDF), and iReal Pro, which opens its own panel. The button is marked
 * as the iReal panel's toggle, so a click on it isn't taken as a click
 * outside the panel.
 */
function ExportMenu({ buttonClass, irealOpen, onIreal, onCloseIreal }: {
  buttonClass: string;
  irealOpen: boolean;
  onIreal: () => void;
  onCloseIreal: () => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [open]);

  const item = 'block w-full rounded px-2 py-1.5 text-left hover:bg-gray-800';
  return (
    <div ref={ref} className="relative">
      <button
        className={`${buttonClass} flex items-center gap-1 ${open || irealOpen ? 'bg-gray-700' : ''}`}
        onClick={() => {
          if (irealOpen) onCloseIreal();
          else setOpen((o) => !o);
        }}
        aria-haspopup="menu"
        aria-expanded={open || irealOpen}
        data-ireal-toggle
        data-help="Print the chart, save it as a PDF, or send it to iReal Pro"
      >
        Export
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <polyline points="6 9 12 15 18 9" />
        </svg>
      </button>
      {open && (
        <div role="menu" className="absolute right-0 top-full z-10 mt-1 w-56 rounded-lg border border-gray-700 bg-gray-900 p-1 shadow-xl" data-export-menu>
          <button
            role="menuitem"
            className={item}
            onClick={() => {
              setOpen(false);
              // After the menu closes, so it isn't in the way of the dialog.
              requestAnimationFrame(() => window.print());
            }}
          >
            <div className="text-gray-100">Print or save as PDF</div>
            <div className="text-xs text-gray-400">The chart or lyrics, as shown</div>
          </button>
          <button
            role="menuitem"
            className={item}
            onClick={() => {
              setOpen(false);
              onIreal();
            }}
          >
            <div className="text-gray-100">iReal Pro</div>
            <div className="text-xs text-gray-400">Open it in the app, or share a link</div>
          </button>
        </div>
      )}
    </div>
  );
}

/** The chart's rows in sections: a new one at each group's first row, and each free row alone. */
function sectionsOf(rows: ChartRow[]): { row: ChartRow; r: number }[][] {
  const out: { row: ChartRow; r: number }[][] = [];
  rows.forEach((row, r) => {
    if (out.length === 0 || row.kind === 'free' || row.first) out.push([]);
    out[out.length - 1].push({ row, r });
  });
  return out;
}

/**
 * Printed pages: no header across the top; along the bottom, the link and the
 * page number, as the browser's own footer has. Where the browser draws page
 * margins from CSS (Chrome, Edge), these replace its header and footer.
 */
function PrintPage() {
  const url = JSON.stringify(window.location.href);
  return (
    <style>{`@media print {
  @page {
    @top-left { content: ''; }
    @top-center { content: ''; }
    @top-right { content: ''; }
    @bottom-left { content: ${url}; font: 8pt system-ui, sans-serif; color: #444; }
    @bottom-right { content: counter(page) '/' counter(pages); font: 8pt system-ui, sans-serif; color: #444; }
  }
}`}</style>
  );
}

/** − 100% +, for the chart or lyrics size. The percentage resets to 100%. */
function ZoomControl({ zoom, onZoom }: { zoom: number; onZoom: (z: number) => void }) {
  const step = 'px-2 py-0.5 text-gray-300 hover:bg-gray-700 disabled:opacity-40 disabled:hover:bg-transparent';
  return (
    <div className="flex items-center overflow-hidden rounded bg-gray-800" role="group" aria-label="Zoom" data-help="Zoom the chart or lyrics, on screen and printed">
      <button type="button" className={step} onClick={() => onZoom(zoom - 0.1)} disabled={zoom <= MIN_SHEET_ZOOM} aria-label="Zoom out">−</button>
      <button
        type="button"
        className="min-w-[3.25rem] px-1 py-0.5 text-center tabular-nums text-gray-200 hover:bg-gray-700"
        onClick={() => onZoom(1)}
        title="Reset to 100%"
        data-zoom-value
      >
        {Math.round(zoom * 100)}%
      </button>
      <button type="button" className={step} onClick={() => onZoom(zoom + 0.1)} disabled={zoom >= MAX_SHEET_ZOOM} aria-label="Zoom in">+</button>
    </div>
  );
}

/** Follow comes back on its own this long after the last scroll, while playing. */
const FOLLOW_RESUME_MS = 3000;

/**
 * Follow, as the full-screen sheet music has it: the view keeps what's
 * playing in sight until the reader scrolls (wheel, swipe, keys or the
 * scrollbar). Then a Follow badge shows; it, playing from a bar, or three
 * seconds of playing without scrolling brings follow back.
 */
function useFollow(scrollRef: React.RefObject<HTMLDivElement | null>) {
  const [follow, setFollow] = useState(true);
  const lastScrollRef = useRef(0);
  const playing = useTransportStore((s) => s.playing);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const pause = () => {
      lastScrollRef.current = Date.now();
      setFollow(false);
    };
    const onWheel = (e: WheelEvent) => { if (!e.ctrlKey && !e.metaKey) pause(); };
    const onKey = (e: KeyboardEvent) => {
      if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes(e.key)) pause();
    };
    // A press on the scrollbar (outside the content box).
    const onPointerDown = (e: PointerEvent) => {
      if (e.offsetX > el.clientWidth || e.offsetY > el.clientHeight) pause();
    };
    el.addEventListener('wheel', onWheel, { passive: true });
    el.addEventListener('touchmove', pause, { passive: true });
    el.addEventListener('keydown', onKey);
    el.addEventListener('pointerdown', onPointerDown);
    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('touchmove', pause);
      el.removeEventListener('keydown', onKey);
      el.removeEventListener('pointerdown', onPointerDown);
    };
  }, [scrollRef]);

  // While playing, follow comes back once the reader has left the view alone.
  useEffect(() => {
    if (follow || !playing) return;
    const id = window.setInterval(() => {
      if (Date.now() - lastScrollRef.current > FOLLOW_RESUME_MS) setFollow(true);
    }, 500);
    return () => window.clearInterval(id);
  }, [follow, playing]);

  const resume = useCallback(() => setFollow(true), []);
  return { follow, resume };
}

/**
 * Browsers name a saved PDF after the page title: while printing from here
 * (Export or Cmd + P), the title is the chart's, then it goes back.
 */
function usePrintTitle(title: string) {
  useEffect(() => {
    let saved: string | null = null;
    const before = () => {
      saved = document.title;
      document.title = title;
    };
    const after = () => {
      if (saved !== null) document.title = saved;
      saved = null;
    };
    window.addEventListener('beforeprint', before);
    window.addEventListener('afterprint', after);
    return () => {
      after();
      window.removeEventListener('beforeprint', before);
      window.removeEventListener('afterprint', after);
    };
  }, [title]);
}
