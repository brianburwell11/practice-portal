import { useState } from 'react';
import { Link } from 'react-router-dom';
import { SignInError } from '../account/AccountMenu';
import { HomeScreenGuide } from '../HomeScreen';
import { Drawer } from './Drawer';
import { ChevronDownIcon, HelpCircleIcon, LegalIcon, MenuIcon } from './icons';
import { SHEET_ROW } from './Sheet';

const LEGAL = [
  { to: '/legal/privacy', label: 'Privacy Policy' },
  { to: '/legal/terms', label: 'Terms of Service' },
  { to: '/legal/licenses', label: 'Licenses' },
];

/** The main page's menu button on phones, and its drawer. Wider screens have these links at the bottom of the page. */
export function HomeMenu() {
  const [open, setOpen] = useState(false);
  const [homeScreenOpen, setHomeScreenOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Main menu"
        aria-haspopup="dialog"
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-gray-800 active:bg-gray-700"
      >
        <MenuIcon />
      </button>
      {open && (
        <Drawer
          onHomeScreen={() => setHomeScreenOpen(true)}
          onClose={() => setOpen(false)}
          help={() => (
            <>
              <Link to="/help" className={SHEET_ROW}>
                <HelpCircleIcon />
                Help
              </Link>
              <LegalRows />
            </>
          )}
        />
      )}
      {homeScreenOpen && <HomeScreenGuide onClose={() => setHomeScreenOpen(false)} />}
    </>
  );
}

/**
 * Phones: the main menu in the top left corner, where the home page has it,
 * for pages that are one card in the middle. A failed sign-in says so beside it.
 */
export function PhoneMenuCorner() {
  return (
    <div className="absolute left-4 top-[max(1rem,env(safe-area-inset-top))] md:hidden">
      <HomeMenu />
      <SignInError />
    </div>
  );
}

/** The legal pages, under one row that opens. */
function LegalRows() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className={SHEET_ROW}>
        <LegalIcon />
        <span className="flex-1">Legal</span>
        <span className={`text-gray-400 transition-transform motion-reduce:transition-none ${open ? 'rotate-180' : ''}`}><ChevronDownIcon /></span>
      </button>
      {open && LEGAL.map(({ to, label }) => (
        // In line with the row's words, past its icon.
        <Link key={to} to={to} className="flex min-h-11 shrink-0 items-center rounded-xl pl-12 pr-3 text-base text-gray-300 active:bg-gray-800">{label}</Link>
      ))}
    </>
  );
}
