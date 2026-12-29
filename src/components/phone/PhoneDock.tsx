import { useEffect, useState } from 'react';
import type { Menu } from '../../admin/AdminRibbon';
import { useIsTabletPortrait } from '../../hooks/useMediaQuery';
import { useLongPress } from '../../hooks/useLongPress';
import { useSongArrival } from '../../hooks/useSongArrival';
import { useTransportKeys } from '../../hooks/useTransportKeys';
import { OFFLINE_CACHE_ENABLED } from '../../offline/offline';
import { CurrentSongOfflineToggle } from '../../offline/OfflineToggle';
import { useChordsStore } from '../../store/chordsStore';
import { useLyricsStore } from '../../store/lyricsStore';
import { usePanelMinimizeStore, type PanelId } from '../../store/panelMinimizeStore';
import { PhonePanelContext, usePhonePanelStore } from '../../store/phonePanelStore';
import { useSheetMusicStore } from '../../store/sheetMusicStore';
import { useSongStore } from '../../store/songStore';
import { useTransportStore } from '../../store/transportStore';
import { safeHref } from '../../utils/url';
import { ChordsIcon } from '../chords/ChordsIcon';
import { LyricsIcon } from '../lyrics/LyricsIcon';
import { useSongStepper } from '../song-select/SongList';
import { SongWaveform } from '../transport/SongWaveform';
import { useLoadCaption } from '../../hooks/useLoadCaption';
import { DOCK_BUTTON, LoopButton, PlayPauseButton } from '../transport/TransportButtons';
import { BookmarkIcon, DotsIcon, MetronomeIcon, MixerIcon, NextIcon, NotesIcon, PreviousIcon } from './icons';
import { Dock, SongTime } from './Dock';
import { JumpSheet, type JumpTab } from './JumpSheet';
import { MenuSheet } from './MenuSheet';

const on = 'bg-blue-500 text-on-accent';
/** A section that's showing, on a tablet: a quiet tint, so the solid accent stays Play's. */
const shown = `${on} tab:bg-blue-500/20 tab:text-blue-400 tab:border tab:border-transparent`;
/** A section that's hidden, on a tablet: outlined. */
const notShown = 'active:bg-gray-700 tab:border tab:border-gray-50/30';
const off = 'active:bg-gray-700';
const ROUND = 'flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition-colors tab:h-12 tab:w-12';
/** Chords and lyrics: icons on a phone, named pills on a tablet. */
const READ = 'flex h-11 w-11 shrink-0 items-center justify-center gap-2 rounded-full transition-colors tab:h-12 tab:w-auto tab:px-4 tab:text-[15px] tab:font-semibold';

/**
 * The phone's player, docked under whatever's on screen: the waveform, the
 * song (and what there is to read along with), then the transport. Speed
 * opens in a tray on top of it; the mixer and jumping around, in sheets over it.
 */
export function PhoneDock({ songMenu, speedOpen, onSpeed, onMixer, onSongs, mixerShown }: {
  songMenu?: Menu;
  speedOpen: boolean;
  onSpeed: () => void;
  onMixer: () => void;
  /** A tablet held upright: the mixer is on the page, and the button says whether it's showing (not the lyrics or chords). */
  mixerShown?: boolean;
  /** Opens the song list over the lyrics or chords. Left out while the list itself is showing. */
  onSongs?: () => void;
}) {
  useTransportKeys();
  const arrival = useSongArrival();
  const song = useSongStore((s) => s.selectedSong);
  const tempoRatio = useTransportStore((s) => s.tempoRatio);
  const { prevSong, nextSong, goPrev, goNext } = useSongStepper();
  const jumpOpen = usePhonePanelStore((s) => s.open.jump);
  // The jump sheet opens on the tab used last: sections, or your passages.
  const [jumpTab, setJumpTab] = useState<JumpTab>('jump');
  const { show, hide } = usePhonePanelStore.getState();
  // Opened from here, so it goes with the dock.
  useEffect(() => () => usePhonePanelStore.getState().hide('jump'), []);

  return (
    <Dock label="Player" trayOpen={speedOpen || !!mixerShown}>
      {/* A phone on its side has no height to spare: the list or mixer gets it.
          On a tablet the waveform is shorter than the desktop's, for the page above. */}
      <div data-tour="waveform" className="[--waveform-tab-height:88px] [@media(max-height:480px)]:hidden"><SongWaveform {...arrival} /></div>
      <TitleRow songMenu={songMenu} onSongs={onSongs} />
      {/* While the next song loads, the controls rest; they're for the song that's leaving. */}
      {/* On a tablet the row has room to group them: places on the left, the
          transport in the middle, speed and the mixer on the right. */}
      <div inert={arrival.switching} className={`mt-1 flex items-center justify-between transition-opacity duration-200 ${arrival.switching ? 'opacity-50' : ''}`}>
        <div className="contents tab:flex tab:flex-1 tab:items-center tab:gap-2">
        <button type="button" onClick={() => show('jump')} disabled={!song} aria-label="Jump to a spot, or your passages" aria-haspopup="dialog" data-tour="phone-position" className={`${DOCK_BUTTON} ${off}`}>
          <BookmarkIcon />
        </button>
        <LoopButton size="dock" verb="Tap" />
        </div>
        <div className="contents tab:flex tab:items-center tab:gap-4">
        <button type="button" onClick={goPrev} disabled={!prevSong} aria-label={prevSong ? `Previous song: ${prevSong.title}` : 'Previous song'} className={`${DOCK_BUTTON} ${off}`}>
          <PreviousIcon />
        </button>
        <PlayPauseButton size="dock" longPressStops />
        <button type="button" onClick={goNext} disabled={!nextSong} aria-label={nextSong ? `Next song: ${nextSong.title}` : 'Next song'} className={`${DOCK_BUTTON} ${off}`}>
          <NextIcon />
        </button>
        </div>
        <div className="contents tab:flex tab:flex-1 tab:items-center tab:justify-end tab:gap-2">
        <button
          type="button"
          onClick={onSpeed}
          disabled={!song}
          aria-label={`Speed, ${Math.round(tempoRatio * 100)}%`}
          aria-pressed={speedOpen}
          data-tour="phone-speed"
          // Tinted while the song isn't at full speed, so that's never a surprise.
          className={`${DOCK_BUTTON} ${speedOpen ? on : tempoRatio !== 1 ? 'bg-blue-500/20 text-blue-400' : off}`}
        >
          <MetronomeIcon />
        </button>
        {/* On a tablet it opens the mixer in a tray over the player, like speed. */}
        <button
          type="button"
          onClick={onMixer}
          disabled={!song}
          aria-label="Mixer"
          aria-haspopup={mixerShown === undefined ? 'dialog' : undefined}
          aria-pressed={mixerShown}
          data-tour="phone-mixer"
          className={`${DOCK_BUTTON} ${mixerShown ? on : off}`}
        >
          <MixerIcon />
        </button>
        </div>
      </div>
      {jumpOpen && song && (
        <PhonePanelContext.Provider value="jump">
          <JumpSheet tab={jumpTab} onTab={setJumpTab} onClose={() => hide('jump')} />
        </PhonePanelContext.Provider>
      )}

    </Dock>
  );
}

function TitleRow({ songMenu, onSongs }: { songMenu?: Menu; onSongs?: () => void }) {
  const song = useSongStore((s) => s.selectedSong);
  const loading = useSongStore((s) => s.loading);
  // The tapped song's name shows at once, with how its load is going under it.
  const pending = useSongStore((s) => s.pendingSong);
  const caption = useLoadCaption();
  // Held upright, a tablet has the desktop's sections on the page: chords,
  // lyrics, sheet music and the mixer. Each button here shows or hides its own.
  const tabletPortrait = useIsTabletPortrait();
  const minimized = usePanelMinimizeStore((s) => s.items);
  const hidden = (id: PanelId) => minimized.some((x) => x.kind === 'panel' && x.id === id);
  const toggleSection = (id: PanelId) => {
    const store = usePanelMinimizeStore.getState();
    if (hidden(id)) store.restorePanel(id);
    else store.minimizePanel(id);
  };
  const hasLyrics = useLyricsStore((s) => s.lines.length > 0);
  const lyricsToggled = useLyricsStore((s) => s.mobileVisible);
  const toggleLyricsPhone = useLyricsStore((s) => s.toggleMobileVisible);
  const lyricsOn = tabletPortrait ? !hidden('lyrics') : lyricsToggled;
  const toggleLyrics = tabletPortrait ? () => toggleSection('lyrics') : toggleLyricsPhone;
  const hasChords = useChordsStore((s) => s.chords.length > 0);
  const chordsToggled = useChordsStore((s) => s.mobileVisible);
  const toggleChordsPhone = useChordsStore((s) => s.toggleMobileVisible);
  const chordsOn = tabletPortrait ? !hidden('chords') : chordsToggled;
  const toggleChords = tabletPortrait ? () => toggleSection('chords') : toggleChordsPhone;
  // On a tablet a long press opens the whole chart full screen, as Sheet music's does the score.
  const chordsPress = useLongPress(toggleChords, tabletPortrait ? () => useChordsStore.getState().setFullViewOpen(true) : toggleChords);
  const speed = useTransportStore((s) => Math.round(s.tempoRatio * 100));
  const [menuOpen, setMenuOpen] = useState(false);

  // On a tablet a tap shows or hides the strip, and a long press opens full
  // screen, which is how to get there with the strip hidden. Phones open full screen either way.
  const sheetShown = tabletPortrait ? !hidden('sheet') : undefined;
  const openFullScreen = () => {
    // The full screen view lives in the sheet music panel, so bring it back if minimized.
    usePanelMinimizeStore.getState().restorePanel('sheet');
    useSheetMusicStore.getState().setFullViewOpen(true);
  };
  const scorePress = useLongPress(tabletPortrait ? () => toggleSection('sheet') : openFullScreen, openFullScreen);
  const link = song?.navLinks?.[0];
  // The chart's name shows when nothing else needs the room.
  const named = !hasLyrics && !hasChords;
  // A tablet always has room for it, in an outlined pill.
  const chart = `flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-full text-sm font-semibold active:bg-gray-700 tab:h-12 tab:w-auto tab:max-w-[14rem] tab:gap-2 tab:border tab:border-gray-50/30 tab:px-4 tab:text-[15px] ${named ? 'max-w-[9.5rem] px-2.5' : 'w-11'}`;

  return (
    <div className="flex min-h-14 items-center gap-1.5 pt-1 tab:gap-2.5">
      <div className="relative min-w-0 flex-1">
        {/* While the lyrics or chords have the list's place, the title brings it back over them. */}
        {onSongs && <button type="button" onClick={onSongs} aria-label="Choose another song" aria-haspopup="dialog" className="absolute -inset-x-2 -inset-y-1 rounded-lg active:bg-gray-50/10" />}
        <div className="truncate text-base font-semibold tab:text-[22px] tab:font-bold tab:leading-tight tab:tracking-[-0.01em]">{loading ? (pending?.title ?? 'Loading…') : song?.title}</div>
        <div className="mt-0.5 flex gap-1.5 text-[13px] text-gray-300 tabular-nums tab:text-[15px]">
          {loading ? <span className="truncate text-gray-400">{caption ?? 'Loading'}</span> : !song ? ' ' : <SongTime />}
          {speed !== 100 && !loading && <span>· {speed}%</span>}
        </div>
      </div>
      {!loading && song && (
        <>
          {hasChords && (
            <button
              type="button"
              {...chordsPress}
              aria-label="Chords"
              aria-pressed={chordsOn}
              title={tabletPortrait ? 'Tap to show or hide, hold for full screen' : undefined}
              data-tour="phone-reading"
              className={`${READ} ${chordsOn ? shown : notShown}`}
            >
              <ChordsIcon className="h-[22px] w-[22px]" />
              <span aria-hidden="true" className="hidden tab:inline">Chords</span>
            </button>
          )}
          {hasLyrics && (
            <button type="button" onClick={toggleLyrics} aria-label="Lyrics" aria-pressed={lyricsOn} data-tour="phone-reading" className={`${READ} ${lyricsOn ? shown : notShown}`}>
              <LyricsIcon className="h-[22px] w-[22px]" />
              <span aria-hidden="true" className="hidden tab:inline">Lyrics</span>
            </button>
          )}
          {song.sheetMusicUrl ? (
            <button
              type="button"
              {...scorePress}
              aria-label="Sheet music"
              aria-pressed={sheetShown}
              title={tabletPortrait ? 'Tap to show or hide, hold for full screen' : undefined}
              data-tour="phone-reading"
              className={`${chart} ${sheetShown ? shown : ''}`}
            >
              <NotesIcon className="h-[22px] w-[22px] shrink-0" />
              <span className={`truncate ${named ? '' : 'hidden tab:inline'}`}>Sheet music</span>
            </button>
          ) : link && (
            <a href={safeHref(link.url)} target="_blank" rel="noopener noreferrer" aria-label={`${link.title} (opens in a new tab)`} data-tour="phone-reading" className={chart}>
              <NotesIcon className="h-[22px] w-[22px] shrink-0" />
              <span className={`truncate ${named ? '' : 'hidden tab:inline'}`}>{link.title}</span>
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
