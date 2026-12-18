import type { Menu } from '../../admin/AdminRibbon';
import { usePhoneReading } from '../../hooks/usePhoneReading';
import { useChordsStore } from '../../store/chordsStore';
import { useSheetMusicStore } from '../../store/sheetMusicStore';
import { useSongStore } from '../../store/songStore';
import { ChordLane } from '../chords/ChordLane';
import { ChordChartPane } from '../chords/ChordsFullView';
import { LyricsDisplay } from '../LyricsDisplay';
import { NotesLayer } from '../notes/NotesLayer';
import { ScrollingScore } from '../sheet/ScrollingScore';
import { NoSongState } from '../song-select/NoSongState';
import { Skeleton } from '../ui/Loading';
import { PhoneSongList } from './PhoneSongList';

/**
 * What fills a phone above its player: the song list, or the lyrics and
 * chords in its place while either is turned on. Notes float over both.
 */
export function PhoneHome({ setlistMenu, onAddSong, onEditSetlist, onAddSetlist, onManageSetlists, onInvite }: {
  setlistMenu?: Menu;
  onAddSong: () => void;
  onEditSetlist: () => void;
  onAddSetlist: () => void;
  onManageSetlists: () => void;
  onInvite: () => void;
}) {
  const song = useSongStore((s) => s.selectedSong);
  const manifest = useSongStore((s) => s.manifest);
  const error = useSongStore((s) => s.error);
  const chords = useChordsStore((s) => s.chords);
  const { lyrics: showLyrics, reading, waiting } = usePhoneReading();
  const scoreOpen = useSheetMusicStore((s) => s.fullViewOpen);

  return (
    <main className="relative flex min-h-0 flex-1 flex-col">
      {waiting ? (
        <ReadingSkeleton />
      ) : reading ? (
        <>
          <div className="shrink-0"><ChordLane /></div>
          {showLyrics
            ? <div className="min-h-0 flex-1"><LyricsDisplay only="fill" /></div>
            : <ChordChartPane chords={chords} className="min-h-0 flex-1 overflow-y-auto px-4 pb-24 pt-4" />}
        </>
      ) : !manifest && !error ? (
        <ListSkeleton />
      ) : !manifest || manifest.songs.length === 0 ? (
        <NoSongState onInvite={onInvite} />
      ) : (
        <PhoneSongList setlistMenu={setlistMenu} onAddSong={onAddSong} onEditSetlist={onEditSetlist} onAddSetlist={onAddSetlist} onManageSetlists={onManageSetlists} />
      )}
      {song && !scoreOpen && <NotesLayer floating />}
      {/* Draws nothing here until the sheet music button opens it full screen. */}
      {song && <ScrollingScore />}
    </main>
  );
}

function ReadingSkeleton() {
  return (
    <div role="status" className="flex min-h-0 flex-1 flex-col items-center justify-center gap-6 overflow-hidden">
      <span className="sr-only">Loading the song</span>
      {['w-40', 'w-56', 'w-64', 'w-48', 'w-60', 'w-44'].map((w) => <Skeleton key={w} className={`h-5 shrink-0 ${w}`} />)}
    </div>
  );
}

function ListSkeleton() {
  return (
    <div role="status" className="flex flex-col gap-1 overflow-hidden px-3 pt-2.5">
      <span className="sr-only">Loading the songs</span>
      <Skeleton className="mx-2 h-8 w-48" />
      <Skeleton className="mx-1 my-3 h-11 rounded-xl" />
      {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => <Skeleton key={i} className="h-[52px] shrink-0 rounded-[10px]" />)}
    </div>
  );
}
