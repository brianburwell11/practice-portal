import { useState } from 'react';
import { useSongStore } from '../store/songStore';

/**
 * Whether a song is on its way in (the first or the next), and whether one
 * has arrived since this mounted: it animates in only when it replaces the
 * placeholder here, not when the player mounts with a song already loaded.
 */
export function useSongArrival(): { songLoading: boolean; arrived: boolean } {
  const songLoading = useSongStore((s) => s.loading || (!s.selectedSong && !s.manifest));
  const [arrived, setArrived] = useState(false);
  const [wasLoading, setWasLoading] = useState(songLoading);
  if (wasLoading !== songLoading) {
    setWasLoading(songLoading);
    if (!songLoading) setArrived(true);
  }
  return { songLoading, arrived };
}
