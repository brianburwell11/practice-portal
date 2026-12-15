import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChordLane } from './ChordLane';
import { buildChart, pdfTitle } from '../../audio/chordChart';
import { foldChart, foldRows } from '../../audio/chordFold';
import { AudioEngineContext } from '../../hooks/useAudioEngine';
import { useChordsStore } from '../../store/chordsStore';
import { usePanelMinimizeStore } from '../../store/panelMinimizeStore';
import { useTransportStore } from '../../store/transportStore';
import { useSongStore } from '../../store/songStore';
import { useSessionStore } from '../../store/sessionStore';
import { useLyricsStore } from '../../store/lyricsStore';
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
  useSessionStore.setState({ can: () => true });
  useLyricsStore.getState().clear();
  useChordsStore.getState().setLayout('chart');
  useChordsStore.getState().setFold(true);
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

  it('shades the A/B loop in yellow, edges at its start and end', () => {
    // Beat 3 of bar 1 (11 s) to the end of bar 2 (14 s).
    useTransportStore.setState({ loopA: 11, loopB: 14, loopEnabled: true });
    render();
    act(() => expand().click());
    const shades = [...dialog()!.querySelectorAll<HTMLElement>('[data-loop-shade]')];
    expect(shades.map((el) => el.closest('[data-chart-bar]')!.getAttribute('data-chart-bar'))).toEqual(['1', '2']);
    expect(shades[0].style.left).toBe('50%');
    expect(shades[0].style.borderLeft).not.toBe('');
    expect(shades[1].style.width).toBe('100%');
    expect(shades[1].style.borderRight).not.toBe('');
    act(() => useTransportStore.setState({ loopEnabled: false }));
    expect(dialog()!.querySelector('[data-loop-shade]')).toBeNull();
    useTransportStore.setState({ loopA: null, loopB: null });
  });

  it('shows bars with their chords, sections and free time', () => {
    render();
    act(() => expand().click());
    const d = dialog()!;
    const sections = [...d.querySelectorAll('[data-chart-section]')].map((e) => e.textContent);
    // Folded (the default), the last tap's bar stands on its own, unlabeled.
    expect(sections).toEqual(['Free time', 'Verse', 'Chorus', '']);
    const bars = [...d.querySelectorAll('[data-chart-bar]')] as HTMLElement[];
    expect(bars.map((b) => b.dataset.chartBar)).toEqual(['1', '2', '3', '4']);
    expect(bars[0].textContent).toContain('G');
    expect(bars[0].textContent).toContain('C');
    // Bar 2 has no chord of its own: the C still ringing shows, dimmed.
    expect(bars[1].querySelector('[data-held]')?.textContent).toBe('C');
  });

  it('stops following when the reader scrolls, with a Follow badge to bring it back', () => {
    const scrolled = vi.fn();
    HTMLElement.prototype.scrollIntoView = scrolled;
    render();
    act(() => expand().click());
    const d = dialog()!;
    const scroller = d.querySelector('[data-print-scroll]') as HTMLElement;
    expect(d.querySelector('[data-follow]')).toBeNull();
    act(() => { scroller.dispatchEvent(new WheelEvent('wheel', { deltaY: 100 })); });
    const badge = d.querySelector('[data-follow]') as HTMLButtonElement;
    expect(badge.textContent).toBe('Follow');
    // Playing while scrolled away doesn't pull the view back.
    scrolled.mockClear();
    act(() => useTransportStore.setState({ playing: true, position: 12.5 }));
    expect(scrolled).not.toHaveBeenCalled();
    act(() => badge.click());
    expect(d.querySelector('[data-follow]')).toBeNull();
    expect(scrolled).toHaveBeenCalled();
    // Scrolled away again, playing from a bar brings follow back too.
    act(() => { scroller.dispatchEvent(new WheelEvent('wheel', { deltaY: 100 })); });
    act(() => (d.querySelector('[data-chart-bar]') as HTMLElement).click());
    expect(d.querySelector('[data-follow]')).toBeNull();
    act(() => useTransportStore.setState({ playing: false }));
    HTMLElement.prototype.scrollIntoView = () => {};
  });

  it('zooms the chart in steps, resets, and remembers it', () => {
    render();
    act(() => expand().click());
    const d = dialog()!;
    const button = (label: string) => d.querySelector(`[aria-label="${label}"]`) as HTMLButtonElement;
    const sheet = () => d.querySelector('[data-sheet-zoom]') as HTMLElement;
    act(() => button('Zoom out').click());
    act(() => button('Zoom out').click());
    expect(sheet().dataset.sheetZoom).toBe('0.8');
    expect(sheet().style.zoom).toBe('0.8');
    expect(d.querySelector('[data-zoom-value]')!.textContent).toBe('80%');
    expect(window.localStorage.getItem('practice-portal.chordSheetZoom')).toBe('0.8');
    act(() => (d.querySelector('[data-zoom-value]') as HTMLElement).click());
    expect(useChordsStore.getState().zoom).toBe(1);
    act(() => useChordsStore.getState().setZoom(2));
    expect(button('Zoom in').disabled).toBe(true);
    act(() => useChordsStore.getState().setZoom(1));
  });

  it('groups rows by section for printing, and prints a footer but no header', () => {
    render();
    act(() => expand().click());
    const d = dialog()!;
    const blocks = [...d.querySelectorAll('[data-print-section]')];
    expect(blocks.map((b) => b.querySelector('[data-chart-section]')?.textContent)).toEqual(['Free time', 'Verse', 'Chorus', '']);
    const css = d.querySelector('style')!.textContent!;
    expect(css).toMatch(/@top-center \{ content: ''; \}/);
    expect(css).toMatch(/@bottom-right \{ content: counter\(page\)/);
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

describe('iReal Pro export', () => {
  const exportMenuButton = () => [...dialog()!.querySelectorAll('button')].find((b) => b.textContent === 'Export') as HTMLButtonElement;
  const menuItem = (name: string) => [...dialog()!.querySelectorAll('[role="menuitem"]')].find((b) => b.textContent?.startsWith(name)) as HTMLButtonElement | undefined;
  /** Export, then iReal Pro. */
  const exportButton = () => {
    act(() => exportMenuButton().click());
    return menuItem('iReal Pro');
  };

  it('shows for members, with a link to open, a link to share, and the warnings', async () => {
    render();
    act(() => expand().click());
    const ireal = exportButton()!;
    act(() => ireal.click());
    expect(dialog()!.querySelector('[data-export-menu]')).toBeNull();
    const panel = document.querySelector('[aria-label="Export to iReal Pro"]') as HTMLElement;
    expect(panel).not.toBeNull();
    const open = panel.querySelector('[data-ireal-open]') as HTMLAnchorElement;
    expect(open.getAttribute('href')).toMatch(/^irealb:\/\/Test%20Song=Band%20The==Pop=G==1r34LbKcu7/);
    // Without a share sheet, the web link is copied.
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    await act(async () => { (panel.querySelector('[data-ireal-share]') as HTMLButtonElement).click(); });
    expect(writeText.mock.calls[0][0]).toMatch(/\/ireal\.html\?title=Test\+Song&artist=The\+Band#Test%20Song=Band%20The==/);
    // The song's key comes in already picked.
    expect((panel.querySelector('#ireal-key') as HTMLSelectElement).value).toBe('G');
    // The Em before the first tap is free time.
    expect(panel.querySelector('[data-ireal-warnings]')?.textContent).toMatch(/Free time/);
    // The Export button closes it again.
    act(() => {
      exportMenuButton().dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      exportMenuButton().click();
    });
    expect(document.querySelector('[aria-label="Export to iReal Pro"]')).toBeNull();
  });

  it('is in the Export menu for anyone who can open the song', () => {
    useSessionStore.setState({ can: () => false });
    render();
    act(() => expand().click());
    expect(exportButton()).toBeDefined();
    expect(menuItem('Print')).toBeDefined();
  });

  it('names the PDF "Song - Artist (Chords)" while printing, then puts the title back', () => {
    expect(pdfTitle('Here Comes the Sun', 'The Beatles')).toBe('Here Comes the Sun - The Beatles (Chords)');
    expect(pdfTitle('Jam', undefined)).toBe('Jam (Chords)');
    expect(pdfTitle('Jam', 'Band', true)).toBe('Jam - Band (Lyrics and Chords)');
    useSongStore.getState().setSelectedSong({ title: 'Song', artist: 'Band', tapMap, timeSignatureMap: ts44 } as unknown as SongConfig);
    document.title = 'Practice Portal';
    render();
    act(() => expand().click());
    window.dispatchEvent(new Event('beforeprint'));
    expect(document.title).toBe('Song - Band (Chords)');
    window.dispatchEvent(new Event('afterprint'));
    expect(document.title).toBe('Practice Portal');
  });

  it('prints from the Export menu', () => {
    // The test window has no print; stand one in.
    const print = vi.fn();
    Object.defineProperty(window, 'print', { configurable: true, value: print });
    const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => { cb(0); return 0; });
    render();
    act(() => expand().click());
    act(() => exportMenuButton().click());
    act(() => menuItem('Print')!.click());
    expect(print).toHaveBeenCalled();
    expect(dialog()!.querySelector('[data-export-menu]')).toBeNull();
    raf.mockRestore();
  });
});

describe('chords over lyrics', () => {
  const layoutButton = (name: string) => [...dialog()!.querySelectorAll('[aria-label="Layout"] button')].find((b) => b.textContent === name) as HTMLButtonElement | undefined;

  it('has no Lyrics layout when the song has no lyrics', () => {
    render();
    act(() => expand().click());
    expect(layoutButton('Lyrics')).toBeUndefined();
  });

  it('shows chords over the words, remembers the layout, and plays from a line', () => {
    useLyricsStore.getState().setLyrics([{ text: 'Here comes the sun', time: 10 }, { text: 'And I say', time: 14 }]);
    render();
    act(() => expand().click());
    act(() => layoutButton('Lyrics')!.click());
    expect(useChordsStore.getState().layout).toBe('lyrics');
    const d = dialog()!;
    expect(d.querySelector('[data-chord-chart]')).toBeNull();
    expect(d.querySelector('[data-lyrics-disclaimer]')?.textContent).toMatch(/approximately/);
    const lines = [...d.querySelectorAll('[data-lyric-line]')] as HTMLElement[];
    // The free-time Em row, then the two lyric lines.
    expect(lines[0].querySelector('[data-chord-row]')?.textContent).toContain('Em');
    // G over "Here", C (a second in) over "comes".
    expect(lines[1].textContent).toBe('GHere Ccomes the sun');
    expect([...lines[1].querySelectorAll('[data-chord-name]')].map((e) => e.textContent)).toEqual(['G', 'C']);
    expect([...d.querySelectorAll('[data-lyric-heading]')].map((e) => e.textContent)).toEqual(['Verse', 'Chorus']);
    // Each heading starts a section kept together in print, with its lines.
    const blocks = [...d.querySelectorAll('[data-print-section]')];
    expect(blocks.map((b) => b.querySelector('[data-lyric-heading]')?.textContent ?? null)).toEqual([null, 'Verse', 'Chorus']);
    expect(blocks[1].querySelectorAll('[data-lyric-line]').length).toBeGreaterThan(0);
    act(() => lines[2].click());
    expect(seek).toHaveBeenCalledWith(14);
  });
});

describe('instrumental rows', () => {
  it('break after eight bars', () => {
    // Twenty bars of one chord each, then a lyric line.
    const taps: TapMapEntry[] = Array.from({ length: 22 }, (_, i) => ({ time: i * 2, type: 'measure' as const }));
    useSongStore.getState().setSelectedSong({ title: 'Long Intro', tapMap: taps, timeSignatureMap: ts44 } as unknown as SongConfig);
    useChordsStore.getState().setChords(Array.from({ length: 21 }, (_, i) => ({ symbol: i % 2 ? 'D' : 'G', time: i * 2 })));
    useLyricsStore.getState().setLyrics([{ text: 'Finally words', time: 40 }]);
    useChordsStore.getState().setLayout('lyrics');
    render();
    act(() => expand().click());
    const lines = [...dialog()!.querySelectorAll('[data-chord-row-line]')];
    expect(lines.map((l) => l.querySelectorAll('[data-chord-name]').length)).toEqual([8, 8, 4]);
  });
});

describe('folded repeats', () => {
  /** Two passes of A (C F G, then C or G7), then B. Bars are 2 s. */
  function repeatSong() {
    const syms = ['C', 'F', 'G', 'C', 'C', 'F', 'G', 'G7', 'D', 'D'];
    const taps: TapMapEntry[] = syms.map((_, i) =>
      i === 0 || i === 4 ? { time: i * 2, type: 'section' as const, label: 'A' } : i === 8 ? { time: i * 2, type: 'section' as const, label: 'B' } : { time: i * 2, type: 'measure' as const });
    taps.push({ time: 20, type: 'measure' });
    useSongStore.getState().setSelectedSong({ title: 'Repeats', tapMap: taps, timeSignatureMap: ts44 } as unknown as SongConfig);
    useChordsStore.getState().setChords(syms.map((symbol, i) => ({ symbol, time: i * 2 })));
  }

  it('draws a repeat once, with signs, endings, ×2, and the pass being played', () => {
    repeatSong();
    useTransportStore.getState().setPosition(10.5); // bar 6: the second pass's F
    render();
    act(() => expand().click());
    const d = dialog()!;
    expect(d.querySelectorAll('[data-chart-bar]').length).toBe(8); // C F G, 1. C, 2. G7, D D, end
    expect([...d.querySelectorAll('[data-ending]')].map((e) => e.textContent)).toEqual(['1.', '2.']);
    expect(d.querySelectorAll('[data-repeat="start"]').length).toBe(1);
    expect(d.querySelectorAll('[data-repeat="end"]').length).toBe(1);
    // The bars with signs keep room clear for them, so chords can't run into them.
    expect(d.querySelector('[data-repeat="start"]')!.closest('[data-chart-bar]')!.className).toMatch(/\bpl-4\b/);
    expect(d.querySelector('[data-repeat="end"]')!.closest('[data-chart-bar]')!.className).toMatch(/\bpr-4\b/);
    // Twice is what a repeat means: no count.
    expect(d.querySelector('[data-times]')).toBeNull();
    expect(d.querySelector('[data-pass]')?.textContent).toBe('pass 2 of 2');
    // The second pass's F lights the one F drawn.
    const lit = d.querySelector('[data-chart-bar][data-current]') as HTMLElement;
    expect(lit.textContent).toContain('F');
  });

  it('counts a repeat played more than twice at its end sign', () => {
    const syms = ['E', 'A', 'E', 'A', 'E', 'A', 'B', 'B'];
    const taps: TapMapEntry[] = syms.map((_, i) =>
      i % 2 === 0 ? { time: i * 2, type: 'section' as const, label: i < 6 ? 'Riff' : 'Out' } : { time: i * 2, type: 'measure' as const });
    taps.push({ time: 16, type: 'measure' });
    useSongStore.getState().setSelectedSong({ title: 'Riff', tapMap: taps, timeSignatureMap: ts44 } as unknown as SongConfig);
    useChordsStore.getState().setChords(syms.map((symbol, i) => ({ symbol, time: i * 2 })));
    render();
    act(() => expand().click());
    const count = dialog()!.querySelector('[data-times]')!;
    expect(count.textContent).toBe('×3');
    expect(count.closest('[data-chart-bar]')!.querySelector('[data-repeat="end"]')).not.toBeNull();
  });

  it('draws a long one-chord stretch as one slot, lit with the bar being played', () => {
    // Four bars of changes, then E held for twelve.
    const syms = ['G', 'C', 'D', 'G', 'E', ...Array(11).fill(null)];
    const taps: TapMapEntry[] = syms.map((_, i) =>
      i === 0 || i === 4 ? { time: i * 2, type: 'section' as const, label: i ? 'Jam' : 'Intro' } : { time: i * 2, type: 'measure' as const });
    taps.push({ time: 32, type: 'section', label: 'Out' }, { time: 34, type: 'measure' });
    useSongStore.getState().setSelectedSong({ title: 'Jam', tapMap: taps, timeSignatureMap: ts44 } as unknown as SongConfig);
    useChordsStore.getState().setChords([...syms.flatMap((symbol, i) => (symbol ? [{ symbol, time: i * 2 }] : [])), { symbol: 'A', time: 32 }]);
    useTransportStore.getState().setPosition(18.5); // bar 10, the 6th of the run
    render();
    act(() => expand().click());
    const run = dialog()!.querySelector('[data-run]') as HTMLElement;
    expect(run.dataset.run).toBe('12');
    expect(run.querySelector('[data-run-count]')!.textContent).toBe('×12');
    expect(run.dataset.current).toBeDefined();
    expect(run.querySelector('[data-run-progress]')!.textContent).toBe('bar 6 of 12');
    act(() => run.click());
    expect(seek).toHaveBeenCalledWith(8);
  });

  it('shows every bar as played with Fold repeats off, and remembers it', () => {
    repeatSong();
    render();
    act(() => expand().click());
    const toggle = [...dialog()!.querySelectorAll('label')].find((l) => l.textContent === 'Fold repeats')!.querySelector('input')!;
    expect(toggle.checked).toBe(true);
    act(() => toggle.click());
    expect(useChordsStore.getState().fold).toBe(false);
    expect(dialog()!.querySelectorAll('[data-chart-bar]').length).toBe(11);
    expect(dialog()!.querySelector('[data-ending]')).toBeNull();
    act(() => useChordsStore.getState().setFold(true));
  });
});

describe('foldRows', () => {
  it('starts a row at each section and after a full row', () => {
    const taps: TapMapEntry[] = Array.from({ length: 7 }, (_, i) =>
      i === 0 || i === 5 ? { time: i * 2, type: 'section' as const, label: i ? 'B' : 'A' } : { time: i * 2, type: 'measure' as const });
    const chords = [0, 2, 4, 6, 8, 10].map((time, i) => ({ symbol: ['C', 'D', 'E', 'F', 'G', 'A'][i], time }));
    const rows = foldRows(foldChart(buildChart(chords, taps, ts44), false).items, 8);
    expect(rows.map((r) => (r.kind === 'bars' ? r.slots.map((s) => s.bar.number) : 'free'))).toEqual([[1, 2], [3, 4], [5], [6, 7]]);
  });
});
