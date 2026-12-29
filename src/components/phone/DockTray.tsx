import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useOnboardingStore } from '../../onboarding/onboardingStore';
import { SheetHandle } from './SheetHandle';
import { useLeaving } from './useLeaving';

interface Props {
  open: boolean;
  onClose: () => void;
  /** Names it for screen readers. */
  label: string;
  /** In the band's colors, on the page's background, not the portal's: the
   *  mixer, whose strips are drawn for the band's page. */
  bandColors?: boolean;
  children: ReactNode;
}

/** A tray on top of the player, leaving the waveform and its controls in reach: speed. */
export function DockTray(props: Props) {
  const [shown, setShown] = useState(props.open);
  if (props.open && !shown) setShown(true);
  return shown ? <Tray {...props} onGone={() => setShown(false)} /> : null;
}

function Tray({ open, onClose, label, bandColors = false, children, onGone }: Props & { onGone: () => void }) {
  const rootRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const { leaving, leave } = useLeaving(rootRef, onGone);
  // Under the tour, which opens the tray to show it, a tap outside leaves it be.
  const touring = useOnboardingStore((s) => s.tourOpen);
  useEffect(() => { if (!open) leave(); }, [open, leave]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Not while a dialog or menu opened from here has the keyboard.
      if (e.key === 'Escape' && !document.querySelector('[aria-modal="true"]')) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div ref={rootRef} className={`absolute inset-0 z-40 ${leaving ? 'pointer-events-none' : ''}`}>
      <div className={`absolute inset-0 bg-black/55 ${leaving ? 'animate-backdrop-out' : 'animate-backdrop-in'}`} onClick={touring ? undefined : onClose} />
      <section
        ref={panelRef}
        aria-label={label}
        className={`${bandColors ? '' : 'theme-default bg-gray-900'} absolute inset-x-0 bottom-0 flex flex-col rounded-t-[22px] border-t border-gray-700 pt-1 ${leaving ? 'animate-sheet-out' : 'animate-sheet-in'}`}
        style={bandColors ? { boxShadow: 'none', backgroundColor: 'var(--band-bg, var(--color-page))' } : { boxShadow: 'none' }}
      >
        <SheetHandle sheetRef={panelRef} onClose={onClose} />
        {children}
      </section>
    </div>
  );
}
