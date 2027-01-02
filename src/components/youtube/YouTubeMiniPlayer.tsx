import { useEffect, useRef, useState } from 'react';
import { YouTubeIframe, type YouTubeIframeHandle } from './YouTubeIframe';
import { useYouTubeSync } from '../../youtube/useYouTubeSync';
import { useTransportStore } from '../../store/transportStore';
import { useAudioEngine } from '../../hooks/useAudioEngine';
import { FRAME_SEC } from '../../audio/seekSteps';

interface PlayerError {
  message: string;
  /** Show the "Are you using a VPN?" line under the message. */
  vpnHint?: boolean;
}

interface Props {
  videoId: string;
  title?: string;
  offsetSeconds: number;
  defaultX: number;
  defaultY: number;
  zIndex?: number;
  admin?: boolean;
  minimized: boolean;
  onBringToFront?: () => void;
  onMinimize: () => void;
  onSaveOffset?: (offset: number) => Promise<void>;
}

const YT_PLAYING = 1;
/** How long the calibration player plays before pausing, so a frame is showing. */
const SETTLE_MS = 250;
const DEFAULT_WIDTH = 320;
const MIN_WIDTH = 200;
const HEADER = 24;
/** Keeps a little of the page showing around the largest player. */
const EDGE = 8;
const WIDTH_KEY = 'video-player-width';

const heightFor = (w: number) => Math.round((w * 9) / 16);

/** The widest the player can be in this window, video and header both on screen. */
function maxWidth(): number {
  const byWidth = window.innerWidth - EDGE * 2;
  const byHeight = ((window.innerHeight - EDGE * 2 - HEADER) * 16) / 9;
  return Math.max(MIN_WIDTH, Math.floor(Math.min(byWidth, byHeight)));
}

const clampWidth = (w: number) => Math.min(maxWidth(), Math.max(MIN_WIDTH, Math.round(w)));

function savedWidth(): number {
  try {
    const w = Number(localStorage.getItem(WIDTH_KEY));
    return Number.isFinite(w) && w > 0 ? clampWidth(w) : DEFAULT_WIDTH;
  } catch {
    return DEFAULT_WIDTH;
  }
}

/** Keeps the whole player inside the window. */
function clampPos(x: number, y: number, w: number) {
  return {
    x: Math.min(Math.max(0, x), Math.max(0, window.innerWidth - w)),
    y: Math.min(Math.max(0, y), Math.max(0, window.innerHeight - heightFor(w) - HEADER)),
  };
}

/** The four corners, by which way each one grows the player: -1 left or up, 1 right or down. */
const CORNERS = [
  { sx: -1, sy: -1, cursor: 'nwse-resize', label: 'top left' },
  { sx: 1, sy: -1, cursor: 'nesw-resize', label: 'top right' },
  { sx: -1, sy: 1, cursor: 'nesw-resize', label: 'bottom left' },
  { sx: 1, sy: 1, cursor: 'nwse-resize', label: 'bottom right' },
] as const;
const GRIP = 12;

export function YouTubeMiniPlayer({
  videoId,
  title,
  offsetSeconds,
  defaultX,
  defaultY,
  zIndex = 100,
  admin = false,
  minimized,
  onBringToFront,
  onMinimize,
  onSaveOffset,
}: Props) {
  const [width, setWidth] = useState(savedWidth);
  const height = heightFor(width);
  // The stack places a default-sized player; a bigger saved size grows up and left from there.
  const [pos, setPos] = useState(() => clampPos(defaultX - (width - DEFAULT_WIDTH) / 2, defaultY - (height - heightFor(DEFAULT_WIDTH)), width));
  const widthRef = useRef(width);
  widthRef.current = width;
  const [muted, setMuted] = useState(true);
  const [ready, setReady] = useState(false);
  const [calibrating, setCalibrating] = useState(false);
  const [savingSync, setSavingSync] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [playerError, setPlayerError] = useState<PlayerError | null>(null);
  const playerRef = useRef<YouTubeIframeHandle>(null);
  const dragRef = useRef<{ startX: number; startY: number; baseX: number; baseY: number } | null>(null);
  const resizeRef = useRef<{ sx: number; sy: number; startX: number; startY: number; baseX: number; baseY: number; baseW: number } | null>(null);
  // Whole seconds until the video starts (a negative offset): re-renders
  // once a second, not on every frame of playback.
  const waitSeconds = useTransportStore((s) => Math.ceil(-(s.position + offsetSeconds)));
  const engine = useAudioEngine();
  const inWaitWindow = !calibrating && offsetSeconds < 0 && waitSeconds > 0;

  // Toggling calibrate mode rebuilds the iframe (different playerVars),
  // so the existing player handle becomes stale until the new YT
  // instance fires onReady again. Also clear any prior player error
  // so a private/unavailable video gets a fresh chance after a retry.
  useEffect(() => {
    setReady(false);
    setPlayerError(null);
  }, [calibrating]);

  // Clamp the player into the viewport on window resize so a window
  // shrink doesn't strand it off-screen, shrinking it if it no longer fits.
  useEffect(() => {
    const onResize = () => {
      const w = clampWidth(widthRef.current);
      setWidth(w);
      setPos((current) => clampPos(current.x, current.y, w));
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const mapPlayerError = (code: number): PlayerError => {
    switch (code) {
      case 2:
        return { message: 'Invalid video' };
      case 5:
        return { message: 'Playback error' };
      case 100:
        return { message: 'Video not found' };
      // YouTube also answers with these when it distrusts the connection,
      // which a VPN often triggers, so they get the VPN hint too.
      case 101:
      case 150:
        return { message: 'Embedding disabled', vpnHint: true };
      case 152:
      case 153:
        return { message: 'YouTube refused to play this video', vpnHint: true };
      default:
        return { message: `Error ${code}` };
    }
  };

  useYouTubeSync(playerRef.current, ready, offsetSeconds, calibrating);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    onBringToFront?.();
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      baseX: pos.x,
      baseY: pos.y,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    setPos({ x: dragRef.current.baseX + dx, y: dragRef.current.baseY + dy });
  };

  // Resizing from a corner keeps the opposite corner where it is and the
  // video at 16:9. The pointer's larger move, across or down, sets the size.
  const handleResizeDown = (sx: number, sy: number) => (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    onBringToFront?.();
    resizeRef.current = { sx, sy, startX: e.clientX, startY: e.clientY, baseX: pos.x, baseY: pos.y, baseW: width };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleResizeMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = resizeRef.current;
    if (!r) return;
    const byX = r.sx * (e.clientX - r.startX);
    const byY = (r.sy * (e.clientY - r.startY) * 16) / 9;
    const w = clampWidth(r.baseW + (Math.abs(byX) >= Math.abs(byY) ? byX : byY));
    const x = r.sx < 0 ? r.baseX + r.baseW - w : r.baseX;
    const y = r.sy < 0 ? r.baseY + heightFor(r.baseW) - heightFor(w) : r.baseY;
    setWidth(w);
    setPos(clampPos(x, y, w));
  };

  const handleResizeUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!resizeRef.current) return;
    resizeRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    try {
      localStorage.setItem(WIDTH_KEY, String(widthRef.current));
    } catch {
      // Private mode: the size just isn't remembered.
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    dragRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const toggleMute = () => {
    setMuted((m) => {
      const next = !m;
      if (next) playerRef.current?.mute();
      else playerRef.current?.unMute();
      return next;
    });
  };

  // Calibrating a video that's already synced opens it where that sync puts
  // it for the song's current moment, paused, so the change starts from
  // there. A new video's offset is 0, and it opens at its start instead.
  // Paused before it has played, YouTube shows black, so it plays until a
  // frame is up, then pauses and steps back to the exact spot.
  const settleRef = useRef<number | null>(null);
  const handleReady = () => {
    setReady(true);
    const player = playerRef.current;
    if (!calibrating || offsetSeconds === 0 || !player) return;
    const target = Math.max(0, engine.clock.audibleTime + offsetSeconds);
    settleRef.current = target;
    player.seekTo(target, true);
    player.play();
  };
  const handleStateChange = (state: number) => {
    const target = settleRef.current;
    if (target === null || state !== YT_PLAYING) return;
    settleRef.current = null;
    window.setTimeout(() => {
      playerRef.current?.pause();
      playerRef.current?.seekTo(target, true);
    }, SETTLE_MS);
  };

  // While calibrating, , and . step the video a frame instead of the song:
  // the video is what's being lined up. Caught before the transport's own
  // keys, which would otherwise step the song.
  useEffect(() => {
    if (!calibrating || minimized) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== ',' && e.key !== '.') return;
      if (e.altKey || e.metaKey || e.ctrlKey) return;
      const el = e.target instanceof HTMLElement ? e.target : null;
      if (el && (el.isContentEditable || el.closest('input, textarea, select'))) return;
      const player = playerRef.current;
      if (!player || !ready) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      const dir = e.key === ',' ? -1 : 1;
      player.pause();
      player.seekTo(Math.max(0, player.getCurrentTime() + dir * FRAME_SEC), true);
    };
    window.addEventListener('keydown', onKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', onKeyDown, { capture: true });
  }, [calibrating, minimized, ready]);

  const handleSetSync = async () => {
    if (!playerRef.current || !onSaveOffset) return;
    const ytTime = playerRef.current.getCurrentTime();
    const songTime = engine.clock.audibleTime;
    const newOffset = ytTime - songTime;
    setSavingSync(true);
    setSyncError(null);
    try {
      await onSaveOffset(newOffset);
      setCalibrating(false);
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSavingSync(false);
    }
  };

  return (
    <div
      className="theme-default"
      style={{
        position: 'fixed',
        left: pos.x,
        top: pos.y,
        width,
        height: height + HEADER,
        zIndex,
        background: '#000',
        borderRadius: 6,
        boxShadow: '0 4px 12px rgba(0,0,0,0.5)',
        overflow: 'hidden',
        outline: calibrating ? '2px solid #f59e0b' : 'none',
        outlineOffset: -2,
        // Hide while minimized but keep the iframe alive so sync state
        // and buffering progress aren't lost on restore.
        display: minimized ? 'none' : 'block',
      }}
      onPointerDown={() => onBringToFront?.()}
    >
      <div
        style={{
          height: HEADER,
          background: calibrating ? '#78350f' : '#1f2937',
          color: '#d1d5db',
          fontSize: 11,
          // Clear of the corner resize grips.
          padding: `0 ${GRIP}px`,
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          cursor: 'grab',
          userSelect: 'none',
          touchAction: 'none',
        }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      >
        <span
          style={{
            flex: 1,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {calibrating ? 'Calibrating: line up the anchor' : title || videoId}
        </span>
        {admin && onSaveOffset && (
          calibrating ? (
            <>
              <button
                type="button"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => { e.stopPropagation(); handleSetSync(); }}
                disabled={savingSync || !ready}
                title="Capture current YT/song times as the new offset"
                style={{
                  background: '#16a34a',
                  border: 'none',
                  color: '#fff',
                  cursor: savingSync || !ready ? 'wait' : 'pointer',
                  fontSize: 10,
                  fontWeight: 600,
                  padding: '2px 6px',
                  borderRadius: 3,
                  opacity: savingSync || !ready ? 0.6 : 1,
                }}
              >
                {savingSync ? 'Saving…' : 'Set sync'}
              </button>
              <button
                type="button"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => { e.stopPropagation(); setCalibrating(false); }}
                title="Cancel calibration"
                style={{
                  background: 'transparent',
                  border: 'none',
                  color: '#fbbf24',
                  cursor: 'pointer',
                  fontSize: 10,
                  padding: '2px 4px',
                }}
              >
                Cancel
              </button>
            </>
          ) : (
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => { e.stopPropagation(); setCalibrating(true); }}
              title="Calibrate sync: scrub the video to match the song's anchor"
              style={{
                background: 'transparent',
                border: '1px solid #4b5563',
                color: '#9ca3af',
                cursor: 'pointer',
                fontSize: 10,
                padding: '1px 6px',
                borderRadius: 3,
              }}
            >
              Sync
            </button>
          )
        )}
        <button
          type="button"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            onMinimize();
          }}
          aria-label="Minimize"
          title="Minimize"
          style={{
            background: 'transparent',
            border: 'none',
            color: '#9ca3af',
            cursor: 'pointer',
            padding: 0,
            display: 'flex',
            alignItems: 'center',
          }}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <line x1="5" y1="19" x2="19" y2="19" />
          </svg>
        </button>
        <button
          type="button"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            toggleMute();
          }}
          aria-label={muted ? 'Unmute' : 'Mute'}
          title={muted ? 'Unmute' : 'Mute'}
          style={{
            background: 'transparent',
            border: 'none',
            color: '#9ca3af',
            cursor: 'pointer',
            padding: 0,
            display: 'flex',
            alignItems: 'center',
          }}
        >
          {muted ? (
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
              <line x1="23" y1="9" x2="17" y2="15" />
              <line x1="17" y1="9" x2="23" y2="15" />
            </svg>
          ) : (
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
              <path d="M19.07 4.93a10 10 0 0 1 0 14.14M15.54 8.46a5 5 0 0 1 0 7.07" />
            </svg>
          )}
        </button>
      </div>
      <YouTubeIframe
        ref={playerRef}
        videoId={videoId}
        width={width}
        height={height}
        muted={muted}
        interactive={calibrating}
        onReady={handleReady}
        onStateChange={handleStateChange}
        onError={(code) => setPlayerError(mapPlayerError(code))}
        onLoadError={() => setPlayerError({ message: 'YouTube unavailable', vpnHint: true })}
      />
      {playerError && (
        <div
          style={{
            position: 'absolute',
            top: HEADER,
            left: 0,
            width,
            height,
            background: '#111827',
            color: '#fca5a5',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: 12,
            gap: 4,
            pointerEvents: 'none',
            padding: '0 12px',
            textAlign: 'center',
          }}
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="12" r="10" />
            <line x1="12" y1="8" x2="12" y2="12" />
            <line x1="12" y1="16" x2="12.01" y2="16" />
          </svg>
          <span>{playerError.message}</span>
          {playerError.vpnHint && (
            <span style={{ color: '#d1d5db', fontSize: 11 }}>Are you using a VPN? Try turning it off.</span>
          )}
          <span style={{ color: '#6b7280', fontSize: 10, fontFamily: 'monospace' }}>{videoId}</span>
        </div>
      )}
      {inWaitWindow && (
        <>
          <img
            src={`https://img.youtube.com/vi/${videoId}/hqdefault.jpg`}
            alt=""
            style={{
              position: 'absolute',
              top: HEADER,
              left: 0,
              width,
              height,
              objectFit: 'cover',
              pointerEvents: 'none',
              filter: 'grayscale(1) brightness(0.45)',
            }}
          />
          <div
            style={{
              position: 'absolute',
              top: HEADER,
              left: 0,
              width,
              height,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#e5e7eb',
              fontSize: 13,
              fontWeight: 500,
              letterSpacing: 0.5,
              textShadow: '0 1px 3px rgba(0,0,0,0.9)',
              pointerEvents: 'none',
            }}
          >
            starts in {waitSeconds}s
          </div>
        </>
      )}
      {syncError && (
        <div
          style={{
            position: 'absolute',
            bottom: 4,
            left: 4,
            right: 4,
            background: 'rgba(127, 29, 29, 0.9)',
            color: '#fecaca',
            fontSize: 10,
            padding: '2px 6px',
            borderRadius: 3,
            pointerEvents: 'none',
          }}
        >
          {syncError}
        </div>
      )}
      {CORNERS.map(({ sx, sy, cursor, label }) => (
        <div
          key={label}
          aria-hidden
          title="Drag to resize"
          onPointerDown={handleResizeDown(sx, sy)}
          onPointerMove={handleResizeMove}
          onPointerUp={handleResizeUp}
          onPointerCancel={handleResizeUp}
          style={{
            position: 'absolute',
            [sx < 0 ? 'left' : 'right']: 0,
            [sy < 0 ? 'top' : 'bottom']: 0,
            width: GRIP,
            height: GRIP,
            cursor,
            touchAction: 'none',
            zIndex: 1,
          }}
        >
          {sx > 0 && sy > 0 && (
            <svg width={GRIP} height={GRIP} viewBox="0 0 14 14" style={{ display: 'block', pointerEvents: 'none' }}>
              <path d="M13 5 L5 13 M13 9 L9 13" stroke="rgba(255,255,255,0.55)" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
          )}
        </div>
      ))}
    </div>
  );
}
