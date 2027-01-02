import type { ReactNode } from 'react';
import { CloseIcon } from './icons';

/** A round button in a phone page's top row. */
export const ROUND = 'flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-gray-800 active:bg-gray-700 disabled:opacity-40';

/**
 * A phone page's top row, hidden on wider screens: a round button on the left
 * (the main menu, or a way out), the page's title, and anything on the right.
 * It stays at the top while the page scrolls.
 */
export function PageBar({ lead, title, subtitle, trail, center = false, heading = true }: {
  lead: ReactNode;
  title: ReactNode;
  /** Under the title, smaller. */
  subtitle?: ReactNode;
  trail?: ReactNode;
  /** Title in the middle, as in the editors. Otherwise beside `lead`, as on the main pages. */
  center?: boolean;
  /** The title is the page's H1. Off where the page has its own. */
  heading?: boolean;
}) {
  const Title = heading ? 'h1' : 'span';
  return (
    <header className="sticky top-0 z-20 flex shrink-0 items-center gap-3 bg-page px-4 pb-2 pt-[max(0.875rem,env(safe-area-inset-top))] md:hidden">
      {lead}
      <div className={`flex min-w-0 flex-1 flex-col ${center ? 'items-center text-center' : ''}`}>
        <Title className={center
          ? 'max-w-full truncate text-[17px] font-semibold text-gray-100'
          : 'text-xl font-bold leading-tight text-balance text-gray-100'}
        >
          {title}
        </Title>
        {subtitle && <span className="max-w-full truncate text-[13px] text-gray-400">{subtitle}</span>}
      </div>
      {/* Keeps a centered title in the middle when only one side has a button. */}
      {trail ?? (center && <span aria-hidden className="w-11 shrink-0" />)}
    </header>
  );
}

/** Leaves a task page: back where it was opened from, once anything unsaved is settled. */
export function CloseButton({ label, onClick, disabled }: { label: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} aria-label={label} className={ROUND}>
      <CloseIcon />
    </button>
  );
}
