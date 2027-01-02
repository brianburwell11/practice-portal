import { useCallback } from 'react';
import { YouTubeMiniPlayer } from './YouTubeMiniPlayer';
import { useSongStore } from '../../store/songStore';
import { usePanelMinimizeStore } from '../../store/panelMinimizeStore';
import type { Video } from '../../audio/types';
import { saveDoc } from '../../utils/docRevs';

const PLAYER_W = 320;
const PLAYER_H = 204;
const BOTTOM_PADDING = 16;
const TOOLBAR_HEIGHT = 40;

interface Props {
  /** A song has one video. Older songs saved more; only the first plays. */
  videos: Video[];
  admin?: boolean;
  bandId?: string;
}

/** The song's video, in a floating player that keeps time with the song. */
export function SongVideo({ videos, admin = false, bandId }: Props) {
  const video = videos[0];
  const minimized = usePanelMinimizeStore((s) => !!video && s.items.some((x) => x.kind === 'video' && x.id === video.id));
  const ribbonVisible = usePanelMinimizeStore((s) => s.items.length > 0);
  const minimizeVideo = usePanelMinimizeStore((s) => s.minimizeVideo);

  const saveOffset = useCallback(
    async (videoStableId: string, offset: number) => {
      const current = useSongStore.getState().selectedSong;
      if (!current || !bandId) throw new Error('No song loaded');
      const updatedVideos = (current.videos ?? []).map((v) =>
        v.id === videoStableId ? { ...v, offsetSeconds: offset } : v,
      );
      const updated = { ...current, videos: updatedVideos };
      await saveDoc(`${bandId}/songs/${current.id}/config.json`, `/api/bands/${bandId}/songs/${current.id}/config`, updated);
      useSongStore.getState().setSelectedSong(updated);
    },
    [bandId],
  );

  if (!video) return null;

  // Bottom center, above the minimized ribbon when it's showing.
  const toolbarReserve = ribbonVisible ? TOOLBAR_HEIGHT : 0;
  const defaultX = Math.max(0, (window.innerWidth - PLAYER_W) / 2);
  const defaultY = Math.max(0, window.innerHeight - PLAYER_H - BOTTOM_PADDING - toolbarReserve);

  return (
    <YouTubeMiniPlayer
      key={video.id}
      videoId={video.videoId}
      title={video.title}
      offsetSeconds={video.offsetSeconds}
      defaultX={defaultX}
      defaultY={defaultY}
      admin={admin}
      minimized={minimized}
      onMinimize={() => minimizeVideo(video.id)}
      onSaveOffset={admin && bandId ? (off) => saveOffset(video.id, off) : undefined}
    />
  );
}
