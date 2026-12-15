import { type ReactNode, type Ref } from 'react';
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

/** Phones: the top row's round icon buttons, the size and fill of Help. */
const PHONE_ICON_BUTTON = 'size-9 !min-h-0 !min-w-0 !p-0 !rounded-full bg-gray-800 hover:bg-gray-700 hover:opacity-100 !transition-[background-color,transform] duration-100 motion-safe:active:scale-90';

interface Props {
  headerRef?: Ref<HTMLElement>;
  /** Phones with the page scrolling as one: the header pins to the top. */
  phonePageScroll: boolean;
  /** An editor fills the page: the pickers and most controls step aside. */
  editorFocus: boolean;
  isDesktop: boolean;
  /** The phone's ☰ menu, when there's anything in it. */
  phoneAdminMenu?: ReactNode;
}

/** The band page's header: the marks, the setlist and song pickers, and the right-hand controls. */
export function BandHeader({ headerRef, phonePageScroll, editorFocus, isDesktop, phoneAdminMenu }: Props) {
  const currentBand = useBandStore((s) => s.currentBand);
  return (
    <header
      ref={headerRef}
      data-phone-pin
      className={`px-3 py-2 md:px-4 md:py-3 border-b border-gray-700 flex flex-wrap items-center gap-y-1.5 md:relative ${
        phonePageScroll ? 'sticky top-0 z-30' : ''
      }`}
      style={{
        borderColor: 'color-mix(in srgb, var(--band-accent, #374151) 40%, transparent)',
        ...(phonePageScroll ? { backgroundColor: 'var(--band-bg, var(--color-page))' } : {}),
      }}
    >
      {/* Phones: takes what's left of the top row and shortens the name, so the
          controls on the right never wrap onto a row of their own. */}
      <div className="flex items-center gap-2 md:gap-3 min-w-0 flex-1 md:flex-initial">
        {/* Phones: the ☰ menu leads the row, where a menu is expected, with
            the account at the other end. */}
        {phoneAdminMenu}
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
            <h1 className={currentBand?.logo ? 'flex min-w-0' : 'text-base md:text-lg font-semibold tracking-tight truncate'}>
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
      </div>
      {!editorFocus && (
        // In the flow between the band and the right-hand group, not
        // absolutely centered: centering on the page let the pickers
        // slide over the right-hand group on tablets.
        <div className="w-full order-last flex items-center gap-2 md:w-auto md:order-none md:flex-1 md:min-w-0 md:justify-center md:px-3 lg:px-4">
          {/* The setlist picker sits with the song picker: it decides which songs that one lists. */}
          <SetlistDropdown className="shrink-0 max-w-[36%] px-2 max-md:h-10 md:shrink md:min-w-0 md:max-w-[12rem] md:px-3" />
          <SetlistNav />
          {/* Phones: in the top row instead, so the song picker keeps its width. */}
          {isDesktop && <CurrentSongOfflineToggle />}
        </div>
      )}
      {/* One right-aligned group; it never shrinks, the pickers do. */}
      <div className="ml-auto shrink-0 flex items-center gap-2 md:gap-3">
        {/* Here, not by the song picker, so it shows (and can ask about
            a conflict) while an editor fills the page. */}
        <SyncStatus />
        {!editorFocus && !isDesktop && <CurrentSongOfflineToggle className={PHONE_ICON_BUTTON} />}
        {!editorFocus && <SetupPill />}
        {!editorFocus && <NewSongPill isDesktop={isDesktop} />}
        {!editorFocus && <HelpButton />}
        <AccountMenu bandId={currentBand?.id} />
      </div>
    </header>
  );
}
