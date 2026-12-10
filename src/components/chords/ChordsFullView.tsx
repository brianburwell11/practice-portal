import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { buildChart, chartRows, type ChartBar, type ChartItem } from '../../audio/chordChart';
import { chordParts, displayChord } from '../../audio/chordSymbols';
import type { ChordEvent } from '../../audio/chordsTypes';
import { useAudioEngine } from '../../hooks/useAudioEngine';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { useWakeLock } from '../../hooks/useWakeLock';
import { useSongStore } from '../../store/songStore';
import { useTransportStore } from '../../store/transportStore';
import { useCan } from '../../store/sessionStore';
import { CompactTransport } from '../transport/CompactTransport';
import { IrealExportPanel } from './IrealExportPanel';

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
        {exportOpen && <IrealExportPanel items={items} onClose={() => setExportOpen(false)} />}
      </div>

      <div data-print-scroll className="min-h-0 flex-1 overflow-auto px-3 py-4 sm:px-6">
        <div className="mx-auto max-w-5xl">
          <header className="mb-4">
            <h1 className="text-xl font-semibold text-gray-100">{title}</h1>
            <p className="text-gray-400">
              {[song?.artist, song?.key && `Key of ${song.key}`].filter(Boolean).join(' · ')}
            </p>
          </header>
          <ChordChart items={items} />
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

function ChordChart({ items }: { items: ChartItem[] }) {
  const engine = useAudioEngine();
  const wide = useMediaQuery('(min-width: 640px)');
  const columns = usualBeats(items) * (wide ? 4 : 2);
  const rows = useMemo(() => chartRows(items, columns), [items, columns]);
  const position = useTransportStore((s) => s.position);
  const playing = useTransportStore((s) => s.playing);
  const currentRef = useRef<HTMLButtonElement | null>(null);

  const current = items.find((it) => it.kind === 'bar' && position >= it.bar.start && position < it.bar.end);
  const currentNumber = current?.kind === 'bar' ? current.bar.number : null;

  // Keep the bar being played in view.
  useEffect(() => {
    if (playing) currentRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [currentNumber, playing]);

  if (items.length === 0) return <p className="text-gray-400">No chords yet.</p>;

  return (
    <div className="flex flex-col gap-1.5" data-chord-chart>
      {rows.map((row, r) => (
        <div key={r} data-chart-row className="flex flex-col gap-0.5 sm:flex-row sm:items-stretch sm:gap-2">
          <div className="shrink-0 text-xs font-semibold uppercase tracking-wide text-amber-300 sm:w-20 sm:pt-2 sm:text-right" data-chart-section>
            {row.kind === 'bars' ? row.section ?? '' : 'Free time'}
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
              {row.bars.map((bar) => (
                <Bar
                  key={bar.number}
                  bar={bar}
                  current={bar.number === currentNumber}
                  span={Math.min(columns, bar.cells.length)}
                  buttonRef={bar.number === currentNumber ? currentRef : undefined}
                  onSeek={() => engine.seek(bar.start)}
                />
              ))}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

function Bar({ bar, current, span, buttonRef, onSeek }: {
  bar: ChartBar;
  current: boolean;
  span: number;
  buttonRef?: React.Ref<HTMLButtonElement>;
  onSeek: () => void;
}) {
  const n = bar.cells.length;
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
      className={`relative grid h-14 border-l-2 border-gray-600 text-left transition-colors ${current ? 'bg-gray-700/70' : 'hover:bg-gray-800/60'}`}
      style={{ gridColumn: `span ${span}`, gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}
    >
      <span className="absolute top-0.5 left-1 text-[10px] tabular-nums text-gray-500" data-bar-number>{bar.number}</span>
      {starts.map((i, k) => {
        const cell = bar.cells[i];
        const held = !cell.symbol;
        return (
          <span
            key={i}
            className="flex min-w-0 items-end overflow-hidden pb-1.5 pl-1.5 [container-type:inline-size]"
            style={{ gridColumn: `${i + 1} / ${(starts[k + 1] ?? n) + 1}`, gridRow: 1 }}
          >
            <ChordName symbol={held ? bar.held! : cell.symbol!} push={cell.push} held={held} />
          </span>
        );
      })}
    </button>
  );
}

/** Rough widths in em of a root letter, and of the smaller quality and bass letters. */
const ROOT_EM = 0.68;
const SMALL_EM = 0.46;
const PUSH_EM = 0.4;

/**
 * A chord name in Real Book style: the root full size, the quality smaller
 * and raised, then the bass. It shrinks to fit the room it has (`cqi`, the
 * width of its slot) rather than being cut off, on screen and in print.
 */
function ChordName({ symbol, push, held }: { symbol: string; push?: boolean; held?: boolean }) {
  const { root, quality, bass } = chordParts(symbol);
  const em = root.length * ROOT_EM + (quality.length + (bass ? bass.length + 1 : 0)) * SMALL_EM + (push ? PUSH_EM : 0) + 0.1;
  return (
    <span
      className={`whitespace-nowrap leading-none ${held ? 'font-medium text-gray-600' : 'font-semibold text-gray-100'}`}
      style={{ fontSize: `clamp(0.55rem, calc((100cqi - 0.5rem) / ${em.toFixed(2)}), 1.25rem)` }}
      {...(held ? { 'data-held': true, title: 'Still ringing from before' } : {})}
      data-chord-name
    >
      {push && <span className="text-amber-300" title="Pushed: sounds on the and before">›</span>}
      {root}
      {quality && <sup className="ml-px text-[0.68em] align-[0.3em]">{quality}</sup>}
      {bass && <span className="text-[0.68em]">/{bass}</span>}
    </span>
  );
}
