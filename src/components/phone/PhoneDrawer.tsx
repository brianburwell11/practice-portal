import { useState } from 'react';
import type { Entry, Menu } from '../../admin/AdminRibbon';
import practicePortalLogo from '../../assets/practice-portal-logo.png';
import { OFFLINE_CACHE_ENABLED } from '../../offline/offline';
import { OfflineSongs } from '../../offline/OfflineSongs';
import { useBandTheme } from '../../hooks/useBandTheme';
import { useConnectivity } from '../../offline/connectivity';
import { useOnboardingStore } from '../../onboarding/onboardingStore';
import { useBandStore } from '../../store/bandStore';
import { signInHref, useSessionStore } from '../../store/sessionStore';
import { AccountItems, Avatar, GoogleMark } from '../account/AccountMenu';
import { DEFAULT_PAGE_BG } from '../../utils/bandTheme';
import { guestUntil } from '../../utils/guestLink';
import { ChevronDownIcon, ChevronRightIcon, CloudIcon, HelpCircleIcon, NotesIcon } from './icons';
import { MenuRows } from './MenuSheet';
import { Sheet, SheetDivider, SHEET_ROW } from './Sheet';

/** How syncing stands, in a word or two. */
function useSyncWords(): string {
  const { online, pending, conflicts, syncing, needsSignIn } = useConnectivity();
  if (needsSignIn) return 'Sign in to sync';
  if (conflicts.length > 0) return `${conflicts.length} to decide`;
  if (!online) return 'Offline';
  if (syncing) return 'Syncing…';
  return pending > 0 ? `${pending} waiting` : 'Up to date';
}

type View = 'main' | 'offline' | 'account';

/**
 * The phone's main menu: the band (and your others), what you can manage in
 * it, songs kept offline, help and your account.
 */
export function PhoneDrawer({ bandMenu, onHomeScreen, onClose }: { bandMenu?: Menu; onHomeScreen: () => void; onClose: () => void }) {
  const [view, setView] = useState<View>('main');
  return (
    <Sheet label="Main menu" from="left" onClose={onClose}>
      {(close) => (
        view === 'main' ? (
          <MainView bandMenu={bandMenu} close={close} onView={setView} />
        ) : (
          <>
            <button type="button" onClick={() => setView('main')} className={`${SHEET_ROW} text-xl font-bold`}>
              <span className="rotate-180"><ChevronRightIcon /></span>
              {view === 'offline' ? 'Offline songs' : 'Account'}
            </button>
            <div className="text-base">
              {view === 'offline'
                ? <OfflineSongs />
                : <AccountView close={close} onHomeScreen={onHomeScreen} />}
            </div>
          </>
        )
      )}
    </Sheet>
  );
}

function AccountView({ close, onHomeScreen }: { close: (refocus?: boolean) => void; onHomeScreen: () => void }) {
  const bandId = useBandStore((s) => s.currentBand?.id);
  return <AccountItems bandId={bandId} onClose={() => close(false)} onHomeScreen={onHomeScreen} offlineSongs={false} />;
}

/** The band's logo on its own color, or a music note when it has none (or it can't load). */
function BandTile() {
  const band = useBandStore((s) => s.currentBand);
  const theme = useBandTheme();
  const [failed, setFailed] = useState<string | null>(null);
  const logo = band?.logo && band.logo !== failed ? band.logo : null;
  return (
    <span
      // Band logos are often wide, so the tile grows to fit one.
      className={`flex h-11 min-w-11 shrink-0 items-center justify-center rounded-xl ${logo ? 'p-1.5' : ''}`}
      style={{ backgroundColor: band?.colors?.background ?? DEFAULT_PAGE_BG, color: theme?.ink }}
    >
      {logo
        // The band's name is right beside it.
        ? <img src={logo} alt="" onError={() => setFailed(logo)} className="h-full max-w-20 object-contain" />
        : <NotesIcon />}
    </span>
  );
}

function MainView({ bandMenu, close, onView }: { bandMenu?: Menu; close: (refocus?: boolean) => void; onView: (v: View) => void }) {
  const band = useBandStore((s) => s.currentBand);
  const bands = useSessionStore((s) => s.bands);
  const user = useSessionStore((s) => s.user);
  const available = useSessionStore((s) => s.available);
  const guestIn = useSessionStore((s) => s.guestIn);
  const leaveGuest = useSessionStore((s) => s.leaveGuest);
  const toggleLabels = useOnboardingStore((s) => s.toggleLabels);
  const sync = useSyncWords();
  const [switching, setSwitching] = useState(false);
  // Deleting the band is tucked in with the band itself, away from the everyday rows.
  const isDanger = (e: Entry) => e.kind === 'action' && !!e.danger;
  const manage = bandMenu?.groups.filter((g) => !g.some(isDanger)) ?? [];
  const danger = bandMenu?.groups.filter((g) => g.some(isDanger)) ?? [];
  const others = bands.filter((b) => b.id !== band?.id);
  const guest = guestIn(band?.id);
  const until = guestUntil(guest);

  return (
    <>
      {/* The wordmark: "Practice" in white and "Portal" in the logo's blue. */}
      <a href="/" className="flex items-center gap-2 px-3 pb-4 pt-1 font-brand text-2xl font-bold tracking-tight">
        <img src={practicePortalLogo} alt="" className="h-8 w-auto" />
        <span><span className="text-white">Practice</span> <span className="text-brand">Portal</span></span>
      </a>
      <div className="mb-2.5 shrink-0 rounded-[14px] bg-gray-800">
        <button
          type="button"
          onClick={() => setSwitching((v) => !v)}
          aria-expanded={switching}
          className="flex w-full items-center gap-3 rounded-[14px] p-3 text-left active:bg-gray-700"
        >
          <BandTile />
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-[13px] text-gray-400">Band</span>
            <span className="truncate text-[17px] font-semibold">{band?.name}</span>
          </span>
          <span className={`transition-transform motion-reduce:transition-none ${switching ? 'rotate-180' : ''}`}><ChevronDownIcon /></span>
        </button>
        {switching && (
          // Plain links: another band starts with a clean player.
          <div className="flex flex-col px-1 pb-1">
            {others.map((b) => (
              <a key={b.id} href={`/${b.slug}`} className="flex min-h-11 items-center truncate rounded-lg px-3 text-base active:bg-gray-700">{b.name}</a>
            ))}
            <a href="/" className="flex min-h-11 items-center rounded-lg px-3 text-base text-gray-400 active:bg-gray-700">All bands</a>
            <MenuRows groups={danger} onDone={() => close(false)} />
          </div>
        )}
      </div>

      {manage.length > 0 && (
        <>
          <MenuRows groups={manage} onDone={() => close(false)} />
          <SheetDivider />
        </>
      )}
      {OFFLINE_CACHE_ENABLED && (
        <button type="button" onClick={() => onView('offline')} className={SHEET_ROW}>
          <CloudIcon />
          <span className="flex-1">Offline sync</span>
          <span className="text-sm font-normal text-gray-400">{sync}</span>
        </button>
      )}
      <button type="button" onClick={() => { close(); toggleLabels(); }} className={SHEET_ROW}>
        <HelpCircleIcon />
        Help
      </button>

      <div className="min-h-4 flex-1" />
      {guest && !user && (
        <div className="px-3 pb-2 text-sm text-gray-400">
          A link from {guest.band.name} lets this device play its songs{until ? ` until ${until}` : ''}.
          <button type="button" onClick={() => void leaveGuest()} className="mt-1 flex min-h-11 items-center text-gray-200 underline underline-offset-2">Leave on this device</button>
        </div>
      )}
      {user ? (
        <button type="button" onClick={() => onView('account')} className={SHEET_ROW}>
          <Avatar name={user.name ?? user.email} url={user.avatarUrl} size={40} />
          <span className="flex-1">Account</span>
          <span className="text-gray-400"><ChevronRightIcon /></span>
        </button>
      ) : available && (
        <a href={signInHref()} className="flex h-12 shrink-0 items-center justify-center gap-2.5 rounded-full bg-white text-base font-medium text-[#1f2937]">
          <GoogleMark />
          Sign in with Google
        </a>
      )}
    </>
  );
}
