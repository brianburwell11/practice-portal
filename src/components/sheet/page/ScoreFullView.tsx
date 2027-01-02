import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { useBandTheme } from '../../../hooks/useBandTheme';
import { useIsTabletPortrait, useMediaQuery } from '../../../hooks/useMediaQuery';
import { useWakeLock } from '../../../hooks/useWakeLock';
import { useSheetMusicStore } from '../../../store/sheetMusicStore';
import { useTransportStore } from '../../../store/transportStore';
import { NotesLayer } from '../../notes/NotesLayer';
import { PhoneSpeed } from '../../phone/PhoneSpeed';
import { TabletMixerTray } from '../../phone/TabletMixerTray';
import { CompactTransport } from '../../transport/CompactTransport';
import type { PartInfo } from '../EngravedStripRenderer';
import { PartsMenu } from '../PartsMenu';
import { TransposeControl } from '../TransposeControl';
import { PageScoreView, type PageLayoutMode } from './PageScoreView';
import type { SongScoreFiles } from './scoreLoad';
import { PhonePartsSheet, PhoneScoreHeader, PhoneScoreOptions, PhoneScorePlayer } from './PhoneScoreChrome';
import { ScoreJumpTray } from './ScoreJumpTray';
import { ScoreTrays } from './ScoreTrays';

interface Props {
  title: string;
  files: SongScoreFiles;
  parts: PartInfo[];
  hiddenPartIds: ReadonlySet<string>;
  onHiddenPartIdsChange: (hidden: Set<string>) => void;
  /** Half steps the sheet music is transposed by (shared with the strip). */
  transpose: number;
  onTransposeChange: (semitones: number) => void;
  /** The score's parts as the page view finds them (on phones the strip isn't there to). */
  onParts?: (parts: PartInfo[]) => void;
  repeatAfterDcDs: boolean;
  onClose: () => void;
}

const LAYOUTS: { value: PageLayoutMode; label: string }[] = [
  { value: 'auto', label: 'Auto' },
  { value: 'page', label: 'Pages' },
  { value: 'fit-width', label: 'Fit to width' },
  { value: 'two-up', label: 'Two pages' },
];

const isTouchScreen = () => typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;

/**
 * Sheet music full screen: the page view, with a compact transport (play,
 * loop, a short waveform) docked at the bottom so playback stays in reach.
 * On a phone it's laid out like the phone's other pages: the song on top,
 * the options in a sheet, and the phone's player docked below.
 *
 * Key presses aren't swallowed, so the player's shortcuts (space, loop keys)
 * still work while it's open; Escape closes it.
 */
export function ScoreFullView({ title, files, parts, hiddenPartIds, onHiddenPartIdsChange, transpose, onTransposeChange, onParts, repeatAfterDcDs, onClose }: Props) {
  // Desktop opens on two pages; phones and tablets on pages (their menu has no two-page layout).
  const [layout, setLayout] = useState<PageLayoutMode>(() => (
    isTouchScreen() || !window.matchMedia('(min-width: 768px)').matches ? 'page' : 'two-up'
  ));
  const [touch] = useState(isTouchScreen);
  const zoom = useSheetMusicStore((s) => s.pageZoom);
  const setZoom = useSheetMusicStore((s) => s.setPageZoom);
  const invert = useSheetMusicStore((s) => s.pageInvert);
  const setInvert = useSheetMusicStore((s) => s.setPageInvert);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  // A tablet held upright is laid out like a phone too, with its own sizes and the mixer in a tray.
  const tabletPortrait = useIsTabletPortrait();
  const phone = !useMediaQuery('(min-width: 768px)') || tabletPortrait;
  const [mixerOpen, setMixerOpen] = useState(false);
  // Opened outside the page, so on a phone it puts the band's colors on itself.
  const theme = useBandTheme();
  const [sheet, setSheet] = useState<'options' | 'parts' | null>(null);
  const [speedOpen, setSpeedOpen] = useState(false);
  // How to catch the score back up to the music, while you've scrolled away:
  // its Follow button sits with the mixer's, in the corner they share.
  const [resumeFollow, setResumeFollow] = useState<(() => void) | null>(null);
  const onFollowPaused = useCallback((resume: (() => void) | null) => setResumeFollow(() => resume), []);
  const closeSpeed = useCallback(() => setSpeedOpen(false), []);
  // Keep the screen on while playing (a phone on a music stand).
  useWakeLock(useTransportStore((s) => s.playing));

  // Escape closes (unless typing in a field).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // A sheet over it took this Escape for itself.
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) return;
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // Focus moves in on open and stays inside while it's open.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    dialog.focus();
    const onFocusIn = (e: FocusEvent) => {
      // Its own sheets and dialogs (a phone's options, mixer) open beside it.
      const target = e.target as Element;
      if (!dialog.contains(target) && !target.closest?.('[aria-modal="true"]')) dialog.focus();
    };
    document.addEventListener('focusin', onFocusIn);
    return () => document.removeEventListener('focusin', onFocusIn);
  }, []);

  const btn = 'rounded px-2 py-1 bg-gray-800 text-gray-200 hover:bg-gray-700';

  return createPortal(
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={`Sheet music: ${title}`}
      tabIndex={-1}
      // Covers the page: while it's open, the ? labels are for what's in here.
      data-help-scope
      // A phone's own sheets (z-50) open over it.
      className={`fixed inset-0 flex flex-col outline-none animate-screen-in ${phone ? 'z-[45]' : 'z-[90] bg-gray-950 text-sm text-gray-200'}`}
      style={phone ? { ...(theme?.vars as CSSProperties | undefined), backgroundColor: 'var(--band-bg, var(--color-page))', color: theme?.ink } : undefined}
    >
      {phone ? <PhoneScoreHeader title={title} onClose={onClose} onOptions={() => setSheet('options')} /> : <div
        className="flex flex-wrap items-center gap-2 border-b border-gray-800 px-3 py-1.5"
        style={{ paddingTop: 'max(0.375rem, env(safe-area-inset-top))' }}
      >
        {/* On a phone the title has its own line (cut short with … if long),
            and the controls wrap onto the lines below it. */}
        <h2 className="w-full min-w-0 truncate font-medium text-gray-100 sm:mr-auto sm:w-auto">{title}</h2>
        <label className="flex items-center gap-1 text-xs text-gray-400">
          <span className="sr-only sm:not-sr-only">Layout</span>
          <select
            data-help="Page layout"
            className="rounded bg-gray-800 px-1.5 py-1 text-gray-200"
            value={layout}
            onChange={(e) => setLayout(e.target.value as PageLayoutMode)}
          >
            {LAYOUTS.map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}
          </select>
        </label>
        <div className="flex items-center gap-1">
          <button className={btn} onClick={() => setZoom(zoom / 1.15)} aria-label="Zoom out" data-help="Zoom out">−</button>
          <button className={`${btn} w-14 tabular-nums`} onClick={() => setZoom(1)} title="Fit" data-help="Fit to the screen">{Math.round(zoom * 100)}%</button>
          <button className={btn} onClick={() => setZoom(zoom * 1.15)} aria-label="Zoom in" data-help="Zoom in">+</button>
        </div>
        <div className="flex items-center gap-1 text-xs text-gray-400" title="Transpose the sheet music (the audio stays in its key)">
          <span className="hidden sm:inline" aria-hidden="true">Transpose</span>
          <TransposeControl value={transpose} onChange={onTransposeChange} buttonClass={btn} />
        </div>
        <button
          className={`${btn} ${invert ? 'bg-blue-600 text-accent-ink hover:bg-blue-500' : ''}`}
          onClick={() => setInvert(!invert)}
          aria-pressed={invert}
          title="Light notes on dark pages"
          data-help="Light notes on dark pages"
        >
          Dark pages
        </button>
        <PartsMenu parts={parts} hiddenPartIds={hiddenPartIds} onApply={onHiddenPartIdsChange} className="py-1" />
        <button
          className="rounded p-1.5 text-gray-400 hover:bg-gray-800 hover:text-gray-100"
          onClick={onClose}
          aria-label="Close full screen sheet music"
          title="Close (Esc)"
          data-help="Close full screen {Esc}"
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
            <line x1="6" y1="6" x2="18" y2="18" /><line x1="18" y1="6" x2="6" y2="18" />
          </svg>
        </button>
      </div>}

      {/* The same element either way, so turning a phone (which can make it
          wide) doesn't draw the score again. */}
      <div className="relative min-h-0 flex-1">
        <PageScoreView
          files={files}
          hiddenPartIds={hiddenPartIds}
          onParts={onParts}
          repeatAfterDcDs={repeatAfterDcDs}
          transpose={transpose}
          layoutMode={layout}
          onFollowPaused={phone ? undefined : onFollowPaused}
        />
        {/* A tablet held upright has the phone's notes, as on its other pages. */}
        {tabletPortrait ? <NotesLayer floating /> : <NotesLayer overlay />}
        {/* A phone's mixer is in its player; here it's a tray. */}
        {!phone && <ScoreTrays follow={resumeFollow} />}
        {phone && <PhoneSpeed open={speedOpen} onClose={closeSpeed} />}
        {tabletPortrait && <TabletMixerTray open={mixerOpen} onClose={() => setMixerOpen(false)} />}
      </div>

      {phone ? (
        <PhoneScorePlayer
          speedOpen={speedOpen}
          onSpeed={() => { setMixerOpen(false); setSpeedOpen((v) => !v); }}
          trayMixer={tabletPortrait ? { open: mixerOpen, onToggle: () => { setSpeedOpen(false); setMixerOpen((v) => !v); } } : undefined}
        />
      ) : <div
        className="border-t border-gray-800 bg-gray-900"
        style={{ paddingBottom: 'env(safe-area-inset-bottom)', paddingLeft: 'env(safe-area-inset-left)', paddingRight: 'env(safe-area-inset-right)' }}
      >
        {/* Jumping sits with where playback is: a phone's bookmark is in its player too. */}
        <CompactTransport touch={touch} end={<ScoreJumpTray touch={touch} />} />
      </div>}
      {phone && sheet === 'options' && (
        <PhoneScoreOptions
          layout={layout}
          onLayout={setLayout}
          zoom={zoom}
          onZoom={setZoom}
          transpose={transpose}
          onTranspose={onTransposeChange}
          invert={invert}
          onInvert={setInvert}
          parts={parts}
          hiddenPartIds={hiddenPartIds}
          onClose={(next) => setSheet(next ?? null)}
        />
      )}
      {phone && sheet === 'parts' && (
        <PhonePartsSheet parts={parts} hiddenPartIds={hiddenPartIds} onApply={onHiddenPartIdsChange} onClose={() => setSheet(null)} />
      )}
    </div>,
    document.body,
  );
}
