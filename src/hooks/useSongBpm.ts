import { useMemo } from 'react';
import { beatTimes, songBpmAt } from '../audio/tapTempo';
import { useSongStore } from '../store/songStore';
import { useTransportStore } from '../store/transportStore';

type Loop = { start: number; end: number } | null;

export function loopOf(loopA: number | null, loopB: number | null): Loop {
  return loopA !== null && loopB !== null ? { start: Math.min(loopA, loopB), end: Math.max(loopA, loopB) } : null;
}

/** The song's own tempo where it's playing, read now: for the moment of a tap. */
export function songBpmNow(): number | null {
  const song = useSongStore.getState().selectedSong;
  if (!song) return null;
  const { position, loopA, loopB } = useTransportStore.getState();
  return songBpmAt(song, position, loopOf(loopA, loopB));
}

/**
 * The song's own tempo where it's playing, at full speed, kept up to date as
 * the playhead moves and the loop changes. To a tenth of a BPM, so it only
 * redraws when the tempo does.
 */
export function useSongBpm(): number | null {
  const song = useSongStore((s) => s.selectedSong);
  const times = useMemo(() => beatTimes(song?.tapMap), [song]);
  return useTransportStore((s) => {
    if (!song) return null;
    const bpm = songBpmAt(song, s.position, loopOf(s.loopA, s.loopB), times);
    return bpm === null ? null : Math.round(bpm * 10) / 10;
  });
}

/** The tempo the song plays at now, speed included, to the nearest BPM. */
export function usePlayingBpm(): number | null {
  const songBpm = useSongBpm();
  const ratio = useTransportStore((s) => s.tempoRatio);
  return songBpm === null ? null : Math.round(songBpm * ratio);
}
