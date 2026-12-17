/**
 * Band page legibility.
 *
 * A band picks its own background and text colors, but the page's UI is
 * written with Tailwind's gray scale (`text-gray-400`, `bg-gray-800`, ...)
 * tuned for the stock dark navy page. Tailwind v4 compiles those classes to
 * `var(--color-gray-400)` and friends, so redefining the scale on the band
 * page root makes every existing class follow the band's colors.
 *
 * Bands only pick a background; the text color ("ink") is chosen here for
 * the best contrast on it. The scale runs from the ink (gray-50) down to the
 * background (gray-950), keeping the stock theme's spacing, then each step
 * that carries text is pushed toward the ink until it reaches a minimum WCAG
 * contrast against the background. A few accent hues used as text (amber,
 * blue, red...) get the same floor, and the blues follow the band's accent.
 */
import type { BandColors } from '../audio/types';

type RGB = [number, number, number]; // sRGB, 0..1
type Lab = [number, number, number]; // OKLab

/** The stock page color (`--color-page` in palette.css). */
export const DEFAULT_PAGE_BG = '#080e22';
/** The portal's own accent (`--color-blue-500` in palette.css), where a band starts. */
export const PORTAL_ACCENT = '#6460fc';
/** The stock page text color, preferred on dark backgrounds. */
export const DEFAULT_PAGE_TEXT = '#f3f4f6';

// ---------- parsing / conversion ----------

export function parseHex(input: string | undefined | null): RGB | null {
  if (!input) return null;
  const s = input.trim();
  let m = /^#?([0-9a-f]{6})$/i.exec(s);
  if (m) {
    const n = parseInt(m[1], 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  }
  m = /^#?([0-9a-f]{3})$/i.exec(s);
  if (m) {
    const [r, g, b] = m[1].split('').map((c) => parseInt(c + c, 16) / 255);
    return [r, g, b];
  }
  return null;
}

export function toHex(rgb: RGB): string {
  return (
    '#' +
    rgb
      .map((c) => Math.round(Math.min(1, Math.max(0, c)) * 255).toString(16).padStart(2, '0'))
      .join('')
  );
}

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const fromLinear = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);

export function rgbToOklab([r, g, b]: RGB): Lab {
  const [lr, lg, lb] = [toLinear(r), toLinear(g), toLinear(b)];
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function oklabToLinear([L, a, b]: Lab): RGB {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

/** OKLab to sRGB, pulling chroma in until the color fits the sRGB gamut. */
function oklabToRgb([L, a, b]: Lab): RGB {
  const Lc = Math.min(1, Math.max(0, L));
  for (let k = 1; k >= 0; k -= 0.05) {
    const lin = oklabToLinear([Lc, a * k, b * k]);
    if (lin.every((c) => c >= -1e-4 && c <= 1 + 1e-4)) {
      return lin.map((c) => fromLinear(Math.min(1, Math.max(0, c)))) as RGB;
    }
  }
  return oklabToLinear([Lc, 0, 0]).map((c) => fromLinear(Math.min(1, Math.max(0, c)))) as RGB;
}

/** Parse `oklch(L% C H)` (Tailwind's palette format). */
function parseOklch(s: string): Lab {
  const m = /oklch\(([\d.]+)%\s+([\d.]+)\s+([\d.]+)\)/.exec(s);
  if (!m) throw new Error(`bad oklch: ${s}`);
  const L = parseFloat(m[1]) / 100;
  const C = parseFloat(m[2]);
  const h = (parseFloat(m[3]) * Math.PI) / 180;
  return [L, C * Math.cos(h), C * Math.sin(h)];
}

// ---------- contrast ----------

export function relativeLuminance(rgb: RGB): number {
  const [r, g, b] = rgb.map(toLinear);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(a: RGB, b: RGB): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** Contrast between two hex colors; 1 if either can't be parsed. */
export function contrastHex(a: string, b: string): number {
  const ra = parseHex(a);
  const rb = parseHex(b);
  return ra && rb ? contrastRatio(ra, rb) : 1;
}

/** Searches aim this far above a floor to survive rounding to 8-bit hex. */
const HEADROOM = 0.08;

const BLACK: RGB = [0, 0, 0];
const WHITE: RGB = [1, 1, 1];

/** Black or white, whichever stands out more on `bg`. */
function extreme(bg: RGB): RGB {
  return contrastRatio(BLACK, bg) >= contrastRatio(WHITE, bg) ? BLACK : WHITE;
}

/**
 * Move `color`'s lightness toward black or white (whichever `bg` favors),
 * keeping its hue, just far enough to reach `min` contrast on `bg`. If even
 * the extreme can't get there, returns the extreme.
 */
function liftLightness(color: Lab, bg: RGB, floor: number): RGB {
  // A little headroom so rounding to hex doesn't land just under the floor.
  const min = floor + HEADROOM;
  const start = oklabToRgb(color);
  if (contrastRatio(start, bg) >= min) return start;
  const targetL = extreme(bg) === WHITE ? 1 : 0;
  const at = (t: number): RGB =>
    oklabToRgb([color[0] + (targetL - color[0]) * t, color[1] * (1 - t * 0.3), color[2] * (1 - t * 0.3)]);
  if (contrastRatio(at(1), bg) < min) return extreme(bg);
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (contrastRatio(at(mid), bg) >= min) hi = mid;
    else lo = mid;
  }
  return at(hi);
}

// ---------- the theme ----------

/** Contrast the text color must reach on the background. */
export const INK_MIN = 7;

/** Near-black text, preferred on light backgrounds. */
const DARK_INK = '#111827';

/**
 * The text color for `bg`: the stock light gray or a near-black, whichever
 * stands out more, or pure white/black if neither reaches `INK_MIN`.
 */
export function resolveInk(bg: RGB): RGB {
  const light = parseHex(DEFAULT_PAGE_TEXT)!;
  const dark = parseHex(DARK_INK)!;
  const best = contrastRatio(light, bg) >= contrastRatio(dark, bg) ? light : dark;
  return contrastRatio(best, bg) >= INK_MIN ? best : extreme(bg);
}

/** The text color for a band background (hex in, hex out). */
export function autoInk(background: string): string {
  const bg = parseHex(background);
  return bg ? toHex(resolveInk(bg)) : DEFAULT_PAGE_TEXT;
}

export const GRAY_STEPS = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950] as const;
type GrayStep = (typeof GRAY_STEPS)[number];

/**
 * Where each step sits between background (0) and ink (1), measured from
 * Tailwind's grays on the stock navy page so the default look carries over.
 * 950 sits just past the background, like the stock theme's darkest gray.
 */
const STEP_POSITION: Record<GrayStep, number> = {
  50: 1,
  100: 0.978,
  200: 0.93,
  300: 0.861,
  400: 0.659,
  500: 0.468,
  600: 0.339,
  700: 0.249,
  800: 0.132,
  900: 0.049,
  950: -0.049,
};

/**
 * Minimum contrast against the background for each step:
 * 50 to 300 are active text (current lyric, current chord),
 * 400 and 500 are upcoming text, labels and icons,
 * 600 is past or de-emphasised text,
 * 700 and 800 are borders and button surfaces, just enough to show.
 * Each floor is capped by what the ink itself reaches, so a mid-gray band
 * still gets the most legible scale possible.
 */
const STEP_FLOOR: Partial<Record<GrayStep, number>> = {
  50: 7,
  100: 7,
  200: 7,
  300: 7,
  400: 4.5,
  500: 4.5,
  600: 3,
  700: 1.5,
  800: 1.2,
};

/** Share of the ink's own contrast each floor may ask for, when the ink is weak. */
const FLOOR_CAP_SHARE: Partial<Record<GrayStep, number>> = {
  400: 0.9,
  500: 0.85,
  600: 0.6,
  700: 0.3,
  800: 0.22,
};

function mixLab(a: Lab, b: Lab, t: number): Lab {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

/**
 * Text steps that also sit on button and card surfaces (`bg-gray-700`,
 * `bg-gray-800`), and the surfaces each one has to read on. Measuring them
 * against the page alone let a label pass there and fail on its button.
 */
const TEXT_ON_SURFACE: Partial<Record<GrayStep, GrayStep[]>> = {
  50: [700, 800],
  100: [700, 800],
  200: [700, 800],
  300: [700, 800],
  400: [700, 800],
  500: [800],
};

/** Contrast text needs on a surface (WCAG AA for small text). */
const TEXT_ON_SURFACE_MIN = 4.5;

/**
 * Contrast the ink keeps on a surface, so the text steps under it have room
 * to sit apart and still reach `TEXT_ON_SURFACE_MIN`.
 */
const SURFACE_INK_MIN = 5.6;

/**
 * How little a surface may stand out from the background when it has to
 * give ground to the text on it. Buttons keep their borders, so they still
 * read as buttons.
 */
const SURFACE_MIN_SHOW: Partial<Record<GrayStep, number>> = { 700: 1.25, 800: 1.12 };

/** The surface steps, placed first: the text steps are measured on them. */
const SURFACE_STEPS: GrayStep[] = [700, 800];

/** Each step's position between background (0) and ink (1), floors applied. */
function scalePositions(bg: RGB, ink: RGB): Record<GrayStep, number> {
  const bgLab = rgbToOklab(bg);
  const inkLab = rgbToOklab(ink);
  const at = (t: number) => oklabToRgb(mixLab(bgLab, inkLab, t));
  /** Smallest position in [lo, 1] where `ok` holds (it must only ever turn true). */
  const lowest = (lo: number, ok: (t: number) => boolean): number => {
    if (ok(lo)) return lo;
    let hi = 1;
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) / 2;
      if (ok(mid)) hi = mid;
      else lo = mid;
    }
    return hi;
  };
  /** The floor a step asks for, capped by what the ink reaches on `under`. */
  const need = (step: GrayStep, floor: number, under: RGB) =>
    Math.max(1, Math.min(floor + HEADROOM, contrastRatio(ink, under) * (FLOOR_CAP_SHARE[step] ?? 1)));

  const positions = { ...STEP_POSITION };

  // 1. Surfaces: far enough from the background to show, but never so far
  // toward the ink that text can't read on them. On a mid-tone background
  // (a saturated red, a mid gray) the ink has little room, so the surfaces
  // stay closer to the page.
  for (const step of SURFACE_STEPS) {
    const show = need(step, STEP_FLOOR[step]!, bg);
    let t = lowest(positions[step], (x) => contrastRatio(at(x), bg) >= show);
    if (contrastRatio(ink, at(t)) < SURFACE_INK_MIN + HEADROOM) {
      const least = lowest(0, (x) => contrastRatio(at(x), bg) >= (SURFACE_MIN_SHOW[step] ?? 1));
      // Ink contrast falls as the surface moves toward the ink: take the
      // furthest position that still leaves it enough, but keep it showing.
      let lo = least;
      let hi = t;
      if (contrastRatio(ink, at(lo)) < SURFACE_INK_MIN + HEADROOM) t = lo;
      else {
        for (let i = 0; i < 24; i++) {
          const mid = (lo + hi) / 2;
          if (contrastRatio(ink, at(mid)) >= SURFACE_INK_MIN + HEADROOM) lo = mid;
          else hi = mid;
        }
        t = lo;
      }
    }
    positions[step] = t;
  }

  // 2. Text and the remaining steps: their floor on the background, and the
  // text steps also on each surface they sit on.
  for (const step of GRAY_STEPS) {
    if (SURFACE_STEPS.includes(step)) continue;
    const floor = STEP_FLOOR[step];
    if (!floor) continue;
    const onBg = need(step, floor, bg);
    const surfaces = (TEXT_ON_SURFACE[step] ?? []).map((s) => {
      const surface = at(positions[s]);
      return { surface, min: need(step, TEXT_ON_SURFACE_MIN, surface) };
    });
    positions[step] = lowest(positions[step], (x) => {
      const c = at(x);
      return contrastRatio(c, bg) >= onBg && surfaces.every(({ surface, min }) => contrastRatio(c, surface) >= min);
    });
  }
  // Keep the scale in order: a lower step never sits closer to the
  // background than the step after it.
  for (let i = GRAY_STEPS.length - 2; i >= 0; i--) {
    const step = GRAY_STEPS[i];
    const next = GRAY_STEPS[i + 1];
    positions[step] = Math.max(positions[step], positions[next]);
  }
  return positions;
}

function scaleColors(bg: RGB, ink: RGB, positions: Record<GrayStep, number>): Record<GrayStep, string> {
  const bgLab = rgbToOklab(bg);
  const inkLab = rgbToOklab(ink);
  const out = {} as Record<GrayStep, string>;
  for (const step of GRAY_STEPS) out[step] = toHex(oklabToRgb(mixLab(bgLab, inkLab, positions[step])));
  return out;
}

export function buildNeutralScale(bg: RGB, ink: RGB): Record<GrayStep, string> {
  return scaleColors(bg, ink, scalePositions(bg, ink));
}

/**
 * How much further toward the ink the mixer's surface steps sit, so its
 * strips, knobs and fader tracks read as solid cards rather than faint tints.
 */
const MIXER_SURFACE_BUMP: Partial<Record<GrayStep, number>> = {
  600: 0.06,
  700: 0.07,
  800: 0.07,
  900: 0.05,
};

/** The mixer's slightly more solid surface steps (600 to 900). */
export function buildMixerSurfaces(bg: RGB, ink: RGB): Partial<Record<GrayStep, string>> {
  const positions = scalePositions(bg, ink);
  const bgLab = rgbToOklab(bg);
  const inkLab = rgbToOklab(ink);
  const at = (t: number) => oklabToRgb(mixLab(bgLab, inkLab, t));
  // The dimmest text each card surface carries (readouts are gray-400,
  // labels like "Vol" gray-500); a bump never takes it below AA.
  const textOn: Partial<Record<GrayStep, GrayStep>> = { 600: 400, 700: 400, 800: 500, 900: 500 };
  const bumped = { ...positions };
  for (const [key, bump] of Object.entries(MIXER_SURFACE_BUMP)) {
    const step = Number(key) as GrayStep;
    const text = at(positions[textOn[step] ?? 400]);
    // The fader track (600) carries no text, only the thumb: 3:1 is enough.
    const floor = step === 600 ? 3 : TEXT_ON_SURFACE_MIN;
    const need = Math.min(floor + HEADROOM, contrastRatio(text, at(positions[step])));
    let b = bump;
    while (b > 0.005 && contrastRatio(text, at(positions[step] + b)) < need) b /= 2;
    bumped[step] = positions[step] + (b > 0.005 ? b : 0);
  }
  // Stay below the text steps above them (500 and up).
  for (let i = GRAY_STEPS.indexOf(600); i < GRAY_STEPS.length; i++) {
    const step = GRAY_STEPS[i];
    bumped[step] = Math.min(bumped[step], bumped[GRAY_STEPS[i - 1]]);
  }
  const colors = scaleColors(bg, ink, bumped);
  const out: Partial<Record<GrayStep, string>> = {};
  for (const key of Object.keys(MIXER_SURFACE_BUMP)) out[Number(key) as GrayStep] = colors[Number(key) as GrayStep];
  return out;
}

/**
 * Accent hues the band page uses as text or thin borders straight on the
 * page background (current chord marker, links, errors...), with their stock
 * values (the portal's indigo for the blues, Tailwind's for the rest) and the contrast each needs.
 */
export const ACCENTS: { name: string; value: string; min: number }[] = [
  { name: 'amber-300', value: 'oklch(87.9% 0.169 91.605)', min: 4.5 },
  { name: 'amber-400', value: 'oklch(82.8% 0.189 84.429)', min: 3 },
  { name: 'amber-500', value: 'oklch(76.9% 0.188 70.08)', min: 4.5 },
  { name: 'yellow-200', value: 'oklch(94.5% 0.129 101.54)', min: 4.5 },
  { name: 'yellow-300', value: 'oklch(90.5% 0.182 98.111)', min: 4.5 },
  { name: 'blue-300', value: 'oklch(81.2% 0.096 282.742)', min: 4.5 },
  { name: 'blue-400', value: 'oklch(74.4% 0.133 281.237)', min: 4.5 },
  { name: 'blue-500', value: 'oklch(58.5% 0.225 277.983)', min: 3 },
  { name: 'red-300', value: 'oklch(80.8% 0.114 19.571)', min: 4.5 },
  { name: 'red-400', value: 'oklch(70.4% 0.191 22.216)', min: 4.5 },
  { name: 'green-400', value: 'oklch(79.2% 0.209 151.711)', min: 4.5 },
  { name: 'purple-300', value: 'oklch(82.7% 0.119 306.383)', min: 4.5 },
  { name: 'orange-400', value: 'oklch(75% 0.183 55.934)', min: 4.5 },
];

/** Accent overrides for `bg`: only the ones whose stock value falls short. */
export function buildAccentOverrides(bg: RGB): Record<string, string> {
  const out: Record<string, string> = {};
  for (const { name, value, min } of ACCENTS) {
    const lab = parseOklch(value);
    if (contrastRatio(oklabToRgb(lab), bg) >= min) continue;
    out[name] = toHex(liftLightness(lab, bg, min));
  }
  return out;
}

/**
 * Tailwind's blue scale, for its spacing only: a band's accent scale keeps
 * these lightness steps. The portal's own accent is the indigo in palette.css.
 */
const BLUE_SCALE: [number, string][] = [
  [50, 'oklch(97% 0.014 254.604)'],
  [100, 'oklch(93.2% 0.032 255.585)'],
  [200, 'oklch(88.2% 0.059 254.128)'],
  [300, 'oklch(80.9% 0.105 251.813)'],
  [400, 'oklch(70.7% 0.165 254.624)'],
  [500, 'oklch(62.3% 0.214 259.815)'],
  [600, 'oklch(54.6% 0.245 262.881)'],
  [700, 'oklch(48.8% 0.243 264.376)'],
  [800, 'oklch(42.4% 0.199 265.638)'],
  [900, 'oklch(37.9% 0.146 265.522)'],
  [950, 'oklch(28.2% 0.091 267.935)'],
];

/** Blue steps used as text on the page, and the contrast each needs. */
const ACCENT_TEXT_FLOOR: Record<number, number> = { 200: 4.5, 300: 4.5, 400: 4.5 };

/**
 * The page's blue scale rebuilt around the band's accent: blue-500 is the
 * accent itself, and each other step sits as far above or below it in
 * lightness (and chroma, proportionally) as Tailwind's does from its blue-500.
 * Steps used as text are lifted to stay readable on `bg`.
 */
export function buildAccentScale(accent: RGB, bg: RGB): Record<string, string> {
  const [L, a, b] = rgbToOklab(accent);
  const chroma = Math.hypot(a, b);
  const [baseL, baseA, baseB] = parseOklch(BLUE_SCALE[5][1]);
  const baseChroma = Math.hypot(baseA, baseB);
  const out: Record<string, string> = {};
  for (const [step, value] of BLUE_SCALE) {
    if (step === 500) {
      out[`blue-${step}`] = toHex(accent);
      continue;
    }
    const [sL, sA, sB] = parseOklch(value);
    const k = chroma > 1e-4 ? Math.hypot(sA, sB) / baseChroma : 0;
    const lab: Lab = [Math.min(0.99, Math.max(0.05, L + (sL - baseL))), a * k, b * k];
    const floor = ACCENT_TEXT_FLOOR[step];
    out[`blue-${step}`] = toHex(floor ? liftLightness(lab, bg, floor) : oklabToRgb(lab));
  }
  return out;
}

/** White or near-black, whichever reads better on `fill`. */
function inkOn(fill: RGB): string {
  return contrastRatio(WHITE, fill) >= contrastRatio(parseHex(DARK_INK)!, fill) ? '#ffffff' : DARK_INK;
}

/** Contrast the admin ribbon's small text needs on its fill. */
export const ACCENT_SURFACE_MIN = 4.5;

/**
 * The accent as a fill for small text in `onAccent`: the accent itself when
 * it already reads, otherwise pushed away from the text (darker under white,
 * lighter under dark) just far enough to reach ACCENT_SURFACE_MIN. Many
 * accents, Tailwind's blue-500 among them, sit near 3.7:1 with either ink.
 */
export function accentSurface(accent: RGB, onAccent: RGB): RGB {
  if (contrastRatio(onAccent, accent) >= ACCENT_SURFACE_MIN) return accent;
  const away = relativeLuminance(onAccent) > 0.5 ? BLACK : WHITE;
  const from = rgbToOklab(accent);
  const to = rgbToOklab(away);
  const at = (t: number) => oklabToRgb(mixLab(from, to, t));
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (contrastRatio(onAccent, at(mid)) >= ACCENT_SURFACE_MIN + HEADROOM) hi = mid;
    else lo = mid;
  }
  return at(hi);
}

/** OKLab lightness below which a page counts as dark. */
const DARK_PAGE = 0.35;

/**
 * A row set apart from the page (the song that's playing), moved away from
 * the text color so the text only gains contrast. Null on a dark page, which
 * has no room to go darker: the card surface (gray-700) serves there.
 */
function raisedRow(bg: RGB, ink: RGB): string | null {
  const lab = rgbToOklab(bg);
  if (relativeLuminance(ink) < 0.5) return toHex(oklabToRgb(mixLab(lab, rgbToOklab(WHITE), 0.5)));
  return lab[0] < DARK_PAGE ? null : toHex(oklabToRgb(mixLab(lab, rgbToOklab(BLACK), 0.3)));
}

export interface BandTheme {
  /** CSS custom properties to set on the band page root. */
  vars: Record<string, string>;
  /** The text color used on the page. */
  ink: string;
}

/**
 * The band page's color variables for `colors`, or null when there's no
 * band or its background can't be parsed (the stock theme then applies).
 */
export function bandTheme(
  colors: Pick<BandColors, 'background'> & Partial<Pick<BandColors, 'accent'>> | null | undefined,
): BandTheme | null {
  if (!colors) return null;
  const bg = parseHex(colors.background);
  if (!bg) return null;
  const ink = resolveInk(bg);
  const inkHex = toHex(ink);
  const vars: Record<string, string> = { '--band-ink': inkHex };
  const scale = buildNeutralScale(bg, ink);
  vars['--band-raised'] = raisedRow(bg, ink) ?? scale[700];
  for (const step of GRAY_STEPS) vars[`--color-gray-${step}`] = scale[step];
  for (const [step, hex] of Object.entries(buildMixerSurfaces(bg, ink))) vars[`--mixer-gray-${step}`] = hex;
  for (const [name, hex] of Object.entries(buildAccentOverrides(bg))) vars[`--color-${name}`] = hex;
  // The band's accent takes over the blues (buttons, toggles, focus rings,
  // links), with black or white text on its buttons, whichever reads better.
  const accent = parseHex(colors.accent);
  if (accent) {
    for (const [name, hex] of Object.entries(buildAccentScale(accent, bg))) vars[`--color-${name}`] = hex;
    vars['--color-accent-ink'] = inkOn(parseHex(vars['--color-blue-600'])!);
    vars['--color-on-accent'] = inkOn(accent);
    // The ribbon's fill: the accent, deepened only as far as its text needs.
    const surface = accentSurface(accent, parseHex(vars['--color-on-accent'])!);
    vars['--color-accent-surface'] = toHex(surface);
    // That fill pushed further from the text color, for gradients that only
    // ever gain contrast: darker under white text, lighter under dark.
    const away = vars['--color-on-accent'] === '#ffffff' ? BLACK : WHITE;
    vars['--color-accent-deep'] = toHex(oklabToRgb(mixLab(rgbToOklab(surface), rgbToOklab(away), away === BLACK ? 0.28 : 0.35)));
  }
  return { vars, ink: inkHex };
}

// ---------- phone player ----------

/** Contrast a control's fill (a slider, the play button) needs on its surface. */
const CONTROL_MIN = 3;

/** A step up from a dark page, at least to `floor` so it shows on black too. */
function stepUp(lab: Lab, by: number, floor: number): RGB {
  const [L, a, b] = mixLab(lab, rgbToOklab(WHITE), by);
  return oklabToRgb([Math.max(L, floor), a, b]);
}

/** OKLab chroma below which a color is as good as gray. */
const GRAY_CHROMA = 0.035;
/** How much color the docked player carries: plainly the band's, still quiet behind the waveform. */
const DOCK_CHROMA = 0.085;

/**
 * The phone's docked player: a deep shade of the band's page color. A black,
 * white or gray page has no color to give, so it takes the accent's. A page
 * that's already dark gets a step up from itself, so the player still shows.
 */
export function dockBackground(bg: RGB, accent: RGB): RGB {
  const page = rgbToOklab(bg);
  const chroma = (lab: Lab) => Math.hypot(lab[1], lab[2]);
  const from = chroma(page) >= GRAY_CHROMA ? page : rgbToOklab(accent);
  const L = page[0] < DARK_PAGE ? rgbToOklab(stepUp(page, 0.1, 0.24))[0] : 0.3;
  const c = chroma(from);
  if (c < GRAY_CHROMA) return oklabToRgb([L, 0, 0]);
  const k = Math.min(c, DOCK_CHROMA) / c;
  return oklabToRgb([L, from[1] * k, from[2] * k]);
}

/**
 * The accent for a surface: the band's own where it stands out, then the
 * page's color (a band's other color, strong on the dark dock), then the
 * band's accent lightened or darkened until it does.
 */
function accentOn(accent: RGB, page: RGB, surface: RGB): RGB {
  if (contrastRatio(accent, surface) >= CONTROL_MIN) return accent;
  if (contrastRatio(page, surface) >= CONTROL_MIN) return page;
  return liftLightness(rgbToOklab(accent), surface, CONTROL_MIN);
}

/**
 * The docked player as a full theme of its own, `--band-bg` (its background)
 * included: set the variables on it and every `gray-*` and `blue-*` class
 * inside reads, whatever the band picked.
 */
export function dockTheme(colors: Pick<BandColors, 'background'> & Partial<Pick<BandColors, 'accent'>>): Record<string, string> {
  const page = parseHex(colors.background) ?? parseHex(DEFAULT_PAGE_BG)!;
  const accent = parseHex(colors.accent) ?? parseHex(PORTAL_ACCENT)!;
  const under = dockBackground(page, accent);
  const background = toHex(under);
  const theme = bandTheme({ background, accent: toHex(accentOn(accent, page, under)) })!;
  // The page may have darkened its amber or red. Where the stock one already
  // reads here, the theme leaves it out, so say it or the page's comes through.
  const stock = Object.fromEntries(ACCENTS.map(({ name, value }) => [`--color-${name}`, value]));
  return { ...stock, ...theme.vars, '--band-bg': background };
}
