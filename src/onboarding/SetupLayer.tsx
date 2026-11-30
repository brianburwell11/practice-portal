import { useEffect } from 'react';
import { useSongLoader } from '../components/song-select/SongList';
import { useSongStore } from '../store/songStore';
import { useSetupStore } from './setupStore';
import { useInvitedCheck, useSetupVisible, useSyncManifestFlags } from './useSetupProgress';

/**
 * The setup checklist's background work on the band page (renders nothing):
 * asks whether anyone's been invited, keeps the song list's has-flags current,
 * and opens the editor a step asked for once there's a song to open it on.
 */
export function SetupLayer({ onTapMap, onChords, onLyrics, membersOpen }: {
  onTapMap: () => void;
  onChords: () => void;
  onLyrics: () => void;
  /** Members & Sharing is open; whether anyone's invited is asked again as it closes. */
  membersOpen: boolean;
}) {
  const { visible } = useSetupVisible();
  const pending = useSetupStore((s) => s.pending);
  const clearPending = useSetupStore((s) => s.clearPending);
  const selectedId = useSongStore((s) => s.selectedSong?.id);
  const loading = useSongStore((s) => s.loading);
  const error = useSongStore((s) => s.error);
  const { handleSelect } = useSongLoader();

  useInvitedCheck(visible && !membersOpen, membersOpen);
  useSyncManifestFlags(visible);

  useEffect(() => {
    if (!pending || loading) return;
    // The song didn't open: drop the request rather than spring it later.
    if (error) {
      clearPending();
      return;
    }
    if (!selectedId) {
      const first = useSongStore.getState().manifest?.songs[0];
      if (first) void handleSelect(first);
      else clearPending();
      return;
    }
    clearPending();
    ({ tapmap: onTapMap, chords: onChords, lyrics: onLyrics })[pending]();
  }, [pending, loading, error, selectedId, handleSelect, clearPending, onTapMap, onChords, onLyrics]);

  return null;
}
