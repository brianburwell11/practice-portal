import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChordLane } from './ChordLane';
import { buildChart, chartRows } from '../../audio/chordChart';
import { AudioEngineContext } from '../../hooks/useAudioEngine';
import { useChordsStore } from '../../store/chordsStore';
import { usePanelMinimizeStore } from '../../store/panelMinimizeStore';
import { useTransportStore } from '../../store/transportStore';
import { useSongStore } from '../../store/songStore';
import type { AudioEngine } from '../../audio/AudioEngine';
import type { SongConfig, TapMapEntry } from '../../audio/types';

// The docked transport needs a real engine and waveform; not what's tested here.
vi.mock('../transport/CompactTransport', () => ({ CompactTransport: () => null }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
const seek = vi.fn();

/** Measure taps every 2 s from 10 s, with sections. */
const tapMap: TapMapEntry[] = [
  { time: 10, type: 'section', label: 'Verse' },
  { time: 12, type: 'measure' },
  { time: 14, type: 'section', label: 'Chorus' },
  { time: 16, type: 'measure' },
];
const ts44 = [{ beat: 0, numerator: 4, denominator: 4 }];

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get: () => 1000 });
  HTMLElement.prototype.scrollIntoView = () => {};
});

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  seek.mockReset();
  useChordsStore.getState().clear();
  usePanelMinimizeStore.getState().clearAll();
  useSongStore.getState().setSelectedSong({ title: 'Test Song', artist: 'The Band', key: 'G', tapMap, timeSignatureMap: ts44 } as unknown as SongConfig);
  useTransportStore.getState().setPosition(0);
  useTransportStore.setState({ playing: false });
  useChordsStore.getState().setChords([
    { symbol: 'Em', time: 4 },
    { symbol: 'G', time: 10 },
    { symbol: 'C', time: 11 },
    { symbol: 'D', time: 14 },
  ]);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

function render() {
  const engine = { seek } as unknown as AudioEngine;
  act(() => root.render(createElement(AudioEngineContext.Provider, { value: engine }, createElement(ChordLane))));
}

const dialog = () => document.querySelector('[role="dialog"][aria-label^="Chords"]') as HTMLElement | null;
const expand = () => host.querySelector('[aria-label="Show chords full screen"]') as HTMLButtonElement;

describe('ChordsFullView', () => {
  it('opens from the lane and closes with Escape', () => {
    render();
    expect(dialog()).toBeNull();
    act(() => expand().click());
    expect(dialog()).not.toBeNull();
    expect(dialog()!.textContent).toContain('Test Song');
    expect(dialog()!.textContent).toContain('Key of G');
    act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    expect(dialog()).toBeNull();
  });

  it('shows bars with their chords, sections and free time', () => {
    render();
    act(() => expand().click());
    const d = dialog()!;
    const sections = [...d.querySelectorAll('[data-chart-section]')].map((e) => e.textContent);
    expect(sections).toEqual(['Free time', 'Verse', 'Chorus']);
    const bars = [...d.querySelectorAll('[data-chart-bar]')] as HTMLElement[];
    expect(bars.map((b) => b.dataset.chartBar)).toEqual(['1', '2', '3', '4']);
    expect(bars[0].textContent).toContain('G');
    expect(bars[0].textContent).toContain('C');
    // Bar 2 has no chord of its own: the C still ringing shows, dimmed.
    expect(bars[1].querySelector('[data-held]')?.textContent).toBe('C');
  });

  it('plays from a bar when it is clicked, and lights the current bar', () => {
    useTransportStore.getState().setPosition(14.5);
    render();
    act(() => expand().click());
    const bars = [...dialog()!.querySelectorAll('[data-chart-bar]')] as HTMLElement[];
    expect(bars.filter((b) => b.dataset.current).map((b) => b.dataset.chartBar)).toEqual(['3']);
    act(() => bars[1].click());
    expect(seek).toHaveBeenCalledWith(12);
  });

  it('has no expand button while the chords editor previews in the lane', () => {
    act(() => root.render(createElement(AudioEngineContext.Provider, { value: { seek } as unknown as AudioEngine },
      createElement(ChordLane, { overrideChords: [{ symbol: 'C', time: 1 }] }))));
    expect(expand()).toBeNull();
  });
});

describe('chartRows', () => {
  it('starts a row at each section and after a full row', () => {
    const taps: TapMapEntry[] = Array.from({ length: 7 }, (_, i) =>
      i === 0 || i === 5 ? { time: i * 2, type: 'section' as const, label: i ? 'B' : 'A' } : { time: i * 2, type: 'measure' as const });
    const rows = chartRows(buildChart([{ symbol: 'C', time: 0 }], taps, ts44), 8);
    expect(rows.map((r) => (r.kind === 'bars' ? r.bars.map((b) => b.number) : 'free'))).toEqual([[1, 2], [3, 4], [5], [6, 7]]);
  });
});
