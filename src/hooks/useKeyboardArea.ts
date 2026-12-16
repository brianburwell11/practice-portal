import { useEffect, useState } from 'react';

/** Less than this covered is the browser's own bars, not a keyboard. */
const KEYBOARD_MIN = 150;

/**
 * What's left of the screen while the on-screen keyboard is up, or null.
 * Phones lay the keyboard over the page instead of making room for it, so
 * what has to stay in reach is sized to this.
 */
export function useKeyboardArea(active: boolean): { top: number; height: number } | null {
  const [area, setArea] = useState<{ top: number; height: number } | null>(null);
  useEffect(() => {
    const view = window.visualViewport;
    if (!active || !view) return;
    const measure = () => {
      // Pinch zoom shrinks it too.
      const up = view.scale < 1.05 && document.documentElement.clientHeight - view.height > KEYBOARD_MIN;
      setArea((a) => {
        if (!up) return null;
        return a && a.top === view.offsetTop && a.height === view.height ? a : { top: view.offsetTop, height: view.height };
      });
    };
    measure();
    view.addEventListener('resize', measure);
    view.addEventListener('scroll', measure);
    return () => {
      view.removeEventListener('resize', measure);
      view.removeEventListener('scroll', measure);
    };
  }, [active]);
  return active ? area : null;
}
