import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import { useDockTheme } from '../../hooks/useBandTheme';
import { useTransportStore } from '../../store/transportStore';
import { formatTime } from '../../utils/formatTime';

/** The phone's bottom panel, in a deep shade of the band's color: the player, or an editor's controls. */
export function Dock({ label, trayOpen = false, children }: {
  /** Names it for screen readers. */
  label: string;
  /** A tray sits on top of it, so its corners are square. */
  trayOpen?: boolean;
  children: ReactNode;
}) {
  const dock = useDockTheme();

  // Its height, for what floats above it (toasts, "Undo").
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const root = document.documentElement;
    // One opened over another (the sheet music's player over the page's) hands it back on closing.
    const before = root.style.getPropertyValue('--phone-dock');
    const ro = new ResizeObserver(() => root.style.setProperty('--phone-dock', `${el.offsetHeight}px`));
    ro.observe(el);
    return () => {
      ro.disconnect();
      if (before) root.style.setProperty('--phone-dock', before);
      else root.style.removeProperty('--phone-dock');
    };
  }, []);

  return (
    <section
      ref={ref}
      aria-label={label}
      className={`relative z-30 shrink-0 px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3 [@media(max-height:480px)]:pb-[max(0.25rem,env(safe-area-inset-bottom))] [@media(max-height:480px)]:pt-1 ${trayOpen ? '' : 'rounded-t-[18px]'}`}
      style={{ ...(dock as CSSProperties), backgroundColor: 'var(--band-bg)', color: 'var(--band-ink)' }}
    >
      {children}
    </section>
  );
}

export function SongTime() {
  const position = useTransportStore((s) => formatTime(s.position));
  const duration = useTransportStore((s) => formatTime(s.duration));
  return <span>{position} / {duration}</span>;
}
