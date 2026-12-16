import { useState } from 'react';
import type { Menu } from '../../admin/AdminRibbon';
import { SyncStatus } from '../../offline/SyncStatus';
import { NewSongPill } from '../../onboarding/NewSongSteps';
import { SetupPill } from '../../onboarding/SetupPill';
import { SignInError } from '../account/AccountMenu';
import { BandMarks } from '../BandHeader';
import { HomeScreenGuide } from '../HomeScreen';
import { MenuIcon } from './icons';
import { PhoneDrawer } from './PhoneDrawer';

/** The phone's top row: the main menu, the band, and anything that needs a word (syncing, setup). */
export function PhoneHeader({ bandMenu }: { bandMenu?: Menu }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [homeScreenOpen, setHomeScreenOpen] = useState(false);
  return (
    <header className="flex shrink-0 items-center gap-3 px-4 pb-2 pt-[max(0.875rem,env(safe-area-inset-top))]">
      <button
        type="button"
        onClick={() => setMenuOpen(true)}
        aria-label="Main menu"
        aria-haspopup="dialog"
        data-tour="phone-menu"
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-gray-800 active:bg-gray-700"
      >
        <MenuIcon />
      </button>
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <BandMarks className="text-xl font-bold" />
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <SyncStatus />
        <SetupPill />
        <NewSongPill isDesktop={false} />
      </div>
      <SignInError />
      {menuOpen && <PhoneDrawer bandMenu={bandMenu} onHomeScreen={() => setHomeScreenOpen(true)} onClose={() => setMenuOpen(false)} />}
      {homeScreenOpen && <HomeScreenGuide onClose={() => setHomeScreenOpen(false)} />}
    </header>
  );
}
