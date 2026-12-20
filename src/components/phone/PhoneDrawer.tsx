import { useState, type ReactNode } from 'react';
import type { Entry, Menu } from '../../admin/AdminRibbon';
import { useBandTheme } from '../../hooks/useBandTheme';
import { useOnboardingStore } from '../../onboarding/onboardingStore';
import { useBandStore } from '../../store/bandStore';
import { useSessionStore } from '../../store/sessionStore';
import { DEFAULT_PAGE_BG } from '../../utils/bandTheme';
import { guestPlays, guestUntil } from '../../utils/guestLink';
import { Drawer } from './Drawer';
import { ChevronDownIcon, HelpCircleIcon, NotesIcon } from './icons';
import { MenuRows } from './MenuSheet';
import { SheetDivider, SHEET_ROW } from './Sheet';

/**
 * The phone's main menu on a band's page: the band (and your others), what you
 * can manage in it, songs kept offline, help and your account.
 */
export function PhoneDrawer({ bandMenu, onHomeScreen, onClose, help }: {
  bandMenu?: Menu;
  onHomeScreen: () => void;
  onClose: () => void;
  /** In place of Help's labels over the player, on the band's other pages. */
  help?: ReactNode;
}) {
  const bandId = useBandStore((s) => s.currentBand?.id);
  const toggleLabels = useOnboardingStore((s) => s.toggleLabels);
  return (
    <Drawer
      bandId={bandId}
      onHomeScreen={onHomeScreen}
      onClose={onClose}
      top={(close) => <BandRows bandMenu={bandMenu} close={close} />}
      help={(close) => help ?? (
        <button type="button" onClick={() => { close(); toggleLabels(); }} data-tour="phone-help" className={SHEET_ROW}>
          <HelpCircleIcon />
          Help
        </button>
      )}
      foot={<GuestNote />}
    />
  );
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

/** The band you're in, the way to your others, and what you can manage. */
function BandRows({ bandMenu, close }: { bandMenu?: Menu; close: (refocus?: boolean) => void }) {
  const band = useBandStore((s) => s.currentBand);
  const bands = useSessionStore((s) => s.bands);
  const [switching, setSwitching] = useState(false);
  // Deleting the band is tucked in with the band itself, away from the everyday rows.
  const isDanger = (e: Entry) => e.kind === 'action' && !!e.danger;
  const manage = bandMenu?.groups.filter((g) => !g.some(isDanger)) ?? [];
  const danger = bandMenu?.groups.filter((g) => g.some(isDanger)) ?? [];
  const others = bands.filter((b) => b.id !== band?.id);

  return (
    <>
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
    </>
  );
}

/** For a sub here through a guest link: what it gives, and how to leave. */
function GuestNote() {
  const bandId = useBandStore((s) => s.currentBand?.id);
  const user = useSessionStore((s) => s.user);
  const guest = useSessionStore((s) => s.guestIn)(bandId);
  const guests = useSessionStore((s) => s.guestsIn)(bandId);
  const leaveGuest = useSessionStore((s) => s.leaveGuest);
  const until = guestUntil(guest);
  if (!guest || user) return null;
  return (
    <div className="px-3 pb-2 text-sm text-gray-400">
      A link from {guest.band.name} lets this device play {guestPlays(guests)}{until ? ` until ${until}` : ''}.
      <button type="button" onClick={() => void leaveGuest()} className="mt-1 flex min-h-11 items-center text-gray-200 underline underline-offset-2">Leave on this device</button>
    </div>
  );
}
