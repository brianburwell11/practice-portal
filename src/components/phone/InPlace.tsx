import type { ReactNode } from 'react';
import { ChevronRightIcon } from './icons';

/** Another view in a sheet's place, with the way back, so one sheet never opens on top of another. */
export function InPlace({ title, backTo, onBack, children }: { title: string; backTo: string; onBack: () => void; children: ReactNode }) {
  return (
    <>
      <button type="button" onClick={onBack} aria-label={`${title}. Back to ${backTo}`} className="mx-2 flex h-[60px] shrink-0 items-center gap-1.5 rounded-xl pr-3 text-left text-[22px] font-bold tracking-[-0.02em] active:bg-gray-800">
        <span className="rotate-180"><ChevronRightIcon /></span>
        <span className="truncate">{title}</span>
      </button>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-[max(1.25rem,env(safe-area-inset-bottom))]">{children}</div>
    </>
  );
}
