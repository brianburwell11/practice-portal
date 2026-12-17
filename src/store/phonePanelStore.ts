import { createContext } from 'react';
import { create } from 'zustand';

/**
 * The phone's panels over the band page: the song list (over the lyrics or
 * chords), jumping to a spot, the speed tray, the mixer and the main menu.
 * Held here, not in the components that open them, so the tour can open each
 * one it talks about and put it away again.
 */
export type PhonePanel = 'songs' | 'jump' | 'speed' | 'mixer' | 'menu';

type Flags = Record<PhonePanel, boolean>;
const NONE: Flags = { songs: false, jump: false, speed: false, mixer: false, menu: false };

interface PhonePanelState {
  open: Flags;
  /** Asked to slide away: the panel animates out, then calls `hide`. */
  dismissing: Flags;
  show: (p: PhonePanel) => void;
  hide: (p: PhonePanel) => void;
  toggle: (p: PhonePanel) => void;
  /** Slide `p` away (the tour, done with it). The speed tray animates out on `open` alone. */
  dismiss: (p: PhonePanel) => void;
}

export const usePhonePanelStore = create<PhonePanelState>((set) => ({
  open: NONE,
  dismissing: NONE,
  show: (p) => set((s) => ({ open: { ...s.open, [p]: true }, dismissing: { ...s.dismissing, [p]: false } })),
  hide: (p) => set((s) => ({ open: { ...s.open, [p]: false }, dismissing: { ...s.dismissing, [p]: false } })),
  toggle: (p) => set((s) => ({ open: { ...s.open, [p]: !s.open[p] }, dismissing: { ...s.dismissing, [p]: false } })),
  dismiss: (p) => set((s) => (
    !s.open[p] ? s
      : p === 'speed' ? { open: { ...s.open, speed: false } }
        : { dismissing: { ...s.dismissing, [p]: true } }
  )),
}));

/** Which panel a `Sheet` is, so it slides away when that panel is dismissed. */
export const PhonePanelContext = createContext<PhonePanel | null>(null);
