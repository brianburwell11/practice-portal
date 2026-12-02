import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

interface Comp {
  id: string;
  bandId: string;
  band: string;
  slug: string;
  tier: string;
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
  comps: Comp[];
  discounts: Discount[];
  deletions?: Deletion[];
  revenue: { beforeDiscountsCents: number; afterDiscountsCents: number };
  tiers: { tierId: number; name: string }[];
}

const usd = new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD' });
const date = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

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
 * Billing on /admin: revenue before and after discounts, comps (free plans
 * we grant: at most 12 months at a time, every change audited) and bands on
 * a discount. Coupons and promotion codes live in the Stripe Dashboard.
 */
export function AdminBillingSection({ bands, onChanged }: {
  bands: { id: string; name: string }[] | null;
  onChanged: () => void;
}) {
  const [data, setData] = useState<AdminBilling | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [bandId, setBandId] = useState('');
  const [tierId, setTierId] = useState(2);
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

  const comped = new Set(data?.comps.map((c) => c.bandId));
  const grantable = (bands ?? []).filter((b) => !comped.has(b.id)).sort((a, b) => a.name.localeCompare(b.name));

  return (
    <section className="space-y-4">
      <h2 className="text-xl font-semibold text-gray-100">Billing</h2>
      {error && <p role="alert" className="rounded border border-red-700 bg-red-900/30 px-3 py-2 text-sm text-red-300">{error}</p>}
      {!data ? <p className="text-gray-500">Loading…</p> : (
        <>
          <div className="grid grid-cols-2 gap-3 max-w-xl">
            <Stat label="Revenue/mo, list price" value={usd.format(data.revenue.beforeDiscountsCents / 100)} />
            <Stat label="Revenue/mo, after discounts" value={usd.format(data.revenue.afterDiscountsCents / 100)} />
          </div>

          <div className="space-y-2">
            <h3 className="font-semibold text-gray-200">Comps</h3>
            {data.comps.length === 0 ? <p className="text-sm text-gray-500">No comps running.</p> : (
              <div className="overflow-x-auto rounded-lg border border-gray-800">
                <table className="w-full text-sm">
                  <thead className="bg-gray-900 text-left text-gray-300">
                    <tr>
                      {['Band', 'Plan', 'Ends', 'Reason', 'Granted by', ''].map((h) => (
                        <th key={h || 'actions'} scope="col" className="px-3 py-2 font-semibold whitespace-nowrap">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {[...data.comps].sort((a, b) => a.endsAt.localeCompare(b.endsAt)).map((c) => (
                      <tr key={c.id} className="border-t border-gray-800">
                        <td className="px-3 py-2"><Link to={`/${c.slug}`} className="text-gray-100 hover:text-blue-300">{c.band}</Link></td>
                        <td className="px-3 py-2">{c.tier}</td>
                        <td className="px-3 py-2 whitespace-nowrap tabular-nums">{date(c.endsAt)}</td>
                        <td className="px-3 py-2">{c.reason}</td>
                        <td className="px-3 py-2 text-gray-400">{c.grantedBy ?? 'Script'}</td>
                        <td className="px-3 py-2 whitespace-nowrap text-right space-x-2">
                          <button disabled={busy} className={SMALL_BUTTON}
                            onClick={() => run(() => send('POST', `/api/admin/comps/${c.id}/extend`, { months: 3 }))}>
                            +3 months
                          </button>
                          <button disabled={busy} className={`${SMALL_BUTTON} text-red-300`}
                            onClick={() => { if (window.confirm(`End ${c.band}’s free ${c.tier} plan now?`)) void run(() => send('POST', `/api/admin/comps/${c.id}/end`)); }}>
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
                void run(async () => {
                  await send('POST', '/api/admin/comps', { bandId, tierId, months, reason: reason.trim() });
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
                <span className="block text-xs text-gray-400">Plan</span>
                <select value={tierId} onChange={(e) => setTierId(Number(e.target.value))} className={FIELD}>
                  {data.tiers.map((t) => <option key={t.tierId} value={t.tierId}>{t.name}</option>)}
                </select>
              </label>
              <label className="space-y-1">
                <span className="block text-xs text-gray-400">Months (1 to 12)</span>
                <input type="number" min={1} max={12} value={months} onChange={(e) => setMonths(Number(e.target.value))} className={`${FIELD} w-24`} />
              </label>
              <label className="space-y-1 grow min-w-40">
                <span className="block text-xs text-gray-400">Reason</span>
                <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={80} placeholder="partner, tester, founding" className={`${FIELD} w-full`} required />
              </label>
              <button type="submit" disabled={busy || !bandId || !reason.trim()} className="px-3 py-1.5 rounded bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-sm font-medium text-accent-ink">
                Grant comp
              </button>
            </form>
          </div>

          <div className="space-y-2">
            <h3 className="font-semibold text-gray-200">On a discount</h3>
            {data.discounts.length === 0 ? <p className="text-sm text-gray-500">No bands on a discount.</p> : (
              <ul className="divide-y divide-gray-800 rounded-lg border border-gray-800 text-sm">
                {data.discounts.map((d) => (
                  <li key={d.slug} className="flex flex-wrap justify-between gap-2 px-3 py-2">
                    <Link to={`/${d.slug}`} className="text-gray-100 hover:text-blue-300">{d.band}</Link>
                    <span className="text-gray-400 tabular-nums">
                      {d.tier}, {d.amountCents !== null ? usd.format(d.amountCents / 100) : '?'} a {d.interval ?? 'month'} until {date(d.discountEndsAt)}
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

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-gray-800 bg-white/[0.03] px-4 py-3">
      <div className="text-xs uppercase tracking-wide text-gray-500">{label}</div>
      <div className="text-xl font-semibold text-gray-100 tabular-nums">{value}</div>
    </div>
  );
}
