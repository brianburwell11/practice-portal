import { useDialogStore, type Toast } from '../../store/dialogStore';
import { Modal } from './Modal';
import { OutOfRoomDialog } from '../billing/OutOfRoomDialog';

/** Renders `confirmDialog()`, `toast()` and `showOutOfRoom()`. Mounted once, in main.tsx. */
export function DialogHost() {
  const { toasts, pending, dismissToast, settleConfirm } = useDialogStore();

  return (
    <>
      <OutOfRoomDialog />
      {pending && (
        // Over the full screen views (z-90), so a question asked from one shows.
        <Modal onClose={() => settleConfirm(false)} title={pending.title} zClassName="z-[92]">
          {pending.message && <p className="text-sm text-gray-300">{pending.message}</p>}
          <div className="flex justify-end gap-3">
            <button
              onClick={() => settleConfirm(false)}
              className="px-4 py-2 bg-gray-700 hover:bg-gray-600 rounded text-sm text-gray-100"
            >
              {pending.cancelLabel ?? 'Cancel'}
            </button>
            <button
              autoFocus
              onClick={() => settleConfirm(true)}
              className={`px-4 py-2 rounded text-sm font-medium text-white ${
                pending.danger ? 'bg-red-600 hover:bg-red-500' : 'bg-blue-600 hover:bg-blue-500'
              }`}
            >
              {pending.confirmLabel ?? 'OK'}
            </button>
          </div>
        </Modal>
      )}

      <ToastStack
        toasts={toasts.filter((t) => t.tone !== 'success')}
        onDismiss={dismissToast}
        className="bottom-[calc(var(--phone-dock,0px)+1rem)] max-w-sm"
      />
      <ToastStack
        toasts={toasts.filter((t) => t.tone === 'success')}
        onDismiss={dismissToast}
        className="top-[max(0.5rem,env(safe-area-inset-top))] max-w-xs"
      />
    </>
  );
}

const TONE_CLASS: Record<Toast['tone'], string> = {
  info: 'bg-gray-800 border-gray-600 text-gray-100',
  error: 'bg-red-900/95 border-red-700 text-red-100',
  success: 'bg-green-700 border-green-400 text-white font-semibold animate-toast-in',
};

function ToastStack({ toasts, onDismiss, className }: { toasts: Toast[]; onDismiss: (id: number) => void; className: string }) {
  return (
    <div
      aria-live="polite"
      // Over the full screen views (z-90) and the dialogs, under the help labels.
      className={`fixed left-1/2 -translate-x-1/2 z-[93] flex flex-col items-center gap-2 w-[calc(100%-2rem)] pointer-events-none ${className}`}
    >
      {toasts.map((t) => (
        <div
          key={t.id}
          role={t.tone === 'error' ? 'alert' : 'status'}
          className={`pointer-events-auto w-full flex items-start gap-3 rounded-lg px-4 py-3 text-sm shadow-xl border ${TONE_CLASS[t.tone]}`}
        >
          {t.tone === 'success' && (
            <svg className="mt-0.5 shrink-0" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <polyline points="20 6 9 17 4 12" />
            </svg>
          )}
          <span className="flex-1">{t.message}</span>
          <button
            onClick={() => onDismiss(t.id)}
            aria-label="Dismiss"
            className={t.tone === 'success' ? 'text-white/80 hover:text-white' : 'text-gray-400 hover:text-white'}
          >
            &times;
          </button>
        </div>
      ))}
    </div>
  );
}
