import { useEffect, useState } from 'react';
import type { Menu } from '../../admin/AdminRibbon';
import { SyncStatus } from '../../offline/SyncStatus';
import { NewSongPill } from '../../onboarding/NewSongSteps';
import { SetupPill } from '../../onboarding/SetupPill';
import { PhonePanelContext, usePhonePanelStore } from '../../store/phonePanelStore';
import { SignInError } from '../account/AccountMenu';
import { BandMarks } from '../BandHeader';
import { HomeScreenGuide } from '../HomeScreen';
import { MenuIcon, SongsIcon } from './icons';
import { PhoneDrawer } from './PhoneDrawer';

/** The phone's top row: the main menu, the band, and anything that needs a word (syncing, setup). */
export function PhoneHeader({ bandMenu, onSongs }: {
  bandMenu?: Menu;
  /** Opens the song list over the lyrics or chords. Left out while the list itself is showing. */
  onSongs?: () => void;
}) {
  const menuOpen = usePhonePanelStore((s) => s.open.menu);
  const { show, hide } = usePhonePanelStore.getState();
  // Opened from here, so it goes with the header (an editor taking the page, say).
  useEffect(() => () => usePhonePanelStore.getState().hide('menu'), []);
  const [homeScreenOpen, setHomeScreenOpen] = useState(false);
  return (
    <header className="flex shrink-0 items-center gap-3 px-4 pb-2 pt-[max(0.875rem,env(safe-area-inset-top))]">
      <button
        type="button"
        onClick={() => show('menu')}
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
        {!onSongs && <SetupPill />}
        <NewSongPill isDesktop={false} />
        {onSongs && (
          <button type="button" onClick={onSongs} aria-haspopup="dialog" data-tour="phone-songs" className="flex h-11 items-center gap-2 rounded-full bg-gray-800 pl-3.5 pr-4 text-[15px] font-semibold active:bg-gray-700">
            <SongsIcon />
            Songs
          </button>
        )}
      </div>
      <SignInError />
      {menuOpen && (
        <PhonePanelContext.Provider value="menu">
          <PhoneDrawer bandMenu={bandMenu} onHomeScreen={() => setHomeScreenOpen(true)} onClose={() => hide('menu')} />
        </PhonePanelContext.Provider>
      )}
      {homeScreenOpen && <HomeScreenGuide onClose={() => setHomeScreenOpen(false)} />}
    </header>
  );
}
