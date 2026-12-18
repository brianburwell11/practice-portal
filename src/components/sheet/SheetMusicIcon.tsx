import { NotesIcon } from '../phone/icons';

/**
 * Sheet music: the same beamed notes the phone's sheet music button shows, so
 * desktop and phone match. Sized by `className`.
 */
export function SheetMusicIcon({ className = 'w-7 h-7' }: { className?: string }) {
  return <NotesIcon className={className} />;
}
