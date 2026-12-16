import { useMemo } from 'react';
import { useBandStore } from '../store/bandStore';
import { bandTheme, DEFAULT_PAGE_BG, dockTheme } from '../utils/bandTheme';

/** The band's colors, or the band editor's unsaved preview of them. */
function useBandColors(): { background: string; accent?: string } {
  const colors = useBandStore((s) => s.previewColors ?? s.currentBand?.colors);
  const background = colors?.background ?? DEFAULT_PAGE_BG;
  const accent = colors?.accent;
  return useMemo(() => ({ background, accent }), [background, accent]);
}

/**
 * The band's background turned into a text color, gray scale and accent
 * fixes that keep every label readable. A band without colors gets the same
 * treatment on the stock navy, so its labels read on their buttons too.
 */
export function useBandTheme() {
  const colors = useBandColors();
  return useMemo(() => bandTheme(colors), [colors]);
}

/** The variables for the phone's docked player. */
export function useDockTheme() {
  const colors = useBandColors();
  return useMemo(() => dockTheme(colors), [colors]);
}
