import { useEffect, useMemo } from 'react';
import { useBandStore } from '../store/bandStore';
import { useChordsStore } from '../store/chordsStore';
import { useLyricsStore } from '../store/lyricsStore';
import { useSessionStore } from '../store/sessionStore';
import { useSetlistStore } from '../store/setlistStore';
import { useSongStore } from '../store/songStore';
import type { SongManifestEntry } from '../audio/types';
import { readSetupState, useSetupStore, writeSetupState, type SetupState } from './setupStore';

export type SetupStepId = 'song' | 'tapmap' | 'charts' | 'setlist' | 'invite';

export interface SetupProgress {
  hasSong: boolean;
  hasTapMap: boolean;
  hasChords: boolean;
  hasLyrics: boolean;
  hasSetlist: boolean;
  /** Null until the roster has been asked for. */
  invited: boolean | null;
  done: Record<SetupStepId, boolean>;
  doneCount: number;
  /** The first step not done, in order; null when all are. */
  next: SetupStepId | null;
}

export const SETUP_ORDER: SetupStepId[] = ['song', 'tapmap', 'charts', 'setlist', 'invite'];

/**
 * Where the band is with its setup, from its own data: the song list's
 * has-flags, plus the open song's live stores so a save ticks its step at
 * once, before the song list is fetched again.
 */
export function useSetupProgress(): SetupProgress {
  const songs = useSongStore((s) => s.manifest?.songs);
  const selected = useSongStore((s) => s.selectedSong);
  const lyricsLive = useLyricsStore((s) => (s.loaded ? s.lines.length > 0 : null));
  const chordsLive = useChordsStore((s) => (s.loaded ? s.chords.length > 0 : null));
  const setlistCount = useSetlistStore((s) => s.index?.length ?? 0);
  const invited = useSetupStore((s) => s.invited);

  return useMemo(() => {
    const list = songs ?? [];
    // The open song by its live state; the rest by what the server said.
    const has = (flag: 'hasTapMap' | 'hasLyrics' | 'hasChords', live: boolean | null) =>
      list.some((song: SongManifestEntry) =>
        selected && song.id === selected.id && live !== null ? live : !!song[flag],
      );
    const hasSong = list.length > 0;
    const hasTapMap = has('hasTapMap', selected ? (selected.tapMap?.length ?? 0) > 0 : null);
    const hasChords = has('hasChords', chordsLive);
    const hasLyrics = has('hasLyrics', lyricsLive);
    const hasSetlist = setlistCount > 0;
    const done: Record<SetupStepId, boolean> = {
      song: hasSong,
      tapmap: hasTapMap,
      charts: hasChords && hasLyrics,
      setlist: hasSetlist,
      invite: !!invited,
    };
    const doneCount = SETUP_ORDER.filter((id) => done[id]).length;
    const next = SETUP_ORDER.find((id) => !done[id]) ?? null;
    return { hasSong, hasTapMap, hasChords, hasLyrics, hasSetlist, invited, done, doneCount, next };
  }, [songs, selected, lyricsLive, chordsLive, setlistCount, invited]);
}

/**
 * Whether this person sees the setup checklist on this band: its owner, with
 * setup started on this device (or the band still empty, as on a second
 * device), and not put away or finished.
 */
export function useSetupVisible(): { visible: boolean; state: SetupState } {
  const bandId = useBandStore((s) => s.currentBand?.id);
  const userId = useSessionStore((s) => s.user?.id);
  const isOwner = useSessionStore((s) => s.roleIn(bandId) === 'owner');
  const songCount = useSongStore((s) => s.manifest?.songs.length);
  const rev = useSetupStore((s) => s.rev);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `rev` re-reads storage
  const state = useMemo(() => (userId && bandId ? readSetupState(userId, bandId) : null), [userId, bandId, rev]);
  if (!isOwner || !userId || !bandId || songCount === undefined) return { visible: false, state };
  if (state === 'dismissed' || state === 'done') return { visible: false, state };
  return { visible: state === 'active' || songCount === 0, state };
}

/**
 * Brings the checklist back (the Help bar's "Set up your band"): for the
 * band's owner until they've finished it. Null when there's nothing to offer.
 */
export function useResumeSetup(): (() => void) | null {
  const bandId = useBandStore((s) => s.currentBand?.id);
  const userId = useSessionStore((s) => s.user?.id);
  const isOwner = useSessionStore((s) => s.roleIn(bandId) === 'owner');
  const { state } = useSetupVisible();
  if (!isOwner || !userId || !bandId || state === 'done') return null;
  return () => {
    writeSetupState(userId, bandId, 'active');
    useSetupStore.getState().openChecklist();
  };
}

/**
 * Asks once per band whether anyone has been invited (the band has a member
 * besides the owner, or an invite out). `refreshKey` asks again, as after
 * Members & Sharing closes.
 */
export function useInvitedCheck(enabled: boolean, refreshKey: unknown): void {
  const bandId = useBandStore((s) => s.currentBand?.id);
  const setInvited = useSetupStore((s) => s.setInvited);

  useEffect(() => {
    if (!enabled || !bandId) return;
    let cancelled = false;
    fetch(`/api/bands/${encodeURIComponent(bandId)}/members`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { you?: { userId: string }; members?: { userId: string }[]; invites?: unknown[] } | null) => {
        if (cancelled || !data) return;
        const others = (data.members ?? []).some((m) => m.userId !== data.you?.userId);
        setInvited(others || (data.invites?.length ?? 0) > 0);
      })
      .catch(() => {
        // Offline or refused: the step just stays unticked for now.
      });
    return () => {
      cancelled = true;
    };
  }, [enabled, bandId, refreshKey, setInvited]);

  // Another band's answer isn't this one's.
  useEffect(() => () => setInvited(null), [bandId, setInvited]);
}

/**
 * Keeps the song list's has-flags in step with the open song, so a beat map,
 * chords or lyrics saved here still count after moving on to another song
 * (the server's copy catches up on the next load).
 */
export function useSyncManifestFlags(enabled: boolean): void {
  const selected = useSongStore((s) => s.selectedSong);
  const lyricsLive = useLyricsStore((s) => (s.loaded ? s.lines.length > 0 : null));
  const chordsLive = useChordsStore((s) => (s.loaded ? s.chords.length > 0 : null));

  useEffect(() => {
    if (!enabled || !selected) return;
    const { manifest, setManifest } = useSongStore.getState();
    const entry = manifest?.songs.find((s) => s.id === selected.id);
    if (!manifest || !entry) return;
    const live: Partial<Record<'hasTapMap' | 'hasLyrics' | 'hasChords', boolean>> = {
      hasTapMap: (selected.tapMap?.length ?? 0) > 0,
    };
    if (lyricsLive !== null) live.hasLyrics = lyricsLive;
    if (chordsLive !== null) live.hasChords = chordsLive;
    const changed = (Object.keys(live) as (keyof typeof live)[]).some((k) => !!entry[k] !== live[k]);
    if (!changed) return;
    setManifest({ ...manifest, songs: manifest.songs.map((s) => (s.id === entry.id ? { ...s, ...live } : s)) });
  }, [enabled, selected, lyricsLive, chordsLive]);
}
