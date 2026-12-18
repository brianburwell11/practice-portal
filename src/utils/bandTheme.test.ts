import { describe, expect, it } from 'vitest';
import {
  ACCENTS,
  DEFAULT_PAGE_BG,
  DEFAULT_PAGE_TEXT,
  PORTAL_ACCENT,
  GRAY_STEPS,
  INK_MIN,
  autoInk,
  bandTheme,
  buildAccentScale,
  contrastHex,
  parseHex,
  dockTheme,
  relativeLuminance,
  rgbToOklab,
} from './bandTheme';

const CASES: [string, string][] = [
  ['stock navy', DEFAULT_PAGE_BG],
  ['white', '#ffffff'],
  ['black', '#000000'],
  ['pale yellow', '#fff6c2'],
  ['mid gray', '#808080'],
  ['saturated yellow', '#ffff00'],
  ['saturated blue', '#0000ff'],
  ['forest green', '#3a6b4c'],
  ['beige', '#e8e0d0'],
  ['three-digit hex', '#fff'],
  ['saturated red', '#97000c'],
  ['saturated green', '#2f7d32'],
];

describe('bandTheme', () => {
  it('returns null without a parseable background', () => {
    expect(bandTheme(null)).toBeNull();
    expect(bandTheme({ background: 'tomato' })).toBeNull();
  });

  it('picks the stock light text on dark backgrounds and near-black on light ones', () => {
    expect(autoInk(DEFAULT_PAGE_BG)).toBe(DEFAULT_PAGE_TEXT);
    expect(autoInk('#ffffff')).toBe('#111827');
    expect(autoInk('#fff6c2')).toBe('#111827');
  });

  it('falls back to pure black or white when neither reaches the minimum', () => {
    expect(autoInk('#808080')).toBe('#000000');
    expect(autoInk('#585858')).toBe('#ffffff');
  });

  for (const [label, bg] of CASES) {
    describe(label, () => {
      const theme = bandTheme({ background: bg })!;
      const gray = (s: number) => theme.vars[`--color-gray-${s}`];
      const best = Math.max(contrastHex('#000000', bg), contrastHex('#ffffff', bg));

      it('ink reads clearly', () => {
        expect(contrastHex(theme.ink, bg)).toBeGreaterThanOrEqual(Math.min(INK_MIN, best) - 0.01);
      });

      it('active, upcoming and past text meet their floors', () => {
        const ink = contrastHex(theme.ink, bg);
        for (const s of [50, 100, 200, 300]) expect(contrastHex(gray(s), bg)).toBeGreaterThanOrEqual(Math.min(7, ink) - 0.05);
        for (const s of [400, 500]) expect(contrastHex(gray(s), bg)).toBeGreaterThanOrEqual(Math.min(4.5, ink * 0.85) - 0.05);
        expect(contrastHex(gray(600), bg)).toBeGreaterThanOrEqual(Math.min(3, ink * 0.6) - 0.05);
      });

      it('surfaces still show against the background', () => {
        expect(contrastHex(gray(800), bg)).toBeGreaterThan(1.1);
      });

      it('scale runs in order from ink to background', () => {
        const toward = (hex: string) => contrastHex(hex, bg);
        for (let i = 0; i < GRAY_STEPS.length - 2; i++) {
          expect(toward(gray(GRAY_STEPS[i]))).toBeGreaterThanOrEqual(toward(gray(GRAY_STEPS[i + 1])) - 0.01);
        }
      });

      it('text reads on the buttons and cards it sits on, as far as the ink allows', () => {
        for (const [steps, surface] of [[[50, 100, 200, 300, 400], 700], [[50, 100, 200, 300, 400, 500], 800]] as const) {
          const room = contrastHex(theme.ink, gray(surface));
          for (const s of steps) expect(contrastHex(gray(s), gray(surface))).toBeGreaterThanOrEqual(Math.min(4.5, room * 0.85) - 0.05);
        }
      });

      it('mixer cards are a bit more solid, and their readouts still read', () => {
        const mixer = (s: number) => theme.vars[`--mixer-gray-${s}`];
        expect(contrastHex(mixer(800), bg)).toBeGreaterThanOrEqual(contrastHex(gray(800), bg) - 0.01);
        expect(contrastHex(gray(400), mixer(700))).toBeGreaterThanOrEqual(Math.min(4.5, contrastHex(gray(400), gray(700))) - 0.05);
        expect(contrastHex(gray(500), mixer(800))).toBeGreaterThanOrEqual(Math.min(4.5, contrastHex(gray(500), gray(800))) - 0.05);
      });

      it('accent hues used as text meet their floors', () => {
        for (const { name, min } of ACCENTS) {
          const override = theme.vars[`--color-${name}`];
          if (override) expect(contrastHex(override, bg)).toBeGreaterThanOrEqual(Math.min(min, best) - 0.05);
        }
      });
    });
  }

  it('leaves the stock navy page nearly as it was', () => {
    const t = bandTheme({ background: DEFAULT_PAGE_BG })!;
    // Text-bright steps stay bright, surfaces stay dark.
    expect(relativeLuminance(parseHex(t.vars['--color-gray-100'])!)).toBeGreaterThan(0.8);
    expect(relativeLuminance(parseHex(t.vars['--color-gray-800'])!)).toBeLessThan(0.05);
    // No accent needs help on the stock page.
    expect(Object.keys(t.vars).filter((k) => /amber|blue|red|green/.test(k))).toEqual([]);
  });
});

describe('.theme-default in index.css', () => {
  it('resets every variable a band theme can set', async () => {
    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const css = readFileSync(resolve(__dirname, '../index.css'), 'utf8');
    const block = /\.theme-default\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    const t = bandTheme({ background: '#808080', accent: '#f59e0b' })!;
    // `--mixer-gray-*` only acts through `.mixer-surfaces`, so it needs no reset.
    const themed = Object.keys(t.vars).filter((k) => !k.startsWith('--mixer-'));
    for (const name of [...themed, ...ACCENTS.map((a) => `--color-${a.name}`)]) {
      expect(block).toContain(`${name}:`);
    }
  });
});

describe('band accent', () => {
  it('is blue-500, with the other blues built around it', () => {
    const t = bandTheme({ background: DEFAULT_PAGE_BG, accent: '#e11d48' })!;
    expect(t.vars['--color-blue-500']).toBe('#e11d48');
    const lum = (step: number) => relativeLuminance(parseHex(t.vars[`--color-blue-${step}`])!);
    expect(lum(600)).toBeLessThan(lum(500));
    expect(lum(300)).toBeGreaterThan(lum(500));
  });

  it('keeps the blues used as text readable on the background', () => {
    for (const [, bg] of CASES) {
      const scale = buildAccentScale(parseHex('#3b82f6')!, parseHex(bg)!);
      for (const step of [200, 300, 400]) {
        const best = Math.max(contrastHex('#000000', bg), contrastHex('#ffffff', bg));
        expect(contrastHex(scale[`blue-${step}`], bg)).toBeGreaterThanOrEqual(Math.min(4.5, best) - 0.05);
      }
    }
  });

  it('puts dark text on a light accent and white on a dark one', () => {
    expect(bandTheme({ background: DEFAULT_PAGE_BG, accent: '#fde047' })!.vars['--color-accent-ink']).not.toBe('#ffffff');
    expect(bandTheme({ background: DEFAULT_PAGE_BG, accent: '#1d4ed8' })!.vars['--color-accent-ink']).toBe('#ffffff');
  });

  it('picks legible text for a fill of the accent itself', () => {
    for (const accent of ['#fde047', '#1d4ed8', '#22c55e', '#e11d48', '#ffffff', '#000000']) {
      const t = bandTheme({ background: DEFAULT_PAGE_BG, accent })!;
      const best = Math.max(contrastHex('#111827', accent), contrastHex('#ffffff', accent));
      expect(contrastHex(t.vars['--color-on-accent'], accent)).toBe(best);
      // The gradient's deep end only ever reads better.
      expect(contrastHex(t.vars['--color-on-accent'], t.vars['--color-accent-deep'])).toBeGreaterThanOrEqual(best - 0.01);
    }
  });

  it('gives the ribbon a fill its small text reads on, for any accent', () => {
    const accents = ['#3b82f6', '#2b7fff', '#fde047', '#22c55e', '#e11d48', '#f97316', '#a855f7', '#14b8a6', '#ffffff', '#000000', '#808080', '#ff00ff'];
    for (const accent of accents) {
      const t = bandTheme({ background: DEFAULT_PAGE_BG, accent })!;
      const on = t.vars['--color-on-accent'];
      expect(contrastHex(on, t.vars['--color-accent-surface'])).toBeGreaterThanOrEqual(4.5);
      expect(contrastHex(on, t.vars['--color-accent-deep'])).toBeGreaterThanOrEqual(4.5);
    }
    // An accent that already reads is left as the band chose it.
    expect(bandTheme({ background: DEFAULT_PAGE_BG, accent: '#1d4ed8' })!.vars['--color-accent-surface']).toBe('#1d4ed8');
  });

  it('leaves the blues alone without an accent', () => {
    const t = bandTheme({ background: '#ffffff' })!;
    expect(t.vars['--color-blue-600']).toBeUndefined();
    expect(t.vars['--color-accent-ink']).toBeUndefined();
  });
});

describe("the portal's own palette in palette.css", () => {
  const read = async () => {
    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const css = readFileSync(resolve(__dirname, '../palette.css'), 'utf8');
    return (name: string) => new RegExp(`--color-${name}: (#[0-9a-f]{6});`).exec(css)?.[1] ?? '';
  };

  it('matches the constants the code uses', async () => {
    const color = await read();
    expect(color('page')).toBe(DEFAULT_PAGE_BG);
    expect(color('blue-500')).toBe(PORTAL_ACCENT);
    expect(color('blue-600')).toBe(color('brand'));
  });

  it('reads as small text on the page, panels and cards', async () => {
    const color = await read();
    for (const surface of ['page', 'gray-900', 'gray-800']) {
      for (const text of ['gray-200', 'gray-300', 'gray-400', 'gray-500', 'blue-300', 'blue-400']) {
        expect(contrastHex(color(text), color(surface)), `${text} on ${surface}`).toBeGreaterThanOrEqual(4.5);
      }
      expect(contrastHex(color('blue-500'), color(surface)), `blue-500 on ${surface}`).toBeGreaterThanOrEqual(3);
    }
  });

  it('carries white text on its buttons, hovered or not', async () => {
    const color = await read();
    for (const fill of ['blue-500', 'blue-600', 'blue-700']) {
      expect(contrastHex('#ffffff', color(fill)), fill).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe('dockTheme', () => {
  const ACCENT_CASES = ['#1d4fb8', '#e8c000', '#97000c', '#808080', '#ffffff', '#000000'];
  for (const [label, bg] of [...CASES, ['orange', '#fcaa6e'] as [string, string]]) {
    for (const accent of ACCENT_CASES) {
      it(`${label} with ${accent}: text and controls read on the dock`, () => {
        const vars = dockTheme({ background: bg, accent });
        const under = vars['--band-bg'];
        expect(contrastHex(vars['--band-ink'], under)).toBeGreaterThanOrEqual(INK_MIN - 0.01);
        expect(contrastHex(vars['--color-gray-400'], under)).toBeGreaterThanOrEqual(4.49);
        expect(contrastHex(vars['--band-ink'], vars['--color-gray-700'])).toBeGreaterThanOrEqual(4.5);
        expect(contrastHex(vars['--color-gray-400'], vars['--color-gray-800'])).toBeGreaterThanOrEqual(4);
        expect(contrastHex(vars['--color-blue-500'], under)).toBeGreaterThanOrEqual(2.99);
        const red = vars['--color-red-400'];
        expect(contrastHex(red.startsWith('#') ? red : '#ff6467', under)).toBeGreaterThanOrEqual(4.4);
      });
    }
  }

  it('sets every accent text color itself, so the darkened ones of a light page stay off it', () => {
    const page = bandTheme({ background: '#f4efe6', accent: '#2b6cb0' })!.vars;
    const dock = dockTheme({ background: '#f4efe6', accent: '#2b6cb0' });
    for (const { name } of ACCENTS) expect(dock[`--color-${name}`]).toBeDefined();
    expect(dock['--color-amber-500']).not.toBe(page['--color-amber-500']);
    expect(dock['--color-red-400']).not.toBe(page['--color-red-400']);
  });

  it('keeps the dock dark and apart from the page', () => {
    for (const [, bg] of CASES) {
      const dock = dockTheme({ background: bg });
      expect(relativeLuminance(parseHex(dock['--band-bg'])!)).toBeLessThan(0.05);
      expect(contrastHex(dock['--band-bg'], bg)).toBeGreaterThan(1.05);
    }
  });

  it('gives bands with different colors different docks', () => {
    const dock = (background: string, accent: string) => rgbToOklab(parseHex(dockTheme({ background, accent })['--band-bg'])!);
    const docks = [
      dock('#e79924', '#97000c'), // orange page
      dock('#1b5fd0', '#e8c000'), // blue page
      dock('#1f7a3d', '#e8c000'), // green page
      dock('#ffffff', '#97000c'), // white page, red accent
      dock('#000000', '#8c31d1'), // black page, purple accent
    ];
    docks.forEach((a, i) => docks.slice(i + 1).forEach((b) => {
      expect(Math.hypot(a[1] - b[1], a[2] - b[2])).toBeGreaterThan(0.04);
    }));
  });

  it('plays in the page color when the accent is lost on the dock', () => {
    expect(dockTheme({ background: '#fcaa6e', accent: '#1d4fb8' })['--color-blue-500']).toBe('#fcaa6e');
  });

  it('keeps the playing row readable', () => {
    for (const [, bg] of CASES) {
      const { vars, ink } = bandTheme({ background: bg })!;
      expect(contrastHex(ink, vars['--band-raised'])).toBeGreaterThanOrEqual(4.5);
      expect(contrastHex(vars['--color-gray-400'], vars['--band-raised'])).toBeGreaterThanOrEqual(4);
    }
  });
});
