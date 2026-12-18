import { Link } from 'react-router-dom';
import practicePortalLogo from '../assets/practice-portal-logo.png';
import { useBandStore } from '../store/bandStore';
import { safeHref } from '../utils/url';
import { SetlistDropdown, SetlistNav } from './song-select/SongList';
import { CurrentSongOfflineToggle } from '../offline/OfflineToggle';
import { SyncStatus } from '../offline/SyncStatus';
import { AccountMenu } from './account/AccountMenu';
import { HelpButton } from '../onboarding/Onboarding';
import { SetupPill } from '../onboarding/SetupPill';
import { NewSongPill } from '../onboarding/NewSongSteps';

/** Practice Portal's mark and the band's logo or name. */
export function BandMarks({ className }: { className: string }) {
  const currentBand = useBandStore((s) => s.currentBand);
  return (
    <>
      {/* Practice Portal's own mark: back to the band picker. */}
      <Link
        to="/"
        title="Practice Portal home"
        className="inline-block shrink-0 origin-left transition-transform hover:scale-105 motion-safe:active:scale-95"
      >
        {/* A soft shadow lifts the mark off any band's colours. */}
        <img
          src={practicePortalLogo}
          alt="Practice Portal home"
          className="h-8 md:h-10 w-auto drop-shadow-[0_2px_4px_rgba(0,0,0,0.35)]"
        />
      </Link>
      {(() => {
        // The page's one H1: the band's logo (its alt text is the name) or its name.
        const name = currentBand?.logo ? (
          <img
            src={currentBand.logo}
            alt={currentBand.name}
            className="h-8 md:h-10 max-w-[45vw] md:max-w-none object-contain"
          />
        ) : (
          currentBand?.name ?? 'Practice Portal'
        );
        return (
          <h1 className={currentBand?.logo ? 'flex min-w-0' : `tracking-tight truncate ${className}`}>
            {currentBand?.website ? (
              <a
                href={safeHref(currentBand.website)}
                target="_blank"
                rel="noopener noreferrer"
                title={currentBand.website}
                className="inline-block origin-left transition-transform hover:scale-105"
              >
                {name}
              </a>
            ) : (
              name
            )}
          </h1>
        );
      })()}
    </>
  );
}

interface Props {
  /** An editor fills the page: the pickers and most controls step aside. */
  editorFocus: boolean;
  isDesktop: boolean;
}

/**
 * The band page's header: the marks, the setlist and song pickers, and the
 * right-hand controls. On a phone it's only over an editor (band settings
 * included), so without the pickers; otherwise a phone has `PhoneHeader`.
 */
export function BandHeader({ editorFocus, isDesktop }: Props) {
  const currentBand = useBandStore((s) => s.currentBand);
  return (
    <header
      className="px-3 py-2 md:px-4 md:py-3 border-b border-gray-700 flex items-center gap-y-1.5 relative"
      style={{ borderColor: 'color-mix(in srgb, var(--band-accent, #374151) 40%, transparent)' }}
    >
      {/* Phones: takes what's left of the top row and shortens the name, so the
          controls on the right never wrap onto a row of their own. */}
      <div className="flex items-center gap-2 md:gap-3 min-w-0 flex-1 md:flex-initial">
        <BandMarks className="text-base md:text-lg font-semibold" />
      </div>
      {!editorFocus && isDesktop && (
        // In the flow between the band and the right-hand group, not
        // absolutely centered: centering on the page let the pickers
        // slide over the right-hand group on tablets.
        <div className="flex flex-1 min-w-0 items-center justify-center gap-2 px-3 lg:px-4">
          {/* The setlist picker sits with the song picker: it decides which songs that one lists. */}
          <SetlistDropdown className="min-w-0 max-w-[12rem] px-3" />
          <SetlistNav />
          <CurrentSongOfflineToggle />
        </div>
      )}
      {/* One right-aligned group; it never shrinks, the pickers do. */}
      <div className="ml-auto shrink-0 flex items-center gap-2 md:gap-3">
        {/* Here, not by the song picker, so it shows (and can ask about
            a conflict) while an editor fills the page. */}
        <SyncStatus />
        {!editorFocus && <SetupPill />}
        {!editorFocus && <NewSongPill isDesktop={isDesktop} />}
        {!editorFocus && <HelpButton />}
        <AccountMenu bandId={currentBand?.id} />
      </div>
    </header>
  );
}
