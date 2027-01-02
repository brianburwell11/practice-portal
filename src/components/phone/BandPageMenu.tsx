import { useState } from 'react';
import { Link } from 'react-router-dom';
import { HomeScreenGuide } from '../HomeScreen';
import { HelpCircleIcon, MenuIcon } from './icons';
import { ROUND } from './PageBar';
import { PhoneDrawer } from './PhoneDrawer';
import { SHEET_ROW } from './Sheet';

/**
 * The menu button on a band's pages other than the player (its plan, say), and
 * the band's drawer. What the band's admins can manage is in the player's own.
 */
export function BandPageMenu({ helpTo = '/help' }: {
  /** The Help guide for this page. */
  helpTo?: string;
}) {
  const [open, setOpen] = useState(false);
  const [homeScreenOpen, setHomeScreenOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-label="Main menu" aria-haspopup="dialog" className={ROUND}>
        <MenuIcon />
      </button>
      {open && (
        <PhoneDrawer
          onHomeScreen={() => setHomeScreenOpen(true)}
          onClose={() => setOpen(false)}
          help={(
            <Link to={helpTo} className={SHEET_ROW}>
              <HelpCircleIcon />
              Help
            </Link>
          )}
        />
      )}
      {homeScreenOpen && <HomeScreenGuide onClose={() => setHomeScreenOpen(false)} />}
    </>
  );
}
