import { useSongStore } from '../store/songStore';
import { loadCaption } from '../audio/loadProgress';

/** What the song load is doing, in words ("Downloading stems, 3 of 8"), or null with none under way. */
export function useLoadCaption(): string | null {
  return useSongStore((s) => (s.loading && s.load ? loadCaption(s.load) : null));
}
