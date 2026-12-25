import { useEffect } from 'react';
import { barStarts, FRAME_SEC, sectionStarts, stepTarget, STEP_SEC } from '../audio/seekSteps';
import { useOnboardingStore } from '../onboarding/onboardingStore';
import { useChordsEditorStore } from '../store/chordsEditorStore';
import { useLyricsEditorStore } from '../store/lyricsEditorStore';
import { useMarkerEditorStore } from '../store/markerEditorStore';
import { useMixerStore } from '../store/mixerStore';
import { useSongStore } from '../store/songStore';
import { useTransportStore } from '../store/transportStore';
import { useAudioEngine } from './useAudioEngine';

/**
 * Whether the arrow keys belong to something else right now: a control that
 * uses them (a slider, a picker, a text field), an editor, or the tour.
 * The waveform's position slider hands them on to the transport.
 */
function arrowKeysTaken(e: KeyboardEvent): boolean {
  const el = e.target instanceof HTMLElement ? e.target : null;
  if (el?.isContentEditable) return true;
  if (el?.closest('select, [role="slider"]:not([data-transport-keys]), [role="radiogroup"], [role="tablist"], [role="menu"], [role="listbox"], [role="dialog"]')) return true;
  return useMarkerEditorStore.getState().isOpen
    || useLyricsEditorStore.getState().isOpen
    || useChordsEditorStore.getState().isOpen
    || useOnboardingStore.getState().tourOpen;
}

/**
 * The player's keyboard shortcuts: play, step, frame step, loop, mute and solo. Used by
 * whichever transport is on the page, the desktop bar or the phone's dock.
 */
export function useTransportKeys() {
  const engine = useAudioEngine();
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Read at the press, not subscribed: the position changes many times a second.
      const { playing, position, duration, loopA, loopB, loopEnabled, toggleFollowPlayhead } = useTransportStore.getState();
      const {
        stems: mixerStems, globalSoloActive, globalMuteActive, toggleGlobalSolo, toggleGlobalMute, clearSoloGroup, clearMuteGroup,
      } = useMixerStore.getState();
      const selectedSong = useSongStore.getState().selectedSong;
      const disabled = !selectedSong;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.code === 'Space' && !disabled) {
        e.preventDefault();
        if (playing) engine.pause();
        else engine.play();
      }
      // Back or ahead a bar; with Shift, a section. Playback carries on.
      if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !disabled && !e.altKey && !e.metaKey && !e.ctrlKey && !arrowKeysTaken(e)) {
        e.preventDefault();
        const dir = e.key === 'ArrowLeft' ? -1 : 1;
        const tapMap = selectedSong?.tapMap;
        const starts = e.shiftKey ? sectionStarts(tapMap) : barStarts(tapMap);
        const target = starts.length > 0
          ? stepTarget(starts, position, dir)
          : e.shiftKey ? null : Math.min(duration, Math.max(0, position + dir * STEP_SEC));
        if (target !== null) engine.seek(target);
      }
      // Back or ahead a frame while paused, like YouTube's own player.
      if ((e.key === ',' || e.key === '.') && !disabled && !playing && !e.altKey && !e.metaKey && !e.ctrlKey && !arrowKeysTaken(e)) {
        e.preventDefault();
        const dir = e.key === ',' ? -1 : 1;
        engine.seek(Math.min(duration, Math.max(0, position + dir * FRAME_SEC)));
      }
      if (e.key === 'Home' && !disabled && !arrowKeysTaken(e)) {
        e.preventDefault();
        engine.seek(0);
      }
      if (e.key === '[' && !disabled) {
        e.preventDefault();
        engine.setLoop(position, engine.loopB);
      }
      if (e.key === ']' && !disabled) {
        e.preventDefault();
        engine.setLoop(engine.loopA, position);
      }
      if ((e.key === '\\' || e.key === 'c') && !disabled) {
        e.preventDefault();
        if (loopA !== null && loopB !== null) {
          engine.setLoopEnabled(!loopEnabled);
        }
      }
      if (e.key === '|' && !disabled) {
        e.preventDefault();
        engine.clearLoop();
      }
      if (e.key === '`') {
        e.preventDefault();
        toggleFollowPlayhead();
      }
      if (e.key === 'm' && !disabled) {
        e.preventDefault();
        const newActive = !globalMuteActive;
        toggleGlobalMute();
        for (const [id, state] of Object.entries(mixerStems)) {
          if (state.muted) engine.setStemMuted(id, newActive);
        }
      }
      if (e.key === 'M' && !disabled) {
        e.preventDefault();
        for (const [id, state] of Object.entries(mixerStems)) {
          if (state.muted) engine.setStemMuted(id, false);
        }
        clearMuteGroup();
      }
      if (e.key === 's' && !disabled) {
        e.preventDefault();
        const newActive = !globalSoloActive;
        toggleGlobalSolo();
        for (const [id, state] of Object.entries(mixerStems)) {
          if (state.soloed) engine.setStemSoloed(id, newActive);
        }
      }
      if (e.key === 'S' && !disabled) {
        e.preventDefault();
        for (const [id, state] of Object.entries(mixerStems)) {
          if (state.soloed) engine.setStemSoloed(id, false);
        }
        clearSoloGroup();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [engine]);
}
