import { useCallback, useMemo, useRef, useState } from 'react';
import { useAudioEngine } from '../../hooks/useAudioEngine';
import { OFFLINE_MESSAGE, onlineOrSay } from '../../offline/connectivity';
import { useBandStore } from '../../store/bandStore';
import { toast } from '../../store/dialogStore';
import { useMixerStore } from '../../store/mixerStore';
import { useSongStore } from '../../store/songStore';
import { DocConflictError, saveDoc } from '../../utils/docRevs';

type SaveState = 'idle' | 'pending' | 'cancelled' | 'saving' | 'saved' | 'error';

/**
 * What the mixer does as a whole: every mute or solo on and off at once,
 * back to the song's own mix, and saving this mix as the song's. Shared by
 * the desktop panel and the phone's mixer.
 */
export function useMixerActions() {
  const engine = useAudioEngine();
  const bandId = useBandStore((s) => s.currentBand?.id);
  const selectedSong = useSongStore((s) => s.selectedSong);
  const stems = useMixerStore((s) => s.stems);
  const globalSoloActive = useMixerStore((s) => s.globalSoloActive);
  const globalMuteActive = useMixerStore((s) => s.globalMuteActive);
  const toggleGlobalSolo = useMixerStore((s) => s.toggleGlobalSolo);
  const toggleGlobalMute = useMixerStore((s) => s.toggleGlobalMute);
  const clearSoloGroup = useMixerStore((s) => s.clearSoloGroup);
  const clearMuteGroup = useMixerStore((s) => s.clearMuteGroup);

  const anySoloed = Object.values(stems).some((s) => s.soloed);
  const anyMuted = Object.values(stems).some((s) => s.muted);

  const handleToggleSolo = useCallback(() => {
    const newActive = !globalSoloActive;
    toggleGlobalSolo();
    for (const [id, state] of Object.entries(stems)) {
      if (state.soloed) engine.setStemSoloed(id, newActive);
    }
  }, [globalSoloActive, toggleGlobalSolo, stems, engine]);

  const handleClearSolo = useCallback(() => {
    for (const [id, state] of Object.entries(stems)) {
      if (state.soloed) engine.setStemSoloed(id, false);
    }
    clearSoloGroup();
  }, [stems, engine, clearSoloGroup]);

  const handleToggleMute = useCallback(() => {
    const newActive = !globalMuteActive;
    toggleGlobalMute();
    for (const [id, state] of Object.entries(stems)) {
      if (state.muted) engine.setStemMuted(id, newActive);
    }
  }, [globalMuteActive, toggleGlobalMute, stems, engine]);

  const handleClearMute = useCallback(() => {
    for (const [id, state] of Object.entries(stems)) {
      if (state.muted) engine.setStemMuted(id, false);
    }
    clearMuteGroup();
  }, [stems, engine, clearMuteGroup]);

  // Global reset: restore every stem, group, and master volume to the
  // config defaults. Pushes to the audio engine in addition to the store so
  // audio reflects the change immediately.
  const setMasterVolume = useMixerStore((s) => s.setMasterVolume);
  const setStemVolume = useMixerStore((s) => s.setStemVolume);
  const setStemPan = useMixerStore((s) => s.setStemPan);
  const setGroupVolume = useMixerStore((s) => s.setGroupVolume);
  const setGroupMuted = useMixerStore((s) => s.setGroupMuted);
  const setGroupSoloed = useMixerStore((s) => s.setGroupSoloed);

  const handleResetAll = useCallback(() => {
    if (!selectedSong) return;

    setMasterVolume(1);
    engine.setMasterVolume(1);

    for (const stem of selectedSong.stems) {
      setStemVolume(stem.id, stem.defaultVolume);
      engine.setStemVolume(stem.id, stem.defaultVolume);
      setStemPan(stem.id, stem.defaultPan);
      engine.setStemPan(stem.id, stem.defaultPan);
      engine.setStemMuted(stem.id, false);
      engine.setStemSoloed(stem.id, false);
    }
    // Single-pass store updates + global flag reset.
    clearMuteGroup();
    clearSoloGroup();

    for (const group of selectedSong.groups ?? []) {
      const v = group.defaultVolume ?? 1;
      setGroupVolume(group.id, v);
      engine.setGroupVolume(group.id, v);
      setGroupMuted(group.id, false);
      engine.setGroupMuted(group.id, false);
      setGroupSoloed(group.id, false);
      engine.setGroupSoloed(group.id, false);
    }
  }, [selectedSong, engine, setMasterVolume, setStemVolume, setStemPan, setGroupVolume, setGroupMuted, setGroupSoloed, clearMuteGroup, clearSoloGroup]);

  const masterVolume = useMixerStore((s) => s.masterVolume);
  const groups = useMixerStore((s) => s.groups);

  const mixerIsAtDefaults = useMemo(() => {
    if (!selectedSong) return true;
    if (Math.abs(masterVolume - 1) >= 0.001) return false;
    for (const stem of selectedSong.stems) {
      const s = stems[stem.id];
      if (!s) continue;
      if (Math.abs(s.volume - stem.defaultVolume) >= 0.001) return false;
      if (Math.abs(s.pan - stem.defaultPan) >= 0.001) return false;
      if (s.muted || s.soloed) return false;
    }
    for (const group of selectedSong.groups ?? []) {
      const g = groups[group.id];
      if (!g) continue;
      if (Math.abs(g.volume - (group.defaultVolume ?? 1)) >= 0.001) return false;
      if (g.muted || g.soloed) return false;
    }
    return true;
  }, [selectedSong, masterVolume, stems, groups]);

  // Save default mixer state
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const handleSaveClick = useCallback(async () => {
    if (saveState === 'pending') {
      // Cancel
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
      setSaveState('cancelled');
      setTimeout(() => setSaveState('idle'), 1500);
      return;
    }

    if (saveState !== 'idle') return;
    if (!onlineOrSay()) return;

    setSaveState('pending');
    saveTimerRef.current = setTimeout(async () => {
      saveTimerRef.current = null;
      if (!selectedSong || !bandId) return;

      setSaveState('saving');
      try {
        // Spread the whole song config and only override stem + group
        // defaults so we don't drop tags, offsetSec, or anything else the
        // song happens to carry.
        const updatedConfig = {
          ...selectedSong,
          stems: selectedSong.stems.map((stem) => ({
            ...stem,
            defaultVolume: Math.min(1.5, stems[stem.id]?.volume ?? stem.defaultVolume),
            defaultPan: Math.max(-1, Math.min(1, stems[stem.id]?.pan ?? stem.defaultPan)),
          })),
          ...(selectedSong.groups ? {
            groups: selectedSong.groups.map((group) => ({
              ...group,
              defaultVolume: Math.min(1.5, groups[group.id]?.volume ?? group.defaultVolume ?? 1),
            })),
          } : {}),
        };
        await saveDoc(`${bandId}/songs/${selectedSong.id}/config.json`, `/api/bands/${bandId}/songs/${selectedSong.id}/config`, updatedConfig);
        // Reflect the new defaults on the in-memory selectedSong too, so any
        // downstream code reading selectedSong (e.g. the mixer reset) now
        // agrees with what's on R2.
        useSongStore.getState().setSelectedSong(updatedConfig);
        setSaveState('saved');
        setTimeout(() => setSaveState('idle'), 1500);
      } catch (err) {
        if (err instanceof DocConflictError || (err as Error).message === OFFLINE_MESSAGE) toast((err as Error).message, 'error');
        setSaveState('error');
        setTimeout(() => setSaveState('idle'), 2000);
      }
    }, 3000);
  }, [saveState, selectedSong, bandId, stems, groups]);

  return {
    anySoloed, anyMuted, globalSoloActive, globalMuteActive,
    handleToggleSolo, handleClearSolo, handleToggleMute, handleClearMute,
    handleResetAll, mixerIsAtDefaults, saveState, handleSaveClick,
  };
}
