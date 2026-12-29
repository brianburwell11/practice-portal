import { useCallback } from 'react';
import { useAudioEngine } from '../../hooks/useAudioEngine';
import { useLongPress } from '../../hooks/useLongPress';
import { useSongStore } from '../../store/songStore';
import { useTransportStore } from '../../store/transportStore';
import { formatTime } from '../../utils/formatTime';
import { LoopIcon, PauseIcon, PlayIcon } from '../phone/icons';

/** The phone dock's buttons: they share the row, 44px each when there's room.
 *  A tablet held upright has the room for 56px ones, with bigger icons. */
export const DOCK_BUTTON = 'flex h-11 min-w-0 max-w-11 flex-1 items-center justify-center rounded-full transition-colors disabled:opacity-40 tab:h-14 tab:w-14 tab:max-w-14 tab:flex-none tab:[&>svg]:h-7 tab:[&>svg]:w-7';

export type TransportButtonSize = 'sm' | 'md' | 'lg' | 'dock';

const BASE = 'flex items-center justify-center transition-colors disabled:opacity-40 disabled:cursor-not-allowed';

const SIZE: Record<TransportButtonSize, string> = {
  sm: `${BASE} rounded-lg w-9 h-9 text-base`,
  md: `${BASE} rounded-lg w-10 h-10 text-lg tab:w-14 tab:h-14 tab:text-2xl`,
  lg: `${BASE} rounded-lg w-12 h-12 text-lg`,
  /** The phone's docked player: round, with drawn icons. */
  dock: DOCK_BUTTON,
};

/** Stop: back to the start. */
export function StopButton({ size = 'md' }: { size?: TransportButtonSize }) {
  const engine = useAudioEngine();
  const disabled = !useSongStore((s) => s.selectedSong);
  return (
    <button
      className={`${SIZE[size]} bg-gray-700 hover:bg-gray-600`}
      disabled={disabled}
      onClick={() => engine.stop()}
      data-help="Back to the start"
      title="Stop"
      aria-label="Stop"
    >
      &#9632;
    </button>
  );
}

/** Play / pause. With `longPressStops` (touch layouts), a long press stops. */
export function PlayPauseButton({ size = 'md', longPressStops = false }: { size?: TransportButtonSize; longPressStops?: boolean }) {
  const engine = useAudioEngine();
  const playing = useTransportStore((s) => s.playing);
  const songId = useSongStore((s) => s.selectedSong?.id);
  const disabled = !songId;
  const toggle = useCallback(() => { if (playing) engine.pause(); else engine.play(); }, [engine, playing]);
  const stop = useCallback(() => engine.stop(), [engine]);
  const longPress = useLongPress(toggle, stop);
  const handlers = longPressStops ? longPress : { onClick: toggle };
  const hint = longPressStops ? ' (long-press to stop)' : '';
  return (
    <button
      // A new one for each song, so it pulses once when that song is ready to play.
      key={songId}
      className={`${size === 'dock'
        ? `${BASE} h-14 w-14 shrink-0 rounded-full bg-blue-500 text-on-accent active:brightness-90 tab:h-[72px] tab:w-[72px] tab:[&>svg]:h-8 tab:[&>svg]:w-8`
        : `${SIZE[size]} bg-blue-600 hover:bg-blue-500 text-accent-ink`} ${songId ? 'animate-ready-pulse' : ''}`}
      disabled={disabled}
      {...handlers}
      data-help={longPressStops ? 'Play, hold to stop' : 'Play or pause {Space}'}
      data-tour="play"
      data-help-at="top-right"
      title={(playing ? 'Pause' : 'Play') + hint}
      aria-label={playing ? 'Pause' : 'Play'}
    >
      {size === 'dock' ? (playing ? <PauseIcon /> : <PlayIcon />) : playing ? '❙❙' : '▶'}
    </button>
  );
}

/**
 * The A/B loop button: the first press sets where the loop starts, the second
 * where it ends, then presses turn it on and off; a long press clears it.
 * `verb` ("Click" or "Tap") is for its label.
 */
export function LoopButton({ size = 'md', verb = 'Click' }: { size?: TransportButtonSize; verb?: string }) {
  const engine = useAudioEngine();
  const loopA = useTransportStore((s) => s.loopA);
  const loopB = useTransportStore((s) => s.loopB);
  const loopEnabled = useTransportStore((s) => s.loopEnabled);
  const disabled = !useSongStore((s) => s.selectedSong);

  const onTap = useCallback(() => {
    // The position at the moment of the press (not subscribed: it changes every tick).
    const position = useTransportStore.getState().position;
    if (loopA !== null && loopB !== null) engine.setLoopEnabled(!loopEnabled);
    else if (loopA !== null) engine.setLoop(loopA, position);
    else engine.setLoop(position, null);
  }, [engine, loopA, loopB, loopEnabled]);
  const onLongPress = useCallback(() => engine.clearLoop(), [engine]);
  const handlers = useLongPress(onTap, onLongPress);

  const label = loopA !== null && loopB !== null
    ? `Loop ${formatTime(loopA)} – ${formatTime(loopB)}${loopEnabled ? '' : ' (off)'}. ${verb} to turn ${loopEnabled ? 'off' : 'on'}, long-press to clear.`
    : loopA !== null
      ? `Loop starts at ${formatTime(loopA)}. ${verb} to set where it ends.`
      : 'Set where the loop starts';
  const color = loopA !== null && loopB !== null
    ? loopEnabled
      ? 'bg-yellow-500 hover:bg-yellow-400 text-black'
      : 'bg-yellow-500/40 hover:bg-yellow-500/50 text-yellow-200'
    : loopA !== null
      ? 'bg-yellow-600 hover:bg-yellow-500 text-white'
      : size === 'dock' ? 'active:bg-gray-700' : 'bg-gray-700 hover:bg-gray-600 text-gray-300';

  return (
    <button
      className={`${SIZE[size]} ${color}`}
      disabled={disabled}
      {...handlers}
      data-help={verb === 'Tap' ? 'Tap to set loop in/loop out. Hold to clear.' : 'Click to set loop in/loop out. {Shift} + click to clear.'}
      data-help-at="right"
      data-tour="loop"
      title={label}
      aria-label={label}
      aria-pressed={loopA !== null && loopB !== null ? loopEnabled : undefined}
    >
      {size === 'dock' ? <LoopIcon /> : <>&#x21BB;</>}
    </button>
  );
}
