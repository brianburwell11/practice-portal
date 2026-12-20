import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { usePageTitle } from '../../hooks/usePageTitle';
import { useBandStore } from '../../store/bandStore';
import { useSessionStore } from '../../store/sessionStore';
import { PageLoader } from '../ui/Loading';
import practicePortalMark from '../../assets/practice-portal-mark-large.png';
import { BandPageMenu } from '../phone/BandPageMenu';
import { CloseButton, PageBar } from '../phone/PageBar';

type Interval = 'month' | 'year';

interface TierView {
  tierId: number;
  name: string;
  members: number;
  songs: number | null;
  hours: number | null;
  songsApprox: number;
  stemsPerSong: number | null;
  storageBytes: number;
  lossless: boolean;
  /** The paid plan: priced by hours of music, no size of its own. */
  usage: boolean;
}

interface Plan extends TierView {
  prices: {
    interval: Interval;
    amountCents: number;
    /** The first period with a promotion link's deal, when it applies to this plan. */
    dealAmountCents: number | null;
    consentText: string;
    /** The paid plan: each number of hours a band can start with, priced, with its exact sentence. */
    hourOptions: { hours: number; amountCents: number; dealAmountCents: number | null; consentText: string }[] | null;
  }[];
}

interface Billing {
  tier: TierView;
  subscription: {
    status: string;
    tierId: number;
    interval: Interval | null;
    currentPeriodEnd: string | null;
    cancelAtPeriodEnd: boolean;
    amountCents: number | null;
    discountEndsAt: string | null;
    fullAmountCents: number | null;
    /** A canceled yearly plan: what's refunded for the whole months after it ends. */
    refund: { amountCents: number; months: number } | null;
    /** A yearly plan, canceled on this page rather than in the Portal. */
    cancelHere: boolean;
  } | null;
  /** A free plan a site admin granted, in effect. */
  comp: { name: string; endsAt: string; hours: number | null } | null;
  /** A promotion link's live deal, in a few words per billing period. */
  deal: { code: string; month: string; year: string; forever: boolean } | null;
  canManage: boolean;
  plan: {
    state: 'paid' | 'grace' | 'comp' | 'free' | 'unpaid';
    graceEndsAt: string | null;
    /** The Owner's Free Band Portal, when it's another band. */
    freeBand: { name: string; slug: string } | null;
    /** When this band may become the Free Band Portal, if not yet. */
    freeBandSwitchAt: string | null;
  };
  usage: { songs: number; members: number; storageBytes: number };
  /** A lapsed band over the Free limits, within 60 days of being deleted. */
  deletion: { deletesAt: string; lastActiveAt: string; over: ('songs' | 'members' | 'storage')[]; notified: number | null } | null;
  plans: Plan[];
  adultConsentText: string;
  /** Locked songs are on: the plan's hours can go below the music kept, and songs over the allowance lock. */
  locking: boolean;
  /** The band keeps more than it will be allowed: when its songs lock, and the songs to choose from. */
  locks: Locks | null;
  /** The music the band keeps, and what the paid plan charges for it. */
  hours: {
    seconds: number;
    /** Whole hours, at least 1: what the paid plan would charge for now. */
    billed: number;
    priceCents: number;
    /** On the paid plan: the hours Stripe has, which the next renewal charges for. */
    subscribed: number | null;
    /** On the paid plan: the hours the Owner chose. */
    plan: number | null;
    /** On the paid plan: the most music the band may keep, in hours. */
    limit: number | null;
    /** "Grow automatically, up to": null when it doesn't grow. */
    growTo: number | null;
    /** The hours a band can start with at checkout. */
    offer: { min: number; max: number; suggested: number };
    maxHours: number;
    rates: { baseCents: number; includedHours: number; perHourCents: number; breakAtHours: number; afterCents: number };
    rateText: string;
  };
}

interface Locks {
  overSince: string | null;
  lockAt: string | null;
  /** The lock date has come: songs not kept are locked. */
  locked: boolean;
  /** What the band will be allowed: hours on the Paid plan, songs on Free. */
  target: { hours: number | null; songs: number | null };
  /** When the picks may change again, or null for now. */
  picksChangeableAt: string | null;
  songs: { id: string; title: string; artist: string; seconds: number; kept: boolean; locked: boolean; files?: string[]; deleteAt?: string | null }[];
}

/** Lowering the plan below the music kept: what the server says will happen, to confirm. */
interface LockConfirm {
  hours: number;
  growTo: number | null;
  limit: number;
  keptSeconds: number;
  lockAt: string | null;
  grace: boolean;
}

const LIVE = new Set(['active', 'trialing', 'past_due', 'incomplete', 'unpaid', 'paused']);

const usd = (cents: number) => `$${(cents / 100).toFixed(2)}`;
const longDate = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' }) : '';
const per = (interval: Interval | null) => (interval === 'year' ? 'year' : 'month');
const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const hoursWord = (n: number) => (n === 1 ? '1 hour' : `${n} hours`);
/** "48 minutes", "2.4 hours": how much music a band keeps. */
const musicLength = (seconds: number) => {
  if (seconds < 3600) {
    const m = Math.round(seconds / 60);
    return m === 1 ? '1 minute' : `${m} minutes`;
  }
  const h = Math.round(seconds / 360) / 10;
  return h === 1 ? '1 hour' : `${h} hours`;
};
/** "songs", "songs and members", "songs, members and storage". */
const overList = (over: string[]) => {
  const names = over.length ? over : ['songs'];
  return names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
};

async function post<T>(url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error ?? 'Something went wrong. Try again.'), { data });
  return data as T;
}

/**
 * /:band/billing, for the band's Owner: the plan the band is on, what it
 * uses, and the paid plans. Choosing one goes to Stripe's own checkout page;
 * changing or cancelling a plan goes to Stripe's billing portal. Card details
 * never touch this page.
 */
export function BillingPage() {
  const band = useBandStore((s) => s.currentBand);
  usePageTitle(band ? `Plan and billing · ${band.name}` : 'Plan and billing');
  const billingEnabled = useSessionStore((s) => s.billingEnabled);
  const [params, setParams] = useSearchParams();
  const [billing, setBilling] = useState<Billing | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [lockConfirm, setLockConfirm] = useState<LockConfirm | null>(null);
  const [busy, setBusy] = useState(false);
  // Checking a promotion code: its own flag, so the checkout button never reads "Opening checkout…" meanwhile.
  const [checkingCode, setCheckingCode] = useState(false);
  const [agreeRenewal, setAgreeRenewal] = useState(false);
  const [confirmAdult, setConfirmAdult] = useState(false);
  // The hours to start the paid plan with (null: the suggestion).
  const [startHours, setStartHours] = useState<number | null>(null);
  const returned = useRef(false);
  // A promotion link (`?code=GIGSEASON`): kept for the whole visit.
  const [promoCode, setPromoCode] = useState(() => params.get('code'));
  // Canceling a yearly plan: what would happen, shown before the Owner confirms.
  const [cancelPreview, setCancelPreview] = useState<{ endsAt: string; monthsLeft: number; refundCents: number } | null>(null);

  const base = band ? `/api/bands/${band.id}/billing` : null;

  const load = useCallback(async () => {
    if (!base) return;
    try {
      const res = await fetch(promoCode ? `${base}?code=${encodeURIComponent(promoCode)}` : base);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? 'Couldn’t load billing');
      setBilling(data);
    } catch (err) {
      setError((err as Error).message);
    }
  }, [base, promoCode]);

  // Back from Stripe: ask the server to fetch the result now, rather than wait
  // for Stripe's webhook, then drop the query so a reload doesn't repeat it.
  useEffect(() => {
    if (!base || returned.current) return;
    returned.current = true;
    const checkout = params.get('checkout');
    const portal = params.get('portal');
    if (checkout === 'canceled') setNotice('Checkout was canceled. Nothing was charged.');
    if (checkout === 'done') setNotice('Thanks! Your plan is being set up. It can take a few seconds to show here.');
    if (checkout || portal) {
      setParams({}, { replace: true });
      post<Billing>(`${base}/sync`).then(setBilling, () => load());
    } else {
      void load();
    }
  }, [base, params, setParams, load]);

  if (!band || !billingEnabled) {
    return (
      <Shell bandRoute={band?.route} bandName={band?.name} bandLogo={band?.logo}>
        <p className="text-sm text-gray-400">Paid plans aren’t available yet.</p>
      </Shell>
    );
  }
  if (!billing) {
    return error ? (
      <Shell bandRoute={band.route} bandName={band.name} bandLogo={band.logo}>
        <section role="alert" className="flex flex-col gap-4 rounded-xl border border-red-900/60 bg-red-950/20 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <h2 className="font-medium text-red-300">{error}</h2>
            <p className="text-sm text-gray-300">Check your connection and try again.</p>
          </div>
          <button onClick={() => { setError(null); void load(); }} className={`${SECONDARY_BUTTON} shrink-0`}>Try again</button>
        </section>
      </Shell>
    ) : <PageLoader />;
  }

  const sub = billing.subscription;
  const live = !!sub && LIVE.has(sub.status);
  // The one plan on sale, priced monthly. Missing only while it's off sale.
  const offer = billing.plans.find((p) => p.usage);
  const monthPrice = offer?.prices.find((x) => x.interval === 'month');
  const startAt = Math.min(billing.hours.offer.max, Math.max(billing.hours.offer.min, startHours ?? billing.hours.offer.suggested));
  // The price, deal and sentence for the hours picked: the server's own, so checkout records what was shown.
  const offerPrice = monthPrice?.hourOptions?.find((o) => o.hours === startAt) ?? monthPrice;
  const pickHours = (n: number) => {
    setStartHours(n);
    // A new sentence needs a new tick.
    setAgreeRenewal(false);
  };

  const choosePlan = async () => {
    if (!offer || !offerPrice) return;
    setBusy(true);
    setError(null);
    try {
      const { url } = await post<{ url: string }>(`${base}/checkout`, {
        tierId: offer.tierId, interval: 'month', agreeRenewal, confirmAdult, hours: startAt,
        ...(billing.deal ? { promotionCode: billing.deal.code } : {}),
      });
      window.location.assign(url);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  const manage = async () => {
    setBusy(true);
    setError(null);
    try {
      const { url } = await post<{ url: string }>(`${base}/portal`);
      window.location.assign(url);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  // A typed code goes through the same lookup as a promotion link. A code
  // that doesn't work just isn't valid: the server never says why.
  const applyCode = async (code: string): Promise<string | null> => {
    if (!base) return null;
    setCheckingCode(true);
    try {
      const res = await fetch(`${base}?code=${encodeURIComponent(code)}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return data.error ?? 'Couldn’t check that code. Try again.';
      setBilling(data);
      if (!data.deal) return 'That code isn’t valid.';
      setPromoCode(code);
      setAgreeRenewal(false);
      return null;
    } catch {
      return 'Couldn’t check that code. Try again.';
    } finally {
      setCheckingCode(false);
    }
  };

  const removeCode = async () => {
    if (!base) return;
    setPromoCode(null);
    setAgreeRenewal(false);
    if (params.has('code')) setParams({}, { replace: true });
    const res = await fetch(base);
    if (res.ok) setBilling(await res.json());
  };

  const previewCancel = async () => {
    setBusy(true);
    setError(null);
    try {
      setCancelPreview(await post(`${base}/cancel`, { confirm: false }));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const confirmCancel = async () => {
    setBusy(true);
    setError(null);
    try {
      setBilling(await post<Billing>(`${base}/cancel`, { confirm: true }));
      setCancelPreview(null);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const saveHours = async (hours: number, growTo: number | null, confirmLock = false) => {
    setBusy(true);
    setError(null);
    try {
      setBilling(await post<Billing>(`${base}/hours`, { hours, growTo, ...(confirmLock ? { confirmLock } : {}) }));
      setLockConfirm(null);
    } catch (err) {
      const data = (err as { data?: { code?: string } & Omit<LockConfirm, 'hours' | 'growTo'> }).data;
      // Fewer hours than the band's music: say what locks and when, then ask.
      if (data?.code === 'confirm-lock') setLockConfirm({ ...data, hours, growTo });
      else setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const saveKept = async (songIds: string[]) => {
    setBusy(true);
    setError(null);
    try {
      const { locks } = await post<{ locks: Locks | null }>(`${base}/kept`, { songIds });
      setBilling((b) => (b ? { ...b, locks } : b));
      setNotice('Saved which songs stay playable.');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const locksSection = billing.locks && (
    <>
      <LocksBanner locks={billing.locks} />
      <KeptPicker key={billing.locks.songs.filter((x) => x.kept).map((x) => x.id).join()} locks={billing.locks} busy={busy} onSave={saveKept} />
    </>
  );

  const makeFree = async () => {
    setBusy(true);
    setError(null);
    try {
      setBilling(await post<Billing>(`${base}/free-band`));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const messages = (
    <>
      {notice && <p role="status" className="rounded-lg border border-gray-700 bg-gray-800/60 px-4 py-3 text-sm text-gray-200">{notice}</p>}
      {error && <p role="alert" className="rounded-lg border border-red-900/60 px-4 py-3 text-sm text-red-400">{error}</p>}
    </>
  );

  // A band with a plan: the plan leads, and managing it is the one action.
  if (live) {
    const failed = sub.status === 'past_due' || sub.status === 'unpaid';
    return (
      <Shell
        bandRoute={band.route} bandName={band.name} bandLogo={band.logo}
        title={`${billing.tier.name} plan`}
        subtitle={
          <div className="mt-1 space-y-1">
            {/* On the usage plan the price lives in Your bill, labeled, so the page never shows two. */}
            {!billing.tier.usage && sub.amountCents !== null && (
              <p className="text-gray-200 tabular-nums">{usd(sub.amountCents)} a {per(sub.interval)}</p>
            )}
            {!failed && <StatusLine sub={sub} prices={!billing.tier.usage} />}
            {billing.comp && (
              <p className="text-sm text-gray-400">
                {billing.comp.hours ? `Your free plan with ${hoursWord(billing.comp.hours)} also runs` : `Your free ${billing.comp.name} plan also runs`} until {longDate(billing.comp.endsAt)}.
              </p>
            )}
          </div>
        }
      >
        {messages}
        {locksSection}
        {failed && (
          <section role="alert" className="flex flex-col gap-4 rounded-xl border border-red-900/60 bg-red-950/20 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <h2 className="font-medium text-red-300">Your last payment didn’t go through</h2>
              <p className="text-sm text-gray-300 max-w-prose">
                Update your card to keep the {billing.tier.name} plan.
                {billing.plan.graceEndsAt
                  ? ` It stays on until ${longDate(billing.plan.graceEndsAt)}, then the band moves to Free.${billing.locking ? ' Its songs stay playable for a month after the last paid one ends, then only what Free holds.' : ' It keeps everything it has.'}`
                  : ' Until then, the band keeps everything it has.'}
              </p>
            </div>
            <button onClick={manage} disabled={busy} className={`${PRIMARY_BUTTON} shrink-0`}>
              {busy ? 'Opening…' : 'Update card'}
            </button>
          </section>
        )}
        <Card
          title={billing.tier.usage ? 'Your bill' : 'Usage'}
          note={billing.tier.usage ? 'You pay for the hours of music on your plan. Each renewal charges for the hours on the plan that day.' : undefined}
        >
          <Usage billing={billing} />
        </Card>
        <div className={billing.tier.usage ? 'grid items-stretch gap-6 md:grid-cols-2' : 'contents'}>
        {billing.tier.usage && <HoursPanel
          key={`${billing.hours.plan}-${billing.hours.growTo}`} billing={billing} busy={busy} onSave={saveHours}
          confirm={lockConfirm} onConfirm={() => lockConfirm && saveHours(lockConfirm.hours, lockConfirm.growTo, true)} onCancelConfirm={() => setLockConfirm(null)}
        />}
        <Card title="Payment">
          <div className="space-y-2">
            <button onClick={manage} disabled={busy} className={PRIMARY_BUTTON}>
              {busy ? 'Opening…' : 'Manage billing'}
            </button>
            <p className="text-sm text-gray-400 max-w-prose">
              {billing.tier.usage
                ? 'Update your card, see invoices or cancel, on Stripe’s secure page.'
                : sub.interval === 'year'
                  ? 'Change plans, update your card or see invoices on Stripe’s secure page.'
                  : 'Change plans, switch between monthly and yearly, update your card, see invoices or cancel, on Stripe’s secure page.'}
            </p>
          </div>
          {sub.cancelHere && (
            <div className="space-y-3 border-t border-gray-800 pt-5">
              {cancelPreview ? (
                <>
                  <p className="text-sm text-gray-300 max-w-prose">
                    {cancelPreview.monthsLeft > 0
                      ? `If you cancel now, the plan ends on ${longDate(cancelPreview.endsAt)}, at the end of the current month. ${
                        usd(cancelPreview.refundCents)} for the ${cancelPreview.monthsLeft} whole ${
                        cancelPreview.monthsLeft === 1 ? 'month' : 'months'} left goes back to your card right away.`
                      : `If you cancel now, the plan ends on ${longDate(cancelPreview.endsAt)}, at the end of the year you paid for. There are no whole months left to refund.`}
                    {' '}After that the band moves to Free and keeps everything it has.
                  </p>
                  <div className="flex flex-wrap gap-3">
                    <button
                      onClick={confirmCancel}
                      disabled={busy}
                      className="rounded-lg border border-red-900/70 px-4 py-2 text-sm font-medium text-red-300 hover:border-red-700 disabled:opacity-40"
                    >
                      {busy ? 'Canceling…' : 'Cancel plan'}
                    </button>
                    <button
                      onClick={() => setCancelPreview(null)}
                      disabled={busy}
                      className={SECONDARY_BUTTON}
                    >
                      Keep my plan
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <button onClick={previewCancel} disabled={busy} className="text-sm text-gray-400 underline underline-offset-4 hover:text-gray-200 disabled:opacity-40">
                    Cancel plan
                  </button>
                  <p className="text-xs text-gray-400 max-w-prose">
                    Canceling a yearly plan ends it at the end of the current month, and the whole months left are refunded.
                  </p>
                </>
              )}
            </div>
          )}
        </Card>
        </div>
      </Shell>
    );
  }

  const toOffer = () => document.getElementById('upgrade')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  const deletion = billing.deletion && (
    <section role="alert" className="space-y-3 rounded-xl border border-red-900/60 bg-red-950/20 px-5 py-4">
      <div className="font-medium text-red-300">This band will be deleted on {longDate(billing.deletion.deletesAt)}</div>
      <p className="text-sm text-gray-300 max-w-prose">
        {billing.locking || billing.deletion.over.length === 0 ? (
          <>
            It has no paid plan, and nobody has opened it since {longDate(billing.deletion.lastActiveAt)}. Pick a plan,
            or just use it, to keep it.
          </>
        ) : (
          <>
            It holds more {overList(billing.deletion.over)} than the Free plan allows, and nobody has opened it
            since {longDate(billing.deletion.lastActiveAt)}. Pick a plan, get back within the Free limits, or just use it
            to keep it.
          </>
        )}
      </p>
      {/* A band that needs a plan already has this button in its own box. */}
      {offer && billing.plan.state !== 'unpaid' && (
        <button onClick={toOffer} className={`${PRIMARY_BUTTON} text-sm`}>See the plan</button>
      )}
    </section>
  );

  // Free, lapsed, or needing a plan: the same sections as a paid band's page,
  // then the offer, priced for this band's music, with checkout inside it, then
  // the questions people ask before paying. With the plan off sale, the offer
  // says so in place of a price.
  const monthly = offerPrice ? offerPrice.dealAmountCents ?? offerPrice.amountCents : null;
  const people = billing.usage.members;
  const songsFull = billing.tier.songs !== null && billing.usage.songs >= billing.tier.songs;
  return (
    <Shell
      bandRoute={band.route} bandName={band.name} bandLogo={band.logo}
      title={billing.plan.state === 'unpaid' ? 'Needs a plan' : `${billing.tier.name} plan`}
      subtitle={
        <p className="mt-1 text-sm text-gray-400">
          {billing.plan.state === 'unpaid' ? band.name
            : billing.comp ? `Free until ${longDate(billing.comp.endsAt)}${billing.comp.hours ? `, with ${hoursWord(billing.comp.hours)} of music` : ''}, with no card needed. Then the band moves to Free and keeps everything it has.`
            : sub?.status === 'canceled' ? 'Your Paid plan has ended, so the band is on Free. Nothing has been deleted.'
            : 'No card needed'}
        </p>
      }
    >
      {messages}
      {deletion}
      {locksSection}
      {billing.plan.state === 'unpaid' && (
        <section aria-label="This band needs a plan" className="space-y-3 rounded-xl border border-amber-400/30 bg-amber-400/5 p-5 sm:p-6">
          <h2 className="text-lg font-semibold text-gray-100">Nothing new can be added yet</h2>
          <p className="text-sm text-gray-300 max-w-prose">
            {billing.plan.freeBand ? <>Your Free Band Portal is <span className="text-gray-100">{billing.plan.freeBand.name}</span>, so this band needs a plan before anyone can add songs, uploads or members. </> : 'This band needs a plan before anyone can add songs, uploads or members. '}
            {billing.locks?.locked ? 'Songs over the Free limits are locked until the band has a plan. Nothing has been deleted.' : 'Everyone can still play everything, and nothing has been deleted.'}
          </p>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
            <button onClick={toOffer} className={PRIMARY_BUTTON}>See the plan</button>
            <button
              onClick={makeFree}
              disabled={busy || !!billing.plan.freeBandSwitchAt}
              className="text-gray-400 underline underline-offset-4 hover:text-gray-200 disabled:opacity-40 disabled:cursor-not-allowed disabled:no-underline"
            >
              Make this my Free Band Portal instead
            </button>
          </div>
          <p className="text-xs text-gray-400">
            {billing.plan.freeBandSwitchAt
              ? `You can move your Free Band Portal again on ${longDate(billing.plan.freeBandSwitchAt)}.`
              : `${billing.plan.freeBand?.name ?? 'Your other band'} would then need a plan. You can move it once every 30 days.`}
          </p>
        </section>
      )}

      <Card
        title="Usage"
        note={billing.tier.usage || billing.tier.songs === null ? undefined
          : `The ${billing.tier.name} plan holds ${billing.tier.songs} songs and ${billing.tier.members} members, counting the Owner.`}
      >
        {billing.tier.songs === null ? <Usage billing={billing} /> : (
          <div className="grid gap-x-10 gap-y-4 sm:grid-cols-2">
            <Meter label="Songs" used={billing.usage.songs} limit={billing.tier.songs} />
            <Meter label="Members" used={billing.usage.members} limit={billing.tier.members} />
            <p className="text-sm text-gray-400 sm:col-span-2">
              {billing.hours.seconds > 0 ? `${musicLength(billing.hours.seconds)} of music in all.` : 'No music yet.'}
            </p>
          </div>
        )}
        {songsFull && billing.plan.state !== 'unpaid' && (
          <button onClick={toOffer} className="text-sm text-gray-200 underline underline-offset-4 hover:text-white">
            Get room for more songs
          </button>
        )}
      </Card>

      <section id="upgrade" aria-labelledby="upgrade-title" className="scroll-mt-6 space-y-6 rounded-xl border border-gray-600 bg-gray-800/40 p-5 sm:p-8">
        <div className="space-y-2">
          <h2 id="upgrade-title" className="text-xl font-semibold text-gray-100 text-balance sm:text-2xl">Upgrade to the Paid plan</h2>
          <p className="text-gray-300 max-w-prose">
            Bring your whole band. Pick the hours of music you need, and add more any time.
          </p>
        </div>

        {billing.deal && (
          <div className="grid grid-rows-[1fr] animate-deal-room">
            <div className="min-h-0 overflow-hidden">
              <DealBanner deal={billing.deal} interval="month" plans={billing.plans} onRemove={removeCode} busy={busy} />
            </div>
          </div>
        )}

        {offerPrice && monthly !== null ? (
          <div className="space-y-1">
            <div className="flex flex-wrap items-baseline gap-x-2 text-gray-100">
              <span key={offerPrice.dealAmountCents === null ? 'regular' : 'deal'}
                className={`text-4xl font-semibold tabular-nums tracking-tight ${offerPrice.dealAmountCents !== null ? 'inline-block animate-deal-price-in' : ''}`}>
                {usd(monthly)}
              </span>
              {offerPrice.dealAmountCents !== null && (
                <s className="deal-strike animate-deal-strike tabular-nums text-gray-400" aria-label={`Regular price ${usd(offerPrice.amountCents)}`}>{usd(offerPrice.amountCents)}</s>
              )}
              <span className="text-gray-400">a month, plus tax</span>
            </div>
            <p className="text-sm text-gray-400">
              {`For ${hoursWord(startAt)} of music`}
              {billing.hours.seconds > 0 ? `. ${band.name} keeps ${musicLength(billing.hours.seconds)} now` : ''}
              {people >= 2 ? `, about ${usd(Math.round(monthly / people))} a person for your ${people} members` : ''}.
              {offerPrice.dealAmountCents !== null && billing.deal && !billing.deal.forever
                ? <span className="text-emerald-300"> {capitalize(billing.deal.month)}, then {usd(offerPrice.amountCents)} a month.</span>
                : null}
            </p>
          </div>
        ) : (
          <p className="text-sm text-gray-400">The plan isn’t available right now. Try again in a few minutes.</p>
        )}

        <div className="grid gap-8 md:grid-cols-[3fr_2fr] lg:gap-12">
          <div className="space-y-5">
            <HoursStepper
              label="Hours to start with"
              value={startAt} min={billing.hours.offer.min} max={billing.hours.offer.max}
              onChange={pickHours} disabled={busy}
            />
            <HoursBar seconds={billing.hours.seconds} total={startAt} rates={billing.hours.rates} />
            <PriceBreakdown
              rates={billing.hours.rates} count={startAt}
              adjust={offerPrice?.dealAmountCents != null && billing.deal
                ? { label: capitalize(billing.deal.month), cents: offerPrice.dealAmountCents - offerPrice.amountCents }
                : undefined}
              total={offerPrice?.dealAmountCents != null && billing.deal && !billing.deal.forever
                ? { label: 'First month, plus tax', cents: offerPrice.dealAmountCents }
                : offerPrice?.dealAmountCents != null
                  ? { label: 'A month, plus tax', cents: offerPrice.dealAmountCents }
                  : undefined}
            />
          </div>
          <div className="space-y-2">
            <div className="text-sm font-medium text-gray-100">Everything in {billing.tier.name}, plus</div>
            <ul className="space-y-2 text-sm text-gray-300">
              <Feature>No song limit: add songs as you need them</Feature>
              <Feature>Your whole band, up to 50 members</Feature>
              <Feature>Stems and parts never add to the price</Feature>
            </ul>
          </div>
        </div>

        {offerPrice && monthly !== null && (
          <div className="space-y-4 border-t border-gray-700 pt-6">
            {billing.comp && (
              <p className="text-sm text-gray-100 max-w-prose">
                Upgrading starts charging today, even though your free {billing.comp.hours ? '' : `${billing.comp.name} `}months run until{' '}
                {longDate(billing.comp.endsAt)}.
              </p>
            )}
            <Check checked={agreeRenewal} onChange={setAgreeRenewal}>{offerPrice.consentText}</Check>
            <Check checked={confirmAdult} onChange={setConfirmAdult}>{billing.adultConsentText}</Check>
            {/* Phones stack button, hint, code; wider screens put the code beside the button and the hint under both. */}
            <div className="flex flex-wrap items-center gap-x-6 gap-y-3 pt-1">
              <button
                onClick={choosePlan}
                disabled={busy || !agreeRenewal || !confirmAdult}
                aria-describedby={!agreeRenewal || !confirmAdult ? 'checkout-waits' : undefined}
                className={`${PRIMARY_BUTTON} order-1 w-full sm:w-auto`}
              >
                {busy ? 'Opening checkout…' : `Upgrade for ${usd(monthly)} a month`}
              </button>
              {(!agreeRenewal || !confirmAdult) && (
                <p id="checkout-waits" className="order-2 -mt-1 basis-full text-sm text-gray-400 sm:order-3">Tick both boxes to continue.</p>
              )}
              {!billing.deal && <div className="order-3 sm:order-2"><CodeEntry onApply={applyCode} busy={checkingCode} /></div>}
            </div>
            <ul className="flex flex-wrap gap-x-5 gap-y-1.5 text-xs text-gray-400">
              <li className="flex items-center gap-1.5"><LockIcon />Secure checkout by Stripe. We never see your card.</li>
              <li>Cancel any time</li>
              <li>By continuing you agree to the <Link to="/legal/terms" className="underline underline-offset-2 hover:text-gray-300">Terms of Service</Link>.</li>
            </ul>
          </div>
        )}
      </section>

      <Card title="Questions">
        <div className="divide-y divide-gray-800 text-sm">
          <Question q="What counts as an hour?">
            The total length of the band’s songs, rounded up to the next whole hour. Stems and parts don’t add to it.
          </Question>
          <Question q="What happens when we fill our hours?">
            New songs wait until you add hours. We email you when the band is close, and members can ask you for more
            with one tap. Hours you add can be used right away, and are charged from your next renewal. Or let the plan
            grow on its own, up to a number of hours you choose.
          </Question>
          <Question q="Can we cancel?">
            Yes, any time, with nothing to fill in. Once you’re on the plan, choose Manage billing on this page and
            cancel there. The plan runs to the end of the month you’ve paid for. Then the band
            moves to Free, nothing is deleted, and everyone can still play everything.
          </Question>
          <Question q="Who pays?">
            Only the band’s Owner. Members never pay and never see card details.
          </Question>
        </div>
        <p className="text-sm text-gray-400">
          More in <Link to="/help/plans-and-billing" className="text-gray-300 underline underline-offset-4 hover:text-white">Plans and billing</Link>.
        </p>
      </Card>
    </Shell>
  );

}

/** "Have a code?": a link that opens a box, for a code someone has without a link. */
function CodeEntry({ onApply, busy }: { onApply: (code: string) => Promise<string | null>; busy: boolean }) {
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const field = useRef<HTMLDivElement>(null);
  // A rejected code: one short shake of the field, every time. With reduced
  // motion, the red border and the message carry it alone.
  const shake = () => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    field.current?.animate(
      [0, -6, 5, -3, 2, 0].map((x) => ({ transform: `translateX(${x}px)` })),
      { duration: 320, easing: 'cubic-bezier(0.36, 0.07, 0.19, 0.97)' },
    );
  };
  if (!open) {
    return (
      <button onClick={() => setOpen(true)} className="flex items-center gap-2 text-sm text-gray-400 hover:text-gray-200 underline underline-offset-4">
        <TagIcon className="h-4 w-4 text-gray-400" />
        Have a code?
      </button>
    );
  }
  return (
    <form
      className="relative"
      onSubmit={async (e) => {
        e.preventDefault();
        const problem = await onApply(code.trim());
        setError(problem);
        if (problem) shake();
      }}
    >
      <label htmlFor="promo-code" className="sr-only">Promotion code</label>
      <div ref={field} className="flex gap-2">
        <input
          id="promo-code"
          value={code}
          onChange={(e) => { setCode(e.target.value.toUpperCase()); setError(null); }}
          maxLength={64}
          autoFocus
          autoComplete="off"
          spellCheck={false}
          aria-invalid={!!error}
          aria-describedby="promo-code-error"
          className={`w-40 min-w-0 rounded-lg border bg-gray-800 px-3 py-2 text-sm uppercase tracking-wide text-gray-100 transition-colors placeholder:normal-case placeholder:tracking-normal ${
            error ? 'border-red-400/80' : 'border-gray-600 focus:border-gray-300'
          }`}
          placeholder="Promotion code"
        />
        <button type="submit" disabled={busy || !code.trim()} className={`${SECONDARY_BUTTON} min-w-[7rem]`}>
          {busy ? 'Checking…' : 'Apply'}
        </button>
      </div>
      {/* A reserved line on phones (the row wraps there); under the field and out of the flow on wider screens.
          Either way nothing beside or below it moves when a message appears. */}
      <p key={error ? error + code : 'none'} id="promo-code-error" role="alert"
        className={`mt-1.5 min-h-5 text-sm text-red-400 sm:absolute sm:left-0 sm:top-full sm:min-h-0 sm:whitespace-nowrap ${error ? 'animate-fade-in' : ''}`}>
        {error}
      </p>
    </form>
  );
}

/** An active promotion link: the code, the deal, and which plans it covers. */
function DealBanner({ deal, interval, plans, onRemove, busy }: {
  deal: NonNullable<Billing['deal']>; interval: Interval; plans: Plan[]; onRemove: () => void; busy: boolean;
}) {
  const covered = plans.filter((p) => p.prices.some((x) => x.interval === interval && x.dealAmountCents !== null)).map((p) => p.name);
  const one = plans.length === 1;
  const where = one && covered.length ? `the ${plans[0].name} plan`
    : covered.length === plans.length ? 'every plan' : covered.length ? covered.join(' and ') : null;
  return (
    <div role="status" className="flex items-start gap-3 rounded-lg bg-emerald-400/10 px-4 py-3 animate-deal-banner-in">
      <TagIcon />
      <div className="flex-1 space-y-0.5">
        <p className="font-medium text-emerald-100">Code {deal.code} applied</p>
        <p className="text-sm text-emerald-200/90">
          {where
            ? `${capitalize(deal[interval])} on ${where}. ${one ? 'The price below includes it' : 'The prices below include it'}, and so will checkout.`
            : `It doesn’t apply to ${interval === 'year' ? 'yearly' : 'monthly'} plans.`}
        </p>
      </div>
      <button onClick={onRemove} disabled={busy} className="shrink-0 text-sm text-emerald-200/90 underline underline-offset-4 hover:text-emerald-100">
        Remove
      </button>
    </div>
  );
}

function TagIcon({ className = 'mt-0.5 h-5 w-5 text-emerald-300' }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 16 16" className={`shrink-0 ${className}`} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M8.6 1.75H13a1.25 1.25 0 011.25 1.25v4.4a1 1 0 01-.3.7l-6.3 6.3a1.25 1.25 0 01-1.77 0L1.6 10.11a1.25 1.25 0 010-1.77l6.3-6.29a1 1 0 01.7-.3z" />
      <circle cx="11" cy="5" r="1" />
    </svg>
  );
}

/** The outlined button: second to PRIMARY_BUTTON, used for Save, Apply, Set a limit and the like. */
const SECONDARY_BUTTON =
  'rounded-lg border border-gray-600 px-4 py-2 text-sm font-medium text-gray-100 transition-colors hover:border-gray-400 '
  + 'disabled:cursor-not-allowed disabled:opacity-40';

const PRIMARY_BUTTON =
  'rounded-lg bg-white px-5 py-2.5 font-medium text-gray-900 transition-colors hover:bg-gray-100 '
  + 'disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white';

/** A checkbox drawn to match the page: dark until ticked, then filled. */
function Check({ checked, onChange, children }: { checked: boolean; onChange: (on: boolean) => void; children: ReactNode }) {
  return (
    <label className="flex cursor-pointer gap-3 text-sm text-gray-300 max-w-prose">
      <span className="relative mt-0.5 grid h-4 w-4 shrink-0 place-items-center">
        <input
          type="checkbox"
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
          className="peer h-4 w-4 cursor-pointer appearance-none rounded border border-gray-500 bg-gray-900 transition-colors hover:border-gray-300 checked:border-gray-100 checked:bg-gray-100"
        />
        <svg aria-hidden viewBox="0 0 16 16" className="pointer-events-none absolute h-3 w-3 text-gray-900 opacity-0 peer-checked:opacity-100" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
          <path d="M3.5 8.5l3 3 6-7" />
        </svg>
      </span>
      <span>{children}</span>
    </label>
  );
}

function Feature({ children }: { children: ReactNode }) {
  return (
    <li className="flex items-start gap-2.5">
      <svg aria-hidden viewBox="0 0 16 16" className="mt-0.5 h-4 w-4 shrink-0 text-gray-400" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3.5 8.5l3 3 6-7" />
      </svg>
      <span>{children}</span>
    </li>
  );
}

function LockIcon() {
  return (
    <svg aria-hidden viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="7" width="10" height="7" rx="1.5" />
      <path d="M5.5 7V5a2.5 2.5 0 015 0v2" />
    </svg>
  );
}

function Shell({ bandRoute, bandName, bandLogo, title, subtitle, children }: {
  bandRoute?: string; bandName?: string; bandLogo?: string;
  /** The page's heading: "Plan and billing" unless the band has its own plan. */
  title?: string;
  /** Under the heading: the band's name, or the plan's price and status. */
  subtitle?: ReactNode;
  children: ReactNode;
}) {
  const navigate = useNavigate();
  return (
    <div className="min-h-screen bg-page text-gray-300">
      {/* Phones: the band's menu, its name as on the player, and the way back to it. */}
      <PageBar
        lead={<BandPageMenu helpTo="/help/plans-and-billing" />}
        title={bandName ?? 'Practice Portal'}
        heading={false}
        trail={<CloseButton label={bandName ? `Back to ${bandName}` : 'Back'} onClick={() => navigate(bandRoute ? `/${bandRoute}` : '/')} />}
      />
      <div className="max-w-5xl mx-auto px-4 sm:px-6 pt-2 pb-10 md:pt-12 sm:pb-12 space-y-6">
        <header className="space-y-6 pb-2">
          <div className="flex items-center justify-between gap-4 max-md:hidden">
            <Link to={bandRoute ? `/${bandRoute}` : '/'} className="-my-2 min-w-0 truncate py-2 text-sm text-gray-400 hover:text-gray-300">
              ← {bandName ?? 'Back'}
            </Link>
            {/* The wordmark, small: the mark, "Practice" in white and "Portal" in the logo's blue. */}
            <Link to="/" className="flex shrink-0 items-center gap-1.5 whitespace-nowrap font-brand font-bold tracking-tight" aria-label="Practice Portal">
              <img src={practicePortalMark} alt="" className="h-6 w-auto" />
              <span><span className="text-white">Practice</span> <span className="text-brand">Portal</span></span>
            </Link>
          </div>
          <div className="flex items-center gap-4">
            {bandLogo && <img src={bandLogo} alt="" className="h-14 w-14 shrink-0 rounded object-contain" />}
            <div className="min-w-0">
              <h1 className="text-2xl font-bold text-gray-100 sm:text-3xl">{title ?? 'Plan and billing'}</h1>
              {subtitle ?? (bandName && <p className="text-sm text-gray-400 truncate">{bandName}</p>)}
            </div>
          </div>
        </header>
        {children}
      </div>
    </div>
  );
}

/** The plan's state in a line. A failed payment has its own banner instead. */
function StatusLine({ sub, prices = true }: {
  sub: Billing['subscription'];
  /** Off on the usage plan, whose bill (discount included) is shown in full below. */
  prices?: boolean;
}) {
  if (!sub || !LIVE.has(sub.status)) {
    return (
      <p className="text-sm text-gray-400">
        {sub?.status === 'canceled' ? 'Your paid plan has ended, so the band is on Free. Nothing has been deleted.' : 'No card needed.'}
      </p>
    );
  }
  if (sub.status === 'incomplete') {
    return <p className="text-sm text-gray-400">Waiting for your first payment to finish.</p>;
  }
  if (sub.cancelAtPeriodEnd) {
    return (
      <>
        <p className="text-sm text-gray-400">
          Ends on {longDate(sub.currentPeriodEnd)}. After that the band moves to Free and keeps everything it has.
        </p>
        {sub.refund && (
          <p className="text-sm text-gray-400">
            {usd(sub.refund.amountCents)} for the {sub.refund.months} whole {sub.refund.months === 1 ? 'month' : 'months'} left
            has been refunded to your card. It can take 5 to 10 days to show up.
          </p>
        )}
      </>
    );
  }
  return (
    <p className="text-sm text-gray-400">
      Renews on {longDate(sub.currentPeriodEnd)}
      {prices && sub.discountEndsAt && sub.amountCents !== null
        ? `. ${usd(sub.amountCents)} a ${per(sub.interval)} until ${longDate(sub.discountEndsAt)}${
          sub.fullAmountCents !== null ? `, then ${usd(sub.fullAmountCents)} a ${per(sub.interval)}` : ''}`
        : ''}.
    </p>
  );
}

function Usage({ billing }: { billing: Billing }) {
  const { tier, usage, hours, subscription: sub } = billing;
  // A comp on the Paid plan: hours given free, nothing to bill.
  if (tier.usage && billing.plan.state === 'comp' && hours.limit !== null) {
    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <span className="text-3xl font-semibold tracking-tight text-gray-100">Free</span>
          {billing.comp && <span className="text-gray-400">until {longDate(billing.comp.endsAt)}</span>}
        </div>
        <HoursBar seconds={hours.seconds} total={hours.limit} rates={hours.rates} />
        <p className="text-sm text-gray-400 max-w-prose">
          Your free plan gives {hoursWord(hours.limit)} of music. For more room, choose the Paid plan below.
        </p>
      </div>
    );
  }
  if (tier.usage) {
    // Stripe already has today's hours: the total is the next charge, with any
    // discount shown as its own line. Otherwise it's what today's hours cost,
    // and says so.
    // A plan canceled to end at its period's end charges nothing more.
    const ending = !!sub?.cancelAtPeriodEnd;
    // The hours the next renewal charges for: Stripe's, or the plan's until it catches up.
    const count = hours.subscribed ?? hours.plan ?? hours.billed;
    const price = priceFor(hours.rates, count);
    const inSync = !ending && !!sub && sub.fullAmountCents === price && sub.amountCents !== null;
    const off = inSync && sub.amountCents! < sub.fullAmountCents! ? sub.fullAmountCents! - sub.amountCents! : 0;
    const lead = inSync ? sub!.amountCents! : price;
    return (
      <div className="space-y-5">
        {ending ? (
          // The heading already says when it ends.
          <div className="text-2xl font-semibold tracking-tight text-gray-100">No more charges</div>
        ) : (
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span className="text-3xl font-semibold tabular-nums tracking-tight text-gray-100">{usd(lead)}</span>
            <span className="text-gray-400">
              {inSync && sub!.currentPeriodEnd ? `on ${longDate(sub!.currentPeriodEnd)}` : 'a month'}, plus tax
            </span>
          </div>
        )}
        <HoursBar seconds={hours.seconds} total={hours.limit ?? count} rates={hours.rates} upTo={hours.growTo !== null} />
        <PriceBreakdown
          rates={hours.rates} count={count}
          adjust={off ? { label: sub!.discountEndsAt ? `Discount until ${longDate(sub!.discountEndsAt)}` : 'Discount', cents: -off } : undefined}
          total={inSync
            ? { label: 'Next charge, plus tax', cents: sub!.amountCents! }
            : { label: 'A month, plus tax', cents: price }}
        />
      </div>
    );
  }
  const storagePct = Math.min(100, Math.round((usage.storageBytes / tier.storageBytes) * 100));
  return (
    <dl className="grid grid-cols-2 gap-4 text-sm">
      <div>
        <dt className="text-gray-400">Songs</dt>
        <dd className="text-gray-100">{tier.songs === null ? usage.songs : `${usage.songs} of ${tier.songs}`}</dd>
      </div>
      <div>
        <dt className="text-gray-400">Storage</dt>
        <dd className="text-gray-100">{storagePct}% used</dd>
        <dd
          className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-gray-800"
          role="progressbar"
          aria-label="Storage used"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={storagePct}
        >
          <div
            className={`h-full rounded-full transition-[width] ${storagePct >= 90 ? 'bg-red-400' : 'bg-gray-300'}`}
            style={{ width: `${storagePct}%` }}
          />
        </dd>
      </div>
    </dl>
  );
}

/**
 * Hours of music kept against the hours paid for, like a storage meter:
 * one segment per billed hour, so the included hour and each additional hour
 * show as their own block.
 */
function HoursBar({ seconds, total, rates, upTo = false }: {
  seconds: number;
  /** The hours the bar shows: the plan's, or how far it may grow. */
  total: number;
  rates: Billing['hours']['rates'];
  /** The plan grows on its own: `total` is how far. */
  upTo?: boolean;
}) {
  const usedHours = seconds / 3600;
  const segmented = total <= 12;
  const pct = Math.min(100, (usedHours / total) * 100);
  const extra = Math.max(0, total - rates.includedHours);
  return (
    <div className="space-y-2 text-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <span className="text-gray-100">
          <span className="font-medium tabular-nums">{seconds > 0 ? musicLength(seconds) : 'No music yet'}</span>
          <span className="text-gray-400"> of {upTo ? 'up to ' : ''}{hoursWord(total)}</span>
        </span>
        {!upTo && (
          <span className="text-gray-400">
            {extra === 0 ? `${hoursWord(rates.includedHours)} included` : `${rates.includedHours} included + ${extra} additional`}
          </span>
        )}
      </div>
      <div
        role="progressbar" aria-label="Hours of music used"
        aria-valuemin={0} aria-valuemax={total} aria-valuenow={Math.round(usedHours * 10) / 10}
        aria-valuetext={`${musicLength(seconds)} of ${hoursWord(total)}`}
        className="flex h-2.5 gap-0.5"
      >
        {segmented
          ? Array.from({ length: total }, (_, i) => {
              const fill = Math.max(0, Math.min(1, usedHours - i)) * 100;
              return (
                <div key={i} className="h-full flex-1 overflow-hidden rounded-sm bg-gray-800">
                  <div className="h-full bg-gray-200" style={{ width: `${fill}%` }} />
                </div>
              );
            })
          : (
            <div className="h-full flex-1 overflow-hidden rounded-full bg-gray-800">
              <div className="h-full rounded-full bg-gray-200" style={{ width: `${pct}%` }} />
            </div>
          )}
      </div>
    </div>
  );
}

/**
 * What a month costs: the included hour, then the additional hours, then a
 * discount if one applies, so the total always matches the price shown above it.
 */
function PriceBreakdown({ rates: r, count, adjust, total = { label: 'A month, plus tax', cents: priceFor(r, count) } }: {
  rates: Billing['hours']['rates'];
  /** Hours on the plan. */
  count: number;
  /** A discount, as negative cents. */
  adjust?: { label: string; cents: number };
  total?: { label: string; cents: number };
}) {
  const extra = Math.max(0, count - r.includedHours);
  const atFirst = Math.min(extra, r.breakAtHours - r.includedHours);
  const atAfter = extra - atFirst;
  const rows: [string, number][] = [[`${hoursWord(r.includedHours)} included`, r.baseCents]];
  if (atFirst) rows.push([`${atFirst} additional ${atFirst === 1 ? 'hour' : 'hours'} × ${usd(r.perHourCents)}`, atFirst * r.perHourCents]);
  if (atAfter) rows.push([`${atAfter} ${atAfter === 1 ? 'hour' : 'hours'} past ${r.breakAtHours} × ${usd(r.afterCents)}`, atAfter * r.afterCents]);
  return (
    <table className="w-full text-sm tabular-nums">
      <caption className="sr-only">What a month costs</caption>
      <tbody className="text-gray-400">
        {rows.map(([label, cents]) => (
          <tr key={label}>
            <th scope="row" className="py-0.5 text-left font-normal">{label}</th>
            <td className="py-0.5 text-right">{usd(cents)}</td>
          </tr>
        ))}
        {adjust && (
          <tr className="text-emerald-300">
            <th scope="row" className="py-0.5 text-left font-normal">{adjust.label}</th>
            <td className="py-0.5 text-right">−{usd(-adjust.cents)}</td>
          </tr>
        )}
        <tr className="border-t border-gray-800 text-gray-100">
          <th scope="row" className="pt-1.5 text-left font-medium">{total.label}</th>
          <td className="pt-1.5 text-right font-medium">{usd(total.cents)}</td>
        </tr>
      </tbody>
    </table>
  );
}

/**
 * On the paid plan: the hours the Owner bought, to add or remove, and
 * whether the plan grows on its own when the band fills them.
 */
function HoursPanel({ billing, busy, onSave, confirm, onConfirm, onCancelConfirm }: {
  billing: Billing;
  busy: boolean;
  onSave: (hours: number, growTo: number | null) => void;
  /** Lowering below the music kept: what locks and when, waiting for the Owner to confirm. */
  confirm: LockConfirm | null;
  onConfirm: () => void;
  onCancelConfirm: () => void;
}) {
  const { hours, subscription: sub } = billing;
  const current = hours.plan ?? hours.billed;
  // With locked songs on, any number of hours: the songs over it lock. Without, never below the music kept.
  const min = billing.locking ? 1 : Math.max(1, hours.billed);
  const [count, setCount] = useState(current);
  const [grow, setGrow] = useState(hours.growTo !== null);
  const [growTo, setGrowTo] = useState(String(hours.growTo ?? current + 3));
  const growParsed = Number(growTo);
  const growValid = !grow || (Number.isInteger(growParsed) && growParsed > count && growParsed <= hours.maxHours);
  const changed = count !== current || grow !== (hours.growTo !== null) || (grow && growParsed !== hours.growTo);
  const full = hours.limit !== null && hours.seconds >= hours.limit * 3600;
  const renews = sub?.currentPeriodEnd && !sub.cancelAtPeriodEnd ? `from ${longDate(sub.currentPeriodEnd)}` : 'a month';
  return (
    <Card title="Hours" note="Add hours whenever the band needs room. They can be used right away and are charged from your next renewal.">
      <form
        className="space-y-4 text-sm"
        onSubmit={(e) => { e.preventDefault(); if (changed && growValid) onSave(count, grow ? growParsed : null); }}
      >
        {full && (
          <p role="status" className="rounded-lg border border-amber-400/30 bg-amber-400/5 px-3 py-2 text-gray-200">
            The band has used all its hours, so new songs can’t be added. Add hours or delete a song to make room.
          </p>
        )}
        <HoursStepper label="Hours on the plan" value={count} min={min} max={hours.maxHours} onChange={setCount} disabled={busy} />
        <p className="text-gray-400 tabular-nums">
          {usd(priceFor(hours.rates, count))} {count === current ? 'a month' : renews}, plus tax
        </p>
        <div className="space-y-2 border-t border-gray-800 pt-4">
          <Check checked={grow} onChange={setGrow}>Grow automatically when the band fills its hours</Check>
          {grow && (
            <label className="ml-6 flex flex-wrap items-center gap-2 text-gray-300">
              up to
              <input
                type="number" inputMode="numeric" min={count + 1} max={hours.maxHours} step={1} value={growTo}
                onChange={(e) => setGrowTo(e.target.value)}
                className="w-20 rounded-lg border border-gray-600 bg-gray-800 px-3 py-2 text-gray-100 tabular-nums [appearance:textfield] focus:border-gray-300 [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
              />
              hours
              {growValid && <span className="text-gray-400 tabular-nums">, at most {usd(priceFor(hours.rates, growParsed))} a month</span>}
            </label>
          )}
          <p className="text-xs text-gray-400 max-w-prose">
            {grow
              ? 'Each renewal charges for the hours the band keeps that day, never fewer than the plan’s. We email you when it grows.'
              : 'When the band fills its hours, new songs wait until you add more. We email you when it’s close.'}
          </p>
        </div>
        {confirm && (
          <div role="alert" className="space-y-3 rounded-lg border border-amber-400/30 bg-amber-400/5 px-3 py-3 text-gray-200">
            <p className="max-w-prose">
              The band keeps {musicLength(confirm.keptSeconds)} of music. {capitalize(hoursWord(confirm.limit))} of songs stay playable.
              {confirm.lockAt ? ` The rest locks on ${longDate(confirm.lockAt)} unless you delete songs or add hours back.` : ' The rest locks at your next renewal.'}
              {!confirm.grace && ' There’s no extra month of playback this time.'}
            </p>
            <p className="max-w-prose text-gray-400">Locked songs aren’t deleted. You choose which songs stay playable below.</p>
            <div className="flex flex-wrap items-center gap-3">
              <button type="button" onClick={onConfirm} disabled={busy} className={SECONDARY_BUTTON}>
                {busy ? 'Saving…' : `Change to ${hoursWord(confirm.hours)}`}
              </button>
              <button type="button" onClick={onCancelConfirm} disabled={busy} className="text-gray-400 underline underline-offset-4 hover:text-gray-200">
                Keep {hoursWord(current)}
              </button>
            </div>
          </div>
        )}
        {changed && !confirm && (
          <div className="flex flex-wrap items-center gap-3">
            <button type="submit" disabled={busy || !growValid} className={SECONDARY_BUTTON}>
              {busy ? 'Saving…' : 'Save'}
            </button>
            <button
              type="button" disabled={busy}
              onClick={() => { setCount(current); setGrow(hours.growTo !== null); setGrowTo(String(hours.growTo ?? current + 3)); }}
              className="text-gray-400 underline underline-offset-4 hover:text-gray-200"
            >
              Cancel
            </button>
            {grow && !growValid && <span className="text-xs text-red-400">Pick more hours than the plan has.</span>}
          </div>
        )}
      </form>
    </Card>
  );
}

/** The band keeps more than it will be allowed: when its songs lock, or that they have. */
function LocksBanner({ locks }: { locks: Locks }) {
  const room = locks.target.hours !== null ? hoursWord(locks.target.hours) + ' of music' : `${locks.target.songs} songs`;
  const lockedCount = locks.songs.filter((s) => s.locked).length;
  if (locks.locked) {
    return (
      <section role="status" className="space-y-1 rounded-xl border border-amber-400/30 bg-amber-400/5 px-5 py-4">
        <h2 className="font-medium text-amber-200">{lockedCount === 1 ? '1 song is locked' : `${lockedCount} songs are locked`}</h2>
        <p className="text-sm text-gray-300 max-w-prose">
          The band’s plan covers {room}, so only the songs you chose can be played. Add hours or pick a plan to unlock the rest.
        </p>
      </section>
    );
  }
  return (
    <section role="status" className="space-y-1 rounded-xl border border-amber-400/30 bg-amber-400/5 px-5 py-4">
      <h2 className="font-medium text-amber-200">
        {locks.lockAt ? `Some songs lock on ${longDate(locks.lockAt)}` : 'Some songs will lock'}
      </h2>
      <p className="text-sm text-gray-300 max-w-prose">
        The band keeps more music than its plan will cover ({room}).
        {locks.lockAt ? ' Until then, everyone can play everything.' : ''} Choose which songs stay playable below, or add hours to keep them all.
      </p>
    </section>
  );
}

/** The Owner picks the songs that stay playable, up to what the band will be allowed. */
function KeptPicker({ locks, busy, onSave }: { locks: Locks; busy: boolean; onSave: (songIds: string[]) => void }) {
  const initial = locks.songs.filter((s) => s.kept).map((s) => s.id);
  const [picked, setPicked] = useState<Set<string>>(() => new Set(initial));
  const chosen = locks.songs.filter((s) => picked.has(s.id));
  const usedSeconds = chosen.reduce((sum, s) => sum + s.seconds, 0);
  const { hours, songs } = locks.target;
  const fits = (hours === null || usedSeconds <= hours * 3600) && (songs === null || chosen.length <= songs);
  const changed = chosen.length !== initial.length || initial.some((id) => !picked.has(id));
  const waiting = locks.picksChangeableAt !== null;
  const toggle = (id: string, on: boolean) => setPicked((prev) => {
    const next = new Set(prev);
    if (on) next.add(id); else next.delete(id);
    return next;
  });
  const total = hours !== null ? `${musicLength(usedSeconds)} of ${hoursWord(hours)}` : `${chosen.length} of ${songs} songs`;
  return (
    <Card
      title="Songs that stay playable"
      note={locks.locked
        ? `You can change these once every 30 days.${waiting ? ` Next on ${longDate(locks.picksChangeableAt)}.` : ''}`
        : 'If you don’t choose, the most recently edited songs that fit stay playable.'}
    >
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (fits && changed) onSave([...picked]); }}>
        <p className={`text-sm tabular-nums ${fits ? 'text-gray-300' : 'text-red-300'}`} aria-live="polite">
          {total}{fits ? '' : ', more than the plan covers'}
        </p>
        <ul className="max-h-96 space-y-2 overflow-y-auto pr-1">
          {locks.songs.map((s) => (
            <li key={s.id} className="flex items-start justify-between gap-4">
              <fieldset disabled={waiting || busy} className="min-w-0">
                <Check checked={picked.has(s.id)} onChange={(on) => toggle(s.id, on)}>
                  <span className="text-gray-100">{s.title}</span>
                  {s.artist && <span className="text-gray-400"> · {s.artist}</span>}
                  {s.deleteAt && <span className="block text-xs text-red-300">Deleted on {longDate(s.deleteAt)} unless kept</span>}
                </Check>
              </fieldset>
              <span className="flex shrink-0 items-center gap-1.5 text-xs text-gray-400 tabular-nums">
                {s.locked && s.files && s.files.length > 0 && (
                  <button
                    type="button"
                    onClick={() => downloadFiles(s.files!)}
                    className="mr-1 underline underline-offset-4 hover:text-gray-200"
                    aria-label={`Download ${s.title}`}
                  >
                    Download
                  </button>
                )}
                {s.locked && <><LockIcon /><span className="sr-only">Locked,</span></>}
                {musicLength(s.seconds)}
              </span>
            </li>
          ))}
        </ul>
        {changed && !waiting && (
          <div className="flex flex-wrap items-center gap-3">
            <button type="submit" disabled={busy || !fits} className={SECONDARY_BUTTON}>{busy ? 'Saving…' : 'Save'}</button>
            <button type="button" disabled={busy} onClick={() => setPicked(new Set(initial))} className="text-sm text-gray-400 underline underline-offset-4 hover:text-gray-200">
              Cancel
            </button>
          </div>
        )}
      </form>
    </Card>
  );
}

/**
 * Save each of a locked song's files (its stems and score). The server sends
 * them as downloads; a short gap between them keeps browsers from dropping any.
 */
function downloadFiles(urls: string[]): void {
  urls.forEach((url, i) => {
    setTimeout(() => {
      const a = document.createElement('a');
      a.href = url;
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      a.remove();
    }, i * 400);
  });
}

/** A − n hours + control, for picking hours. */
function HoursStepper({ label, value, min, max, onChange, disabled }: {
  label: string; value: number; min: number; max: number; onChange: (n: number) => void; disabled?: boolean;
}) {
  const step = 'flex h-9 w-9 items-center justify-center rounded-lg border border-gray-600 text-lg text-gray-200 hover:border-gray-400 disabled:opacity-40 disabled:hover:border-gray-600';
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
      <span className="text-gray-300">{label}</span>
      <div className="flex items-center gap-3" role="group" aria-label={label}>
        <button type="button" className={step} onClick={() => onChange(value - 1)} disabled={disabled || value <= min} aria-label="One hour fewer">−</button>
        <span className="min-w-[5.5rem] text-center font-medium tabular-nums text-gray-100" aria-live="polite">{hoursWord(value)}</span>
        <button type="button" className={step} onClick={() => onChange(value + 1)} disabled={disabled || value >= max} aria-label="One hour more">+</button>
      </div>
    </div>
  );
}

/** What a month costs for this many hours, before discounts and tax. */
function priceFor(r: Billing['hours']['rates'], hours: number): number {
  const extra = Math.max(0, hours - r.includedHours);
  const first = Math.min(extra, r.breakAtHours - r.includedHours);
  return r.baseCents + first * r.perHourCents + (extra - first) * r.afterCents;
}

/** One part of the plan page: a titled box, each at the same level. */
function Card({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  const id = `card-${title.toLowerCase().replace(/[^a-z]+/g, '-')}`;
  return (
    <section aria-labelledby={id} className="space-y-4 rounded-xl border border-gray-800 p-5 sm:p-6">
      <div className="space-y-1">
        <h2 id={id} className="text-lg font-semibold text-gray-100">{title}</h2>
        {note && <p className="text-sm text-gray-400 max-w-prose">{note}</p>}
      </div>
      {children}
    </section>
  );
}

/** A used-of-limit meter for a sized plan, like a storage bar: full or over shows in red. */
function Meter({ label, used, limit }: { label: string; used: number; limit: number }) {
  const pct = Math.min(100, (used / Math.max(1, limit)) * 100);
  const full = used >= limit;
  return (
    <div className="space-y-1.5 text-sm">
      <div className="flex items-baseline justify-between gap-4">
        <span className="text-gray-300">{label}</span>
        <span className={`tabular-nums ${full ? 'text-red-300' : 'text-gray-400'}`}>
          {used} of {limit}{used > limit ? ', over the limit' : full ? ', full' : ''}
        </span>
      </div>
      <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={limit} aria-valuenow={used}
        className="h-2.5 overflow-hidden rounded-full bg-gray-800">
        <div className={`h-full rounded-full ${full ? 'bg-red-400' : 'bg-gray-200'}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

/** One question, closed until opened. */
function Question({ q, children }: { q: string; children: ReactNode }) {
  return (
    <details className="group py-3 first:pt-0">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-gray-100 [&::-webkit-details-marker]:hidden">
        {q}
        <svg aria-hidden viewBox="0 0 16 16" className="h-4 w-4 shrink-0 text-gray-500 transition-transform group-open:rotate-180" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
          <path d="M4 6l4 4 4-4" />
        </svg>
      </summary>
      <p className="mt-2 text-gray-400 max-w-prose">{children}</p>
    </details>
  );
}
