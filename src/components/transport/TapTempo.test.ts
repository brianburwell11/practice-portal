import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AudioEngine } from '../../audio/AudioEngine';
import type { SongConfig } from '../../audio/types';
import { AudioEngineContext } from '../../hooks/useAudioEngine';
import { useSongStore } from '../../store/songStore';
import { useTransportStore } from '../../store/transportStore';
import { TapTempoPad } from './TapTempo';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// A song tapped at 120 BPM all the way through.
const tapMap = Array.from({ length: 400 }, (_, i) => ({ time: i * 0.5, type: 'beat' as const }));

let root: Root;
let host: HTMLDivElement;
const setTempo = vi.fn();

function mount(keys = true) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  const engine = { setTempo } as unknown as AudioEngine;
  act(() => root.render(
    createElement(AudioEngineContext.Provider, { value: engine },
      createElement(TapTempoPad, { keys }),
      createElement('button', { type: 'button', id: 'other' }, 'Other'),
    ),
  ));
}

const pad = () => host.querySelector<HTMLButtonElement>('[data-tap-pad] button')!;
const ratio = () => useTransportStore.getState().tempoRatio;

/** Taps after each gap (ms), the first straight away. */
function tapWith(gaps: number[], fire: () => void = () => pad().click()) {
  for (const gap of gaps) {
    act(() => vi.advanceTimersByTime(gap));
    act(fire);
  }
}

function key(code: string, target: EventTarget = window) {
  act(() => {
    target.dispatchEvent(new KeyboardEvent('keydown', { code, key: code === 'Space' ? ' ' : code === 'KeyB' ? 'b' : code, bubbles: true, cancelable: true }));
  });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance', 'Date'] });
  setTempo.mockClear();
  useSongStore.setState({ selectedSong: { tempoMap: [{ beat: 0, bpm: 120 }], beatOffset: 0, tapMap } as unknown as SongConfig });
  useTransportStore.setState({ tempoRatio: 1, position: 20, playing: false, loopA: null, loopB: null });
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

describe('tap tempo', () => {
  it('follows the taps from the third while paused', () => {
    mount();
    tapWith([0, 625]);
    expect(ratio()).toBe(1);
    tapWith([625]);
    // 625ms is 96 BPM: 80% of the song's 120.
    expect(ratio()).toBe(0.8);
    expect(setTempo).toHaveBeenLastCalledWith(0.8);
  });

  it('waits for steady taps while playing', () => {
    useTransportStore.setState({ playing: true });
    mount();
    // Uneven: 100 BPM, then the average lands on 96. Not settled yet.
    tapWith([0, 600, 650]);
    expect(ratio()).toBe(1);
    expect(host.textContent).toContain('Keep it steady');
    // The average holds at 96: settled, and the song follows.
    tapWith([625]);
    expect(ratio()).toBe(0.8);
  });

  it('plays what was tapped when the count ends, settled or not', () => {
    useTransportStore.setState({ playing: true });
    mount();
    tapWith([0, 600, 650]);
    expect(ratio()).toBe(1);
    act(() => vi.advanceTimersByTime(2100));
    expect(ratio()).toBe(0.8);
  });

  it('keeps showing the tempo asked for after the count ends', () => {
    mount();
    // 645ms is 93 BPM: 78% of 120, which plays at 93.6.
    tapWith([0, 645, 645, 645]);
    act(() => vi.advanceTimersByTime(2100));
    expect(host.querySelector('input')!.value).toBe('93');
  });

  it('lets a limit go once the speed is moved elsewhere', () => {
    mount();
    act(() => {
      const input = host.querySelector('input')!;
      input.focus();
    });
    act(() => {
      const input = host.querySelector('input')!;
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      set.call(input, '400');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => host.querySelector('input')!.blur());
    expect(ratio()).toBe(1.5);
    expect(host.textContent).toContain('Fastest is 150%');
    act(() => useTransportStore.setState({ tempoRatio: 1.2 }));
    expect(host.textContent).not.toContain('Fastest');
    expect(host.textContent).toContain('Speed 120%');
  });

  it('taps with B, the arrows and the Page keys', () => {
    mount();
    tapWith([0, 625, 625], () => key('KeyB'));
    expect(ratio()).toBe(0.8);
    tapWith([3000, 500, 500], () => key('PageDown'));
    expect(ratio()).toBe(1);
  });

  it('leaves Space to play and pause', () => {
    mount();
    tapWith([0, 625, 625], () => key('Space'));
    expect(ratio()).toBe(1);
  });

  it('only taps by key when asked to', () => {
    mount(false);
    tapWith([0, 625, 625], () => key('KeyB'));
    expect(ratio()).toBe(1);
  });
});
