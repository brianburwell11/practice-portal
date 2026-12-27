import { useMemo } from 'react';
import { useBandStore } from '../../store/bandStore';
import { useSongStore } from '../../store/songStore';
import { useSetlistStore } from '../../store/setlistStore';
import { useSongLoader } from './SongList';
import { useSongMeta } from '../../hooks/useSongMeta';
import { formatTime } from '../../utils/formatTime';
import { getCamelotStyle } from '../../utils/camelot';
import type { SetlistConfig, SongManifestEntry } from '../../audio/types';
import { SetlistOfflineToggle } from '../../offline/OfflineToggle';
import { collectionLabel } from '../../utils/collections';
import { useCan, useSessionStore } from '../../store/sessionStore';
import { copyItemGuestLink } from '../../utils/guestLink';
import { LinkIcon } from '../ui/LinkIcon';
import { prefetchSongConfig } from '../../data/prefetch';

export type Row =
  | { type: 'heading'; label: string }
  | { type: 'song'; idx: number; song: SongManifestEntry };

/**
 * A setlist's songs and headings, in order. Same numbering as the song
 * dropdown: songs missing from the manifest are skipped, so `idx` lines up
 * with `filteredSongs`.
 */
export function setlistRows(setlist: SetlistConfig, songs: SongManifestEntry[]): Row[] {
  const out: Row[] = [];
  let idx = 0;
  for (const entry of setlist.entries) {
    if (entry.type === 'heading') {
      out.push({ type: 'heading', label: entry.label });
    } else {
      const song = songs.find((s) => s.id === entry.songId);
      if (song) out.push({ type: 'song', idx: idx++, song });
    }
  }
  return out;
}

/** Keys and lengths for `rows`: the whole list's length, and each heading's set (by its row). */
export function useRowTotals(rows: Row[]) {
  const bandId = useBandStore((s) => s.currentBand?.id);
  const songs = useMemo(() => rows.flatMap((r) => (r.type === 'song' ? [r.song] : [])), [rows]);
  const meta = useSongMeta(songs, bandId);
  return useMemo(() => {
    // Each heading's set: the songs after it, up to the next heading.
    const setSeconds = new Map<number, number>();
    let totalSeconds = 0;
    let heading = -1;
    rows.forEach((r, i) => {
      if (r.type === 'heading') {
        heading = i;
        setSeconds.set(i, 0);
        return;
      }
      const seconds = meta[r.song.id]?.durationSeconds ?? 0;
      totalSeconds += seconds;
      if (heading >= 0) setSeconds.set(heading, setSeconds.get(heading)! + seconds);
    });
    return { meta, songCount: songs.length, totalSeconds, setSeconds };
  }, [rows, songs, meta]);
}

/**
 * A setlist's home: its songs in order, with their headings, keys and
 * lengths. Shown while a setlist is open and no song is. Picking a song
 * opens it at its place in the setlist.
 */
export function SetlistHome({ setlist, onEdit }: { setlist: SetlistConfig; onEdit?: () => void }) {
  const { handleSelect } = useSongLoader();
  const manifest = useSongStore((s) => s.manifest);
  const setActiveIndex = useSetlistStore((s) => s.setActiveIndex);

  const rows = useMemo(() => setlistRows(setlist, manifest?.songs ?? []), [setlist, manifest]);

  return (
    <SongsHome
      title={setlist.name}
      rows={rows}
      aside={
        <div className="flex items-center gap-1">
          {onEdit && <SetlistEditButton onEdit={onEdit} />}
          <SetlistShareButton setlist={setlist} />
          <SetlistOfflineToggle setlist={setlist} />
        </div>
      }
      onOpen={(idx, song) => {
        setActiveIndex(idx);
        handleSelect(song);
      }}
    />
  );
}

/** Opens the setlist editor. Only for those who can edit setlists, like the ribbon's Edit Setlist. */
function SetlistEditButton({ onEdit }: { onEdit: () => void }) {
  const canEdit = useCan('setlist.write');
  if (!canEdit) return null;
  return (
    <button
      onClick={onEdit}
      aria-label="Edit this setlist"
      title="Edit this setlist"
      data-help="Edit this setlist"
      className="inline-flex items-center justify-center rounded p-1.5 min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 text-blue-400 transition-opacity hover:opacity-80 hover:bg-gray-700/70"
    >
      <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 20h9" />
        <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
      </svg>
    </button>
  );
}

/**
 * Copies this setlist's guest link: its songs and nothing else of the band's.
 * Only for those who can manage the band's sharing, like the ribbon's
 * Setlist → Copy guest link.
 */
function SetlistShareButton({ setlist }: { setlist: SetlistConfig }) {
  const bandId = useBandStore((s) => s.currentBand?.id);
  const canInvite = useSessionStore((s) => !!s.capabilitiesIn(bandId)?.includes('member.invite'));
  if (!bandId || !canInvite) return null;
  return (
    <button
      onClick={() => void copyItemGuestLink(bandId, 'setlist', setlist.id)}
      aria-label="Share this setlist"
      title="Copy a guest link to this setlist"
      data-help="Copy a guest link to this setlist"
      className="inline-flex items-center justify-center rounded p-1.5 min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 text-blue-400 transition-opacity hover:opacity-80 hover:bg-gray-700/70"
    >
      <LinkIcon className="w-5 h-5" />
    </button>
  );
}

/**
 * The band's home when no setlist is open and no song is: every song A–Z
 * (or the open collection's), with keys and lengths, like a setlist's home.
 */
export function AllSongsHome() {
  const { filteredSongs, handleSelect } = useSongLoader();
  const activeTag = useSetlistStore((s) => s.activeTag);
  const rows = useMemo<Row[]>(() => filteredSongs.map((song, idx) => ({ type: 'song', idx, song })), [filteredSongs]);
  return (
    <SongsHome
      title={activeTag ? collectionLabel(activeTag) : 'All songs'}
      rows={rows}
      onOpen={(_, song) => handleSelect(song)}
    />
  );
}

function SongsHome({ title, rows, aside, onOpen }: {
  title: string;
  rows: Row[];
  aside?: React.ReactNode;
  onOpen: (idx: number, song: SongManifestEntry) => void;
}) {
  const { meta, songCount, totalSeconds, setSeconds } = useRowTotals(rows);
  const bandId = useBandStore((s) => s.currentBand?.id);
  // A song's config starts downloading when the pointer reaches its row, before the click lands.
  const warm = (song: SongManifestEntry) => {
    if (bandId && !song.locked) prefetchSongConfig(bandId, song.id);
  };

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="max-w-xl mx-auto px-4 py-6 md:py-10">
        <header className="mb-4 flex items-start gap-3">
          <div className="flex-1 min-w-0">
            <h2 className="text-xl font-semibold text-gray-100">{title}</h2>
            <p className="text-sm text-gray-500">
              {songCount} {songCount === 1 ? 'song' : 'songs'}
              {totalSeconds > 0 && <> · {formatTotal(totalSeconds)} total</>}
            </p>
          </div>
          {aside}
        </header>
        <ol className="flex flex-col gap-1">
          {rows.map((row, i) =>
            row.type === 'heading' ? (
              <li
                key={`h-${i}`}
                className={`flex items-baseline gap-3 px-3 pb-1 text-xs font-semibold uppercase tracking-wide text-gray-400 ${i === 0 ? '' : 'pt-4'}`}
              >
                <span className="flex-1 min-w-0 truncate">{row.label}</span>
                {setSeconds.get(i) ? (
                  <span className="shrink-0 text-right tabular-nums normal-case tracking-normal">
                    {formatTotal(setSeconds.get(i)!)}
                  </span>
                ) : null}
              </li>
            ) : (
              <li key={`s-${i}`}>
                <button
                  onClick={() => onOpen(row.idx, row.song)}
                  onPointerEnter={() => warm(row.song)}
                  onPointerDown={() => warm(row.song)}
                  disabled={row.song.locked}
                  className="w-full flex items-center gap-3 rounded px-3 py-2 min-h-11 text-left bg-gray-800/60 hover:bg-gray-700/70 focus:outline-none focus-visible:ring-1 focus-visible:ring-blue-500 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-gray-800/60"
                >
                  <span className="text-xs text-gray-500 w-5 text-right shrink-0">{row.idx + 1}.</span>
                  <span className="flex-1 min-w-0 truncate text-sm text-gray-100">{row.song.title}</span>
                  {row.song.locked ? <LockedBadge /> : <KeyBadge songKey={meta[row.song.id]?.key} />}
                  <span className="text-xs text-gray-500 shrink-0 w-10 text-right tabular-nums">
                    {meta[row.song.id]?.durationSeconds ? formatTime(meta[row.song.id].durationSeconds) : ''}
                  </span>
                </button>
              </li>
            ),
          )}
        </ol>
      </div>
    </div>
  );
}

/** In place of the key on a locked song: the band's plan doesn't cover it. */
export function LockedBadge() {
  return (
    <span className="flex shrink-0 items-center justify-center gap-1 text-xs text-gray-400" style={{ minWidth: 36 }}>
      <svg aria-hidden viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3" y="7" width="10" height="7" rx="1.5" />
        <path d="M5.5 7V5a2.5 2.5 0 015 0v2" />
      </svg>
      Locked
    </span>
  );
}

export function KeyBadge({ songKey, className = 'px-1.5 py-0.5 rounded text-xs' }: { songKey?: string; className?: string }) {
  const k = songKey?.trim();
  if (!k) return <span className="shrink-0" style={{ minWidth: 36 }} aria-hidden="true" />;
  const cs = getCamelotStyle(k);
  return (
    <span
      className={`${className} shrink-0 text-center ${cs ? '' : 'bg-gray-700 text-gray-400'}`}
      style={{ minWidth: 36, ...(cs ? { backgroundColor: cs.bg, color: cs.color } : {}) }}
    >
      {k}
    </span>
  );
}

/** A set's length: m:ss, or h:mm:ss once it passes an hour. */
export function formatTotal(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  if (h === 0) return formatTime(seconds);
  const rest = formatTime(seconds % 3600).padStart(5, '0');
  return `${h}:${rest}`;
}
