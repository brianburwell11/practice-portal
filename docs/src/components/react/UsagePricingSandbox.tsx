import { useState, type CSSProperties } from 'react';

// Usage pricing from usage-based-pricing-research.mdx: a base price that
// includes some hours of music, then a price per extra hour, cheaper past a
// break point. Hours are song length (not × stems), rounded up to whole hours.
const PLAN = {
  base: 5.99,
  includedHours: 1,
  perHour: 2.99,
  breakAt: 4,
  perHourAfter: 1.99,
  serverCost: 6.69,
};

// Fly setups from "Server cost scenarios" in usage-based-pricing-research.mdx.
const SERVERS = [
  { label: '1 shared machine', cost: 6.69 },
  { label: '1 bigger machine', cost: 13.4 },
  { label: '2 web + worker', cost: 19 },
  { label: '2 dedicated', cost: 64 },
];

const SONG_MINUTES = 5;

// Example bands, by library size in 5-minute songs.
const BANDS = [
  { songs: 5, note: 'Free plan today' },
  { songs: 10, note: 'a new band' },
  { songs: 18, note: 'one short set' },
  { songs: 30, note: 'a gigging cover band' },
  { songs: 50, note: 'a typical band' },
  { songs: 72, note: 'two sets and spares' },
  { songs: 120, note: 'a big library' },
];

// The launch tiers in stripe-billing-plan.mdx, by how many 5-minute songs each
// holds at its own stem count.
const TIERS = [
  { name: 'Free', price: 0, songs: 5 },
  { name: 'Starter', price: 8.99, songs: 18 },
  { name: 'Standard', price: 14.99, songs: 48 },
  { name: 'Pro', price: 26.99, songs: 72 },
];

// Stripe on a US card: 2.9% + 30¢, plus 0.7% for Billing.
const stripeFee = (amount: number) => (amount <= 0 ? 0 : amount * 0.036 + 0.3);

const usd = (x: number) => `$${x.toFixed(2)}`;

const c = {
  bg: 'var(--bg-secondary, #141416)',
  bgInset: 'var(--bg-tertiary, #1A1A1C)',
  text: 'var(--text-primary, #E0DED8)',
  muted: 'var(--text-secondary, #808080)',
  accent: 'var(--accent, #7B68EE)',
  warm: 'var(--accent-warm, #D4A843)',
  border: 'var(--border, #2A2A2C)',
  good: '#5FBF7F',
};

const s: Record<string, CSSProperties> = {
  card: {
    background: c.bg,
    border: `1px solid ${c.border}`,
    borderRadius: 12,
    padding: '1.25rem',
    color: c.text,
    fontSize: 14,
    lineHeight: 1.45,
    margin: '1.5rem 0',
  },
  controls: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
    gap: '1rem 1.5rem',
    marginBottom: '1.25rem',
  },
  label: { display: 'block', fontSize: 12, color: c.muted, marginBottom: 6 },
  input: {
    width: '100%',
    background: c.bgInset,
    border: `1px solid ${c.border}`,
    borderRadius: 8,
    color: c.text,
    padding: '6px 10px',
    fontSize: 15,
    fontVariantNumeric: 'tabular-nums',
  },
  tableWrap: { overflowX: 'auto' },
  table: { width: '100%', borderCollapse: 'collapse', fontVariantNumeric: 'tabular-nums' },
  th: {
    textAlign: 'right',
    fontSize: 12,
    fontWeight: 500,
    color: c.muted,
    padding: '6px 8px',
    borderBottom: `1px solid ${c.border}`,
    whiteSpace: 'nowrap',
  },
  td: { textAlign: 'right', padding: '8px', borderBottom: `1px solid ${c.border}` },
  footer: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    marginTop: '1rem',
    fontSize: 12,
    color: c.muted,
  },
  button: {
    background: 'transparent',
    border: `1px solid ${c.border}`,
    borderRadius: 8,
    color: c.text,
    padding: '6px 12px',
    cursor: 'pointer',
    fontSize: 12,
  },
};

function NumberField(props: { label: string; value: number; step: number; prefix?: string; onChange: (v: number) => void }) {
  return (
    <label>
      <span style={s.label}>{props.label}</span>
      <input
        type="number"
        min={0}
        step={props.step}
        value={props.value}
        style={s.input}
        onChange={(e) => {
          const v = parseFloat(e.target.value);
          props.onChange(Number.isFinite(v) && v >= 0 ? v : 0);
        }}
      />
    </label>
  );
}

export function UsagePricingSandbox() {
  const [base, setBase] = useState(PLAN.base);
  const [includedHours, setIncludedHours] = useState(PLAN.includedHours);
  const [perHour, setPerHour] = useState(PLAN.perHour);
  const [breakAt, setBreakAt] = useState(PLAN.breakAt);
  const [perHourAfter, setPerHourAfter] = useState(PLAN.perHourAfter);
  const [serverCost, setServerCost] = useState(PLAN.serverCost);

  const isPlan =
    base === PLAN.base &&
    includedHours === PLAN.includedHours &&
    perHour === PLAN.perHour &&
    breakAt === PLAN.breakAt &&
    perHourAfter === PLAN.perHourAfter &&
    serverCost === PLAN.serverCost;

  const reset = () => {
    setBase(PLAN.base);
    setIncludedHours(PLAN.includedHours);
    setPerHour(PLAN.perHour);
    setBreakAt(PLAN.breakAt);
    setPerHourAfter(PLAN.perHourAfter);
    setServerCost(PLAN.serverCost);
  };

  // Graduated: hours up to `breakAt` at `perHour`, the rest at `perHourAfter`.
  const priceFor = (billedHours: number) => {
    const extra = Math.max(0, billedHours - includedHours);
    const atFirstRate = Math.min(extra, Math.max(0, breakAt - includedHours));
    const atSecondRate = extra - atFirstRate;
    return base + atFirstRate * perHour + atSecondRate * perHourAfter;
  };

  const rows = BANDS.map((b) => {
    const hours = (b.songs * SONG_MINUTES) / 60;
    const billed = Math.max(1, Math.ceil(hours - 1e-9));
    const free = b.songs <= 5;
    const price = free ? 0 : priceFor(billed);
    const tier = TIERS.find((t) => b.songs <= t.songs);
    const tierPrice = tier?.price;
    return {
      ...b,
      hours,
      billed,
      free,
      price,
      kept: price - stripeFee(price),
      tier: tier?.name ?? 'none fits',
      tierPrice,
    };
  });

  // How many paying bands cover the server, at the smallest bill and at a typical band.
  const smallestKept = rows.find((r) => !r.free)?.kept ?? 0;
  const typicalKept = rows.find((r) => r.songs === 50)?.kept ?? 0;
  const bandsToCover = (kept: number) => (kept > 0 ? Math.ceil(serverCost / kept - 1e-9) : Infinity);
  const coverage = [
    { label: 'Bands on the smallest bill', kept: smallestKept },
    { label: 'Typical 50-song bands', kept: typicalKept },
  ];

  return (
    <div style={s.card}>
      <div style={s.controls}>
        <NumberField label="Base price / month" value={base} step={0.5} onChange={setBase} />
        <NumberField label="Hours included in base" value={includedHours} step={1} onChange={setIncludedHours} />
        <NumberField label="Each extra hour" value={perHour} step={0.25} onChange={setPerHour} />
        <NumberField label="Cheaper rate after hour" value={breakAt} step={1} onChange={setBreakAt} />
        <NumberField label="Each hour after that" value={perHourAfter} step={0.25} onChange={setPerHourAfter} />
      </div>

      <div style={s.tableWrap}>
        <table style={s.table}>
          <thead>
            <tr>
              <th style={{ ...s.th, textAlign: 'left' }}>Band</th>
              <th style={s.th}>Music</th>
              <th style={s.th}>Billed as</th>
              <th style={s.th}>Usage price</th>
              <th style={s.th}>We keep</th>
              <th style={s.th}>Tiers today</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const cheaper = r.tierPrice !== undefined && r.price < r.tierPrice - 0.005;
              const dearer = r.tierPrice !== undefined && r.price > r.tierPrice + 0.005;
              return (
                <tr key={r.songs}>
                  <td style={{ ...s.td, textAlign: 'left' }}>
                    <div style={{ fontWeight: 600 }}>{r.songs} songs</div>
                    <div style={{ fontSize: 11, color: c.muted }}>{r.note}</div>
                  </td>
                  <td style={s.td}>{r.hours.toFixed(1)} h</td>
                  <td style={s.td}>{r.free ? 'Free' : `${r.billed} h`}</td>
                  <td style={{ ...s.td, fontSize: 17, fontWeight: 600, color: c.warm }}>{r.free ? '$0' : usd(r.price)}</td>
                  <td style={s.td}>{r.free ? '$0' : usd(r.kept)}</td>
                  <td style={s.td}>
                    <div>{r.tierPrice === undefined ? 'n/a' : usd(r.tierPrice)}</div>
                    <div style={{ fontSize: 11, color: cheaper ? c.good : dearer ? c.warm : c.muted }}>
                      {r.tier}
                      {cheaper ? ', usage is cheaper' : dearer ? ', usage costs more' : ''}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div style={{ marginTop: '1.25rem' }}>
        <span style={s.label}>Server cost / month (Fly)</span>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          <input
            type="number"
            min={0}
            step={1}
            value={serverCost}
            aria-label="Server cost per month"
            style={{ ...s.input, width: 110 }}
            onChange={(e) => {
              const v = parseFloat(e.target.value);
              setServerCost(Number.isFinite(v) && v >= 0 ? v : 0);
            }}
          />
          {SERVERS.map((sv) => (
            <button
              key={sv.label}
              type="button"
              aria-pressed={serverCost === sv.cost}
              onClick={() => setServerCost(sv.cost)}
              style={{
                ...s.button,
                borderColor: serverCost === sv.cost ? c.accent : c.border,
                color: serverCost === sv.cost ? c.text : c.muted,
              }}
            >
              {sv.label} {usd(sv.cost)}
            </button>
          ))}
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '0.75rem', marginTop: '0.75rem' }}>
          {coverage.map((cv) => {
            const n = bandsToCover(cv.kept);
            return (
              <div key={cv.label} style={{ background: c.bgInset, borderRadius: 8, padding: '0.75rem 0.9rem' }}>
                <div style={{ fontSize: 12, color: c.muted, marginBottom: 4 }}>{cv.label} to cover it</div>
                <div style={{ fontSize: 20, fontWeight: 600, color: c.warm, fontVariantNumeric: 'tabular-nums' }}>
                  {Number.isFinite(n) ? n : 'n/a'}
                </div>
                <div style={{ fontSize: 12, color: c.muted }}>each keeps {usd(cv.kept)} a month</div>
              </div>
            );
          })}
        </div>
      </div>

      <div style={s.footer}>
        <span>
          5-minute songs, any number of stems. Hours round up to whole hours. "We keep" is after Stripe's 2.9% + 30¢ + 0.7% Billing on a US card; storage is under 2¢ a month for every row.
        </span>
        <button type="button" style={{ ...s.button, opacity: isPlan ? 0.5 : 1 }} onClick={reset} disabled={isPlan}>
          Reset to the proposal
        </button>
      </div>
    </div>
  );
}
