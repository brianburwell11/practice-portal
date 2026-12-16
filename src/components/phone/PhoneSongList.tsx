import { useEffect, useMemo, useRef, useState } from 'react';
import type { Menu } from '../../admin/AdminRibbon';
import { OFFLINE_CACHE_ENABLED } from '../../offline/offline';
import { SetlistOfflineToggle } from '../../offline/OfflineToggle';
import { useBandStore } from '../../store/bandStore';
import { useCan } from '../../store/sessionStore';
import { useSetlistStore } from '../../store/setlistStore';
import { useSongStore } from '../../store/songStore';
import { collectionLabel } from '../../utils/collections';
import { formatTime } from '../../utils/formatTime';
import { copyGuestLink } from '../../utils/guestLink';
import { formatTotal, KeyBadge, LockedBadge, setlistRows, useRowTotals, type Row } from '../song-select/SetlistHome';
import { useSongLoader } from '../song-select/SongList';
import { LinkIcon } from '../ui/LinkIcon';
import { MenuSheet } from './MenuSheet';
import { DotsIcon } from './icons';
import { SetlistSheet } from './SetlistSheet';

const ROUND = 'flex h-11 w-11 shrink-0 items-center justify-center rounded-full';

/**
 * The phone's home: the open setlist (or every song, or a collection), with
 * search and the song that's playing marked. It stays put while a song plays
 * in the dock below.
 */
export function PhoneSongList({ setlistMenu, onAddSong, onAddSetlist, onManageSetlists, onPicked, onView }: {
  setlistMenu?: Menu;
  onAddSong: () => void;
  onAddSetlist: () => void;
  onManageSetlists: () => void;
  /** A song was chosen, the open one included. */
  onPicked?: () => void;
  /** In the songs sheet: shows the setlists or this one's menu in its place, not in a sheet on top. */
  onView?: (view: 'pick' | 'options') => void;
}) {
  const { filteredSongs, handleSelect } = useSongLoader();
  const bandId = useBandStore((s) => s.currentBand?.id);
  const manifest = useSongStore((s) => s.manifest);
  const loading = useSongStore((s) => s.loading);
  const selectedId = useSongStore((s) => s.selectedSong?.id);
  const error = useSongStore((s) => s.error);
  const failedSong = useSongStore((s) => s.failedSong);
  const activeSetlist = useSetlistStore((s) => s.activeSetlist);
  const activeTag = useSetlistStore((s) => s.activeTag);
  const activeIndex = useSetlistStore((s) => s.activeIndex);
  const setActiveIndex = useSetlistStore((s) => s.setActiveIndex);
  const canAddSong = useCan('song.create');
  const canShare = useCan('member.invite');
  const [query, setQuery] = useState('');
  const [sheet, setSheet] = useState<'pick' | 'options' | null>(null);
  const show = onView ?? setSheet;

  const rows = useMemo<Row[]>(
    () => (activeSetlist
      ? setlistRows(activeSetlist, manifest?.songs ?? [])
      : filteredSongs.map((song, idx) => ({ type: 'song', idx, song }))),
    [activeSetlist, manifest, filteredSongs],
  );
  const { meta, songCount, totalSeconds, setSeconds } = useRowTotals(rows);

  // The song that's open stays in view: on a link to it, stepping to it from
  // the player, or coming back from its lyrics.
  const activeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: 'nearest' });
  }, [selectedId, activeIndex, rows]);

  const words = query.trim().toLowerCase();
  const shown = rows.map((row, i) => ({ row, i })).filter(({ row }) => !words
    || (row.type === 'song' && `${row.song.title} ${row.song.artist}`.toLowerCase().includes(words)));

  const title = activeSetlist?.name ?? (activeTag ? collectionLabel(activeTag) : 'All songs');

  return (
    <div className={`absolute inset-0 overflow-y-auto overscroll-contain ${onView ? 'pb-[max(1.25rem,env(safe-area-inset-bottom))]' : 'pb-24'}`}>
      {/* Pinned, so another setlist or a search is in reach from anywhere in a
          long list. On its side, a phone has room to pin only the search. */}
      <div className="sticky top-0 z-10 [@media(max-height:480px)]:-top-[60px]" style={{ backgroundColor: 'var(--band-bg, var(--color-page))' }}>
        <div className="flex h-[60px] items-center gap-1 pl-5 pr-3">
          <div className="min-w-0 flex-1">
            <h2>
              <button type="button" onClick={() => show('pick')} aria-haspopup="dialog" data-tour="setlist-title" className="flex w-full items-center gap-1 text-left text-[22px] font-bold leading-tight tracking-[-0.02em] text-gray-50">
                <span className="truncate">{title}</span>
                <svg className="h-[22px] w-[22px] shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
              </button>
            </h2>
            <p className="text-sm text-gray-400 tabular-nums">
              {songCount} {songCount === 1 ? 'song' : 'songs'}
              {totalSeconds > 0 && <> · {formatTotal(totalSeconds)}</>}
            </p>
          </div>
          {activeSetlist && bandId && canShare && (
            <button type="button" onClick={() => void copyGuestLink(bandId, activeSetlist.slug ?? activeSetlist.id)} aria-label="Copy guest link" className={`${ROUND} active:bg-gray-800`}>
              <LinkIcon className="h-[22px] w-[22px]" />
            </button>
          )}
          {activeSetlist && (setlistMenu || OFFLINE_CACHE_ENABLED) && (
            <button type="button" onClick={() => show('options')} aria-label="Setlist options" aria-haspopup="dialog" className={`${ROUND} bg-gray-800`}>
              <DotsIcon />
            </button>
          )}
        </div>
        <div className="flex gap-2 px-4 pb-2 pt-2.5">
          <label className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-xl bg-gray-800 px-3.5 text-gray-400">
            <svg className="h-[18px] w-[18px] shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>
            <input
              type="search"
              enterKeyHint="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search songs"
              aria-label="Search songs"
              className="min-w-0 flex-1 bg-transparent text-base text-gray-50 outline-none placeholder:text-gray-400"
            />
          </label>
          {canAddSong && !onView && (
            <button type="button" onClick={onAddSong} aria-label="Add song" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gray-50" style={{ color: 'var(--band-bg, var(--color-page))' }}>
              <svg className="h-[22px] w-[22px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
            </button>
          )}
        </div>
      </div>

      {/* With a song still playing, a failed load says so in a toast instead. */}
      {error && !selectedId && (
        <div role="alert" className="mx-4 mt-2 flex items-center gap-3 rounded-xl bg-gray-800 py-2 pl-3.5 pr-2 text-sm">
          <span className="min-w-0 flex-1">{error}</span>
          {failedSong && (
            <button type="button" onClick={() => void handleSelect(failedSong)} className="h-11 shrink-0 rounded-lg bg-blue-600 px-3 font-semibold text-accent-ink">Try again</button>
          )}
        </div>
      )}

      <ol className="flex flex-col gap-1 px-3" data-tour="song-list">
        {shown.map(({ row, i }) => {
          if (row.type === 'heading') {
            return (
              <li key={`h-${i}`} className={`flex items-baseline gap-3 px-3.5 pb-1 text-[13px] font-semibold uppercase tracking-[0.06em] text-gray-400 ${i === 0 ? '' : 'pt-4'}`}>
                <span className="min-w-0 flex-1 truncate">{row.label}</span>
                {setSeconds.get(i) ? <span className="shrink-0 normal-case tracking-normal tabular-nums">{formatTotal(setSeconds.get(i)!)}</span> : null}
              </li>
            );
          }
          const { song, idx } = row;
          // A setlist can hold a song twice: the one at the open place is playing.
          const active = song.id === selectedId && (!activeSetlist || idx === activeIndex);
          const seconds = meta[song.id]?.durationSeconds;
          return (
            <li key={`s-${i}`}>
              <button
                type="button"
                ref={active ? activeRef : undefined}
                aria-current={active || undefined}
                disabled={song.locked || loading}
                onClick={() => {
                  onPicked?.();
                  if (active) return;
                  if (activeSetlist) setActiveIndex(idx);
                  void handleSelect(song);
                }}
                className={`flex h-[52px] w-full scroll-mb-24 scroll-mt-32 items-center gap-3 rounded-[10px] pr-3.5 text-left text-gray-50 ${song.locked ? 'opacity-50' : ''} ${
                  active ? 'border-l-4 border-gray-50 pl-2.5' : 'bg-gray-800/60 pl-3.5 active:bg-gray-700'
                }`}
                style={active ? { backgroundColor: 'var(--band-raised)' } : undefined}
              >
                {active ? (
                  <svg className="h-[18px] w-[18px] shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" role="img" aria-label="Open now"><path d="M11 5L6 9H3v6h3l5 4V5z" /><path d="M15.5 8.5a5 5 0 0 1 0 7" /></svg>
                ) : (
                  <span className="w-[18px] shrink-0 text-right text-sm text-gray-400 tabular-nums">{idx + 1}</span>
                )}
                <span className={`min-w-0 flex-1 truncate text-[17px] ${active ? 'font-semibold' : ''}`}>{song.title}</span>
                {song.locked ? <LockedBadge /> : <KeyBadge songKey={meta[song.id]?.key} className="min-w-10 rounded-md px-2 py-[3px] text-sm font-semibold" />}
                <span className="w-10 shrink-0 text-right text-[15px] text-gray-300 tabular-nums">{seconds ? formatTime(seconds) : ''}</span>
              </button>
            </li>
          );
        })}
      </ol>
      {words && shown.length === 0 && <p className="px-5 py-6 text-center text-gray-400">No songs match “{query.trim()}”.</p>}
      {canAddSong && onView && (
        <div className="flex px-3 pt-3">
          <button type="button" onClick={onAddSong} className="flex h-[52px] flex-1 items-center justify-center gap-2 rounded-xl border-2 border-dashed border-gray-600 text-base font-semibold text-blue-400 active:bg-gray-800">
            <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
            New song
          </button>
        </div>
      )}

      {sheet === 'pick' && <SetlistSheet onAddSetlist={onAddSetlist} onManageSetlists={onManageSetlists} onClose={() => setSheet(null)} />}
      {sheet === 'options' && activeSetlist && (
        <MenuSheet
          menu={setlistMenu}
          kind="Setlist"
          name={activeSetlist.name}
          extra={<SetlistOfflineToggle setlist={activeSetlist} row />}
          onClose={() => setSheet(null)}
        />
      )}
    </div>
  );
}
