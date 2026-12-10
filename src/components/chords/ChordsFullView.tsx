import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { buildChart, type ChartItem } from '../../audio/chordChart';
import { foldChart, foldRows, slotKey, type ChartSlot, type FoldedChart } from '../../audio/chordFold';
import { displayChord } from '../../audio/chordSymbols';
import { ChordName } from './ChordName';
import type { ChordEvent } from '../../audio/chordsTypes';
import { useAudioEngine } from '../../hooks/useAudioEngine';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { useWakeLock } from '../../hooks/useWakeLock';
import { useSongStore } from '../../store/songStore';
import { useTransportStore } from '../../store/transportStore';
import { useChordsStore } from '../../store/chordsStore';
import { useLyricsStore } from '../../store/lyricsStore';
import { useCan } from '../../store/sessionStore';
import { CompactTransport } from '../transport/CompactTransport';
import { IrealExportPanel } from './IrealExportPanel';
import { ChordLyricsSheet } from './ChordLyricsSheet';

const isTouchScreen = () => typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;

/**
 * Chords full screen: the whole song as a chart, opened from the chord lane
 * the way the sheet music strip opens its page view. The compact transport
 * stays docked at the bottom; Escape closes. Print (or save as PDF) prints
 * the chart black on white, without the app around it.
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
  // Members and up (anyone who can open the band's songs) can export.
  const canExport = useCan('song.read');
  const [exportOpen, setExportOpen] = useState(false);
  const lyrics = useLyricsStore((s) => s.lines);
  const hasLyrics = lyrics.some((l) => l.text.trim() && !l.instrumental);
  const savedLayout = useChordsStore((s) => s.layout);
  const setLayout = useChordsStore((s) => s.setLayout);
  const layout = hasLyrics ? savedLayout : 'chart';
  const fold = useChordsStore((s) => s.fold);
  const setFold = useChordsStore((s) => s.setFold);
  const folded = useMemo(() => foldChart(items, fold), [items, fold]);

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
      className="fixed inset-0 z-[90] flex flex-col bg-gray-950 text-sm text-gray-200 outline-none animate-screen-in"
    >
      <div
        data-print-hide
        className="relative flex flex-wrap items-center gap-2 border-b border-gray-800 px-3 py-1.5"
        style={{ paddingTop: 'max(0.375rem, env(safe-area-inset-top))' }}
      >
        <h2 className="mr-auto min-w-0 truncate font-medium text-gray-100">{title}</h2>
        {layout === 'chart' && (
          <label className="flex cursor-pointer items-center gap-1.5 text-gray-300" data-help="Fold repeats, or show every bar as played">
            <input type="checkbox" checked={fold} onChange={(e) => setFold(e.target.checked)} className="accent-blue-500" />
            Fold repeats
          </label>
        )}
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
        {canExport && (
          <button
            className={`${btn} ${exportOpen ? 'bg-gray-700' : ''}`}
            onClick={() => setExportOpen((o) => !o)}
            aria-expanded={exportOpen}
            data-ireal-toggle
            data-help="Send the chart to the iReal Pro app"
          >
            iReal Pro
          </button>
        )}
        <button className={btn} onClick={() => window.print()} title="Print, or save as PDF" data-help="Print the chart, or save it as a PDF">
          Print
        </button>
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
      </div>

      <div data-print-scroll className="min-h-0 flex-1 overflow-auto px-3 py-4 sm:px-6">
        <div className="mx-auto max-w-5xl">
          <header className="mb-4">
            <h1 className="text-xl font-semibold text-gray-100">{title}</h1>
            <p className="text-gray-400">
              {[song?.artist, song?.key && `Key of ${song.key}`].filter(Boolean).join(' · ')}
            </p>
          </header>
          {layout === 'lyrics'
            ? <ChordLyricsSheet chords={chords} lines={lyrics} tapMap={song?.tapMap} />
            : <ChordChart items={items} folded={folded} fold={fold} />}
        </div>
      </div>

      <div
        data-print-hide
        className="border-t border-gray-800 bg-gray-900"
        style={{ paddingBottom: 'env(safe-area-inset-bottom)', paddingLeft: 'env(safe-area-inset-left)', paddingRight: 'env(safe-area-inset-right)' }}
      >
        <CompactTransport touch={touch} />
      </div>
    </div>,
    document.body,
  );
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

function ChordChart({ items, folded, fold }: { items: ChartItem[]; folded: FoldedChart; fold: boolean }) {
  const engine = useAudioEngine();
  const wide = useMediaQuery('(min-width: 640px)');
  const columns = usualBeats(items) * (wide ? 4 : 2);
  // Folded, long one-chord runs are one slot too.
  const rows = useMemo(() => foldRows(folded.items, columns, fold), [folded, columns, fold]);
  const position = useTransportStore((s) => s.position);
  const playing = useTransportStore((s) => s.playing);
  const currentRef = useRef<HTMLButtonElement | null>(null);

  const current = items.find((it) => it.kind === 'bar' && position >= it.bar.start && position < it.bar.end);
  const spot = current?.kind === 'bar' ? folded.at.get(current.bar.number) : undefined;
  const currentKey = spot ? slotKey(spot) : null;

  // Keep the bar being played in view.
  useEffect(() => {
    if (playing) currentRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [currentKey, playing]);

  if (items.length === 0) return <p className="text-gray-400">No chords yet.</p>;

  return (
    <div className="flex flex-col gap-1.5" data-chord-chart>
      {rows.map((row, r) => (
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
            <div className="grid flex-1" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
              {row.slots.map((slot) => {
                const isCurrent = slot.key === currentKey || (!!currentKey && !!slot.run?.keys.includes(currentKey));
                return (
                  <Bar
                    key={slot.key}
                    slot={slot}
                    current={isCurrent}
                    runIndex={isCurrent && slot.run && currentKey ? slot.run.keys.indexOf(currentKey) : undefined}
                    span={Math.min(columns, slot.bar.cells.length)}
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
  );
}

function Bar({ slot, current, runIndex, span, buttonRef, onSeek }: {
  slot: ChartSlot;
  current: boolean;
  /** In a run being played: which of its bars (0-based). */
  runIndex?: number;
  span: number;
  buttonRef?: React.Ref<HTMLButtonElement>;
  onSeek: () => void;
}) {
  const { bar } = slot;
  const n = bar.cells.length;
  if (slot.run) return <RunBar slot={slot} run={slot.run} current={current} runIndex={runIndex} span={span} buttonRef={buttonRef} onSeek={onSeek} />;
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
      {slot.ending && (
        // An ending: its pass numbers under a bracket across the top.
        <span className="absolute inset-x-0 top-0 h-3 border-t border-l border-gray-400 pl-1 text-[10px] font-semibold leading-3 text-gray-300" data-ending>{slot.ending}</span>
      )}
      {slot.repeatStart && <RepeatSign side="start" />}
      {slot.repeatEnd && <RepeatSign side="end" />}
      {/* Played more than twice: how many times, by the end repeat. */}
      {slot.times && (
        <span className="absolute top-0 right-5 text-base font-bold leading-6 text-gray-100" data-times>×{slot.times}</span>
      )}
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
function RunBar({ slot, run, current, runIndex, span, buttonRef, onSeek }: {
  slot: ChartSlot;
  run: NonNullable<ChartSlot['run']>;
  current: boolean;
  runIndex?: number;
  span: number;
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
      {slot.times && (
        <span className="absolute top-0 right-5 text-base font-bold leading-6 text-gray-100" data-times>×{slot.times}</span>
      )}
    </button>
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
