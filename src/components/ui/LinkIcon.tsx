/**
 * A chain link: the guest link wherever it's copied or shared (the ribbon's
 * Setlist menu, the setlist home page, Members & Sharing), and links in
 * general. One color, sized by `className`.
 */
export function LinkIcon({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg className={`shrink-0 ${className}`} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6.5 9.5 9.5 6.5M7 4.5l1-1a2.83 2.83 0 0 1 4 4l-1 1M9 11.5l-1 1a2.83 2.83 0 0 1-4-4l1-1" />
    </svg>
  );
}
