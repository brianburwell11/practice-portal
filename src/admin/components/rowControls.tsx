import type { usePointerReorder } from './usePointerReorder';
import { CloseIcon, GripIcon } from '../../components/phone/icons';

/*
 * The song forms' row controls (Add song, Edit song). Sized for a finger on
 * touch screens (44px) and kept compact with a mouse.
 */

/** A text field inside a row (stem name, link title). */
export const ROW_FIELD = 'min-w-0 rounded border border-gray-600 bg-gray-700 px-2 py-1 text-sm focus:border-blue-500 focus:outline-none pointer-coarse:py-2';

/** A row's small square button (preview, remove). */
export const ROW_BUTTON = 'flex size-8 shrink-0 items-center justify-center rounded text-gray-500 disabled:opacity-50 pointer-coarse:size-11';

/** A plain gray button (Back, Add stem). */
export const BUTTON = 'rounded bg-gray-700 px-4 py-2 text-sm hover:bg-gray-600 disabled:opacity-50 pointer-coarse:py-2.5';

/** The page's main button. */
export const PRIMARY_BUTTON = 'rounded bg-blue-600 px-4 py-2 text-sm font-medium text-accent-ink hover:bg-blue-500 disabled:bg-gray-700 disabled:text-gray-500 pointer-coarse:py-2.5';

/**
 * The form's Back/Next or Save row. On phones and tablets it stays at the
 * bottom of the screen while the form scrolls under it; with a mouse it sits
 * after the form, as before.
 */
export const ACTION_BAR = 'flex items-center gap-3 max-md:sticky max-md:bottom-0 max-md:z-10 max-md:-mx-4 max-md:border-t max-md:border-gray-800 max-md:bg-page max-md:px-4 max-md:pt-3 max-md:pb-[max(0.75rem,env(safe-area-inset-bottom))] tab:sticky tab:bottom-0 tab:z-10 tab:-mx-4 tab:border-t tab:border-gray-800 tab:bg-page tab:px-4 tab:pt-3 tab:pb-[max(0.75rem,env(safe-area-inset-bottom))]';

/** Removes a row. */
export function RemoveButton({ label, onClick, disabled }: { label: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} aria-label={label} title={label} className={`${ROW_BUTTON} hover:text-red-400`}>
      <CloseIcon className="h-4 w-4" />
    </button>
  );
}

/** A row's reorder handle. */
export function GripHandle({ label, ...props }: { label: string } & ReturnType<ReturnType<typeof usePointerReorder>['handleProps']>) {
  return (
    <button
      type="button"
      aria-label={label}
      title="Drag to reorder"
      className="flex h-8 w-6 shrink-0 cursor-grab touch-none select-none items-center justify-center rounded text-gray-600 hover:text-gray-400 active:cursor-grabbing pointer-coarse:h-11 pointer-coarse:w-9"
      {...props}
    >
      <GripIcon className="h-4 w-4" />
    </button>
  );
}
