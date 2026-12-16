import { useEffect, useRef, useState, type CSSProperties } from 'react';
import type { Menu } from '../../admin/AdminRibbon';
import { useDockTheme } from '../../hooks/useBandTheme';
import { useSongArrival } from '../../hooks/useSongArrival';
import { useTransportKeys } from '../../hooks/useTransportKeys';
import { OFFLINE_CACHE_ENABLED } from '../../offline/offline';
import { CurrentSongOfflineToggle } from '../../offline/OfflineToggle';
import { useChordsStore } from '../../store/chordsStore';
import { useLyricsStore } from '../../store/lyricsStore';
import { usePanelMinimizeStore } from '../../store/panelMinimizeStore';
import { useSheetMusicStore } from '../../store/sheetMusicStore';
import { useSongStore } from '../../store/songStore';
import { useTransportStore } from '../../store/transportStore';
import { formatTime } from '../../utils/formatTime';
import { safeHref } from '../../utils/url';
import { ChordsIcon } from '../chords/ChordsIcon';
import { LyricsIcon } from '../lyrics/LyricsIcon';
import { KeyBadge } from '../song-select/SetlistHome';
import { useSongStepper } from '../song-select/SongList';
import { MeasureBeatJump, SectionJump, TimeJump } from '../transport/PositionJump';
import { SongWaveform } from '../transport/SongWaveform';
import { TempoControl } from '../transport/TempoControl';
import { DOCK_BUTTON, LoopButton, PlayPauseButton } from '../transport/TransportButtons';
import { BookmarkIcon, DotsIcon, MetronomeIcon, MixerIcon, NextIcon, NotesIcon, PreviousIcon } from './icons';
import { MenuSheet } from './MenuSheet';

const on = 'bg-blue-500 text-on-accent';
const off = 'active:bg-gray-700';
const ROUND = 'flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition-colors';

/**
 * The phone's player, docked under whatever's on screen: the waveform, the
 * song (and what there is to read along with), then the transport. Position
 * and speed open a row of their own above the transport, one at a time.
 */
export function PhoneDock({ songMenu, mixerOpen, onMixer }: { songMenu?: Menu; mixerOpen: boolean; onMixer: () => void }) {
  useTransportKeys();
  const dock = useDockTheme();
  const arrival = useSongArrival();
  const song = useSongStore((s) => s.selectedSong);
  const tempoRatio = useTransportStore((s) => s.tempoRatio);
  const { prevSong, nextSong, goPrev, goNext } = useSongStepper();
  const [panel, setPanel] = useState<'position' | 'speed' | null>(null);
  const toggle = (p: 'position' | 'speed') => setPanel((v) => (v === p ? null : p));

  // Its height, for what floats above it (toasts, "Undo").
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const root = document.documentElement;
    const ro = new ResizeObserver(() => root.style.setProperty('--phone-dock', `${el.offsetHeight}px`));
    ro.observe(el);
    return () => {
      ro.disconnect();
      root.style.removeProperty('--phone-dock');
    };
  }, []);

  return (
    <section
      ref={ref}
      aria-label="Player"
      className={`relative z-30 shrink-0 px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3 [@media(max-height:480px)]:pb-[max(0.25rem,env(safe-area-inset-bottom))] [@media(max-height:480px)]:pt-1 ${mixerOpen ? '' : 'rounded-t-[18px]'}`}
      style={{ ...(dock as CSSProperties), backgroundColor: 'var(--band-bg)', color: 'var(--band-ink)' }}
    >
      {/* A phone on its side has no height to spare: the list or mixer gets it. */}
      <div data-tour="waveform" className="[@media(max-height:480px)]:hidden"><SongWaveform {...arrival} /></div>
      {!mixerOpen && <TitleRow songMenu={songMenu} />}
      {panel === 'position' && (
        <div className="flex min-h-12 items-center justify-center gap-4 font-mono text-base">
          <TimeJump />
          <MeasureBeatJump className="text-gray-400" />
          <SectionJump className="min-h-11 min-w-0 max-w-[45%] px-2 text-base !text-gray-200" />
        </div>
      )}
      {panel === 'speed' && (
        <div className="grid min-h-12 grid-cols-[auto_1fr_3.25rem] items-center gap-x-3 [&>button]:min-h-11 [&>button]:!text-base [&>label]:!text-sm">
          <TempoControl />
        </div>
      )}
      <div className="mt-1 flex items-center justify-between">
        <button type="button" onClick={() => toggle('position')} aria-label="Position and sections" aria-pressed={panel === 'position'} data-tour="phone-position" className={`${DOCK_BUTTON} ${panel === 'position' ? on : off}`}>
          <BookmarkIcon />
        </button>
        <LoopButton size="dock" verb="Tap" />
        <button
          type="button"
          onClick={() => toggle('speed')}
          aria-label={`Speed, ${Math.round(tempoRatio * 100)}%`}
          aria-pressed={panel === 'speed'}
          data-tour="phone-speed"
          // Tinted while the song isn't at full speed, so that's never a surprise.
          className={`${DOCK_BUTTON} ${panel === 'speed' ? on : tempoRatio !== 1 ? 'bg-blue-500/20 text-blue-400' : off}`}
        >
          <MetronomeIcon />
        </button>
        <button type="button" onClick={goPrev} disabled={!prevSong} aria-label={prevSong ? `Previous song: ${prevSong.title}` : 'Previous song'} className={`${DOCK_BUTTON} ${off}`}>
          <PreviousIcon />
        </button>
        <PlayPauseButton size="dock" longPressStops />
        <button type="button" onClick={goNext} disabled={!nextSong} aria-label={nextSong ? `Next song: ${nextSong.title}` : 'Next song'} className={`${DOCK_BUTTON} ${off}`}>
          <NextIcon />
        </button>
        <button type="button" onClick={onMixer} disabled={!song} aria-label="Mixer" aria-pressed={mixerOpen} data-tour="phone-mixer" className={`${DOCK_BUTTON} ${mixerOpen ? on : off}`}>
          <MixerIcon />
        </button>
      </div>
    </section>
  );
}

function SongTime() {
  const position = useTransportStore((s) => formatTime(s.position));
  const duration = useTransportStore((s) => formatTime(s.duration));
  return <span>{position} / {duration}</span>;
}

function TitleRow({ songMenu }: { songMenu?: Menu }) {
  const song = useSongStore((s) => s.selectedSong);
  const loading = useSongStore((s) => s.loading);
  const hasLyrics = useLyricsStore((s) => s.lines.length > 0);
  const lyricsOn = useLyricsStore((s) => s.mobileVisible);
  const toggleLyrics = useLyricsStore((s) => s.toggleMobileVisible);
  const hasChords = useChordsStore((s) => s.chords.length > 0);
  const chordsOn = useChordsStore((s) => s.mobileVisible);
  const toggleChords = useChordsStore((s) => s.toggleMobileVisible);
  const speed = useTransportStore((s) => Math.round(s.tempoRatio * 100));
  const [menuOpen, setMenuOpen] = useState(false);

  const openScore = () => {
    // The full screen view lives in the sheet music panel, so bring it back if minimized.
    usePanelMinimizeStore.getState().restorePanel('sheet');
    useSheetMusicStore.getState().setFullViewOpen(true);
  };
  const link = song?.navLinks?.[0];
  // The chart's name shows when nothing else needs the room.
  const named = !hasLyrics && !hasChords;
  const chart = `flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-full border border-gray-600 text-sm font-semibold active:bg-gray-700 ${named ? 'max-w-[9.5rem] px-3.5' : 'w-11'}`;

  return (
    <div className="flex min-h-14 items-center gap-1.5 pt-1">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="truncate text-base font-semibold">{loading ? 'Loading…' : song?.title}</span>
          {!loading && song?.key && <KeyBadge songKey={song.key} className="rounded-[5px] px-[7px] py-0.5 text-[13px] font-semibold" />}
        </div>
        <div className="mt-0.5 flex gap-1.5 text-[13px] text-gray-300 tabular-nums">
          {loading || !song ? ' ' : <SongTime />}
          {speed !== 100 && !loading && <span>· {speed}%</span>}
        </div>
      </div>
      {!loading && song && (
        <>
          {hasChords && (
            <button type="button" onClick={toggleChords} aria-label="Chords" aria-pressed={chordsOn} data-tour="phone-reading" className={`${ROUND} ${chordsOn ? on : off}`}>
              <ChordsIcon className="h-[22px] w-[22px]" />
            </button>
          )}
          {hasLyrics && (
            <button type="button" onClick={toggleLyrics} aria-label="Lyrics" aria-pressed={lyricsOn} data-tour="phone-reading" className={`${ROUND} ${lyricsOn ? on : off}`}>
              <LyricsIcon className="h-[22px] w-[22px]" />
            </button>
          )}
          {song.sheetMusicUrl ? (
            <button type="button" onClick={openScore} aria-label="Sheet music" data-tour="phone-reading" className={chart}>
              <NotesIcon className="h-[18px] w-[18px]" />
              {named && <span className="truncate">Sheet music</span>}
            </button>
          ) : link && (
            <a href={safeHref(link.url)} target="_blank" rel="noopener noreferrer" aria-label={`${link.title} (opens in a new tab)`} data-tour="phone-reading" className={chart}>
              <NotesIcon className="h-[18px] w-[18px]" />
              {named && <span className="truncate">{link.title}</span>}
            </a>
          )}
          {(songMenu || OFFLINE_CACHE_ENABLED) && (
            <button type="button" onClick={() => setMenuOpen(true)} aria-label="Song options" aria-haspopup="dialog" className={`${ROUND} -mr-2.5 ${off}`}>
              <DotsIcon />
            </button>
          )}
        </>
      )}
      {menuOpen && song && (
        <MenuSheet menu={songMenu} kind="Song" name={song.title} extra={<CurrentSongOfflineToggle row />} onClose={() => setMenuOpen(false)} />
      )}
    </div>
  );
}
