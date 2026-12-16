import { useState } from 'react';
import { useChordsStore } from '../store/chordsStore';
import { useLyricsStore } from '../store/lyricsStore';
import { useSongStore } from '../store/songStore';

/**
 * What a phone shows in place of its song list: the open song's chords, its
 * lyrics, both, or neither. Going from one song to the next holds the place
 * (`waiting`) until the new one's are here, so the list doesn't flash by.
 */
export function usePhoneReading(): { lyrics: boolean; reading: boolean; waiting: boolean } {
  const song = useSongStore((s) => !!s.selectedSong);
  const loading = useSongStore((s) => s.loading);
  const chords = useChordsStore((s) => s.mobileVisible && s.chords.length > 0) && song;
  const lyrics = useLyricsStore((s) => s.mobileVisible && s.lines.length > 0) && song;
  const now = chords || lyrics;
  const [before, setBefore] = useState(now);
  if (!loading && before !== now) setBefore(now);
  return { lyrics, reading: loading ? before : now, waiting: loading && before };
}
