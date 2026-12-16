import { useSetlistStats, type SetlistStats } from '../../hooks/useSetlistStats';
import { useCan } from '../../store/sessionStore';
import { useSongStore } from '../../store/songStore';
import { collectionLabel } from '../../utils/collections';
import { formatTotal } from '../song-select/SetlistHome';
import { TAG_PREFIX, useSetlistPicker } from '../song-select/SongList';
import { Sheet } from './Sheet';

const songsAndLength = ({ count, seconds }: SetlistStats) =>
  `${count} ${count === 1 ? 'song' : 'songs'}${seconds > 0 ? ` · ${formatTotal(seconds)}` : ''}`;

/** What the song list shows: every song, a setlist or a collection. */
export function SetlistSheet({ onAddSetlist, onManageSetlists, onClose }: {
  onAddSetlist: () => void;
  onManageSetlists: () => void;
  onClose: () => void;
}) {
  const { value, setlists, collections, pick } = useSetlistPicker();
  const stats = useSetlistStats();
  const songs = useSongStore((s) => s.manifest?.songs);
  const canWrite = useCan('setlist.write');

  const total = (tag?: string): SetlistStats => {
    const list = (songs ?? []).filter((s) => !tag || s.tags?.includes(tag));
    return { count: list.length, seconds: list.reduce((sum, s) => sum + (s.durationSeconds ?? 0), 0) };
  };

  return (
    <Sheet label="Choose setlist" onClose={onClose}>
      {(close) => {
        const row = (id: string, name: string, about?: SetlistStats) => {
          const on = id === value;
          return (
            <button
              key={id}
              type="button"
              aria-pressed={on}
              onClick={() => { if (!on) void pick(id); close(); }}
              className={`flex min-h-[60px] w-full shrink-0 items-center gap-3 rounded-xl px-3.5 py-2 text-left ${on ? 'bg-gray-800' : 'active:bg-gray-800'}`}
            >
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="text-[17px] font-semibold leading-snug">{name}</span>
                {/* Holds its line while the setlists are read. */}
                <span className="min-h-5 text-sm text-gray-400 tabular-nums">{about ? songsAndLength(about) : ''}</span>
              </span>
              {on && (
                <svg className="h-[22px] w-[22px] shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12l5 5 9-10" /></svg>
              )}
            </button>
          );
        };
        return (
          <>
            <div className="sticky top-0 z-10 flex shrink-0 items-center bg-gray-900 px-1 pb-1.5">
              <h2 className="flex-1 text-xl font-bold">Setlists</h2>
              <button type="button" onClick={() => close()} className="h-11 px-2 text-base font-semibold text-blue-400">Done</button>
            </div>
            <div className="flex flex-col gap-1.5">
              {row('', 'All songs', songs && total())}
              {setlists.map((s) => row(s.id, s.name, stats[s.id]))}
            </div>
            {collections.length > 0 && (
              <>
                <h3 className="px-3.5 pb-1 pt-4 text-[13px] font-semibold uppercase tracking-[0.06em] text-gray-400">Collections</h3>
                <div className="flex flex-col gap-1.5">
                  {collections.map(({ tag }) => row(TAG_PREFIX + tag, collectionLabel(tag), total(tag)))}
                </div>
              </>
            )}
            {canWrite && (
              <div className="mt-3 flex shrink-0 gap-2">
                <button
                  type="button"
                  onClick={() => { close(false); onAddSetlist(); }}
                  className="flex h-[52px] flex-1 items-center justify-center gap-2 rounded-xl border-2 border-dashed border-gray-600 text-base font-semibold text-blue-400 active:bg-gray-800"
                >
                  <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
                  New setlist
                </button>
                <button
                  type="button"
                  onClick={() => { close(false); onManageSetlists(); }}
                  className="h-[52px] flex-1 rounded-xl bg-gray-700 text-base font-semibold"
                >
                  Manage setlists
                </button>
              </div>
            )}
          </>
        );
      }}
    </Sheet>
  );
}
