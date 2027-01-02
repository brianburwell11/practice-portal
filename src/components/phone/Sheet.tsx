import { useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useOnboardingStore } from '../../onboarding/onboardingStore';
import { PhonePanelContext, usePhonePanelStore } from '../../store/phonePanelStore';
import { SheetHandle } from './SheetHandle';
import { useLeaving } from './useLeaving';

interface Props {
  /** Names it for screen readers. */
  label: string;
  /** Called once it has slid away. */
  onClose: () => void;
  /** `bottom`: a menu or picker. `left`: the main menu. */
  from?: 'bottom' | 'left';
  /** Nearly the whole screen, and what's in it does its own scrolling. */
  fill?: boolean;
  /** `close` slides it away. Pass false when something else takes the focus. */
  children: (close: (refocus?: boolean) => void) => ReactNode;
}

const LOOK = {
  bottom: {
    // A tablet held upright gets the phone's sheets, kept to a readable width.
    place: 'items-end justify-center',
    panel: 'w-full tab:max-w-[600px] max-h-[85dvh] rounded-t-[22px] border-t pt-1 pb-[max(1.25rem,env(safe-area-inset-bottom))]',
    enter: 'animate-sheet-in',
    leave: 'animate-sheet-out',
  },
  left: {
    place: 'items-stretch',
    panel: 'w-[316px] tab:w-[380px] max-w-[85vw] rounded-r-[20px] border-r pt-[max(1.25rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))]',
    enter: 'animate-drawer-in',
    leave: 'animate-drawer-out',
  },
};

/**
 * A phone menu over the dimmed page: it slides in, holds the focus, and
 * closes on a tap outside, Escape, or (from the bottom) a drag on its handle.
 * It opens over the band's page, so it wears the portal's colors, not the band's.
 *
 * Under the tour, which opens sheets to show what's in them, the tour's card
 * keeps the focus and a tap outside leaves the sheet be. Inside a
 * `PhonePanelContext`, it slides away when that panel is dismissed.
 */
export function Sheet({ label, onClose, from = 'bottom', fill = false, children }: Props) {
  const backdropRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const openedFrom = useRef<HTMLElement | null>(null);
  // Whether closing hands the focus back to what opened it.
  const [refocus, setRefocus] = useState(true);
  const { leaving, leave } = useLeaving(backdropRef, () => {
    onClose();
    if (refocus) openedFrom.current?.focus();
  });
  const close = (takeBack = true) => {
    setRefocus(takeBack);
    leave();
  };
  const touring = useOnboardingStore((s) => s.tourOpen);
  const panel = useContext(PhonePanelContext);
  const dismissed = usePhonePanelStore((s) => !!panel && s.dismissing[panel]);
  useEffect(() => { if (dismissed) leave(); }, [dismissed, leave]);

  useEffect(() => {
    openedFrom.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!useOnboardingStore.getState().tourOpen) panelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      const panel = panelRef.current;
      // A dialog opened over it has the keyboard.
      if (!panel?.contains(document.activeElement)) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        leave();
      } else if (e.key === 'Tab') {
        const items = [...panel.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], input, select')];
        const first = items[0];
        const last = items[items.length - 1];
        const at = document.activeElement;
        if (e.shiftKey && (at === first || at === panel)) { e.preventDefault(); last?.focus(); }
        else if (!e.shiftKey && at === last) { e.preventDefault(); first?.focus(); }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [leave]);

  const look = LOOK[from];
  return createPortal(
    <div
      ref={backdropRef}
      className={`fixed inset-0 z-50 flex bg-black/55 ${look.place} ${leaving ? 'animate-backdrop-out pointer-events-none' : 'animate-backdrop-in'}`}
      onClick={() => { if (!touring) close(); }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal={!touring}
        aria-label={label}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className={`theme-default flex flex-col border-gray-700 bg-gray-900 overflow-hidden focus-quiet ${look.panel} ${fill ? (from === 'bottom' ? 'h-[calc(100dvh-3.5rem)] !max-h-none !pb-0 [@media(max-height:480px)]:h-dvh' : '!pb-0') : ''} ${leaving ? look.leave : look.enter}`}
        style={{ boxShadow: 'none' }}
      >
        {from === 'bottom' && <SheetHandle sheetRef={panelRef} onClose={() => close()} />}
        <div className={`flex min-h-0 flex-1 flex-col ${fill ? '' : 'overflow-y-auto overscroll-contain px-3'}`}>
          {/* A sheet opened from this one is its own panel, not this one. */}
          <PhonePanelContext.Provider value={null}>{children(close)}</PhonePanelContext.Provider>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** One row of a phone menu: its icon, what it does, and anything at the end of the line. */
export const SHEET_ROW = 'flex min-h-[52px] w-full shrink-0 items-center gap-3.5 rounded-xl px-3 text-left text-[17px] font-medium active:bg-gray-800';

export function SheetDivider() {
  return <div aria-hidden="true" className="mx-3 my-1.5 h-px shrink-0 bg-gray-700" />;
}
