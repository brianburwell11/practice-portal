import { useState, type CSSProperties } from 'react';

// Tier sizes from the Tiers table in stripe-billing-plan.mdx.
type TierKey = 'starter' | 'standard' | 'pro';

interface Size {
  hours: number;
  stems: number;
  members: number;
}

const TIERS: { key: TierKey; name: string }[] = [
  { key: 'starter', name: 'Starter' },
  { key: 'standard', name: 'Standard' },
  { key: 'pro', name: 'Pro' },
];

const PLAN = {
  starter: 5.99,
  standardMult: 9.99 / 5.99,
  proMult: 17.99 / 5.99,
  monthsFree: 2,
  charm: true,
  stereo: false,
  sizes: {
    starter: { hours: 3, stems: 12, members: 10 },
    standard: { hours: 5, stems: 16, members: 20 },
    pro: { hours: 10, stems: 24, members: 50 },
  } as Record<TierKey, Size>,
};

// Opus on our worker: 64 kbps mono is ~0.48 MB per stem per minute; stereo is double.
const MB_PER_STEM_MINUTE = 0.48;
// R2 storage at its paid rate, as the plan assumes.
const R2_PER_GB_MONTH = 0.015;
const SONG_MINUTES = 5;

// Stripe on a US card: 2.9% + 30¢, plus 0.7% for Billing.
const stripeFee = (amount: number) => (amount <= 0 ? 0 : amount * 0.036 + 0.3);

// Nearest price ending in .99 (11.68 → 11.99, 16.40 → 15.99).
const toCharm = (x: number) => Math.max(0.99, Math.round(x + 0.01) - 0.01);

const usd = (x: number) => `$${x.toFixed(2)}`;
const ratio = (x: number) => `${x.toFixed(2)}×`;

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
    gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
    gap: '1rem 1.5rem',
    marginBottom: '1.25rem',
  },
  label: { display: 'block', fontSize: 12, color: c.muted, marginBottom: 6 },
  priceInput: {
    display: 'flex',
    alignItems: 'center',
    background: c.bgInset,
    border: `1px solid ${c.border}`,
    borderRadius: 8,
    padding: '0 10px',
    fontSize: 22,
    fontWeight: 600,
  },
  input: {
    background: 'transparent',
    border: 'none',
    outline: 'none',
    color: c.text,
    font: 'inherit',
    width: '100%',
    padding: '6px 4px',
    fontVariantNumeric: 'tabular-nums',
  },
  sliderRow: { display: 'flex', alignItems: 'center', gap: 10 },
  slider: { flex: 1, accentColor: c.accent },
  sliderValue: { minWidth: 48, textAlign: 'right', fontVariantNumeric: 'tabular-nums' },
  tableWrap: { overflowX: 'auto', margin: '0 -0.25rem' },
  table: { width: '100%', borderCollapse: 'collapse', fontVariantNumeric: 'tabular-nums', minWidth: 520 },
  th: {
    textAlign: 'right',
    fontWeight: 500,
    fontSize: 12,
    color: c.muted,
    padding: '6px 8px',
    borderBottom: `1px solid ${c.border}`,
    whiteSpace: 'nowrap',
  },
  td: { textAlign: 'right', padding: '8px', borderBottom: `1px solid ${c.border}`, whiteSpace: 'nowrap' },
  sizes: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))',
    gap: '0.75rem',
    marginBottom: '1.25rem',
  },
  sizeCard: { background: c.bgInset, borderRadius: 8, padding: '0.75rem 0.9rem' },
  sizeRow: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 6 },
  smallInput: {
    width: 64,
    background: c.bg,
    border: `1px solid ${c.border}`,
    borderRadius: 6,
    color: c.text,
    font: 'inherit',
    padding: '3px 6px',
    textAlign: 'right',
    fontVariantNumeric: 'tabular-nums',
  },
  segment: {
    display: 'inline-flex',
    border: `1px solid ${c.border}`,
    borderRadius: 6,
    overflow: 'hidden',
  },
  footer: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '0.75rem',
    marginTop: '1rem',
    fontSize: 12,
    color: c.muted,
  },
  button: {
    background: 'transparent',
    border: `1px solid ${c.border}`,
    borderRadius: 6,
    color: c.text,
    font: 'inherit',
    fontSize: 12,
    padding: '5px 10px',
    cursor: 'pointer',
  },
};

function Slider({
  label, value, min, max, step, format, onChange,
}: {
  label: string; value: number; min: number; max: number; step: number;
  format: (v: number) => string; onChange: (v: number) => void;
}) {
  return (
    <div>
      <span style={s.label}>{label}</span>
      <div style={s.sliderRow}>
        <input
          type="range" min={min} max={max} step={step} value={value}
          onChange={(e) => onChange(Number(e.target.value))}
          style={s.slider} aria-label={label}
        />
        <span style={s.sliderValue}>{format(value)}</span>
      </div>
    </div>
  );
}

function SizeInput({
  label, value, step, onChange,
}: { label: string; value: number; step: number; onChange: (v: number) => void }) {
  return (
    <label style={s.sizeRow}>
      <span style={{ color: c.muted, fontSize: 12 }}>{label}</span>
      <input
        type="number" min={0} step={step} value={Number.isNaN(value) ? '' : value}
        onChange={(e) => onChange(e.target.value === '' ? NaN : Number(e.target.value))}
        style={s.smallInput}
      />
    </label>
  );
}

const num = (x: number) => (Number.isFinite(x) && x > 0 ? x : 0);
const perUnit = (price: number, units: number) => (units > 0 ? usd(price / units) : '–');
const gb = (x: number) => (x >= 10 ? `${x.toFixed(0)} GB` : x >= 1 ? `${x.toFixed(2)} GB` : `${(x * 1000).toFixed(0)} MB`);

export function PricingSandbox() {
  const [starterText, setStarterText] = useState(PLAN.starter.toFixed(2));
  const [standardMult, setStandardMult] = useState(PLAN.standardMult);
  const [proMult, setProMult] = useState(PLAN.proMult);
  const [monthsFree, setMonthsFree] = useState(PLAN.monthsFree);
  const [charm, setCharm] = useState(PLAN.charm);
  const [stereo, setStereo] = useState(PLAN.stereo);
  const [sizes, setSizes] = useState(PLAN.sizes);

  const setSize = (key: TierKey, field: keyof Size, v: number) =>
    setSizes((prev) => ({ ...prev, [key]: { ...prev[key], [field]: v } }));

  const starter = Math.max(0, Number.parseFloat(starterText) || 0);
  const priceFor = (key: TierKey) => {
    if (key === 'starter') return starter;
    const raw = starter * (key === 'standard' ? standardMult : proMult);
    return charm ? toCharm(raw) : Math.round(raw * 100) / 100;
  };

  const rows = TIERS.map((t) => {
    const size = sizes[t.key];
    const hours = num(size.hours);
    const stems = num(size.stems);
    const members = num(size.members);
    const storageGB = (hours * 60 * stems * MB_PER_STEM_MINUTE * (stereo ? 2 : 1)) / 1000;
    const storageCost = storageGB * R2_PER_GB_MONTH;
    const monthly = priceFor(t.key);
    const annual = monthly * (12 - monthsFree);
    return {
      t,
      hours,
      stems,
      members,
      storageGB,
      songs: Math.floor((hours * 60) / SONG_MINUTES),
      monthly,
      annual,
      keptMonthly: monthly - stripeFee(monthly) - storageCost,
      keptAnnual: (annual - stripeFee(annual)) / 12 - storageCost,
    };
  });

  const isPlan =
    starter === PLAN.starter && standardMult === PLAN.standardMult && proMult === PLAN.proMult &&
    monthsFree === PLAN.monthsFree && charm === PLAN.charm && stereo === PLAN.stereo &&
    sizes === PLAN.sizes;

  const reset = () => {
    setStarterText(PLAN.starter.toFixed(2));
    setStandardMult(PLAN.standardMult);
    setProMult(PLAN.proMult);
    setMonthsFree(PLAN.monthsFree);
    setCharm(PLAN.charm);
    setStereo(PLAN.stereo);
    setSizes(PLAN.sizes);
  };

  // Each step up should give at least as much more as it costs.
  const steps = [rows[0], rows[1]].map((lo, i) => {
    const hi = rows[i + 1];
    const priceRatio = lo.monthly > 0 ? hi.monthly / lo.monthly : 0;
    const r = (a: number, b: number) => (b > 0 ? a / b : 0);
    return {
      label: `${lo.t.name} → ${hi.t.name}`,
      priceRatio,
      usage: [
        { name: 'Hours', r: r(hi.hours, lo.hours) },
        { name: 'Stems per song', r: r(hi.stems, lo.stems) },
        { name: 'Storage', r: r(hi.storageGB, lo.storageGB) },
        { name: 'Members', r: r(hi.members, lo.members) },
      ],
    };
  });

  const segBtn = (on: boolean): CSSProperties => ({
    background: on ? c.accent : 'transparent',
    color: on ? '#fff' : c.text,
    border: 'none',
    font: 'inherit',
    fontSize: 12,
    padding: '4px 10px',
    cursor: 'pointer',
  });

  return (
    <div style={s.card}>
      <div style={s.controls}>
        <div>
          <label style={s.label} htmlFor="starter-price">Starter, per month</label>
          <div style={s.priceInput}>
            <span style={{ color: c.muted }}>$</span>
            <input
              id="starter-price" type="number" inputMode="decimal" min={0} step={0.5}
              value={starterText} onChange={(e) => setStarterText(e.target.value)}
              style={s.input}
            />
          </div>
        </div>
        <Slider label="Standard costs" value={standardMult} min={1} max={3} step={0.05}
          format={ratio} onChange={setStandardMult} />
        <Slider label="Pro costs" value={proMult} min={1.5} max={6} step={0.05}
          format={ratio} onChange={setProMult} />
        <Slider label="Annual plan, months free" value={monthsFree} min={0} max={4} step={1}
          format={(v) => (v === 0 ? 'none' : `${v}`)} onChange={setMonthsFree} />
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 8 }}>
        <span style={{ ...s.label, marginBottom: 0 }}>Tier sizes: hours of audio × stems per song</span>
        <span style={s.segment} role="group" aria-label="Stem channels">
          <button type="button" style={segBtn(!stereo)} onClick={() => setStereo(false)} aria-pressed={!stereo}>Mono stems</button>
          <button type="button" style={segBtn(stereo)} onClick={() => setStereo(true)} aria-pressed={stereo}>Stereo stems</button>
        </span>
      </div>
      <div style={s.sizes}>
        {rows.map((r) => {
          const size = sizes[r.t.key];
          return (
            <div key={r.t.key} style={s.sizeCard}>
              <div style={{ fontWeight: 600 }}>{r.t.name}</div>
              <SizeInput label="Hours" value={size.hours} step={0.5} onChange={(v) => setSize(r.t.key, 'hours', v)} />
              <SizeInput label="Stems" value={size.stems} step={1} onChange={(v) => setSize(r.t.key, 'stems', v)} />
              <SizeInput label="Members" value={size.members} step={1} onChange={(v) => setSize(r.t.key, 'members', v)} />
              <div style={{ marginTop: 8, fontSize: 12, color: c.muted, fontVariantNumeric: 'tabular-nums' }}>
                <span style={{ color: c.text }}>{gb(r.storageGB)}</span> storage, ~{r.songs} songs
              </div>
            </div>
          );
        })}
      </div>

      <div style={s.tableWrap}>
        <table style={s.table}>
          <thead>
            <tr>
              <th style={{ ...s.th, textAlign: 'left' }}>Tier</th>
              <th style={s.th}>Monthly</th>
              <th style={s.th}>Annual</th>
              <th style={s.th}>Per hour of audio</th>
              <th style={s.th}>Per GB</th>
              <th style={s.th}>We keep / mo</th>
              <th style={s.th}>Kept / mo, annual</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td style={{ ...s.td, textAlign: 'left', color: c.muted }}>Free</td>
              <td style={{ ...s.td, color: c.muted }}>$0</td>
              <td style={{ ...s.td, color: c.muted }} colSpan={5}>6 members, 5 songs</td>
            </tr>
            {rows.map((r) => (
              <tr key={r.t.key}>
                <td style={{ ...s.td, textAlign: 'left' }}>
                  <div style={{ fontWeight: 600 }}>{r.t.name}</div>
                  <div style={{ fontSize: 11, color: c.muted }}>
                    {r.members} members, {r.hours} h × {r.stems} stems
                  </div>
                </td>
                <td style={{ ...s.td, fontSize: 18, fontWeight: 600, color: c.warm }}>{usd(r.monthly)}</td>
                <td style={s.td}>{usd(r.annual)}</td>
                <td style={s.td}>{perUnit(r.monthly, r.hours)}</td>
                <td style={s.td}>{perUnit(r.monthly, r.storageGB)}</td>
                <td style={s.td}>{usd(r.keptMonthly)}</td>
                <td style={s.td}>{usd(r.keptAnnual)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '0.75rem', marginTop: '1rem' }}>
        {steps.map((st) => (
          <div key={st.label} style={{ background: c.bgInset, borderRadius: 8, padding: '0.75rem 0.9rem' }}>
            <div style={{ fontSize: 12, color: c.muted, marginBottom: 4 }}>{st.label}</div>
            <div style={{ marginBottom: 6 }}>
              Costs <strong>{ratio(st.priceRatio)}</strong> as much, gives:
            </div>
            {st.usage.map((u) => {
              const ok = u.r >= st.priceRatio - 0.005;
              return (
                <div key={u.name} style={{ display: 'flex', justifyContent: 'space-between', fontVariantNumeric: 'tabular-nums' }}>
                  <span style={{ color: c.muted }}>{u.name}</span>
                  <span style={{ color: ok ? c.good : c.warm }}>
                    {ratio(u.r)} {ok ? '✓' : 'less than the price'}
                  </span>
                </div>
              );
            })}
          </div>
        ))}
      </div>

      <div style={s.footer}>
        <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer', color: c.text }}>
          <input type="checkbox" checked={charm} onChange={(e) => setCharm(e.target.checked)}
            style={{ accentColor: c.accent }} />
          Round Standard and Pro to .99
        </label>
        <span>Kept is after Stripe's 2.9% + 30¢ + 0.7% Billing on a US card, and R2 storage at the cap.</span>
        <button type="button" style={{ ...s.button, opacity: isPlan ? 0.5 : 1 }} onClick={reset} disabled={isPlan}>
          Reset to the plan
        </button>
      </div>
    </div>
  );
}
