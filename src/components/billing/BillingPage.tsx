import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { usePageTitle } from '../../hooks/usePageTitle';
import { useBandStore } from '../../store/bandStore';
import { useSessionStore } from '../../store/sessionStore';
import { PageLoader } from '../ui/Loading';
import practicePortalMark from '../../assets/practice-portal-mark-large.png';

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
  comp: { name: string; endsAt: string } | null;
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
  /** The music the band keeps, and what the paid plan charges for it. */
  hours: {
    seconds: number;
    /** Whole hours, at least 1: what the paid plan would charge for now. */
    billed: number;
    priceCents: number;
    /** On the paid plan: the hours Stripe has, which the next renewal charges for. */
    subscribed: number | null;
    /** The Owner's limit on hours, if set. */
    cap: number | null;
    rates: { baseCents: number; includedHours: number; perHourCents: number; breakAtHours: number; afterCents: number };
    rateText: string;
  };
}

const LIVE = new Set(['active', 'trialing', 'past_due', 'incomplete', 'unpaid', 'paused']);

const usd = (cents: number) => `$${(cents / 100).toFixed(2)}`;
const longDate = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' }) : '';
const per = (interval: Interval | null) => (interval === 'year' ? 'year' : 'month');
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
  if (!res.ok) throw new Error(data.error ?? 'Something went wrong. Try again.');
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
  const [busy, setBusy] = useState(false);
  // Checking a promotion code: its own flag, so the checkout button never reads "Opening checkout…" meanwhile.
  const [checkingCode, setCheckingCode] = useState(false);
  const [interval, setBillingInterval] = useState<Interval>('month');
  const [chosen, setChosen] = useState<number | null>(null);
  const [agreeRenewal, setAgreeRenewal] = useState(false);
  const [confirmAdult, setConfirmAdult] = useState(false);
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
    return error ? <Shell bandRoute={band.route} bandName={band.name} bandLogo={band.logo}><p className="text-sm text-red-400">{error}</p></Shell> : <PageLoader />;
  }

  const sub = billing.subscription;
  const live = !!sub && LIVE.has(sub.status);
  // With one plan on offer (the paid plan), it's chosen already.
  const chosenId = chosen ?? (billing.plans.length === 1 ? billing.plans[0].tierId : null);
  const plan = billing.plans.find((p) => p.tierId === chosenId);
  const price = plan?.prices.find((p) => p.interval === interval);
  const hasYearly = billing.plans.some((p) => p.prices.some((x) => x.interval === 'year'));

  const choosePlan = async () => {
    if (!plan || !price) return;
    setBusy(true);
    setError(null);
    try {
      const { url } = await post<{ url: string }>(`${base}/checkout`, {
        tierId: plan.tierId, interval, agreeRenewal, confirmAdult,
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

  const saveCap = async (hours: number | null) => {
    setBusy(true);
    setError(null);
    try {
      setBilling(await post<Billing>(`${base}/hours-cap`, { hours }));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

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
      {notice && <p className="rounded-lg border border-gray-700 bg-gray-800/60 px-4 py-3 text-sm text-gray-200">{notice}</p>}
      {error && <p role="alert" className="rounded-lg border border-red-900/60 px-4 py-3 text-sm text-red-400">{error}</p>}
    </>
  );

  // A band with a plan: the plan leads, and managing it is the one action.
  if (live) {
    return (
      <Shell
        bandRoute={band.route} bandName={band.name} bandLogo={band.logo}
        title={`${billing.tier.name} plan`}
        subtitle={
          <div className="mt-1 space-y-1">
            {sub.amountCents !== null && (
              <p className="text-gray-200 tabular-nums">{usd(sub.amountCents)} a {per(sub.interval)}</p>
            )}
            <StatusLine sub={sub} graceEndsAt={billing.plan.graceEndsAt} />
            {billing.comp && (
              <p className="text-sm text-gray-400">Your free {billing.comp.name} plan also runs until {longDate(billing.comp.endsAt)}.</p>
            )}
          </div>
        }
      >
        {messages}
        <Card title="Usage" note={billing.tier.usage ? 'You pay for the total length of your songs, rounded up to the next hour.' : undefined}>
          <Usage billing={billing} />
        </Card>
        {billing.tier.usage && <HoursPanel billing={billing} busy={busy} onSave={saveCap} />}
        <Card title="Payment">
          <div className="space-y-2">
            <button onClick={manage} disabled={busy} className={PRIMARY_BUTTON}>
              {busy ? 'Opening…' : 'Manage billing'}
            </button>
            <p className="text-sm text-gray-500 max-w-prose">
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
                      className="rounded-lg border border-gray-700 px-4 py-2 text-sm font-medium text-gray-200 hover:border-gray-500 disabled:opacity-40"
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
                  <p className="text-xs text-gray-500 max-w-prose">
                    Canceling a yearly plan ends it at the end of the current month, and the whole months left are refunded.
                  </p>
                </>
              )}
            </div>
          )}
        </Card>
      </Shell>
    );
  }

  const deletion = billing.deletion && (
    <section role="alert" className="space-y-2 rounded-xl border border-red-900/60 bg-red-950/20 px-5 py-4">
      <div className="font-medium text-red-300">This band will be deleted on {longDate(billing.deletion.deletesAt)}</div>
      <p className="text-sm text-gray-300 max-w-prose">
        It holds more {overList(billing.deletion.over)} than the Free plan allows, and nobody has opened it
        since {longDate(billing.deletion.lastActiveAt)}. Pick a plan, get back within the Free limits, or just use it
        to keep it.
      </p>
    </section>
  );

  // Free, lapsed, or needing a plan, with the paid plan on sale: the same
  // sections as a paid band's page, then the offer, priced for this band's
  // music, with checkout inside it, then the questions people ask before paying.
  const offer = billing.plans.find((p) => p.usage);
  const offerPrice = offer?.prices.find((x) => x.interval === 'month');
  if (offer) {
    const monthly = offerPrice ? offerPrice.dealAmountCents ?? offerPrice.amountCents : null;
    const people = billing.usage.members;
    const songsFull = billing.tier.songs !== null && billing.usage.songs >= billing.tier.songs;
    const toOffer = () => document.getElementById('upgrade')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    return (
      <Shell
        bandRoute={band.route} bandName={band.name} bandLogo={band.logo}
        title={billing.plan.state === 'unpaid' ? 'Needs a plan' : `${billing.tier.name} plan`}
        subtitle={
          <p className="mt-1 text-sm text-gray-400">
            {billing.plan.state === 'unpaid' ? band.name
              : billing.comp ? `Free until ${longDate(billing.comp.endsAt)}, with no card needed`
              : sub?.status === 'canceled' ? 'Your Paid plan has ended, so the band is on Free. Nothing has been deleted.'
              : 'No card needed'}
          </p>
        }
      >
        {messages}
        {deletion}
        {billing.plan.state === 'unpaid' && (
          <section aria-label="This band needs a plan" className="space-y-3 rounded-xl border border-amber-400/30 bg-amber-400/5 p-5 sm:p-6">
            <h2 className="text-lg font-semibold text-gray-100">Nothing new can be added yet</h2>
            <p className="text-sm text-gray-300 max-w-prose">
              {billing.plan.freeBand ? <>Your Free Band Portal is <span className="text-gray-100">{billing.plan.freeBand.name}</span>, so this band needs a plan before anyone can add songs, uploads or members. </> : 'This band needs a plan before anyone can add songs, uploads or members. '}
              Everyone can still play everything, and nothing has been deleted.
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
            <p className="text-xs text-gray-500">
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
              Add all the songs you need and bring your whole band. You pay only for the hours of music you keep.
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
                  <s className="deal-strike animate-deal-strike tabular-nums text-gray-500" aria-label={`Regular price ${usd(offerPrice.amountCents)}`}>{usd(offerPrice.amountCents)}</s>
                )}
                <span className="text-gray-400">a month, plus tax</span>
              </div>
              <p className="text-sm text-gray-400">
                For the {billing.hours.seconds > 0 ? musicLength(billing.hours.seconds) : 'music'} {band.name} keeps now
                {people >= 2 ? `, about ${usd(Math.round(monthly / people))} a person for your ${people} members` : ''}.
                {offerPrice.dealAmountCents !== null && billing.deal && !billing.deal.forever
                  ? <span className="text-emerald-300"> {billing.deal.month.charAt(0).toUpperCase()}{billing.deal.month.slice(1)}, then {usd(offerPrice.amountCents)} a month.</span>
                  : null}
              </p>
            </div>
          ) : (
            <p className="text-sm text-gray-400">The plan isn’t available right now. Try again in a few minutes.</p>
          )}

          <div className="grid gap-8 md:grid-cols-[3fr_2fr] lg:gap-12">
            <div className="space-y-5">
              <HoursBar hours={billing.hours} />
              <PriceBreakdown hours={billing.hours} />
            </div>
            <div className="space-y-2">
              <div className="text-sm font-medium text-gray-100">Everything in Free, plus</div>
              <ul className="space-y-2 text-sm text-gray-300">
                <Feature>No song limit: add songs as you need them</Feature>
                <Feature>Your whole band, up to 50 members</Feature>
                <Feature>
                  Each additional hour is {usd(billing.hours.rates.perHourCents)}, or {usd(billing.hours.rates.afterCents)} past{' '}
                  {hoursWord(billing.hours.rates.breakAtHours)}
                </Feature>
              </ul>
            </div>
          </div>

          {offerPrice && monthly !== null && (
            <div className="space-y-4 border-t border-gray-700 pt-6">
              <label className="flex gap-3 text-sm text-gray-300 max-w-prose">
                <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0" checked={agreeRenewal} onChange={(e) => setAgreeRenewal(e.target.checked)} />
                <span>{offerPrice.consentText}</span>
              </label>
              <label className="flex gap-3 text-sm text-gray-300">
                <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0" checked={confirmAdult} onChange={(e) => setConfirmAdult(e.target.checked)} />
                <span>{billing.adultConsentText}</span>
              </label>
              <div className="flex flex-wrap items-center gap-x-6 gap-y-3 pt-1">
                <button onClick={choosePlan} disabled={busy || !agreeRenewal || !confirmAdult} className={`${PRIMARY_BUTTON} w-full sm:w-auto`}>
                  {busy ? 'Opening checkout…' : `Upgrade for ${usd(monthly)} a month`}
                </button>
                {!billing.deal && <CodeEntry onApply={applyCode} busy={checkingCode} />}
              </div>
              <ul className="flex flex-wrap gap-x-5 gap-y-1.5 text-xs text-gray-500">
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
            <Question q="What happens when we add songs?">
              Nothing extra is charged during the month. Each renewal charges for the hours the band keeps that day, and we
              email you before your price goes up. A spending limit keeps it from going past an amount you choose.
            </Question>
            <Question q="Can we cancel?">
              Yes, online, any time, from this page. The plan runs to the end of the month you’ve paid for. Then the band
              moves to Free, nothing is deleted, and everyone can still play everything.
            </Question>
            <Question q="Who pays?">
              Only the band’s Owner. Members never pay and never see card details.
            </Question>
          </div>
          <p className="text-sm text-gray-500">
            More in <Link to="/help/plans-and-billing" className="text-gray-300 underline underline-offset-4 hover:text-white">Plans and billing</Link>.
          </p>
        </Card>
      </Shell>
    );
  }

  // Free (or lapsed): picking a plan is the task. What the band uses now sits
  // above, small; the plans lead; checkout is always in view under them.
  return (
    <Shell bandRoute={band.route} bandName={band.name} bandLogo={band.logo}>
      {messages}
      {deletion}
      {billing.plan.state === 'unpaid' ? (
        <section aria-label="Current plan" className="space-y-3 rounded-xl border border-gray-700 bg-gray-800/40 px-5 py-4">
          <div className="font-medium text-gray-100">This band needs a plan</div>
          <p className="text-sm text-gray-300 max-w-prose">
            {billing.plan.freeBand ? <>Your Free Band Portal is <span className="text-gray-100">{billing.plan.freeBand.name}</span>, so </> : 'So '}
            nothing new can be added here until it has a plan. Everyone can still play everything, and nothing has been
            deleted.
          </p>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <button
              onClick={makeFree}
              disabled={busy || !!billing.plan.freeBandSwitchAt}
              className="rounded-lg border border-gray-600 px-4 py-2 text-sm font-medium text-gray-100 hover:border-gray-400 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              Make this my Free Band Portal instead
            </button>
            <span className="text-xs text-gray-500">
              {billing.plan.freeBandSwitchAt
                ? `You can move it again on ${longDate(billing.plan.freeBandSwitchAt)}.`
                : `${billing.plan.freeBand?.name ?? 'Your other band'} would then need a plan. You can move it once every 30 days.`}
            </span>
          </div>
        </section>
      ) : (
        <section aria-label="Current plan" className="flex flex-col gap-4 rounded-xl border border-gray-800 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="font-medium text-gray-100">{billing.tier.name} plan</div>
            {billing.comp ? (
              <p className="text-sm text-gray-400">
                Free until {longDate(billing.comp.endsAt)}, with no card needed. Choosing a plan below starts charging today.
              </p>
            ) : <StatusLine sub={sub} />}
          </div>
          <div className="sm:w-80"><Usage billing={billing} /></div>
        </section>
      )}

      <section className="space-y-6 pt-4">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="space-y-1">
            <h2 className="text-xl font-semibold text-gray-100 text-balance sm:text-2xl">
              {billing.plans.length === 1 ? 'Upgrade to the Paid plan' : `Pick a plan for ${band.name}`}
            </h2>
            <p className="text-gray-400">
              {billing.plans.some((p) => p.usage)
                ? 'Pay for the music your band keeps. Your whole band and every stem are included.'
                : 'Your whole band is included on every plan.'}
            </p>
          </div>
          {/* A code, left of the billing period: both change the prices below. Hidden once one is applied (its banner has Remove). */}
          <div className="flex flex-wrap items-center gap-x-5 gap-y-3 sm:justify-end">
            {!billing.deal && <CodeEntry onApply={applyCode} busy={checkingCode} />}
            {hasYearly && (
              <div className="inline-flex rounded-lg border border-gray-700 p-1 text-sm" role="radiogroup" aria-label="Billing period">
                {(['month', 'year'] as const).map((i) => (
                  <button
                    key={i}
                    role="radio"
                    aria-checked={interval === i}
                    onClick={() => setBillingInterval(i)}
                    className={`flex items-center gap-2 rounded-md px-3.5 py-1.5 transition-colors ${
                      interval === i ? 'bg-gray-700 text-gray-100' : 'text-gray-400 hover:text-gray-200'
                    }`}
                  >
                    {i === 'month' ? 'Monthly' : 'Yearly'}
                    {i === 'year' && (
                      <span className="whitespace-nowrap rounded-full bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-900">2 months free</span>
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {billing.deal && (
          // The banner opens its own room, so the plans below ease down instead of jumping.
          <div className="grid grid-rows-[1fr] animate-deal-room">
            <div className="min-h-0 overflow-hidden">
              <DealBanner deal={billing.deal} interval={interval} plans={billing.plans} onRemove={removeCode} busy={busy} />
            </div>
          </div>
        )}

        <div className={`grid gap-4 ${billing.plans.length > 1 ? 'lg:grid-cols-3' : ''}`} role="radiogroup" aria-label="Plan">
          {billing.plans.map((p) => {
            const pr = p.prices.find((x) => x.interval === interval);
            // Cards a code covers take the deal one after another, left to right.
            const dealOrder = billing.plans.filter((q) => q.prices.some((x) => x.interval === interval && x.dealAmountCents !== null))
              .findIndex((q) => q.tierId === p.tierId);
            const selected = chosenId === p.tierId;
            return (
              <button
                key={p.tierId}
                role="radio"
                aria-checked={selected}
                disabled={!pr}
                onClick={() => { setChosen(p.tierId); setAgreeRenewal(false); }}
                style={{ '--deal-delay': `${Math.max(0, dealOrder) * 60}ms` } as CSSProperties}
                className={`relative grid grid-cols-[1fr_auto] items-start gap-x-4 gap-y-3 rounded-xl border p-4 text-left transition-colors disabled:opacity-40 lg:flex lg:flex-col lg:items-stretch lg:gap-4 lg:p-5 ${
                  selected ? 'border-gray-200 bg-gray-800/70' : 'border-gray-800 hover:border-gray-600'
                }`}
              >
                {/* Phones: the dot leads the name, the price sits opposite. From lg up the dot moves to the card’s corner. */}
                <div className="col-start-1 row-start-1 flex min-h-8 flex-row-reverse items-center justify-end gap-3 lg:min-h-0 lg:flex-row lg:justify-between">
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="text-lg font-semibold text-gray-100">{p.name}</span>
                  </span>
                  <RadioDot on={selected} />
                </div>
                {pr && (
                  <div className="contents lg:block">
                    <div className="col-start-2 row-start-1 flex flex-wrap items-baseline justify-end gap-x-1.5 whitespace-nowrap text-right text-sm text-gray-100 lg:flex-nowrap lg:justify-start lg:gap-x-2 lg:text-left lg:text-base">
                      <span
                        key={pr.dealAmountCents === null ? 'regular' : 'deal'}
                        className={`basis-full text-2xl font-semibold tabular-nums tracking-tight lg:basis-auto lg:text-3xl ${pr.dealAmountCents !== null ? 'inline-block animate-deal-price-in' : ''}`}
                      >
                        {usd(pr.dealAmountCents ?? pr.amountCents)}
                      </span>
                      {pr.dealAmountCents !== null && (
                        <s className="deal-strike animate-deal-strike tabular-nums text-gray-500" aria-label={`Regular price ${usd(pr.amountCents)}`}>{usd(pr.amountCents)}</s>
                      )}
                      <span className="text-gray-400">a {per(interval)}</span>
                    </div>
                    {pr.dealAmountCents !== null && billing.deal ? (
                      <div className="col-span-2 -mt-1 text-sm text-emerald-300 tabular-nums animate-deal-note-in lg:mt-1 lg:min-h-10">
                        {billing.deal[interval]}{billing.deal.forever ? '' : `, then ${usd(pr.amountCents)} a ${per(interval)}`}
                      </div>
                    ) : billing.deal ? (
                      <div className="col-span-2 -mt-1 text-sm text-gray-500 animate-deal-quiet-in lg:mt-1 lg:min-h-10">Code {billing.deal.code} doesn’t apply to this plan</div>
                    ) : (
                      <>
                        {/* Side by side, the line is kept on monthly too, so the cards don't jump when switching. */}
                        <div className={`col-span-2 -mt-1 text-sm text-gray-500 tabular-nums lg:mt-1 lg:min-h-10 ${interval === 'year' ? '' : 'hidden lg:block'}`}>
                          {interval === 'year' ? `Works out to ${usd(Math.round(pr.amountCents / 12))} a month` : ' '}
                        </div>
                      </>
                    )}
                  </div>
                )}
                <ul className="col-span-2 space-y-1.5 border-t border-gray-800 pt-3 text-sm text-gray-300 lg:space-y-2 lg:pt-4">
                  <Feature>{p.hours} hours of audio</Feature>
                  <Feature>{p.songsApprox} songs with {p.stemsPerSong} stems each</Feature>
                </ul>
              </button>
            );
          })}
        </div>
        {billing.plans.some((p) => !p.usage) && (
          <p className="-mt-2 text-xs text-gray-500">
            Song counts are for 5-minute songs with mono stems. Songs with fewer stems take less room; stereo stems take
            twice as much.
          </p>
        )}


        {plan && price && (
          <div className="rounded-xl border border-gray-800 p-4 sm:p-6">
            <div className="grid gap-6 md:grid-cols-[1fr_auto] md:items-end">
              <div className="space-y-4">
                <div className="text-gray-100">
                  <span className="font-semibold">{plan.usage ? 'Paid plan' : plan.name}</span>
                  <span key={price.dealAmountCents === null ? 'regular' : 'deal'} className={`tabular-nums ${price.dealAmountCents !== null ? 'animate-deal-quiet-in' : ''}`}>
                    <span className="text-gray-400">, </span>
                    {usd(price.dealAmountCents ?? price.amountCents)} a {per(interval)}
                    {price.dealAmountCents !== null && billing.deal && (
                      <span className="text-gray-400 animate-deal-quiet-in">
                        {' '}{billing.deal[interval].replace(/^.*? off /, '')}
                        {billing.deal.forever ? '' : `, then ${usd(price.amountCents)} a ${per(interval)}`}
                      </span>
                    )}
                  </span>
                </div>
                <label className="flex gap-3 text-sm text-gray-300 max-w-prose">
                  <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0" checked={agreeRenewal} onChange={(e) => setAgreeRenewal(e.target.checked)} />
                  <span>{price.consentText}</span>
                </label>
                <label className="flex gap-3 text-sm text-gray-300">
                  <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0" checked={confirmAdult} onChange={(e) => setConfirmAdult(e.target.checked)} />
                  <span>{billing.adultConsentText}</span>
                </label>
              </div>
              <button
                onClick={choosePlan}
                disabled={busy || !agreeRenewal || !confirmAdult}
                className={`${PRIMARY_BUTTON} w-full md:w-auto`}
              >
                {busy ? 'Opening checkout…' : 'Continue to payment'}
              </button>
            </div>
            <ul className="mt-5 flex flex-wrap gap-x-5 gap-y-1.5 border-t border-gray-800 pt-4 text-xs text-gray-500">
              <li className="flex items-center gap-1.5"><LockIcon />Secure checkout by Stripe. We never see your card.</li>
              <li>Cancel any time</li>
              <li>By continuing you agree to the <Link to="/legal/terms" className="underline underline-offset-2 hover:text-gray-300">Terms of Service</Link>.</li>
              {/* With a link's code applied, Stripe takes no other code. */}
              {!billing.deal && <li>Promotion codes go in at checkout</li>}
            </ul>
          </div>
        )}
      </section>
    </Shell>
  );
}

/** An active promotion link: the code, the deal, and which plans it covers. */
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
          className={`w-40 min-w-0 rounded-lg border bg-gray-800 px-3 py-2 text-sm uppercase tracking-wide text-gray-100 transition-colors placeholder:normal-case placeholder:tracking-normal focus:outline-none ${
            error ? 'border-red-400/80' : 'border-gray-600 focus:border-gray-300'
          }`}
          placeholder="Promotion code"
        />
        <button type="submit" disabled={busy || !code.trim()} className="min-w-[7rem] rounded-lg border border-gray-600 px-4 py-2 text-sm font-medium text-gray-100 hover:border-gray-400 disabled:opacity-40">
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

function DealBanner({ deal, interval, plans, onRemove, busy }: {
  deal: NonNullable<Billing['deal']>; interval: Interval; plans: Plan[]; onRemove: () => void; busy: boolean;
}) {
  const covered = plans.filter((p) => p.prices.some((x) => x.interval === interval && x.dealAmountCents !== null)).map((p) => p.name);
  const where = covered.length === plans.length ? 'every plan' : covered.length ? covered.join(' and ') : null;
  return (
    <div role="status" className="flex items-start gap-3 rounded-xl border border-emerald-400/30 bg-emerald-400/10 px-5 py-4 animate-deal-banner-in">
      <TagIcon />
      <div className="flex-1 space-y-0.5">
        <p className="font-medium text-emerald-100">Code {deal.code} applied</p>
        <p className="text-sm text-emerald-200/90">
          {where
            ? `${deal[interval].charAt(0).toUpperCase()}${deal[interval].slice(1)} on ${where}. The prices below include it, and so will checkout.`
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

const PRIMARY_BUTTON =
  'rounded-lg bg-white px-5 py-2.5 font-medium text-gray-900 transition-colors hover:bg-gray-100 '
  + 'disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white';

function RadioDot({ on }: { on: boolean }) {
  return (
    <span
      aria-hidden
      className={`grid h-5 w-5 shrink-0 place-items-center rounded-full border-2 ${on ? 'border-gray-100' : 'border-gray-600'}`}
    >
      {on && <span className="h-2.5 w-2.5 rounded-full bg-gray-100" />}
    </span>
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
  return (
    <div className="min-h-screen bg-page text-gray-300">
      <div className="max-w-5xl mx-auto px-4 sm:px-6 py-10 sm:py-12 space-y-6">
        <header className="space-y-6 pb-2">
          <div className="flex items-center justify-between gap-4">
            <Link to={bandRoute ? `/${bandRoute}` : '/'} className="-my-2 min-w-0 truncate py-2 text-sm text-gray-500 hover:text-gray-300">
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

function StatusLine({ sub, graceEndsAt }: { sub: Billing['subscription']; graceEndsAt?: string | null }) {
  if (!sub || !LIVE.has(sub.status)) {
    return (
      <p className="text-sm text-gray-400">
        {sub?.status === 'canceled' ? 'Your paid plan has ended, so the band is on Free. Nothing has been deleted.' : 'No card needed.'}
      </p>
    );
  }
  if (sub.status === 'past_due' || sub.status === 'unpaid') {
    return (
      <p className="text-sm text-red-400">
        Your last payment didn’t go through. Update your card in Manage billing
        {graceEndsAt ? `. Your plan stays on until ${longDate(graceEndsAt)}` : ''}.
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
      {sub.discountEndsAt && sub.amountCents !== null
        ? `. ${usd(sub.amountCents)} a ${per(sub.interval)} until ${longDate(sub.discountEndsAt)}${
          sub.fullAmountCents !== null ? `, then ${usd(sub.fullAmountCents)} a ${per(sub.interval)}` : ''}`
        : ''}.
    </p>
  );
}

function Usage({ billing }: { billing: Billing }) {
  const { tier, usage, hours } = billing;
  if (tier.usage) {
    return (
      <div className="space-y-5">
        <HoursBar hours={hours} />
        <PriceBreakdown hours={hours} />
      </div>
    );
  }
  const storagePct = Math.min(100, Math.round((usage.storageBytes / tier.storageBytes) * 100));
  return (
    <dl className="grid grid-cols-2 gap-4 text-sm">
      <div>
        <dt className="text-gray-500">Songs</dt>
        <dd className="text-gray-100">{tier.songs === null ? usage.songs : `${usage.songs} of ${tier.songs}`}</dd>
      </div>
      <div>
        <dt className="text-gray-500">Storage</dt>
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
function HoursBar({ hours }: { hours: Billing['hours'] }) {
  const total = hours.billed;
  const usedHours = hours.seconds / 3600;
  const segmented = total <= 12;
  const pct = Math.min(100, (usedHours / total) * 100);
  const extra = Math.max(0, total - hours.rates.includedHours);
  return (
    <div className="space-y-2 text-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <span className="text-gray-100">
          <span className="font-medium tabular-nums">{musicLength(hours.seconds)}</span>
          <span className="text-gray-400"> of {hoursWord(total)} used</span>
        </span>
        <span className="text-gray-500">
          {extra === 0 ? `${hoursWord(hours.rates.includedHours)} included` : `${hours.rates.includedHours} included + ${extra} additional`}
        </span>
      </div>
      <div
        role="progressbar" aria-label="Hours of music used"
        aria-valuemin={0} aria-valuemax={total} aria-valuenow={Math.round(usedHours * 10) / 10}
        aria-valuetext={`${musicLength(hours.seconds)} of ${hoursWord(total)}`}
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

/** What a month costs: the included hour, then the additional hours. */
function PriceBreakdown({ hours }: { hours: Billing['hours'] }) {
  const r = hours.rates;
  const extra = Math.max(0, hours.billed - r.includedHours);
  const atFirst = Math.min(extra, r.breakAtHours - r.includedHours);
  const atAfter = extra - atFirst;
  const rows: [string, number][] = [[`${hoursWord(r.includedHours)} included`, r.baseCents]];
  if (atFirst) rows.push([`${atFirst} additional ${atFirst === 1 ? 'hour' : 'hours'} × ${usd(r.perHourCents)}`, atFirst * r.perHourCents]);
  if (atAfter) rows.push([`${atAfter} more ${atAfter === 1 ? 'hour' : 'hours'} × ${usd(r.afterCents)}`, atAfter * r.afterCents]);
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
        <tr className="border-t border-gray-800 text-gray-100">
          <th scope="row" className="pt-1.5 text-left font-medium">A month, plus tax</th>
          <td className="pt-1.5 text-right font-medium">{usd(hours.priceCents)}</td>
        </tr>
      </tbody>
    </table>
  );
}

/**
 * On the paid plan: the music kept, what the next renewal charges for it,
 * and the Owner's limit on hours.
 */
function HoursPanel({ billing, busy, onSave }: { billing: Billing; busy: boolean; onSave: (hours: number | null) => void }) {
  const { hours } = billing;
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(String(hours.cap ?? Math.max(hours.billed + 1, 2)));
  const parsed = Number(value);
  const valid = Number.isInteger(parsed) && parsed >= 1 && parsed <= 1000;
  const overCap = hours.cap !== null && hours.seconds >= hours.cap * 3600;
  return (
    <Card title="Spending limit" note="Cap your monthly bill. When the band reaches the limit, new songs can’t be added until you raise it.">
      <div className="space-y-3 text-sm">
        {editing ? (
          <form
            className="flex flex-wrap items-center gap-3"
            onSubmit={(e) => { e.preventDefault(); if (valid) { onSave(parsed); setEditing(false); } }}
          >
            <label className="flex items-center gap-2 text-gray-300">
              <span className="sr-only">Most hours of music</span>
              <input
                type="number" min={1} max={1000} step={1} value={value} autoFocus
                onChange={(e) => setValue(e.target.value)}
                className="w-20 rounded-lg border border-gray-600 bg-gray-800 px-3 py-2 text-gray-100 tabular-nums focus:border-gray-300 focus:outline-none"
              />
              hours
            </label>
            {valid && <span className="text-gray-400 tabular-nums">at most {usd(capPrice(hours, parsed))} a month</span>}
            <button type="submit" disabled={busy || !valid} className="rounded-lg border border-gray-600 px-4 py-2 font-medium text-gray-100 hover:border-gray-400 disabled:opacity-40">
              Save
            </button>
            <button type="button" onClick={() => setEditing(false)} className="text-gray-400 underline underline-offset-4 hover:text-gray-200">
              Cancel
            </button>
          </form>
        ) : (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            {hours.cap === null ? (
              <button onClick={() => setEditing(true)} disabled={busy} className="rounded-lg border border-gray-600 px-4 py-2 font-medium text-gray-100 hover:border-gray-400 disabled:opacity-40">
                Set a limit
              </button>
            ) : (
              <>
                <span className="text-gray-100">{hoursWord(hours.cap)}, at most {usd(capPrice(hours, hours.cap))} a month</span>
                <button onClick={() => setEditing(true)} disabled={busy} className="text-gray-400 underline underline-offset-4 hover:text-gray-200 disabled:opacity-40">
                  Change
                </button>
              </>
            )}
            {hours.cap !== null && (
              <button onClick={() => onSave(null)} disabled={busy} className="text-gray-400 underline underline-offset-4 hover:text-gray-200 disabled:opacity-40">
                Remove limit
              </button>
            )}
          </div>
        )}
        {overCap && (
          <p className="text-xs text-gray-400 max-w-prose">
            The band is at its limit, so new songs can’t be added. Nothing is deleted. Raise the limit or delete a song to add more.
          </p>
        )}
      </div>
    </Card>
  );
}

/** The most a month can cost with a limit on hours. */
function capPrice(hours: Billing['hours'], cap: number): number {
  const r = hours.rates;
  const extra = Math.max(0, cap - r.includedHours);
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
