import { useEffect, useMemo, useState } from 'react';

/**
 * The portal's palette, for copying. Every color is read from the page's own
 * CSS variables (src/palette.css), so a swatch is always what the app uses.
 */

type Format = 'hex' | 'class' | 'variable';

interface Swatch {
  /** The variable and class name, without `--color-` or `bg-`. */
  token: string;
  label: string;
  use: string;
}

const FAMILIES: { name: string; note: string; swatches: Swatch[] }[] = [
  {
    name: 'Indigo',
    note: 'Actions, links and anything selected. The classes say “blue”.',
    swatches: [
      { token: 'blue-50', label: '50', use: 'Rarely needed' },
      { token: 'blue-100', label: '100', use: 'Text on deep indigo' },
      { token: 'blue-200', label: '200', use: 'Text on deep indigo' },
      { token: 'blue-300', label: '300', use: 'Link hover' },
      { token: 'blue-400', label: '400', use: 'Links, accent text' },
      { token: 'blue-500', label: '500', use: 'Button hover, toggles' },
      { token: 'blue-600', label: '600', use: 'Main buttons, the logo' },
      { token: 'blue-700', label: '700', use: 'Deep fill' },
      { token: 'blue-800', label: '800', use: 'Deep fill' },
      { token: 'blue-900', label: '900', use: 'Tint behind text' },
      { token: 'blue-950', label: '950', use: 'Tint behind text' },
    ],
  },
  {
    name: 'Midnight',
    note: 'Backgrounds and text. The classes say “gray”.',
    swatches: [
      { token: 'gray-50', label: '50', use: 'Brightest text' },
      { token: 'gray-100', label: '100', use: 'Headings' },
      { token: 'gray-200', label: '200', use: 'Main text' },
      { token: 'gray-300', label: '300', use: 'Long text' },
      { token: 'gray-400', label: '400', use: 'Secondary text' },
      { token: 'gray-500', label: '500', use: 'Hints and labels' },
      { token: 'gray-600', label: '600', use: 'Gray button hover' },
      { token: 'gray-700', label: '700', use: 'Borders, gray buttons' },
      { token: 'gray-800', label: '800', use: 'Cards and fields' },
      { token: 'gray-900', label: '900', use: 'Panels and menus' },
      { token: 'page', label: 'Page', use: 'Behind everything' },
      { token: 'gray-950', label: '950', use: 'Darker than the page' },
    ],
  },
  {
    name: 'Doorlight',
    note: 'The warm light in the logo. Illustration and marketing only.',
    swatches: [
      { token: 'doorlight-violet', label: 'Violet', use: 'Artwork' },
      { token: 'doorlight-magenta', label: 'Magenta', use: 'Artwork' },
      { token: 'doorlight-rose', label: 'Rose', use: 'Artwork' },
      { token: 'doorlight-coral', label: 'Coral', use: 'Artwork' },
      { token: 'doorlight-orange', label: 'Orange', use: 'Artwork' },
    ],
  },
];

const ALL = FAMILIES.flatMap((f) => f.swatches);

/** The palette's hex values, once the page's styles are in. */
function usePalette(): Record<string, string> {
  const [hexes, setHexes] = useState<Record<string, string>>({});
  useEffect(() => {
    const css = getComputedStyle(document.documentElement);
    setHexes(Object.fromEntries(ALL.map((s) => [s.token, css.getPropertyValue(`--color-${s.token}`).trim()])));
  }, []);
  return hexes;
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

const FORMATS: { id: Format; label: string }[] = [
  { id: 'hex', label: 'Hex' },
  { id: 'class', label: 'Class' },
  { id: 'variable', label: 'CSS variable' },
];

export function PaletteSwatches() {
  const hexes = usePalette();
  const [format, setFormat] = useState<Format>('hex');
  const [copied, setCopied] = useState<{ token: string; ok: boolean } | null>(null);

  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(null), 1600);
    return () => clearTimeout(t);
  }, [copied]);

  const value = (token: string) =>
    format === 'hex' ? (hexes[token] ?? '') : format === 'class' ? `bg-${token}` : `var(--color-${token})`;

  const copy = async (token: string) => {
    try {
      await navigator.clipboard.writeText(value(token));
      setCopied({ token, ok: true });
    } catch {
      setCopied({ token, ok: false });
    }
  };

  return (
    <div className="text-sm leading-normal text-gray-200">
      <div className="flex flex-wrap items-center gap-3">
        <div role="group" aria-label="What to copy" className="flex gap-1 rounded-lg bg-gray-800 p-1">
          {FORMATS.map((f) => (
            <button
              key={f.id}
              type="button"
              aria-pressed={format === f.id}
              onClick={() => setFormat(f.id)}
              className={`cursor-pointer rounded-md px-3 py-1.5 ${format === f.id ? 'bg-blue-600 text-white' : 'text-gray-300 hover:text-gray-50'}`}
            >
              {f.label}
            </button>
          ))}
        </div>
        <span role="status" className="text-gray-400">
          {!copied
            ? 'Select a color to copy it.'
            : copied.ok
              ? `Copied ${value(copied.token)}`
              : `Couldn’t copy. Type it in: ${value(copied.token)}`}
        </span>
      </div>

      {FAMILIES.map((family) => (
        <div key={family.name} role="group" aria-label={family.name} className="mt-8">
          <div className="text-lg font-semibold text-gray-100">{family.name}</div>
          <div className="mb-3 text-gray-400">{family.note}</div>
          <div className="grid grid-cols-2 gap-x-3 gap-y-4 sm:grid-cols-4">
            {family.swatches.map((s) => (
              <button
                key={s.token}
                type="button"
                onClick={() => copy(s.token)}
                aria-label={`Copy ${family.name} ${s.label}`}
                className="group cursor-pointer self-start rounded-lg text-left focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-gray-200"
              >
                <span
                  className="block h-14 rounded-lg border border-gray-700 group-hover:border-gray-400"
                  style={{ background: `var(--color-${s.token})` }}
                />
                <span className="mt-1.5 block font-semibold text-gray-100">{s.label}</span>
                <span className="block text-xs text-gray-400">{s.use}</span>
                <span className="block font-mono text-xs break-all text-gray-300">
                  {copied?.token === s.token && copied.ok ? 'Copied' : value(s.token) || ' '}
                </span>
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

const TEXTS = [
  { token: 'white', label: 'White' },
  ...ALL.filter((s) => /^(gray-[1-6]00|blue-[3-6]00)$/.test(s.token)).map((s) => ({
    token: s.token,
    label: `${s.token.startsWith('blue') ? 'Indigo' : 'Midnight'} ${s.label}`,
  })),
];
const SURFACES = [
  { token: 'page', label: 'Page' },
  { token: 'gray-900', label: 'Midnight 900 (panel)' },
  { token: 'gray-800', label: 'Midnight 800 (card)' },
  { token: 'gray-700', label: 'Midnight 700 (gray button)' },
  { token: 'blue-600', label: 'Indigo 600 (main button)' },
  { token: 'blue-500', label: 'Indigo 500 (button hover)' },
];

const SELECT = 'mt-1 block w-full rounded-lg border border-gray-600 bg-gray-800 px-3 py-2 text-gray-100';

export function PairChecker() {
  const palette = usePalette();
  const hexes = useMemo<Record<string, string>>(() => ({ ...palette, white: '#ffffff' }), [palette]);
  const [text, setText] = useState('gray-400');
  const [surface, setSurface] = useState('gray-800');
  const ready = !!hexes[text] && !!hexes[surface];
  const ratio = ready ? contrast(hexes[text], hexes[surface]) : 0;
  // Cut, not rounded, so 4.46 never shows as a passing 4.5.
  const shown = (Math.floor(ratio * 10) / 10).toFixed(1);
  const verdict =
    ratio >= 4.5
      ? { tone: 'text-emerald-300', text: 'Good for any text.' }
      : ratio >= 3
        ? { tone: 'text-amber-300', text: 'Large text and icons only.' }
        : { tone: 'text-red-300', text: 'Too faint. Pick a brighter text color.' };

  return (
    <div className="grid gap-4 rounded-xl border border-gray-700 bg-gray-900 p-5 text-sm leading-normal text-gray-200 sm:grid-cols-2">
      <div className="space-y-4">
        <label className="block text-gray-300">
          Text
          <select className={SELECT} value={text} onChange={(e) => setText(e.target.value)}>
            {TEXTS.map((t) => <option key={t.token} value={t.token}>{t.label}</option>)}
          </select>
        </label>
        <label className="block text-gray-300">
          Background
          <select className={SELECT} value={surface} onChange={(e) => setSurface(e.target.value)}>
            {SURFACES.map((s) => <option key={s.token} value={s.token}>{s.label}</option>)}
          </select>
        </label>
      </div>
      <div className="flex flex-col gap-3">
        <div
          className="flex flex-1 items-center justify-center rounded-lg border border-gray-700 p-5 text-center text-base"
          style={{ background: hexes[surface], color: hexes[text] }}
        >
          Take it from the second chorus
        </div>
        <div role="status">
          {ready && (
            <>
              <span className="font-semibold text-gray-100 tabular-nums">{shown} to 1.</span>{' '}
              <span className={verdict.tone}>{verdict.text}</span>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/** One small dialog, built the way the app builds them. */
export function PaletteInUse() {
  return (
    <div className="rounded-xl border border-gray-700 bg-gray-900 p-5 text-sm leading-normal">
      <div className="text-lg font-semibold text-gray-100">Share this set list</div>
      <div className="mt-1 text-gray-300">Anyone in the band can open it and practice in order.</div>
      <div className="mt-4 rounded-lg border border-gray-700 bg-gray-800 p-3">
        <div className="text-gray-100">Friday at the Maple Leaf</div>
        <div className="text-gray-400">12 songs</div>
        <div className="text-gray-500">Changed yesterday</div>
      </div>
      <div className="mt-3 text-amber-300">Two songs have no charts yet.</div>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <span className="rounded-lg bg-blue-600 px-4 py-2 font-medium text-white">Share</span>
        <span className="rounded-lg bg-gray-700 px-4 py-2 text-gray-200">Cancel</span>
        <span className="px-2 text-blue-400">See who has access</span>
      </div>
    </div>
  );
}
