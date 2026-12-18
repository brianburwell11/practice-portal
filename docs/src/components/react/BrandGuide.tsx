import { useEffect, useState, type ReactNode } from 'react';

/** Specimens for the brand guidelines page, built with the app's own classes. */

const DESCRIPTIONS = [
  { id: 'line', label: 'A few words', text: 'A practice tool for bands.' },
  {
    id: 'short',
    label: 'Two sentences',
    text: 'Your band’s songs split into stems with the charts in sync. Practice your part anywhere between rehearsals.',
  },
  {
    id: 'long',
    label: 'A paragraph',
    text: 'Practice Portal is a practice tool for bands. Each song is split into stems, one audio file per part, so a musician can solo, mute or turn down any part and play along with the rest of the band. Sheet music and lyrics scroll in time with the audio, the tempo can be slowed without changing pitch, and bands keep setlists for their gigs.',
  },
];

/** The ways we describe Practice Portal, to copy. */
export function Descriptions() {
  const [copied, setCopied] = useState<{ id: string; ok: boolean } | null>(null);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(null), 1600);
    return () => clearTimeout(t);
  }, [copied]);
  const copy = (id: string, text: string) =>
    navigator.clipboard.writeText(text).then(
      () => setCopied({ id, ok: true }),
      () => setCopied({ id, ok: false }),
    );
  return (
    <div className="divide-y divide-gray-700 rounded-xl border border-gray-700 bg-gray-900 text-sm leading-normal">
      {DESCRIPTIONS.map((d) => (
        <div key={d.id} className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 p-5">
          <div className="min-w-0 flex-1 basis-64">
            <div className="text-gray-400">{d.label}</div>
            <div className="mt-1 text-base text-gray-100">{d.text}</div>
          </div>
          <button
            type="button"
            onClick={() => copy(d.id, d.text)}
            aria-label={`Copy: ${d.label.toLowerCase()}`}
            className="cursor-pointer rounded-lg bg-gray-700 px-3 py-1.5 text-gray-200 hover:bg-gray-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gray-200"
          >
            <span aria-live="polite">{copied?.id !== d.id ? 'Copy' : copied.ok ? 'Copied' : 'Couldn’t copy'}</span>
          </button>
        </div>
      ))}
    </div>
  );
}

function Figure({ children, title, note }: { children: ReactNode; title: string; note: string }) {
  return (
    <div className="min-w-0">
      <div className="flex h-44 items-center justify-center rounded-lg border border-gray-700 bg-page">{children}</div>
      <div className="mt-2 font-semibold text-gray-100">{title}</div>
      <div className="text-gray-400">{note}</div>
    </div>
  );
}

const ICON = '/brand/practice-portal-icon-transparent-256.png';
const LOGO = '/brand/practice-portal-logo-transparent-white-text-800.png';
/** The docs style every img (rounded, max-width); these are exact. */
const exact = (width: number, height: number) => ({ width, height, maxWidth: 'none', borderRadius: 0 });

/** Clear space and smallest sizes. */
export function LogoSpacing() {
  return (
    <div className="grid gap-x-4 gap-y-6 text-sm leading-normal text-gray-200 sm:grid-cols-2">
      <Figure title="Room around it" note="Keep a quarter of the door’s height clear on every side.">
        {/* A 64px door, so the dashed edge sits 16px out. */}
        <div className="border border-dashed border-gray-500 p-4">
          <img src={LOGO} alt="The logo with clear space marked around it" style={exact(164, 64)} />
        </div>
      </Figure>
      <Figure title="Smallest sizes" note="Logo 120 px wide. Below that, use the door alone, down to 16 px.">
        <div className="flex items-center gap-10">
          <img src={LOGO} alt="The logo at 120 pixels wide" style={exact(120, 47)} />
          <img src={ICON} alt="The door at 16 pixels" style={exact(16, 16)} />
        </div>
      </Figure>
    </div>
  );
}

const TYPE = [
  { sample: 'Plan and billing', className: 'text-3xl font-bold text-gray-100', use: 'Page title', classes: 'text-3xl font-bold' },
  { sample: 'Stems & groups', className: 'text-xl font-semibold text-gray-100', use: 'Section', classes: 'text-xl font-semibold' },
  { sample: 'Members & sharing', className: 'text-lg font-semibold text-gray-100', use: 'Dialog or card title', classes: 'text-lg font-semibold' },
  { sample: 'Solo the bass, drop the drums, or mute your own part.', className: 'text-sm text-gray-300', use: 'Most text', classes: 'text-sm' },
  { sample: 'Try again', className: 'text-sm font-medium text-gray-100', use: 'Buttons', classes: 'text-sm font-medium' },
  { sample: 'Changed yesterday', className: 'text-xs text-gray-400', use: 'Small details', classes: 'text-xs' },
  { sample: '1:42.6', className: 'font-mono text-sm tabular-nums text-gray-100', use: 'Times, levels, links', classes: 'font-mono tabular-nums' },
];

export function TypeScale() {
  return (
    <div className="text-sm leading-normal text-gray-200">
      <div className="rounded-t-xl border border-gray-700 bg-page px-5 py-8">
        <div
          className="text-5xl font-bold tracking-tight whitespace-nowrap max-sm:text-3xl"
          style={{ fontFamily: '"Hanken Grotesk", system-ui, sans-serif' }}
        >
          <span className="text-white">Practice</span> <span className="text-brand">Portal</span>
        </div>
        <div className="mt-3 text-gray-400">Hanken Grotesk Bold. In the app, it’s only for the name.</div>
      </div>
      <div className="divide-y divide-gray-700 rounded-b-xl border border-t-0 border-gray-700 bg-gray-900">
        {TYPE.map((t) => (
          <div key={t.use} className="grid items-center gap-x-6 gap-y-1 px-5 py-3.5 sm:grid-cols-[1fr_13rem]">
            <div className={t.className}>{t.sample}</div>
            <div>
              <div className="text-gray-300">{t.use}</div>
              <div className="font-mono text-xs text-gray-400">{t.classes}</div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

const SHAPES = [
  { className: 'rounded', name: '4 px', use: 'Small controls', code: 'rounded' },
  { className: 'rounded-lg', name: '8 px', use: 'Buttons, cards, dialogs', code: 'rounded-lg' },
  { className: 'rounded-xl', name: '12 px', use: 'Large panels', code: 'rounded-xl' },
  { className: 'rounded-full', name: 'Round', use: 'Photos, tags, Play', code: 'rounded-full' },
];

export function Corners() {
  return (
    <div className="grid grid-cols-2 gap-4 text-sm leading-normal text-gray-200 sm:grid-cols-4">
      {SHAPES.map((s) => (
        <div key={s.code}>
          <div className={`size-20 border border-gray-600 bg-gray-800 ${s.className}`} />
          <div className="mt-2 font-semibold text-gray-100">{s.name}</div>
          <div className="text-gray-400">{s.use}</div>
          <div className="font-mono text-xs text-gray-300">{s.code}</div>
        </div>
      ))}
    </div>
  );
}
