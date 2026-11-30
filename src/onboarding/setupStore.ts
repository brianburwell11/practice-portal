import { create } from 'zustand';

/**
 * The owner's setup checklist: five steps from an empty band to one that can
 * practice (a song, its beat map, chords and lyrics, a setlist, the band
 * invited). Each step ticks itself off from the band's own data; this store
 * only holds what the data can't say: whether the owner put the checklist
 * away, which editor a step asked for, and whether anyone's been invited.
 */
export type SetupEditor = 'tapmap' | 'chords' | 'lyrics';

interface SetupStoreState {
  /** The header pill's popover. */
  checklistOpen: boolean;
  /** An editor a step asked for, opened once a song has loaded. */
  pending: SetupEditor | null;
  /** The editor a step opened, so it shows its first-time hint. */
  fromSetup: SetupEditor | null;
  /** Whether the band has anyone besides the owner, or an invite out. Null until asked. */
  invited: boolean | null;
  /** Bumped when this device's saved state changes, so readers re-read it. */
  rev: number;
  openChecklist: () => void;
  closeChecklist: () => void;
  toggleChecklist: () => void;
  request: (editor: SetupEditor) => void;
  clearPending: () => void;
  clearHint: () => void;
  setInvited: (invited: boolean | null) => void;
  bump: () => void;
}

export const useSetupStore = create<SetupStoreState>((set) => ({
  checklistOpen: false,
  pending: null,
  fromSetup: null,
  invited: null,
  rev: 0,
  openChecklist: () => set({ checklistOpen: true }),
  closeChecklist: () => set({ checklistOpen: false }),
  toggleChecklist: () => set((s) => ({ checklistOpen: !s.checklistOpen })),
  request: (editor) => set({ pending: editor, fromSetup: editor, checklistOpen: false }),
  clearPending: () => set({ pending: null }),
  clearHint: () => set({ fromSetup: null }),
  setInvited: (invited) => set({ invited }),
  bump: () => set((s) => ({ rev: s.rev + 1 })),
}));

/**
 * `active`: started (a band was just made, or the owner asked for it back).
 * `dismissed`: put away. `done`: every step ticked and the owner said Done.
 * Nothing saved: show it only while the band has no songs.
 */
export type SetupState = 'active' | 'dismissed' | 'done' | null;

/** Bump to show the checklist again to owners who finished it (after it changes a lot). */
const SETUP_VERSION = 1;
const setupKey = (userId: string, bandId: string) => `practice-portal.setup.v${SETUP_VERSION}:${userId}:${bandId}`;

export function readSetupState(userId: string, bandId: string): SetupState {
  try {
    const v = window.localStorage.getItem(setupKey(userId, bandId));
    return v === 'active' || v === 'dismissed' || v === 'done' ? v : null;
  } catch {
    // Storage blocked: never nag. The 0-songs rule still shows it to a new band.
    return null;
  }
}

const shownKey = (userId: string, bandId: string) => `practice-portal.setup-shown.v${SETUP_VERSION}:${userId}:${bandId}`;

/** Whether the checklist has opened by itself for this owner and band on this device (it does so once). */
export function setupShown(userId: string, bandId: string): boolean {
  try {
    return window.localStorage.getItem(shownKey(userId, bandId)) === '1';
  } catch {
    // Storage blocked: don't pop it open on every visit.
    return true;
  }
}

export function markSetupShown(userId: string, bandId: string): void {
  try {
    window.localStorage.setItem(shownKey(userId, bandId), '1');
  } catch {
    // Nothing to do.
  }
}

export function writeSetupState(userId: string, bandId: string, state: Exclude<SetupState, null>): void {
  try {
    window.localStorage.setItem(setupKey(userId, bandId), state);
  } catch {
    // Nothing to do; it goes by the 0-songs rule on this device.
  }
  useSetupStore.getState().bump();
}
