import { create } from 'zustand';
import type { ReactNode } from 'react';

/**
 * App-wide feedback: short toasts, and a confirm dialog that stands in for
 * `window.confirm`. `<DialogHost />` (mounted once, in main.tsx) renders
 * whatever is queued here.
 */

export interface Toast {
  id: number;
  /** Text, or text with an inline icon. */
  message: ReactNode;
  /** 'success' is green, at the top of the screen; the others show at the bottom. */
  tone: 'info' | 'error' | 'success';
}

export interface ConfirmOptions {
  title: string;
  message?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Red confirm button, for something that can't be undone. */
  danger?: boolean;
}

interface PendingConfirm extends ConfirmOptions {
  resolve: (ok: boolean) => void;
}

/** A band out of hours on its plan: what was being added was refused (`OutOfRoomDialog`). */
export interface OutOfRoom {
  /** The band's id as API paths use it. */
  bandId: string;
  /** The server said this person can add hours (the Owner, or a site admin on support). */
  owner: boolean;
}

interface DialogState {
  toasts: Toast[];
  pending: PendingConfirm | null;
  outOfRoom: OutOfRoom | null;
  dismissToast: (id: number) => void;
  settleConfirm: (ok: boolean) => void;
  closeOutOfRoom: () => void;
}

const TOAST_MS = 5000;
let nextId = 1;

export const useDialogStore = create<DialogState>((set, get) => ({
  toasts: [],
  pending: null,
  outOfRoom: null,
  closeOutOfRoom: () => set({ outOfRoom: null }),
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
  settleConfirm: (ok) => {
    get().pending?.resolve(ok);
    set({ pending: null });
  },
}));

/** Show a short message: at the bottom of the screen, or at the top for 'success'. */
export function toast(message: ReactNode, tone: Toast['tone'] = 'info'): void {
  const id = nextId++;
  useDialogStore.setState((s) => ({ toasts: [...s.toasts, { id, message, tone }] }));
  setTimeout(() => useDialogStore.getState().dismissToast(id), TOAST_MS);
}

/** Ask before doing something. Resolves true if the user confirms. */
export function confirmDialog(options: ConfirmOptions): Promise<boolean> {
  // A second ask while one is open answers the first with "no".
  useDialogStore.getState().pending?.resolve(false);
  return new Promise((resolve) => useDialogStore.setState({ pending: { ...options, resolve } }));
}

/** The common case: unsaved edits, about to be thrown away. */
export function confirmDiscard(message = 'You have unsaved changes.'): Promise<boolean> {
  return confirmDialog({ title: 'Discard changes?', message, confirmLabel: 'Discard', cancelLabel: 'Keep editing', danger: true });
}

/** Say the band is out of hours. Several refusals at once (a batch of stems) show one dialog. */
export function showOutOfRoom(info: OutOfRoom): void {
  useDialogStore.setState({ outOfRoom: info });
}
