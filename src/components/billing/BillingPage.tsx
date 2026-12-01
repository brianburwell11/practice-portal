import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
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
}

interface Plan extends TierView {
  prices: { interval: Interval; amountCents: number; consentText: string }[];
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
  } | null;
  canManage: boolean;
  plan: {
    state: 'paid' | 'grace' | 'free' | 'unpaid';
    graceEndsAt: string | null;
    /** The Owner's Free Band Portal, when it's another band. */
    freeBand: { name: string; slug: string } | null;
    /** When this band may become the Free Band Portal, if not yet. */
    freeBandSwitchAt: string | null;
  };
  usage: { songs: number; members: number; storageBytes: number };
  plans: Plan[];
  adultConsentText: string;
}

/** The plan most bands should pick (about 50 songs): preselected and marked. */
const RECOMMENDED_TIER = 2;

const LIVE = new Set(['active', 'trialing', 'past_due', 'incomplete', 'unpaid', 'paused']);

const usd = (cents: number) => `$${(cents / 100).toFixed(2)}`;
const longDate = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' }) : '';
const per = (interval: Interval | null) => (interval === 'year' ? 'year' : 'month');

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
  const [interval, setBillingInterval] = useState<Interval>('month');
  const [chosen, setChosen] = useState<number | null>(RECOMMENDED_TIER);
  const [agreeRenewal, setAgreeRenewal] = useState(false);
  const [confirmAdult, setConfirmAdult] = useState(false);
  const returned = useRef(false);

  const base = band ? `/api/bands/${band.id}/billing` : null;

  const load = useCallback(async () => {
    if (!base) return;
    try {
      const res = await fetch(base);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? 'Couldn’t load billing');
      setBilling(data);
    } catch (err) {
      setError((err as Error).message);
    }
  }, [base]);

  // Back from Stripe: ask the server to fetch the result now, rather than wait
  // for Stripe's webhook, then drop the query so a reload doesn't repeat it.
  useEffect(() => {
    if (!base || returned.current) return;
    returned.current = true;
    const checkout = params.get('checkout');
    const portal = params.get('portal');
    if (checkout === 'cancelled') setNotice('Checkout was cancelled. Nothing was charged.');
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
  const plan = billing.plans.find((p) => p.tierId === chosen);
  const price = plan?.prices.find((p) => p.interval === interval);
  const hasYearly = billing.plans.some((p) => p.prices.some((x) => x.interval === 'year'));

  const choosePlan = async () => {
    if (!plan || !price) return;
    setBusy(true);
    setError(null);
    try {
      const { url } = await post<{ url: string }>(`${base}/checkout`, {
        tierId: plan.tierId, interval, agreeRenewal, confirmAdult,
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
      <Shell bandRoute={band.route} bandName={band.name} bandLogo={band.logo}>
        {messages}
        <section className="rounded-xl border border-gray-800 p-6 sm:p-8 space-y-6 max-w-2xl">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
              <h2 className="text-2xl font-semibold text-gray-100">{billing.tier.name} plan</h2>
              {sub.amountCents !== null && (
                <span className="text-gray-300 tabular-nums">{usd(sub.amountCents)} a {per(sub.interval)}</span>
              )}
            </div>
            <StatusLine sub={sub} graceEndsAt={billing.plan.graceEndsAt} />
          </div>
          <Usage billing={billing} />
          <div className="space-y-2 pt-2">
            <button onClick={manage} disabled={busy} className={PRIMARY_BUTTON}>
              {busy ? 'Opening…' : 'Manage billing'}
            </button>
            <p className="text-sm text-gray-500 max-w-prose">
              Change plans, switch between monthly and yearly, update your card, see invoices or cancel, on Stripe’s
              secure page.
            </p>
          </div>
        </section>
      </Shell>
    );
  }

  // Free (or lapsed): picking a plan is the task. What the band uses now sits
  // above, small; the plans lead; checkout is always in view under them.
  return (
    <Shell bandRoute={band.route} bandName={band.name} bandLogo={band.logo}>
      {messages}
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
            <StatusLine sub={sub} />
          </div>
          <div className="sm:w-80"><Usage billing={billing} /></div>
        </section>
      )}

      <section className="space-y-6 pt-4">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="space-y-1">
            <h2 className="text-2xl font-semibold text-gray-100 text-balance">Pick a plan for {band.name}</h2>
            <p className="text-gray-400">Your whole band is included on every plan.</p>
          </div>
          {hasYearly && (
            <div className="inline-flex self-start rounded-lg border border-gray-700 p-1 text-sm sm:self-auto" role="radiogroup" aria-label="Billing period">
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

        <div className="grid gap-4 md:grid-cols-3" role="radiogroup" aria-label="Plan">
          {billing.plans.map((p) => {
            const pr = p.prices.find((x) => x.interval === interval);
            const selected = chosen === p.tierId;
            const recommended = p.tierId === RECOMMENDED_TIER;
            return (
              <button
                key={p.tierId}
                role="radio"
                aria-checked={selected}
                disabled={!pr}
                onClick={() => { setChosen(p.tierId); setAgreeRenewal(false); }}
                className={`relative flex flex-col gap-4 rounded-xl border p-5 text-left transition-colors disabled:opacity-40 ${
                  selected ? 'border-gray-200 bg-gray-800/70' : 'border-gray-800 hover:border-gray-600'
                }`}
              >
                <div className="flex items-center justify-between gap-3">
                  <span className="flex items-center gap-2">
                    <span className="text-lg font-semibold text-gray-100">{p.name}</span>
                    {recommended && (
                      <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-900">Recommended</span>
                    )}
                  </span>
                  <RadioDot on={selected} />
                </div>
                {pr && (
                  <div>
                    <div className="text-gray-100">
                      <span className="text-3xl font-semibold tabular-nums tracking-tight">{usd(pr.amountCents)}</span>
                      <span className="text-gray-400"> a {per(interval)}</span>
                    </div>
                    {/* Side by side, the line is kept on monthly too, so the cards don't jump when switching. */}
                    <div className={`mt-1 h-5 text-sm text-gray-500 tabular-nums ${interval === 'year' ? '' : 'hidden md:block'}`}>
                      {interval === 'year' ? `Works out to ${usd(Math.round(pr.amountCents / 12))} a month` : ' '}
                    </div>
                  </div>
                )}
                <ul className="space-y-2 border-t border-gray-800 pt-4 text-sm text-gray-300">
                  <Feature>{p.hours} hours of audio</Feature>
                  <Feature>{p.songsApprox} songs with {p.stemsPerSong} stems each</Feature>
                </ul>
              </button>
            );
          })}
        </div>
        <p className="-mt-2 text-xs text-gray-500">
          Song counts are for 5-minute songs with mono stems. Songs with fewer stems take less room; stereo stems take
          twice as much.
        </p>

        {plan && price && (
          <div className="rounded-xl border border-gray-800 p-5 sm:p-6">
            <div className="grid gap-6 md:grid-cols-[1fr_auto] md:items-end">
              <div className="space-y-4">
                <div className="text-gray-100">
                  <span className="font-semibold">{plan.name}</span>
                  <span className="text-gray-400">, </span>
                  <span className="tabular-nums">{usd(price.amountCents)} a {per(interval)}</span>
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
              <li>Promotion codes go in at checkout</li>
            </ul>
          </div>
        )}
      </section>
    </Shell>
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

function Shell({ bandRoute, bandName, bandLogo, children }: {
  bandRoute?: string; bandName?: string; bandLogo?: string; children: ReactNode;
}) {
  return (
    <div className="min-h-screen bg-page text-gray-300">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 py-10 sm:py-12 space-y-6">
        <header className="space-y-6 pb-2">
          <div className="flex items-center justify-between gap-4">
            <Link to={bandRoute ? `/${bandRoute}` : '/'} className="text-sm text-gray-500 hover:text-gray-300">
              ← {bandName ?? 'Back'}
            </Link>
            {/* The wordmark, small: the mark, "Practice" in white and "Portal" in the logo's blue. */}
            <Link to="/" className="flex items-center gap-1.5 font-brand font-bold tracking-tight" aria-label="Practice Portal">
              <img src={practicePortalMark} alt="" className="h-6 w-auto" />
              <span><span className="text-white">Practice</span> <span className="text-brand">Portal</span></span>
            </Link>
          </div>
          <div className="flex items-center gap-4">
            {bandLogo && <img src={bandLogo} alt="" className="h-14 w-14 shrink-0 rounded object-contain" />}
            <div className="min-w-0">
              <h1 className="text-3xl font-bold text-gray-100">Plan and billing</h1>
              {bandName && <p className="text-sm text-gray-400 truncate">{bandName}</p>}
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
      <p className="text-sm text-gray-400">
        Ends on {longDate(sub.currentPeriodEnd)}. After that the band moves to Free and keeps everything it has.
      </p>
    );
  }
  return (
    <p className="text-sm text-gray-400">
      Renews on {longDate(sub.currentPeriodEnd)}
      {sub.discountEndsAt ? `. Your discount lasts until ${longDate(sub.discountEndsAt)}` : ''}.
    </p>
  );
}

function Usage({ billing }: { billing: Billing }) {
  const { tier, usage } = billing;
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
