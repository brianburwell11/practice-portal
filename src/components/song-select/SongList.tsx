import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useSongStore } from '../../store/songStore';
import { useMixerStore } from '../../store/mixerStore';
import { useBandStore } from '../../store/bandStore';
import { useSetlistStore } from '../../store/setlistStore';
import { useAudioEngine } from '../../hooks/useAudioEngine';
import { songManifestSchema, songConfigSchema, setlistConfigSchema, chordsDataSchema } from '../../config/schema';
import { dataUrl, r2Url } from '../../utils/url';
import { loadMixerState } from '../../utils/mixerStorage';
import { collectionLabel } from '../../utils/collections';
import { useLyricsStore } from '../../store/lyricsStore';
import { useChordsStore } from '../../store/chordsStore';
import { useNotesStore } from '../../store/notesStore';
import { toast } from '../../store/dialogStore';
import type { SongManifestEntry, SetlistConfig } from '../../audio/types';
import { warmSongScore } from '../sheet/scoreFiles';
import { readDoc } from '../../offline/sync';
import { prefetchedOr } from '../../data/prefetch';
import { compareTitles } from '../../utils/titleSort';
import { noteSongsVerified } from '../../offline/offline';

export function useSongLoader() {
  const engine = useAudioEngine();
  const { initStems, initGroups, setMasterVolume } = useMixerStore();
  const currentBand = useBandStore((s) => s.currentBand);
  const manifest = useSongStore((s) => s.manifest);
  const setLoading = useSongStore((s) => s.setLoading);
  const setLoadProgress = useSongStore((s) => s.setLoadProgress);
  const setSelectedSong = useSongStore((s) => s.setSelectedSong);
  const setError = useSongStore((s) => s.setError);
  const activeSetlist = useSetlistStore((s) => s.activeSetlist);
  const activeTag = useSetlistStore((s) => s.activeTag);

  const filteredSongs = useMemo(() => {
    if (!manifest) return [];
    if (activeSetlist) {
      return activeSetlist.entries
        .filter((e) => e.type === 'song')
        .map((e) => e.type === 'song' ? manifest.songs.find((s) => s.id === e.songId) : undefined)
        .filter((s): s is SongManifestEntry => !!s);
    }
    // A collection is every song with that tag, A–Z like All Songs.
    const songs = activeTag ? manifest.songs.filter((s) => s.tags?.includes(activeTag)) : manifest.songs;
    return [...songs].sort((a, b) => compareTitles(a.title, b.title));
  }, [manifest, activeSetlist, activeTag]);

  const handleSelect = useCallback(async (entry: SongManifestEntry) => {
    if (useSongStore.getState().loading) return;
    // Locked songs (docs: locked-songs-plan): the server refuses their audio.
    if (entry.locked) return;
    setLoading(true);
    setError(null);
    useLyricsStore.getState().clear();
    useChordsStore.getState().clear();
    useNotesStore.getState().clear();

    try {
      const bandId = currentBand?.id;
      // Your edits waiting to sync, if any, over the server's copy.
      const res = await readDoc(`${bandId}/songs/${entry.id}/config.json`);
      if (!res.ok) throw new Error(`config.json: ${res.status}`);
      const configData = await res.json();
      const config = songConfigSchema.parse(configData);

      // Lyrics, chords, notes and the score start downloading now, alongside the
      // audio, instead of after it has all decoded. They're shown once the
      // song is selected.
      const fetchJson = (file: string) => readDoc(`${bandId}/songs/${entry.id}/${file}`)
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null);
      const lyricsData = fetchJson('lyrics.json');
      const chordsData = fetchJson('chords.json');
      const notesData = fetchJson('notes.json');
      warmSongScore(bandId, config);

      const audioBase = entry.audioBasePath ?? r2Url(`${bandId}/songs/${entry.id}`);
      await engine.loadSong(config, audioBase, (loaded, total) => {
        setLoadProgress(loaded, total);
      });

      setSelectedSong(config);

      lyricsData.then((data) => useLyricsStore.getState().setLyrics(data?.lines ?? []));
      chordsData.then((data) => {
        const parsed = chordsDataSchema.safeParse(data);
        useChordsStore.getState().setChords(parsed.success ? parsed.data.chords : []);
      });
      notesData.then((data) => useNotesStore.getState().load(bandId!, entry.id, data?.notes ?? []));

      // In a setlist, `#n` is the song's place in it. Otherwise the song is
      // `?song=<slug>`, in the query so the server sees it and link previews
      // can name the song. Legacy songs fall back to their slug-shaped id.
      const setlistState = useSetlistStore.getState();
      const url = new URL(window.location.href);
      if (setlistState.activeSetlist) {
        url.searchParams.delete('song');
        url.hash = `#${setlistState.activeIndex + 1}`;
      } else {
        url.searchParams.set('song', config.slug ?? entry.slug ?? entry.id);
        url.hash = '';
      }
      history.pushState(null, '', url.pathname + url.search + url.hash);

      const saved = loadMixerState(config.id);

      const stemStates: Record<string, { volume: number; pan: number; muted: boolean; soloed: boolean; stereo: boolean }> = {};
      for (const stem of config.stems) {
        const s = saved?.stems[stem.id];
        stemStates[stem.id] = {
          volume: s?.volume ?? stem.defaultVolume,
          pan: s?.pan ?? stem.defaultPan,
          muted: s?.muted ?? false,
          soloed: s?.soloed ?? false,
          stereo: s?.stereo ?? (stem.stereo ?? false),
        };
      }
      // Preserve whether the mute/solo groups were active at save time.
      // Older saved entries (before this field existed) fall back to
      // "active when any stem is muted/soloed" so saved mute/solo audibly
      // kicks in on reload, matching prior behavior.
      const savedMuteActive = saved?.globalMuteActive ?? Object.values(stemStates).some((s) => s.muted);
      const savedSoloActive = saved?.globalSoloActive ?? Object.values(stemStates).some((s) => s.soloed);
      initStems(stemStates, { muteActive: savedMuteActive, soloActive: savedSoloActive });

      const groupStates: Record<string, { volume: number; muted: boolean; soloed: boolean; expanded: boolean }> = {};
      for (const group of config.groups ?? []) {
        const g = saved?.groups[group.id];
        groupStates[group.id] = {
          volume: g?.volume ?? group.defaultVolume ?? 1,
          muted: g?.muted ?? false,
          soloed: g?.soloed ?? false,
          expanded: false,
        };
      }
      initGroups(groupStates);

      // Apply saved mixer state to audio engine (which initialized with config defaults)
      if (saved) {
        setMasterVolume(saved.masterVolume);
        engine.setMasterVolume(saved.masterVolume);
        for (const stem of config.stems) {
          const ss = stemStates[stem.id];
          engine.setStemVolume(stem.id, ss.volume);
          engine.setStemPan(stem.id, ss.pan);
          // Engine mute/solo only fires when the respective group is active;
          // otherwise the stem is "armed but not suppressing audio".
          engine.setStemMuted(stem.id, ss.muted && savedMuteActive);
          engine.setStemSoloed(stem.id, ss.soloed && savedSoloActive);
          engine.setStemStereo(stem.id, ss.stereo);
        }
        for (const group of config.groups ?? []) {
          const gs = groupStates[group.id];
          engine.setGroupVolume(group.id, gs.volume);
          engine.setGroupMuted(group.id, gs.muted);
          engine.setGroupSoloed(group.id, gs.soloed);
        }
      }
    } catch (err) {
      console.error(`Loading ${entry.id} failed`, err);
      const message = `Couldn’t load “${entry.title}”. Check your connection and try again.`;
      setError(message, entry);
      // With another song still on screen, the empty state isn't showing.
      if (useSongStore.getState().selectedSong) toast(message, 'error');
    } finally {
      setLoading(false);
    }
  }, [engine, setLoading, setError, setLoadProgress, setSelectedSong, setMasterVolume, initStems, initGroups]);

  return { filteredSongs, handleSelect };
}

/** Headless component — runs manifest fetch, setlist index fetch, auto-select, and popstate effects. Renders nothing. */
export function SongList() {
  const { filteredSongs, handleSelect } = useSongLoader();
  const engine = useAudioEngine();
  const setManifest = useSongStore((s) => s.setManifest);
  const setError = useSongStore((s) => s.setError);
  const currentBand = useBandStore((s) => s.currentBand);
  const setSetlistIndex = useSetlistStore((s) => s.setIndex);

  useEffect(() => {
    if (!currentBand) return;
    const discographyKey = `${currentBand.id}/songs/discography.json`;
    prefetchedOr(discographyKey, () => fetch(dataUrl(discographyKey)))
      .then(async (r) => {
        if (!r.ok) throw new Error(`discography.json: ${r.status}`);
        const parsed = songManifestSchema.parse(await r.json());
        setManifest(parsed);
        // Locked songs this device kept offline go (docs: locked-songs-plan).
        noteSongsVerified(r, currentBand.id, parsed.songs);
      })
      .catch((err) => {
        console.error('Loading the song list failed', err);
        setError('Couldn’t load this band’s songs. Check your connection and try again.');
      });
  }, [currentBand, setManifest, setError]);

  const setActiveSetlist = useSetlistStore((s) => s.setActiveSetlist);

  // Load setlist index from R2
  useEffect(() => {
    if (!currentBand) return;
    const r2Base = import.meta.env.VITE_R2_PUBLIC_URL;
    if (!r2Base) return;
    const indexKey = `${currentBand.id}/setlists/index.json`;
    prefetchedOr(indexKey, () => fetch(dataUrl(indexKey)))
      .then((r) => {
        if (!r.ok) throw new Error('No setlists');
        return r.json();
      })
      .then((data) => setSetlistIndex(data.setlists ?? []))
      .catch(() => setSetlistIndex([]));
  }, [currentBand, setSetlistIndex]);

  // Open the collection in ?tag=, if any. It filters the song list as soon
  // as the songs arrive; a setlist in the URL wins over it.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const tag = params.get('tag');
    if (tag && !params.get('setlist')) useSetlistStore.getState().setActiveTag(tag);
  }, []);

  // Preload setlist from URL ?setlist= parameter. Waits for the
  // setlist index to load so a slug param can be resolved to its
  // opaque id before we try to fetch the JSON — otherwise the
  // raw slug ends up as the filename and 404s.
  const hasPreloadedSetlist = useRef(false);
  const setlistPending = useRef(false);
  const setlistIndexFromStore = useSetlistStore((s) => s.index);
  useEffect(() => {
    if (hasPreloadedSetlist.current || !currentBand) return;
    const params = new URLSearchParams(window.location.search);
    const setlistParam = params.get('setlist');
    if (!setlistParam) return;
    const r2Base = import.meta.env.VITE_R2_PUBLIC_URL;
    if (!r2Base) return;
    // Hold off until the sibling effect has populated (or failed and
    // set to []) the index, so slug → id resolution actually works.
    if (setlistIndexFromStore === null) return;

    hasPreloadedSetlist.current = true;
    setlistPending.current = true;

    const idx = setlistIndexFromStore;
    const bySlug = idx.find((s) => s.slug && s.slug === setlistParam);
    const byId = idx.find((s) => s.id === setlistParam);
    const byLegacyId = idx.find((s) => s.id === `setlist-${setlistParam}`);
    const candidateIds: string[] = [];
    if (bySlug) candidateIds.push(bySlug.id);
    else if (byId) candidateIds.push(byId.id);
    else if (byLegacyId) candidateIds.push(byLegacyId.id);
    else {
      // The index loaded but doesn't contain a matching entry —
      // probe the raw param and the legacy-prefixed form for
      // deep-linked URLs from before the index existed.
      candidateIds.push(setlistParam);
      if (!setlistParam.startsWith('setlist-')) {
        candidateIds.push(`setlist-${setlistParam}`);
      }
    }

    const tryLoad = async () => {
      for (const id of candidateIds) {
        try {
          const r = await fetch(dataUrl(`${currentBand.id}/setlists/${id}.json`));
          if (!r.ok) continue;
          const data = await r.json();
          const config = setlistConfigSchema.parse(data);
          setActiveSetlist(config);
          return;
        } catch {
          // try next candidate
        }
      }
    };
    tryLoad().finally(() => { setlistPending.current = false; });
  }, [currentBand, setActiveSetlist, setlistIndexFromStore]);

  const hasAutoLoaded = useRef(false);
  const setActiveIndex = useSetlistStore((s) => s.setActiveIndex);
  useEffect(() => {
    // Wait for setlist preload to complete before auto-selecting a song
    if (hasAutoLoaded.current || setlistPending.current || filteredSongs.length === 0) return;
    const hash = window.location.hash.replace('#', '');
    // ?song=<slug>, or `#<slug>` from links made before songs moved into the query.
    const songKey = new URLSearchParams(window.location.search).get('song') ?? hash;
    if (!hash && !songKey) return;
    const activeSetlist = useSetlistStore.getState().activeSetlist;
    if (activeSetlist) {
      // Hash is a 1-based song index when setlist is active
      const idx = parseInt(hash) - 1;
      if (!isNaN(idx) && idx >= 0 && idx < filteredSongs.length) {
        hasAutoLoaded.current = true;
        setActiveIndex(idx);
        handleSelect(filteredSongs[idx]);
      }
    } else {
      // Look up by slug first (new songs), fall back to id
      // (legacy songs whose id is already a slug). A song outside the open
      // collection still opens: the link named it.
      const all = useSongStore.getState().manifest?.songs ?? [];
      const find = (list: SongManifestEntry[]) =>
        list.find((s) => s.slug && s.slug === songKey) ?? list.find((s) => s.id === songKey);
      const entry = find(filteredSongs) ?? find(all);
      if (entry) {
        hasAutoLoaded.current = true;
        handleSelect(entry);
      }
    }
  }, [filteredSongs, handleSelect, setActiveIndex]);

  useEffect(() => {
    const onPopState = () => {
      const hash = window.location.hash.replace('#', '');
      const songKey = new URLSearchParams(window.location.search).get('song') ?? hash;
      const activeSetlist = useSetlistStore.getState().activeSetlist;
      if (!hash && !songKey) {
        // Back to the setlist itself: show its song list again.
        if (activeSetlist && useSongStore.getState().selectedSong) {
          engine.stop();
          useSongStore.getState().setSelectedSong(null);
        }
        return;
      }
      if (activeSetlist) {
        const idx = parseInt(hash) - 1;
        if (!isNaN(idx) && idx >= 0 && idx < filteredSongs.length) {
          setActiveIndex(idx);
          handleSelect(filteredSongs[idx]);
        }
      } else {
        const sel = useSongStore.getState().selectedSong;
        if (sel && (songKey === sel.slug || songKey === sel.id)) return;
        const entry =
          filteredSongs.find((s) => s.slug && s.slug === songKey) ??
          filteredSongs.find((s) => s.id === songKey);
        if (entry) handleSelect(entry);
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [filteredSongs, handleSelect, engine]);

  return null;
}

export function SongSelectDropdown() {
  const { filteredSongs, handleSelect } = useSongLoader();
  const selectedSong = useSongStore((s) => s.selectedSong);
  const loading = useSongStore((s) => s.loading);
  const manifest = useSongStore((s) => s.manifest);
  const activeSetlist = useSetlistStore((s) => s.activeSetlist);
  const activeIndex = useSetlistStore((s) => s.activeIndex);
  const setActiveIndex = useSetlistStore((s) => s.setActiveIndex);

  const inSetlist = !!activeSetlist;

  // Build grouped options for setlist mode (must be before early return to preserve hook order)
  const setlistOptions = useMemo(() => {
    if (!inSetlist || !activeSetlist || !manifest) return null;
    const groups: { label: string | null; songs: { idx: number; song: SongManifestEntry }[] }[] = [];
    let current: (typeof groups)[number] = { label: null, songs: [] };
    groups.push(current);
    let songIdx = 0;
    for (const entry of activeSetlist.entries) {
      if (entry.type === 'heading') {
        current = { label: entry.label, songs: [] };
        groups.push(current);
      } else {
        const song = manifest.songs.find((s) => s.id === entry.songId);
        if (song) {
          current.songs.push({ idx: songIdx, song });
          songIdx++;
        }
      }
    }
    return groups;
  }, [inSetlist, activeSetlist, manifest]);

  if (!manifest) return null;

  return (
    <select
      data-help="Load a song"
      data-tour="pick"
      aria-label="Song"
      className="bg-gray-800 text-gray-200 rounded px-3 py-1.5 text-sm tab:text-base tab:min-h-11 border border-gray-600 focus:outline-none focus:border-blue-500 flex-1 min-w-0 text-center md:flex-initial md:text-left md:w-auto md:max-w-[26rem]"
      value={inSetlist ? (selectedSong ? String(activeIndex) : '-1') : (selectedSong?.id ?? '')}
      onChange={(e) => {
        if (inSetlist) {
          const idx = parseInt(e.target.value);
          const entry = filteredSongs[idx];
          setActiveIndex(idx);
          if (entry) handleSelect(entry);
        } else {
          const entry = filteredSongs.find((s) => s.id === e.target.value);
          if (entry) handleSelect(entry);
        }
      }}
      disabled={loading}
    >
      <option value={inSetlist ? '-1' : ''} disabled>
        {loading ? 'Loading…' : 'Select a song'}
      </option>
      {inSetlist && setlistOptions
        ? setlistOptions.map((group, gi) => {
            const options = group.songs.map(({ idx, song }) => (
              <option key={idx} value={String(idx)} disabled={song.locked}>
                {songLabel(song)}
              </option>
            ));
            return group.label
              ? <optgroup key={gi} label={group.label}>{options}</optgroup>
              : options;
          })
        : filteredSongs.map((song) => (
            <option key={song.id} value={song.id} disabled={song.locked}>
              {songLabel(song)}
            </option>
          ))
      }
    </select>
  );
}

/** A collection's value in the dropdown: `tag:<name>`, so it can't clash with a setlist id. */
const TAG_PREFIX = 'tag:';

/** The band's collections: each tag on its songs, with how many songs have it. */
function collectionsOf(songs: SongManifestEntry[]): { tag: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const s of songs) for (const t of new Set(s.tags ?? [])) counts.set(t, (counts.get(t) ?? 0) + 1);
  return [...counts].map(([tag, count]) => ({ tag, count })).sort((a, b) => a.tag.localeCompare(b.tag));
}

/** Setlist picker dropdown — rendered inside AudioEngineContext.Provider */
export function SetlistDropdown({ className = 'ml-auto' }: { className?: string } = {}) {
  const currentBand = useBandStore((s) => s.currentBand);
  const setlistIndex = useSetlistStore((s) => s.index);
  const activeSetlist = useSetlistStore((s) => s.activeSetlist);
  const setActiveSetlist = useSetlistStore((s) => s.setActiveSetlist);
  const activeTag = useSetlistStore((s) => s.activeTag);
  const setActiveTag = useSetlistStore((s) => s.setActiveTag);
  const manifest = useSongStore((s) => s.manifest);
  const engine = useAudioEngine();
  const collections = useMemo(() => collectionsOf(manifest?.songs ?? []), [manifest]);

  const handleSetlistChange = async (setlistId: string) => {
    if (!currentBand) return;
    if (setlistId.startsWith(TAG_PREFIX)) {
      // A collection: filter the song list; the song playing stays put.
      const tag = setlistId.slice(TAG_PREFIX.length);
      setActiveTag(tag);
      const url = new URL(window.location.href);
      url.searchParams.delete('setlist');
      url.searchParams.set('tag', tag);
      const sel = useSongStore.getState().selectedSong;
      if (sel) url.searchParams.set('song', sel.slug ?? sel.id);
      url.hash = '';
      history.replaceState(null, '', url.pathname + url.search + url.hash);
      return;
    }
    if (setlistId === '') {
      setActiveSetlist(null);
      setActiveTag(null);
      const url = new URL(window.location.href);
      url.searchParams.delete('setlist');
      url.searchParams.delete('tag');
      const sel = useSongStore.getState().selectedSong;
      if (sel) url.searchParams.set('song', sel.slug ?? sel.id);
      url.hash = '';
      history.replaceState(null, '', url.pathname + url.search + url.hash);
      return;
    }
    try {
      const res = await fetch(dataUrl(`${currentBand.id}/setlists/${setlistId}.json`));
      const data: SetlistConfig = setlistConfigSchema.parse(await res.json());
      setActiveSetlist(data);
      // The setlist opens on its song list (SetlistHome), not its first song.
      engine.stop();
      useSongStore.getState().setSelectedSong(null);
      const url = new URL(window.location.href);
      // Prefer the setlist's slug in the URL. For legacy setlists
      // (no slug), strip the "setlist-" prefix to keep the param
      // compact \u2014 matches the pre-refactor URL shape.
      url.searchParams.set(
        'setlist',
        data.slug ?? setlistId.replace(/^setlist-/, ''),
      );
      url.searchParams.delete('song');
      url.searchParams.delete('tag');
      url.hash = '';
      history.replaceState(null, '', url.pathname + url.search + url.hash);
    } catch {
      // silently fail
    }
  };

  const setlists = setlistIndex ?? [];
  if (setlists.length === 0 && collections.length === 0) return null;

  return (
    <select
      className={`bg-gray-800 text-gray-200 rounded px-3 py-1.5 text-sm tab:text-base tab:min-h-11 border border-gray-600 focus:outline-none focus:border-blue-500 ${className}`}
      value={activeSetlist?.id ?? (activeTag ? TAG_PREFIX + activeTag : '')}
      onChange={(e) => handleSetlistChange(e.target.value)}
      aria-label="Setlist or collection"
      data-help="Load a setlist or filter by collection"
    >
      <option value="">All Songs</option>
      {setlists.length > 0 && (
        <optgroup label="Setlists">
          {setlists.map((s) => (
            <option key={s.id} value={s.id}>{s.name}</option>
          ))}
        </optgroup>
      )}
      {collections.length > 0 && (
        <optgroup label="Collections">
          {collections.map(({ tag, count }) => (
            <option key={tag} value={TAG_PREFIX + tag}>{collectionLabel(tag)} · {count} {count === 1 ? 'song' : 'songs'}</option>
          ))}
        </optgroup>
      )}
    </select>
  );
}

/** Song dropdown with prev/next when a setlist is active, plain dropdown otherwise */
export function SetlistNav() {
  const activeSetlist = useSetlistStore((s) => s.activeSetlist);
  const activeIndex = useSetlistStore((s) => s.activeIndex);
  const setActiveIndex = useSetlistStore((s) => s.setActiveIndex);
  const loading = useSongStore((s) => s.loading);
  const { filteredSongs, handleSelect } = useSongLoader();
  const hasSong = useSongStore((s) => !!s.selectedSong);

  // On the setlist's song list (no song open), next is its first song.
  // Locked songs are skipped both ways.
  const playable = (i: number) => i >= 0 && i < filteredSongs.length && !filteredSongs[i].locked;
  let nextIndex = hasSong ? activeIndex + 1 : 0;
  while (nextIndex < filteredSongs.length && !playable(nextIndex)) nextIndex++;
  let prevIndex = activeIndex - 1;
  while (prevIndex >= 0 && !playable(prevIndex)) prevIndex--;
  const prevSong = activeSetlist && hasSong && prevIndex >= 0 ? filteredSongs[prevIndex] : null;
  const nextSong = activeSetlist && nextIndex < filteredSongs.length ? filteredSongs[nextIndex] : null;

  const navigate = (idx: number) => {
    setActiveIndex(idx);
    const entry = filteredSongs[idx];
    if (entry) handleSelect(entry);
  };

  return (
    <div className="flex items-center gap-1 md:gap-3 flex-1 min-w-0 md:flex-initial">
      <div className="shrink-0 text-left py-2 px-2 md:px-0">
        {activeSetlist && (
          <button
            disabled={!prevSong || loading}
            onClick={() => navigate(prevIndex)}
            data-help="Previous song"
            aria-label={prevSong ? `Previous song: ${prevSong.title}` : undefined}
            title={prevSong?.title}
            className="text-sm md:text-xs text-gray-500 hover:text-gray-300 disabled:text-gray-700 disabled:cursor-default"
          >
            {prevSong ? (
              <>
                <span>{'\u2190'}</span>
                {/* Titles only where the header has room for them. */}
                <span className="hidden xl:inline-block max-w-[10rem] truncate align-bottom">&nbsp;{prevSong.title}</span>
              </>
            ) : ''}
          </button>
        )}
      </div>
      <SongSelectDropdown />
      <div className="shrink-0 text-right py-2 px-2 md:px-0">
        {activeSetlist && (
          <button
            disabled={!nextSong || loading}
            onClick={() => navigate(nextIndex)}
            data-help="Next song"
            aria-label={nextSong ? `Next song: ${nextSong.title}` : undefined}
            title={nextSong?.title}
            className="text-sm md:text-xs text-gray-500 hover:text-gray-300 disabled:text-gray-700 disabled:cursor-default"
          >
            {nextSong ? (
              <>
                <span className="hidden xl:inline-block max-w-[10rem] truncate align-bottom">{nextSong.title}&nbsp;</span>
                <span>{'\u2192'}</span>
              </>
            ) : ''}
          </button>
        )}
      </div>
    </div>
  );
}

/** A song's name in the song menu; a locked one says so (options hold text only, so no icon). */
function songLabel(song: SongManifestEntry): string {
  const name = song.artist ? `${song.title} by ${song.artist}` : song.title;
  return song.locked ? `${name} (Locked)` : name;
}
