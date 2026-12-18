import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { musicShort } from './adminHours';

interface Comp {
  id: string;
  bandId: string;
  band: string;
  slug: string;
  tier: string;
  /** Hours of music on the Paid plan; null on an older sized-tier comp. */
  hours: number | null;
  usedSeconds: number;
  startsAt: string;
  endsAt: string;
  reason: string;
  grantedBy: string | null;
}

interface Discount {
  band: string;
  slug: string;
  tier: string | undefined;
  amountCents: number | null;
  interval: 'month' | 'year' | null;
  discountEndsAt: string;
  /** The Paid plan: the hours billed. */
  hours: number | null;
}

/** The Paid plan's hours for a band: music kept against hours bought. */
export interface AdminHours {
  usedSeconds: number;
  /** Hours the Owner chose. */
  plan: number;
  /** The most it may keep: the plan, or "grow up to". */
  limit: number;
  growTo: number | null;
  /** Hours the next renewal charges for. */
  billed: number;
}

interface PaidBand {
  bandId: string;
  band: string;
  slug: string;
  status: string;
  hours: AdminHours;
  nextChargeCents: number | null;
  renewsAt: string | null;
  cancelAtPeriodEnd: boolean;
  full: boolean;
  /** At or past the warning mark (80%). */
  near: boolean;
}

/** A member asked the Owner for more hours from the out-of-room dialog. */
interface HoursRequest {
  at: string;
  band: string;
  slug: string | null;
  who: string;
  email: string | null;
  /** The band has room again (null: no longer on the Paid plan). */
  resolved: boolean | null;
}

/** A lapsed band (no plan, over the Free limits, unused a year) on its way to deletion. */
interface Deletion {
  bandId: string;
  band: string;
  slug: string;
  deletesAt: string;
  lastActiveAt: string;
  over: ('songs' | 'members' | 'storage')[];
  /** The last warning emailed (60, 30, 7 days), or null before the first goes out. */
  notified: number | null;
}

interface AdminBilling {
  paid: PaidBand[];
  hoursSold: number;
  hoursKeptSeconds: number;
  rates: { warnAt: number; text: string };
  requests: HoursRequest[];
  comps: Comp[];
  discounts: Discount[];
  deletions?: Deletion[];
  revenue: { beforeDiscountsCents: number; afterDiscountsCents: number };
  maxCompHours: number;
}

const usd = new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD' });
const date = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
const hoursWord = (n: number) => (n === 1 ? '1 hour' : `${n} hours`);


async function send<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`);
  return data as T;
}

const FIELD = 'bg-gray-800 border border-gray-600 rounded px-2.5 py-1.5 text-sm text-gray-100 focus:outline-none focus:border-blue-500';
const SMALL_BUTTON = 'px-2.5 py-1 rounded bg-gray-700 hover:bg-gray-600 disabled:opacity-50 text-xs text-gray-100';

/**
 * Billing on /admin: revenue before and after discounts, the Paid plan's
 * bands (hours bought, music kept, how full), members' requests for more
 * hours, comps (free plans we grant: at most 12 months at a time, every
 * change audited) and bands on a discount. Coupons and promotion codes live
 * in the Stripe Dashboard.
 */
export function AdminBillingSection({ bands, onChanged }: {
  bands: { id: string; name: string }[] | null;
  onChanged: () => void;
}) {
  const [data, setData] = useState<AdminBilling | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [bandId, setBandId] = useState('');
  const [hours, setHours] = useState(3);
  const [months, setMonths] = useState(6);
  const [reason, setReason] = useState('');

  const load = useCallback(() => {
    send<AdminBilling>('GET', '/api/admin/billing').then(setData, (err) => setError(err.message));
  }, []);
  useEffect(load, [load]);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      load();
      onChanged();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  // A band already comped can't be granted another; extend that one instead.
  const taken = new Set((data?.comps ?? []).map((c) => c.bandId));
  const renewing = new Map((data?.paid ?? []).filter((p) => !p.cancelAtPeriodEnd).map((p) => [p.bandId, p]));
  const grantable = (bands ?? []).filter((b) => !taken.has(b.id)).sort((a, b) => a.name.localeCompare(b.name));
  const setCompHours = (c: Comp, to: number) => run(() => send('POST', `/api/admin/comps/${c.id}/hours`, { hours: to }));

  return (
    <section className="space-y-4">
      <h2 className="text-xl font-semibold text-gray-100">Billing</h2>
      {error && <p role="alert" className="rounded border border-red-700 bg-red-900/30 px-3 py-2 text-sm text-red-300">{error}</p>}
      {!data ? <p className="text-gray-500">Loading…</p> : (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 max-w-3xl">
            <Stat label="Revenue/mo, list price" value={usd.format(data.revenue.beforeDiscountsCents / 100)} />
            <Stat label="Revenue/mo, after discounts" value={usd.format(data.revenue.afterDiscountsCents / 100)} />
            <Stat label="Paying bands" value={String(data.paid.length)} />
            <Stat label="Hours sold" value={`${data.hoursSold} (${musicShort(data.hoursKeptSeconds)} kept)`} />
          </div>

          <div className="space-y-2">
            <h3 className="font-semibold text-gray-200">Paid plan</h3>
            {data.paid.length === 0 ? <p className="text-sm text-gray-500">No bands on the Paid plan yet.</p> : (
              <div className="overflow-x-auto rounded-lg border border-gray-800">
                <table className="w-full text-sm">
                  <thead className="bg-gray-900 text-left text-gray-300">
                    <tr>
                      {['Band', 'Music kept', 'Hours', 'Next charge', 'Renews', ''].map((h, i) => (
                        <th key={h || 'state'} scope="col" className={`px-3 py-2 font-semibold whitespace-nowrap ${i === 3 ? 'text-right' : ''}`}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {data.paid.map((p) => (
                      <tr key={p.bandId} className="border-t border-gray-800">
                        <td className="px-3 py-2"><Link to={`/${p.slug}`} className="text-gray-100 hover:text-blue-300">{p.band}</Link></td>
                        <td className="px-3 py-2 min-w-40"><HoursMeter hours={p.hours} /></td>
                        <td className="px-3 py-2 whitespace-nowrap">
                          {hoursWord(p.hours.plan)}
                          {p.hours.growTo !== null && <div className="text-xs text-gray-500">grows to {p.hours.growTo}, billing {p.hours.billed}</div>}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap">
                          {p.nextChargeCents === null ? <span className="text-gray-500">Ending</span> : usd.format(p.nextChargeCents / 100)}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap tabular-nums">{p.renewsAt ? date(p.renewsAt) : '?'}</td>
                        <td className="px-3 py-2 whitespace-nowrap text-xs">
                          {p.status === 'past_due' ? <span className="text-amber-400">Payment failed</span>
                            : p.full ? <span className="text-amber-400">Full</span>
                              : p.near ? <span className="text-gray-300">Almost full</span>
                                : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="text-xs text-gray-500">
              {data.rates.text}. Owners choose their hours and add more in Plan &amp; billing, charged from the next renewal.
              They’re emailed at {Math.round(data.rates.warnAt * 100)}% full.
            </p>
          </div>

          <div className="space-y-2">
            <h3 className="font-semibold text-gray-200">Requests for more hours</h3>
            {data.requests.length === 0 ? <p className="text-sm text-gray-500">No requests in the last 30 days.</p> : (
              <ul className="divide-y divide-gray-800 rounded-lg border border-gray-800 text-sm">
                {data.requests.map((r, i) => (
                  <li key={`${r.at}-${i}`} className="flex flex-wrap justify-between gap-2 px-3 py-2">
                    <span>
                      {r.slug ? <Link to={`/${r.slug}`} className="text-gray-100 hover:text-blue-300">{r.band}</Link> : <span className="text-gray-400">{r.band}</span>}
                      <span className="text-gray-400"> · {r.who}{r.email && r.email !== r.who ? ` (${r.email})` : ''}</span>
                    </span>
                    <span className="text-gray-400 tabular-nums">
                      {date(r.at)}
                      {r.resolved === true ? ', has room now' : r.resolved === false ? <span className="text-amber-400">, still full</span> : ''}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <p className="text-xs text-gray-500">A member out of room asks the Owner from the upload dialog. The Owner is emailed; each member can ask once a day.</p>
          </div>

          <div className="space-y-2">
            <h3 className="font-semibold text-gray-200">Comps</h3>
            {data.comps.length === 0 ? <p className="text-sm text-gray-500">No comps running.</p> : (
              <div className="overflow-x-auto rounded-lg border border-gray-800">
                <table className="w-full text-sm">
                  <thead className="bg-gray-900 text-left text-gray-300">
                    <tr>
                      {['Band', 'Music kept', 'Hours', 'Ends', 'Reason', 'Granted by', ''].map((h) => (
                        <th key={h || 'actions'} scope="col" className="px-3 py-2 font-semibold whitespace-nowrap">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {[...data.comps].sort((a, b) => a.endsAt.localeCompare(b.endsAt)).map((c) => (
                      <tr key={c.id} className="border-t border-gray-800">
                        <td className="px-3 py-2"><Link to={`/${c.slug}`} className="text-gray-100 hover:text-blue-300">{c.band}</Link></td>
                        <td className="px-3 py-2 min-w-40">
                          {c.hours !== null
                            ? <HoursMeter hours={{ usedSeconds: c.usedSeconds, plan: c.hours, limit: c.hours, growTo: null, billed: 0 }} />
                            : <span className="text-xs text-gray-400">{musicShort(c.usedSeconds)}</span>}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap">
                          {c.hours !== null ? (
                            <span className="inline-flex items-center gap-1">
                              <button type="button" disabled={busy || c.hours <= 1} className={SMALL_BUTTON} aria-label={`One hour fewer for ${c.band}`}
                                onClick={() => void setCompHours(c, c.hours! - 1)}>−</button>
                              <span className="w-8 text-center tabular-nums">{c.hours}</span>
                              <button type="button" disabled={busy || c.hours >= data.maxCompHours} className={SMALL_BUTTON} aria-label={`One more hour for ${c.band}`}
                                onClick={() => void setCompHours(c, c.hours! + 1)}>+</button>
                            </span>
                          ) : (
                            <span>
                              {c.tier}{' '}
                              <button type="button" disabled={busy} className={SMALL_BUTTON} title="Move this comp onto the Paid plan with hours"
                                onClick={() => {
                                  const n = Number(window.prompt(`Hours of music for ${c.band}’s comp on the Paid plan:`, '3'));
                                  if (Number.isInteger(n) && n >= 1 && n <= data.maxCompHours) void setCompHours(c, n);
                                }}>
                                Switch to hours
                              </button>
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap tabular-nums">{date(c.endsAt)}</td>
                        <td className="px-3 py-2">{c.reason}</td>
                        <td className="px-3 py-2 text-gray-400">{c.grantedBy ?? 'Script'}</td>
                        <td className="px-3 py-2 whitespace-nowrap text-right space-x-2">
                          <button disabled={busy} className={SMALL_BUTTON}
                            onClick={() => run(() => send('POST', `/api/admin/comps/${c.id}/extend`, { months: 3 }))}>
                            +3 months
                          </button>
                          <button disabled={busy} className={`${SMALL_BUTTON} text-red-300`}
                            onClick={() => { if (window.confirm(`End ${c.band}’s free ${c.hours !== null ? `plan with ${c.hours} hours` : `${c.tier} plan`} now?`)) void run(() => send('POST', `/api/admin/comps/${c.id}/end`)); }}>
                            End now
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <form
              className="flex flex-wrap items-end gap-2 rounded-lg border border-gray-800 p-3"
              onSubmit={(e) => {
                e.preventDefault();
                const paying = renewing.get(bandId);
                if (paying && !window.confirm(`${paying.band} pays for the Paid plan. Granting the comp sets its subscription to end on ${paying.renewsAt ? date(paying.renewsAt) : 'its renewal date'}, so it isn’t charged again. Grant it?`)) return;
                void run(async () => {
                  await send('POST', '/api/admin/comps', { bandId, hours, months, reason: reason.trim() });
                  setBandId('');
                  setReason('');
                });
              }}
            >
              <label className="space-y-1">
                <span className="block text-xs text-gray-400">Band</span>
                <select value={bandId} onChange={(e) => setBandId(e.target.value)} className={FIELD} required>
                  <option value="">Choose a band</option>
                  {grantable.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </select>
              </label>
              <label className="space-y-1">
                <span className="block text-xs text-gray-400">Hours of music</span>
                <input type="number" min={1} max={data.maxCompHours} value={hours} onChange={(e) => setHours(Number(e.target.value))} className={`${FIELD} w-24`} required />
              </label>
              <label className="space-y-1">
                <span className="block text-xs text-gray-400">Months (1 to 12)</span>
                <input type="number" min={1} max={12} value={months} onChange={(e) => setMonths(Number(e.target.value))} className={`${FIELD} w-24`} />
              </label>
              <label className="space-y-1 grow min-w-40">
                <span className="block text-xs text-gray-400">Reason</span>
                <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={80} placeholder="partner, tester, founding" className={`${FIELD} w-full`} required />
              </label>
              <button type="submit" disabled={busy || !bandId || !reason.trim() || !(hours >= 1 && hours <= data.maxCompHours)} className="px-3 py-1.5 rounded bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-sm font-medium text-accent-ink">
                Grant comp
              </button>
            </form>
            <p className="text-xs text-gray-500">
              A comp is the Paid plan, free, with the hours you set. The band can keep up to that much music, and the Owner can choose the Paid plan
              for more. Comping a band that pays for the Paid plan sets its subscription to end with the period it’s paid for; until then it has whichever gives more hours.
            </p>
          </div>

          <div className="space-y-2">
            <h3 className="font-semibold text-gray-200">On a discount</h3>
            {data.discounts.length === 0 ? <p className="text-sm text-gray-500">No bands on a discount.</p> : (
              <ul className="divide-y divide-gray-800 rounded-lg border border-gray-800 text-sm">
                {data.discounts.map((d) => (
                  <li key={d.slug} className="flex flex-wrap justify-between gap-2 px-3 py-2">
                    <Link to={`/${d.slug}`} className="text-gray-100 hover:text-blue-300">{d.band}</Link>
                    <span className="text-gray-400 tabular-nums">
                      {d.tier}{d.hours ? `, ${hoursWord(d.hours)}` : ''}, {d.amountCents !== null ? usd.format(d.amountCents / 100) : '?'} a {d.interval ?? 'month'} until {date(d.discountEndsAt)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <p className="text-xs text-gray-500">Coupons and promotion codes are made in the Stripe Dashboard, never here.</p>
          </div>

          <div className="space-y-2">
            <h3 className="font-semibold text-gray-200">Scheduled for deletion</h3>
            {!data.deletions?.length ? <p className="text-sm text-gray-500">No lapsed bands scheduled for deletion.</p> : (
              <ul className="divide-y divide-gray-800 rounded-lg border border-gray-800 text-sm">
                {data.deletions.map((d) => (
                  <li key={d.bandId} className="flex flex-wrap justify-between gap-2 px-3 py-2">
                    <Link to={`/${d.slug}`} className="text-gray-100 hover:text-blue-300">{d.band}</Link>
                    <span className="text-gray-400 tabular-nums">
                      Deleted {date(d.deletesAt)}, over on {d.over.join(', ')}, unused since {date(d.lastActiveAt)}
                      {d.notified === null ? ', first email within the hour' : `, ${d.notified}-day email sent`}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <p className="text-xs text-gray-500">
              Bands with no plan or comp, over the Free limits and unused for a year. A comp, a plan, getting under the limits or any use takes a band off this list.
            </p>
          </div>
        </>
      )}
    </section>
  );
}

/** Music kept against the most the band may keep, amber once full. */
export function HoursMeter({ hours }: { hours: AdminHours }) {
  const pct = Math.min(100, (hours.usedSeconds / (hours.limit * 3600)) * 100);
  const full = pct >= 100;
  return (
    <div className="space-y-1">
      <div className="text-xs tabular-nums text-gray-300">
        {musicShort(hours.usedSeconds)} of {hours.limit} h{full ? ', full' : ''}
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-gray-800" role="progressbar" aria-label="Music kept"
        aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)}>
        <div className={`h-full rounded-full ${full ? 'bg-amber-400' : 'bg-gray-300'}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-gray-800 bg-white/[0.03] px-4 py-3">
      <div className="text-xs uppercase tracking-wide text-gray-500">{label}</div>
      <div className="text-xl font-semibold text-gray-100 tabular-nums">{value}</div>
    </div>
  );
}
