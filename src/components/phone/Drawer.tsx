import { useState, type ReactNode } from 'react';
import practicePortalLogo from '../../assets/practice-portal-logo.png';
import { OFFLINE_CACHE_ENABLED } from '../../offline/offline';
import { OfflineSongs } from '../../offline/OfflineSongs';
import { useConnectivity } from '../../offline/connectivity';
import { signInHref, useSessionStore } from '../../store/sessionStore';
import { AccountItems, Avatar, GoogleMark } from '../account/AccountMenu';
import { isPhone, isStandalone, useInstallPrompt } from '../../utils/homeScreen';
import { ChevronRightIcon, CloudIcon, HomeScreenIcon } from './icons';
import { Sheet, SHEET_ROW } from './Sheet';

type Close = (refocus?: boolean) => void;

/** How syncing stands, in a word or two. */
function useSyncWords(): string {
  const { online, pending, conflicts, syncing, needsSignIn } = useConnectivity();
  if (needsSignIn) return 'Sign in to sync';
  if (conflicts.length > 0) return `${conflicts.length} to decide`;
  if (!online) return 'Offline';
  if (syncing) return 'Syncing…';
  return pending > 0 ? `${pending} waiting` : 'Up to date';
}

interface Props {
  /** The band whose page this is, for your role in it. */
  bandId?: string;
  /** Shows how to add the app to the home screen, where the browser can't do it itself. */
  onHomeScreen: () => void;
  onClose: () => void;
  /** Under the wordmark. */
  top?: (close: Close) => ReactNode;
  /** Help, and anything that goes with it. */
  help: (close: Close) => ReactNode;
  /** Right above your account. */
  foot?: ReactNode;
}

/**
 * The phone's main menu, from the left. What every page's has: songs kept offline,
 * adding the app to the home screen, help and your account.
 */
export function Drawer({ bandId, onHomeScreen, onClose, top, help, foot }: Props) {
  const [view, setView] = useState<'main' | 'offline' | 'account'>('main');
  return (
    <Sheet label="Main menu" from="left" onClose={onClose}>
      {(close) => (
        view === 'main' ? (
          <>
            {/* The wordmark: "Practice" in white and "Portal" in the logo's blue. */}
            <a href="/" className="flex items-center gap-2 px-3 pb-4 pt-1 font-brand text-2xl font-bold tracking-tight">
              <img src={practicePortalLogo} alt="" className="h-8 w-auto" />
              <span><span className="text-white">Practice</span> <span className="text-brand">Portal</span></span>
            </a>
            {top?.(close)}
            {OFFLINE_CACHE_ENABLED && <OfflineRow onClick={() => setView('offline')} />}
            {isPhone() && !isStandalone() && (
              <HomeScreenRow onClick={(install) => { close(false); (install ?? onHomeScreen)(); }} />
            )}
            {help(close)}
            <div className="min-h-4 flex-1" />
            {foot}
            <AccountRow onClick={() => setView('account')} />
          </>
        ) : (
          <>
            <button type="button" onClick={() => setView('main')} className={`${SHEET_ROW} text-xl font-bold`}>
              <span className="rotate-180"><ChevronRightIcon /></span>
              {view === 'offline' ? 'Offline songs' : 'Account'}
            </button>
            <div className="text-base">
              {view === 'offline'
                ? <OfflineSongs />
                : <AccountItems bandId={bandId} onClose={() => close(false)} inDrawer />}
            </div>
          </>
        )
      )}
    </Sheet>
  );
}

function OfflineRow({ onClick }: { onClick: () => void }) {
  const sync = useSyncWords();
  return (
    <button type="button" onClick={onClick} className={SHEET_ROW}>
      <CloudIcon />
      <span className="flex-1">Offline sync</span>
      <span className="text-sm font-normal text-gray-400">{sync}</span>
    </button>
  );
}

function HomeScreenRow({ onClick }: { onClick: (install?: () => void) => void }) {
  const install = useInstallPrompt();
  return (
    <button type="button" onClick={() => onClick(install ?? undefined)} className={SHEET_ROW}>
      <HomeScreenIcon />
      Add to home screen
    </button>
  );
}

/** Your account, or the way to sign in. */
function AccountRow({ onClick }: { onClick: () => void }) {
  const user = useSessionStore((s) => s.user);
  const available = useSessionStore((s) => s.available);
  if (user) {
    return (
      <button type="button" onClick={onClick} className={SHEET_ROW}>
        <Avatar name={user.name ?? user.email} url={user.avatarUrl} size={40} />
        <span className="flex-1">Account</span>
        <span className="text-gray-400"><ChevronRightIcon /></span>
      </button>
    );
  }
  return available && (
    <a href={signInHref()} className="flex h-12 shrink-0 items-center justify-center gap-2.5 rounded-full bg-white text-base font-medium text-[#1f2937]">
      <GoogleMark />
      Sign in with Google
    </a>
  );
}
