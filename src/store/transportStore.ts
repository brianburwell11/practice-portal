import { create } from 'zustand';

interface TransportState {
  playing: boolean;
  position: number;
  duration: number;
  tempoRatio: number;
  loopA: number | null;
  loopB: number | null;
  loopEnabled: boolean;
  followPlayhead: boolean;
  /** Bumps whenever the engine's waveform changes (mix, offsets, new song) */
  peaksVersion: number;
  /** Master volume past which the recent mix clips (`AudioEngine.masterClipAt`) */
  masterClipAt: number;
  setPlaying: (p: boolean) => void;
  setPosition: (p: number) => void;
  setDuration: (d: number) => void;
  setTempoRatio: (r: number) => void;
  setLoopA: (a: number | null) => void;
  setLoopB: (b: number | null) => void;
  setLoopEnabled: (e: boolean) => void;
  setFollowPlayhead: (f: boolean) => void;
  toggleFollowPlayhead: () => void;
  clearLoop: () => void;
  setPeaksVersion: (v: number) => void;
  setMasterClipAt: (v: number) => void;
}

export const useTransportStore = create<TransportState>((set) => ({
  playing: false,
  position: 0,
  duration: 0,
  tempoRatio: 1.0,
  loopA: null,
  loopB: null,
  loopEnabled: true,
  followPlayhead: true,
  peaksVersion: 0,
  masterClipAt: Infinity,
  setPlaying: (playing) => set({ playing }),
  setPosition: (position) => set({ position }),
  setDuration: (duration) => set({ duration }),
  setTempoRatio: (tempoRatio) => set({ tempoRatio }),
  setLoopA: (loopA) => set({ loopA }),
  setLoopB: (loopB) => set({ loopB }),
  setLoopEnabled: (loopEnabled) => set({ loopEnabled }),
  setFollowPlayhead: (followPlayhead) => set({ followPlayhead }),
  toggleFollowPlayhead: () => set((s) => ({ followPlayhead: !s.followPlayhead })),
  clearLoop: () => set({ loopA: null, loopB: null, loopEnabled: true }),
  setPeaksVersion: (peaksVersion) => set({ peaksVersion }),
  setMasterClipAt: (masterClipAt) => set({ masterClipAt }),
}));
