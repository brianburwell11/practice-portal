import { useState } from 'react';
import { useSongStore } from '../store/songStore';

/**
 * Whether the first song is on its way in, whether another is replacing the
 * one on screen (`switching`: the old one stays shown, inert, until it's
 * ready), and whether one has arrived since this mounted: it animates in
 * only when it replaces what was here, not when the player mounts with a
 * song already loaded.
 */
export function useSongArrival(): { songLoading: boolean; switching: boolean; arrived: boolean } {
  const songLoading = useSongStore((s) => !s.selectedSong && (s.loading || !s.manifest));
  const switching = useSongStore((s) => s.loading && !!s.selectedSong);
  const busy = songLoading || switching;
  const [arrived, setArrived] = useState(false);
  const [wasBusy, setWasBusy] = useState(busy);
  if (wasBusy !== busy) {
    setWasBusy(busy);
    if (!busy) setArrived(true);
  }
  return { songLoading, switching, arrived };
}
