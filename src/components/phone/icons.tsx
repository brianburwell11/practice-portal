import { useState } from 'react';
import type { ReactNode } from 'react';

/** The phone layout's drawn icons: one 2px stroke, 22px. */
function Stroke({ children, className = 'h-[22px] w-[22px]' }: { children: ReactNode; className?: string }) {
  return (
    <svg className={`shrink-0 ${className}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  );
}

export const DotsIcon = () => (
  <svg className="h-[22px] w-[22px] shrink-0" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="19" cy="12" r="2" /></svg>
);
export const PlusIcon = ({ className = 'h-5 w-5' }: { className?: string }) => (
  <svg className={`shrink-0 ${className}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
);
export const MinusIcon = () => (
  <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true"><path d="M5 12h14" /></svg>
);
export const UndoIcon = ({ className }: { className?: string }) => <Stroke className={className}><path d="M9 14L4 9l5-5" /><path d="M4 9h10a6 6 0 0 1 0 12h-3" /></Stroke>;
export const RedoIcon = ({ className }: { className?: string }) => <Stroke className={className}><path d="M15 14l5-5-5-5" /><path d="M20 9H10a6 6 0 0 0 0 12h3" /></Stroke>;
/** In a list: the one playing now. */
export const SpeakerIcon = ({ label }: { label: string }) => (
  <svg className="h-[18px] w-[18px] shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" role="img" aria-label={label}><path d="M11 5L6 9H3v6h3l5 4V5z" /><path d="M15.5 8.5a5 5 0 0 1 0 7" /></svg>
);
/** The one chosen, in a sheet. */
export const CheckIcon = () => (
  <svg className="h-[22px] w-[22px] shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12l5 5 9-10" /></svg>
);
export const PencilIcon = ({ className }: { className?: string }) => <Stroke className={className}><path d="M4 20h4L19 9l-4-4L4 16z" /><path d="M13 7l4 4" /></Stroke>;
export const CloseIcon = ({ className }: { className?: string }) => <Stroke className={className}><path d="M6 6l12 12M18 6L6 18" /></Stroke>;
/** A reorder handle: three bars, as in the platforms' own lists. */
export const GripIcon = ({ className }: { className?: string }) => <Stroke className={className}><path d="M5 8h14M5 12h14M5 16h14" /></Stroke>;
export const ImportIcon = ({ className }: { className?: string }) => <Stroke className={className}><path d="M12 3v12M7 10l5 5 5-5M4 20h16" /></Stroke>;
export const ExportIcon = ({ className }: { className?: string }) => <Stroke className={className}><path d="M12 15V3M7 8l5-5 5 5M4 20h16" /></Stroke>;
export const MenuIcon = () => <Stroke className="h-5 w-5"><path d="M4 7h16M4 12h16M4 17h16" /></Stroke>;
export const SongsIcon = () => <Stroke className="h-[18px] w-[18px]"><path d="M9 6h12M9 12h12M9 18h12M4 6h.01M4 12h.01M4 18h.01" /></Stroke>;
export const NotesIcon = ({ className }: { className?: string }) => (
  <Stroke className={className}><path d="M9 18V5l11-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="17" cy="16" r="3" /></Stroke>
);
export const ChevronDownIcon = ({ className }: { className?: string }) => <Stroke className={className}><path d="M6 9l6 6 6-6" /></Stroke>;
export const ChevronRightIcon = () => <Stroke><path d="M9 6l6 6-6 6" /></Stroke>;
export const HelpCircleIcon = () => (
  <Stroke><circle cx="12" cy="12" r="9" /><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V14" /><path d="M12 17.5h.01" /></Stroke>
);
export const HomeScreenIcon = () => <Stroke><rect x="6" y="2" width="12" height="20" rx="2.5" /><path d="M12 8v6M9 11h6M11 18.5h2" /></Stroke>;
export const LegalIcon = () => <Stroke><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5M9 13h6M9 17h6" /></Stroke>;
export const CloudIcon = () => <Stroke><path d="M7 18a5 5 0 1 1 .9-9.9A6 6 0 0 1 19 10a4 4 0 0 1 0 8" /><path d="M12 12v7M9 16l3 3 3-3" /></Stroke>;
export const BookmarkIcon = () => <Stroke><path d="M6 3h12v18l-6-4-6 4z" /></Stroke>;
export const LoopIcon = () => <Stroke><path d="M17 2l3 3-3 3" /><path d="M4 11V9a4 4 0 0 1 4-4h12" /><path d="M7 22l-3-3 3-3" /><path d="M20 13v2a4 4 0 0 1-4 4H4" /></Stroke>;
export const MixerIcon = () => <Stroke><path d="M6 4v16M12 4v16M18 4v16" /><path d="M4 14h4M10 8h4M16 16h4" /></Stroke>;
export const SaveIcon = () => <Stroke><path d="M5 3h11l5 5v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z" /><path d="M7 3v5h8V3M7 21v-8h10v8" /></Stroke>;
export const MetronomeIcon = ({ className }: { className?: string }) => <Stroke className={className}><path d="M9.5 3h5L19 21H5z" /><path d="M6.2 16h11.6M12 16l6.5-10" /></Stroke>;
/** Sound waves beside the speaker: none when silent, one up to 50%, two up to 100%, three above. */
export function volumeWaves(volume: number): number {
  if (volume <= 0) return 0;
  return volume <= 0.5 ? 1 : volume <= 1 ? 2 : 3;
}

const VOLUME_WAVES = [
  'M17.97 9.53A3.5 3.5 0 0 1 17.97 14.47',
  'M21.07 6.98A7.5 7.5 0 0 1 21.07 17.02',
  'M24.56 4.92A11.5 11.5 0 0 1 24.56 19.08',
];
/**
 * Volume: a speaker centered in its box, with up to three sound waves for
 * `waves`. The waves reach a little past the box on the right, so the
 * speaker stays where it is however loud.
 */
export const VolumeIcon = ({ className = 'h-[22px] w-[22px]', waves = 0 }: { className?: string; waves?: number }) => (
  <svg className={`shrink-0 overflow-visible ${className}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M16 5l-5 4H8v6h3l5 4V5z" />
    {VOLUME_WAVES.slice(0, waves).map((d) => <path key={d} d={d} />)}
  </svg>
);

const Solid = ({ d, className = 'h-6 w-6' }: { d: string; className?: string }) => (
  <svg className={`shrink-0 ${className}`} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d={d} /></svg>
);
export const PreviousIcon = () => <Solid d="M7 5h2v14H7zM20 5v14L10 12z" />;
export const NextIcon = () => <Solid d="M15 5h2v14h-2zM4 5v14l10-7z" />;
export const PlayIcon = ({ className }: { className?: string }) => <Solid className={className} d="M8 5v14l11-7z" />;
export const StopIcon = ({ className }: { className?: string }) => <Solid className={className} d="M6 6h12v12H6z" />;
export const PauseIcon = () => <Solid d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" />;
export const TrashIcon = ({ className }: { className?: string }) => (
  <Stroke className={className}><path d="M4 7h16M10 7V4h4v3M6 7l1 13h10l1-13M10 11v6M14 11v6" /></Stroke>
);
/** Rename: a text cursor. */
export const RenameIcon = ({ className }: { className?: string }) => (
  <Stroke className={className}><path d="M4 7V5h10v2M9 5v14M7 19h4M16 9h4M18 9v10M16 19h4" /></Stroke>
);
/** Settings for a panel: sheet music, chords, the speed controls. */
export const GearIcon = ({ className = 'h-4 w-4' }: { className?: string }) => (
  <Stroke className={className}><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" /></Stroke>
);
/** More actions, upright: the kebab. */
export const KebabIcon = ({ className = 'h-5 w-5' }: { className?: string }) => (
  <svg className={`shrink-0 ${className}`} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="12" cy="5" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="12" cy="19" r="2" /></svg>
);
/** Nudge a loop end earlier or later. */
export const NudgeEarlierIcon = ({ className }: { className?: string }) => <Stroke className={className}><path d="M15 6l-6 6 6 6" /></Stroke>;
export const NudgeLaterIcon = ({ className }: { className?: string }) => <Stroke className={className}><path d="M9 6l6 6-6 6" /></Stroke>;
/**
 * A passage: outline when the loop isn't saved, filled once it is. The fill
 * is a second shape that grows out of the center (index.css .star-fill), and
 * the star glows as it fills, but only for a change, never on first show.
 */
export function StarIcon({ filled = false, className = 'h-[22px] w-[22px]' }: { filled?: boolean; className?: string }) {
  // Counted in render (React's "previous value" pattern): each new fill gets a fresh glow.
  const [was, setWas] = useState(filled);
  const [fills, setFills] = useState(0);
  if (was !== filled) {
    setWas(filled);
    if (filled) setFills((n) => n + 1);
  }
  const glow = filled && fills > 0 ? (fills % 2 ? 'star-glow-a' : 'star-glow-b') : '';
  return (
    <svg className={`shrink-0 ${glow} ${className}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden="true">
      <path className="star-fill" data-on={filled} d={STAR} fill="currentColor" stroke="none" />
      <path d={STAR} />
    </svg>
  );
}
const STAR = 'M12 3l2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z';
