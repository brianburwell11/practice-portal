import { useEffect, useMemo, useState } from 'react';
import type { Menu } from '../../admin/AdminRibbon';
import { OFFLINE_CACHE_ENABLED } from '../../offline/offline';
import { SetlistOfflineToggle } from '../../offline/OfflineToggle';
import { useBandStore } from '../../store/bandStore';
import { useChordsStore } from '../../store/chordsStore';
import { useLyricsStore } from '../../store/lyricsStore';
import { useCan } from '../../store/sessionStore';
import { usePanelMinimizeStore } from '../../store/panelMinimizeStore';
import { useSetlistStore } from '../../store/setlistStore';
import { useSheetMusicStore } from '../../store/sheetMusicStore';
import { useSongStore } from '../../store/songStore';
import { collectionLabel } from '../../utils/collections';
import { copyItemGuestLink } from '../../utils/guestLink';
import { ChordLane } from '../chords/ChordLane';
import { LyricsDisplay } from '../LyricsDisplay';
import { MixerPanel } from '../mixer/MixerPanel';
import { NotesLayer } from '../notes/NotesLayer';
import { ScrollingScore } from '../sheet/ScrollingScore';
import { formatTotal, setlistRows, useRowTotals, type Row } from '../song-select/SetlistHome';
import { NoSongState } from '../song-select/NoSongState';
import { useSongLoader } from '../song-select/SongList';
import { LinkIcon } from '../ui/LinkIcon';
import { Skeleton } from '../ui/Loading';
import { ChevronDownIcon, DotsIcon, SongsIcon } from './icons';
import { DockTray } from './DockTray';
import { MenuSheet } from './MenuSheet';
import { PhoneSongList } from './PhoneSongList';

const ROUND = 'flex h-11 w-11 shrink-0 items-center justify-center rounded-full';

interface Props {
  setlistMenu?: Menu;
  onAddSong: () => void;
  onEditSetlist: () => void;
  onAddSetlist: () => void;
  onManageSetlists: () => void;
  onInvite: () => void;
}

/**
 * What fills a tablet held upright, between the header (with the setlist,
 * `SetlistBar`) and the player: the desktop's sections in the desktop's
 * order: chords, lyrics and the sheet music strip, each shown and hidden from
 * the player's buttons. The mixer opens in a tray over the player (App), so
 * the page is for reading. Before a song is chosen, the song list itself.
 */
export function TabletHome({ setlistMenu, onAddSong, onEditSetlist, onAddSetlist, onManageSetlists, onInvite }: Props) {
  const song = useSongStore((s) => s.selectedSong);
  const loading = useSongStore((s) => s.loading);
  const manifest = useSongStore((s) => s.manifest);
  const error = useSongStore((s) => s.error);
  const scoreOpen = useSheetMusicStore((s) => s.fullViewOpen);
  const open = !!song || loading;
  const hidden = usePanelMinimizeStore((s) => s.items);
  const isHidden = (id: string) => hidden.some((x) => x.kind === 'panel' && x.id === id);
  const sheetHidden = isHidden('sheet');
  const hasChords = useChordsStore((s) => s.chords.length > 0);
  const hasLyrics = useLyricsStore((s) => s.lines.length > 0);
  // Nothing left to show: every section the song has is hidden.
  const nothingShown = !!song && !loading
    && (!hasChords || isHidden('chords'))
    && (!hasLyrics || isHidden('lyrics'))
    && (!song.sheetMusicUrl || sheetHidden);

  useEffect(() => {
    const store = usePanelMinimizeStore.getState();
    // There's no ribbon here to bring notes back from, so they're never left minimized.
    store.restorePanel('notes');
  }, []);

  return (
    <main className="relative flex min-h-0 flex-1 flex-col">
      {!manifest && !error ? (
        <MixerSkeleton />
      ) : !manifest || manifest.songs.length === 0 ? (
        <NoSongState onInvite={onInvite} />
      ) : !open ? (
        <div className="relative min-h-0 flex-1">
          <PhoneSongList setlistMenu={setlistMenu} onAddSong={onAddSong} onEditSetlist={onEditSetlist} onAddSetlist={onAddSetlist} onManageSetlists={onManageSetlists} />
        </div>
      ) : (
        // As on desktop: one column, which scrolls when a tall score needs the room.
        // Chords and lyrics hide themselves when minimized.
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto pt-1">
          {song && !scoreOpen && <NotesLayer />}
          <ChordLane />
          {/* The phone's lyrics, large: the room left when there's no sheet music
              under them, a fixed share of the page when there is. */}
          <LyricsDisplay
            only="tablet"
            tabletClassName={song?.sheetMusicUrl && !sheetHidden ? 'h-[300px] shrink-0' : 'min-h-[300px] flex-1'}
          />
          {/* Hidden, it still opens full screen (a long press on the player's Sheet music). */}
          {song && <ScrollingScore noStrip={sheetHidden} />}
          {nothingShown && (
            <p className="m-auto max-w-sm px-6 text-center text-[17px] leading-relaxed text-gray-400">
              Chords, lyrics and sheet music are hidden. Turn them on with the buttons in the player below.
            </p>
          )}
        </div>
      )}
    </main>
  );
}

/** The mixer, in a tray over the player like the speed tray: a tablet held upright. */
export function TabletMixerTray({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <DockTray open={open} onClose={onClose} label="Mixer" bandColors>
      <MixerPanel inTray />
    </DockTray>
  );
}

/**
 * The open setlist (or every song, or a collection), in the header of a
 * tablet held upright: its name opens the song list from the side, with its
 * guest link and menu beside it.
 */
export function SetlistBar({ setlistMenu, onSongs }: { setlistMenu?: Menu; onSongs: () => void }) {
  const { filteredSongs } = useSongLoader();
  const bandId = useBandStore((s) => s.currentBand?.id);
  const manifest = useSongStore((s) => s.manifest);
  const activeSetlist = useSetlistStore((s) => s.activeSetlist);
  const activeTag = useSetlistStore((s) => s.activeTag);
  const canShare = useCan('member.invite');
  const [menuOpen, setMenuOpen] = useState(false);
  const rows = useMemo<Row[]>(
    () => (activeSetlist
      ? setlistRows(activeSetlist, manifest?.songs ?? [])
      : filteredSongs.map((song, idx) => ({ type: 'song', idx, song }))),
    [activeSetlist, manifest, filteredSongs],
  );
  const { songCount, totalSeconds } = useRowTotals(rows);
  const title = activeSetlist?.name ?? (activeTag ? collectionLabel(activeTag) : 'All songs');

  return (
    <div className="flex min-w-0 flex-1 items-center gap-1">
      <button
        type="button"
        onClick={onSongs}
        aria-haspopup="dialog"
        aria-label={`${title}, ${songCount} ${songCount === 1 ? 'song' : 'songs'}. Open the song list`}
        data-tour="phone-songs"
        className="flex min-w-0 items-center gap-2.5 rounded-xl py-1 pl-2.5 pr-2 text-left active:bg-gray-800"
      >
        <span className="flex shrink-0 text-gray-300"><SongsIcon /></span>
        <span className="min-w-0">
          <span className="block truncate text-[17px] font-semibold leading-tight text-gray-50">{title}</span>
          <span className="block text-[13px] leading-tight text-gray-400 tabular-nums">
            {songCount} {songCount === 1 ? 'song' : 'songs'}
            {totalSeconds > 0 && <> · {formatTotal(totalSeconds)}</>}
          </span>
        </span>
        <ChevronDownIcon className="h-5 w-5 shrink-0 text-gray-300" />
      </button>
      <span className="flex-1" />
      {activeSetlist && bandId && canShare && (
        <button type="button" onClick={() => void copyItemGuestLink(bandId, 'setlist', activeSetlist.id)} aria-label="Copy guest link" className={`${ROUND} active:bg-gray-800`}>
          <LinkIcon className="h-[22px] w-[22px]" />
        </button>
      )}
      {activeSetlist && (setlistMenu || OFFLINE_CACHE_ENABLED) && (
        <button type="button" onClick={() => setMenuOpen(true)} aria-label="Setlist options" aria-haspopup="dialog" className={`${ROUND} active:bg-gray-800`}>
          <DotsIcon />
        </button>
      )}
      {menuOpen && activeSetlist && (
        <MenuSheet
          menu={setlistMenu}
          kind="Setlist"
          name={activeSetlist.name}
          extra={<SetlistOfflineToggle setlist={activeSetlist} row />}
          onClose={() => setMenuOpen(false)}
        />
      )}
    </div>
  );
}

function MixerSkeleton() {
  return (
    <div role="status" className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden px-6 pt-2">
      <span className="sr-only">Loading the songs</span>
      <Skeleton className="h-16 w-full rounded-xl" />
      <Skeleton className="h-16 w-full rounded-xl" />
      <Skeleton className="min-h-0 flex-1 rounded-xl" />
    </div>
  );
}
