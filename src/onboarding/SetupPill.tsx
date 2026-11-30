import { useEffect, useRef } from 'react';
import { SetupChecklist } from './SetupChecklist';
import { useBandStore } from '../store/bandStore';
import { useSessionStore } from '../store/sessionStore';
import { markSetupShown, setupShown, useSetupStore } from './setupStore';
import { SETUP_ORDER, useSetupProgress, useSetupVisible } from './useSetupProgress';

/**
 * The header's "Setup 2/5": the owner's checklist from anywhere on the band
 * page, as a popover. It opens by itself the first time, and is gone once
 * setup is done or put away.
 */
export function SetupPill() {
  const { visible } = useSetupVisible();
  const progress = useSetupProgress();
  const open = useSetupStore((s) => s.checklistOpen);
  const toggle = useSetupStore((s) => s.toggleChecklist);
  const close = useSetupStore((s) => s.closeChecklist);
  const openChecklist = useSetupStore((s) => s.openChecklist);
  const bandId = useBandStore((s) => s.currentBand?.id);
  const userId = useSessionStore((s) => s.user?.id);
  const wrapRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      close();
      buttonRef.current?.focus();
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, close]);

  // The first time, it opens by itself: a beat after the page settles.
  useEffect(() => {
    if (!visible || !userId || !bandId || setupShown(userId, bandId)) return;
    const t = window.setTimeout(() => {
      markSetupShown(userId, bandId);
      openChecklist();
    }, 500);
    return () => window.clearTimeout(t);
  }, [visible, userId, bandId, openChecklist]);

  // Hidden, it can't be left open to reappear later.
  useEffect(() => {
    if (!visible) close();
  }, [visible, close]);

  if (!visible) return null;

  const total = SETUP_ORDER.length;
  const ready = !progress.next;

  return (
    <div ref={wrapRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        onClick={toggle}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={ready ? 'Setup: all done' : `Setup: ${progress.doneCount} of ${total} done`}
        data-help="Your band's setup steps"
        className={`shrink-0 h-9 rounded-full pl-2.5 pr-3 flex items-center gap-2 text-sm transition-colors ${
          open ? 'bg-blue-600 hover:bg-blue-500 text-accent-ink' : 'bg-gray-800 hover:bg-gray-700 text-gray-200'
        }`}
      >
        {/* Five ticks, one per step: the count in a glance, small enough for phones. */}
        <span className="flex gap-0.5" aria-hidden>
          {SETUP_ORDER.map((id) => (
            <span
              key={id}
              className={`h-3 w-1 rounded-full transition-colors duration-300 ${
                progress.done[id] ? (open ? 'bg-current' : 'bg-blue-500') : open ? 'bg-current opacity-35' : 'bg-gray-600'
              }`}
            />
          ))}
        </span>
        <span className="hidden sm:inline">Setup</span>
        <span className="tabular-nums">
          {progress.doneCount}/{total}
        </span>
      </button>
      {open && (
        <div
          role="dialog"
          aria-label="Band setup"
          className="fixed left-4 right-4 top-16 z-[60] md:absolute md:left-auto md:right-0 md:top-full md:mt-2 md:w-96 motion-safe:animate-dialog-in"
        >
          <SetupChecklist />
        </div>
      )}
    </div>
  );
}
