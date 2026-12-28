/**
 * The sheet music engraving engine: a thin wrapper around muse-encore
 * (GPL-3.0-only, vendored at `vendor/muse-encore`), a TypeScript port of
 * MuseScore Studio's layout engine. The scrolling strip uses MuseScore's
 * continuous view ('line'); the page view uses pages or a reflow.
 *
 * Loaded on demand (dynamic import), so first paint never pays for it.
 *
 * Two sources:
 * - MuseScore files (.mscz) render exactly as MuseScore lays them out: their
 *   own style, breaks and manual adjustments.
 * - MusicXML is re-laid out by MuseScore's engine (close, but MusicXML
 *   doesn't carry MuseScore's layout).
 *
 * Untrusted input: muse-encore unzips with no size limits, so it never sees an
 * uploaded archive. MusicXML arrives as text that `scoreBytesToXml` has
 * already unzipped and size-checked, imported as `score.musicxml` (no unzip).
 * A .mscz is opened with our bounded reader, only the entries rendering needs
 * are kept, and they are re-zipped uncompressed for `loadScore`, which then
 * unzips an archive we built.
 */
import type { MasterScore } from 'muse-encore';
import { zipSync } from 'fflate';
import { extractEntries, isZip, scoreBytesToXml, UnsafeArchiveError } from '../../../utils/safeUnzip';
import { splitMultiMeasureRests } from './multiMeasureRests';
import { partDisplayName } from './partName';
import { clampTranspose, MAX_TRANSPOSE, transposedKey } from '../transpose';

export type ScoreSource =
  | { kind: 'musicxml'; xml: string }
  /** `modified` (YYYY-MM-DD) fills MuseScore's `$M` (file date) in headers and footers. */
  | { kind: 'mscz'; bytes: Uint8Array; modified?: string };

/**
 * - 'page': MuseScore's own pages and breaks.
 * - 'fit-width': systems re-wrapped to a width (inches).
 * - 'line': MuseScore's continuous view, the whole score on one line.
 */
export type ScoreLayout =
  | { mode: 'page' }
  | { mode: 'fit-width'; widthInches: number }
  | { mode: 'line' };

/** All a .mscz may unpack to here: the score, its style and its pictures. */
const MSCZ_MAX_TOTAL_BYTES = 40 * 1024 * 1024;

/** The entries of a .mscz that rendering uses; thumbnails, audio and part excerpts are skipped. */
function isRenderedMsczEntry(name: string): boolean {
  if (!name.includes('/')) return /\.mscx$/i.test(name) || name === 'score_style.mss';
  return name.startsWith('Pictures/');
}

/**
 * A .mscz as a small archive we built ourselves from its checked entries.
 * With `modified`, MuseScore's `$M` (file date) macro in the style's headers
 * and footers is filled in, which muse-encore can't do without file info.
 */
function sanitizeMscz(bytes: Uint8Array, modified?: string): { bytes: Uint8Array; text: string } {
  if (!isZip(bytes)) throw new UnsafeArchiveError('Not a MuseScore (.mscz) file');
  const entries = extractEntries(bytes, isRenderedMsczEntry, MSCZ_MAX_TOTAL_BYTES);
  if (![...entries.keys()].some((n) => /\.mscx$/i.test(n))) {
    throw new UnsafeArchiveError('No score inside MuseScore file');
  }
  const style = entries.get('score_style.mss');
  if (style && modified && /^\d{4}-\d{2}-\d{2}$/.test(modified)) {
    const text = new TextDecoder().decode(style).replace(
      /(<(?:even|odd)(?:Header|Footer)[LCR]>)([^<]*)(<\/)/g,
      (_m, open: string, body: string, close: string) => open + body.replaceAll('$M', modified) + close,
    );
    entries.set('score_style.mss', new TextEncoder().encode(text));
  }
  const decoder = new TextDecoder();
  const text = [...entries].filter(([n]) => !n.includes('/')).map(([, b]) => decoder.decode(b)).join('\n');
  return { bytes: zipSync(Object.fromEntries(entries), { level: 0 }), text };
}

type MuseEncore = typeof import('muse-encore');

/** muse-encore internals used for the header position (not part of its public API). */
interface InternalItem {
  visible(): boolean;
  pageBoundingRect(): { left(): number };
}
/** muse-encore internals used for the score's key (not part of its public API). */
interface InternalStaff {
  isPitchedStaff(tick: unknown): boolean;
  /** Key signature at `tick`, in fifths, at concert pitch. */
  concertKey(tick: unknown): number;
}
interface InternalScore {
  nstaves(): number;
  staff(i: number): InternalStaff | null;
  /** While locked, a command skips its own layout. */
  lockUpdates(locked: boolean): void;
  style(): { spatium(): number };
  /** Every measure and frame, in order; walk on with `next()`. */
  first(): InternalMeasureBase | null;
  systemLocks(): { allLocks(): unknown[]; clear(): void; add(lock: unknown): void };
  firstMeasure(): {
    /** A Fraction; only passed back to the staff. */
    tick(): unknown;
    system(): {
      pagePos(): { x(): number };
      leftMargin(): number;
      brackets(): InternalItem[];
      staff(i: number): { show(): boolean; instrumentNames: InternalItem[] } | null;
    } | null;
  } | null;
}
interface InternalMeasureBase {
  next(): InternalMeasureBase | null;
  lineBreak(): boolean;
  pageBreak(): boolean;
  setLineBreak(v: boolean): void;
  setPageBreak(v: boolean): void;
}

/** A score's own line and page breaks and system locks, while they're set aside. */
interface SetAsideBreaks {
  breaks: { mb: InternalMeasureBase; line: boolean; page: boolean }[];
  locks: unknown[];
}
const setAside = new WeakMap<MasterScore, SetAsideBreaks>();

/**
 * Sets aside (or puts back) the score's line and page breaks and its system
 * locks, so the page view flows measures onto full pages. Section breaks
 * stay. The break elements themselves stay in the score; only the flags
 * layout reads are switched, so putting them back is exact.
 */
function keepScoreBreaks(score: MasterScore, keep: boolean): boolean {
  const s = score as unknown as InternalScore;
  const aside = setAside.get(score);
  if (keep) {
    if (!aside) return false;
    for (const b of aside.breaks) { b.mb.setLineBreak(b.line); b.mb.setPageBreak(b.page); }
    const locks = s.systemLocks();
    locks.clear();
    aside.locks.forEach((l) => locks.add(l));
    setAside.delete(score);
    return true;
  }
  if (aside) return false;
  const breaks: SetAsideBreaks['breaks'] = [];
  for (let mb = s.first(); mb; mb = mb.next()) {
    if (!mb.lineBreak() && !mb.pageBreak()) continue;
    breaks.push({ mb, line: mb.lineBreak(), page: mb.pageBreak() });
    mb.setLineBreak(false);
    mb.setPageBreak(false);
  }
  const locks = s.systemLocks().allLocks();
  s.systemLocks().clear();
  setAside.set(score, { breaks, locks });
  return true;
}

/** The score's breaks were placed for the parts its file shows; any other set of parts flows freely. */
function sameParts(a: ReadonlySet<number>, b: ReadonlySet<number>): boolean {
  return a.size === b.size && [...a].every((i) => b.has(i));
}

/** muse-encore's layout units per inch. */
const UNITS_PER_INCH = 1200;
/** MuseScore's interval table index of a perfect octave. */
const PERFECT_OCTAVE = 25;

/**
 * What `loadScore` or `importScore` reads, already checked and unzipped,
 * with the fonts it needs.
 */
interface ScoreInput {
  kind: 'mscz' | 'musicxml';
  bytes: Uint8Array;
  fonts: string[];
}

function toInput(me: MuseEncore, source: ScoreSource): ScoreInput {
  if (source.kind === 'mscz') {
    const { bytes, text } = sanitizeMscz(source.bytes, source.modified);
    return { kind: 'mscz', bytes, fonts: scoreFonts(me, text) };
  }
  return { kind: 'musicxml', bytes: new TextEncoder().encode(source.xml), fonts: scoreFonts(me, source.xml) };
}

/**
 * The fonts loaded with the engine: MuseScore's defaults (Edwin for text,
 * Leland for music), which most scores use and nothing else, and Bravura,
 * which fills in the symbols Leland lacks (measured once, when Leland is
 * first used). Any other font is loaded for the score that needs it.
 */
const CORE_FONTS = ['Edwin', 'Leland', 'Leland Text', 'Bravura'];

/**
 * The fonts a score names (its style and text), plus those MuseScore uses by
 * default for what it has: tablature, fret diagrams, figured bass. Only a
 * first guess: a font it still asks for is caught after layout
 * (`takeMissingEngravingFonts`) and the score laid out again, so a miss
 * here only costs time, never the look.
 */
/**
 * Whether `text` names the font: as a whole value, such as a style's
 * `<musicalSymbolFont>Petaluma</musicalSymbolFont>`, a text's
 * `<font face="FreeSerif"/>` or MusicXML's `font-family="Edwin, serif"`.
 */
function fontNamed(text: string, name: string): boolean {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`[>"',]\\s*${escaped}\\s*[<"',]`, 'i').test(text);
}

function scoreFonts(me: MuseEncore, text: string): string[] {
  // MuseScore's style names the fonts of figured bass, fret diagrams and
  // tablature whether or not the score has any; those are checked below.
  const named = text.replace(/<(figuredBass|fretDiagram\w*|tabFretNumber)Font(Face|Family)>[^<]*</g, '<');
  const fonts = new Set(me.engravingFontNames().filter((name) => fontNamed(named, name)));
  if (/group="tablature"|<sign>TAB<\/sign>/.test(text)) ['MScoreTabulature', 'FreeSans', 'FreeSerif'].forEach((f) => fonts.add(f));
  if (/<FretDiagram|<frame[\s>]/.test(text)) fonts.add('FreeSans');
  if (/<FiguredBass|<figured-bass/.test(text)) fonts.add('MScoreBC');
  // Leland Text has the dynamic and accidental symbols; for the rest (segno,
  // coda, pedal marks...) text falls back to Bravura Text. So does a tempo
  // mark's note (♩ = 120): Leland Text has the note but no space, and the
  // engine looks the space up in Bravura Text.
  if ([...text.matchAll(/<sym>([^<]*)<\/sym>/g)].some((m) => !/^(dynamic|accidental)/.test(m[1]))
    || /<segno[\s/>]|<coda[\s/>]|<metronome[\s>]/.test(text)) fonts.add('Bravura Text');
  // Scores from before MuseScore 4 keep their old default style and fonts.
  const version = /<museScore version="(\d+)\./.exec(text);
  if (version && Number(version[1]) < 4) ['FreeSerif', 'Emmentaler', 'MScore Text'].forEach((f) => fonts.add(f));
  CORE_FONTS.forEach((f) => fonts.delete(f));
  return [...fonts];
}

function readScore(me: MuseEncore, input: ScoreInput): MasterScore | Promise<MasterScore> {
  return input.kind === 'mscz' ? me.loadScore(input.bytes) : me.importScore(input.bytes, 'score.musicxml');
}

/**
 * Reads a score and lays it out (with `layOut`) with every font it uses.
 * Fonts it asks for that weren't loaded are loaded and the score read and
 * laid out again, so it looks as it would with every font loaded.
 */
async function readAndLayOut(
  me: MuseEncore,
  input: ScoreInput,
  layOut: (score: MasterScore, sourceHidden: ReadonlySet<number>) => void,
  timings: EngineTimings,
): Promise<{ score: MasterScore; sourceHidden: ReadonlySet<number> }> {
  for (let pass = 0; ; pass++) {
    me.takeMissingEngravingFonts();
    const t0 = performance.now();
    const score = await readScore(me, input);
    const sourceHidden = takeSourceHidden(score);
    const t1 = performance.now();
    layOut(score, sourceHidden);
    timings.importMs += t1 - t0;
    timings.layoutMs += performance.now() - t1;
    const missing = me.takeMissingEngravingFonts();
    // A font that can't be loaded doesn't hold the score up for good.
    if (missing.length === 0 || pass >= 2) return { score, sourceHidden };
    const t2 = performance.now();
    await me.ensureEngravingFonts(missing);
    timings.scoreFontsMs += performance.now() - t2;
    timings.passes++;
    console.info(`[score] fonts asked for during layout: ${missing.join(', ')}; laying out again`);
  }
}

/**
 * Which parts a freshly read score hides, by index. MuseScore can hide an
 * instrument itself or each of its staves; either way it's turned into the
 * part's own `show` here, which is all that's switched from then on. A part
 * with only some staves hidden counts as shown and keeps those hidden.
 * Every part is left shown: `layOut` hides them.
 */
function takeSourceHidden(score: MasterScore): Set<number> {
  const parts = score.parts();
  const hidden = new Set<number>();
  parts.forEach((p, i) => {
    const staves = p.staves();
    const noStaves = staves.length > 0 && staves.every((s) => !s.visible());
    if (noStaves) staves.forEach((s) => s.setVisible(true));
    if (noStaves || !p.show()) hidden.add(i);
    p.setShow(true);
  });
  // A score that hides everything is shown whole rather than blank.
  if (hidden.size >= parts.length) hidden.clear();
  return hidden;
}

/** The key of the first pitched staff at the start, in fifths (C when there is none). */
function startKey(score: MasterScore): number {
  const s = score as unknown as InternalScore;
  const tick = s.firstMeasure()?.tick();
  if (tick === undefined) return 0;
  for (let i = 0; i < s.nstaves(); i++) {
    const staff = s.staff(i);
    if (staff?.isPitchedStaff(tick)) return staff.concertKey(tick);
  }
  return 0;
}

/**
 * Transposes the whole score by half steps with MuseScore's Transpose
 * command: to the key, so notes are spelled for the new key, with key
 * signatures and chord symbols; an octave by interval. Drum staves stay.
 *
 * The score must be laid out first (the command needs its systems), and
 * again after: the command's own layout is skipped (updates locked), which
 * saves a whole layout. Checked to draw exactly the same pages.
 */
function transposeScore(me: MuseEncore, score: MasterScore, semitones: number): void {
  if (semitones === 0) return;
  const octave = Math.abs(semitones) === MAX_TRANSPOSE;
  const internal = score as unknown as InternalScore;
  internal.lockUpdates(true);
  try {
    const { allSelected } = me.prepareTransposeSelection(score);
    me.transposeSelection(score, {
      mode: octave ? me.TransposeMode.BY_INTERVAL : me.TransposeMode.TO_KEY,
      direction: semitones > 0 ? me.TransposeDirection.UP : me.TransposeDirection.DOWN,
      key: transposedKey(startKey(score), semitones),
      interval: PERFECT_OCTAVE,
      needTransposeKeys: true,
      needTransposeChordNames: true,
      // Easier to read at sight: F, not E sharp.
      needTransposeDoubleSharpsFlats: false,
    }, allSelected);
  } finally {
    internal.lockUpdates(false);
  }
}

/** Rectangle of one written measure, in inches from the top left of its page. */
export interface MeasureRect {
  page: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface EngineTimings {
  /** Downloading and starting the engine's code (0 when it was already loaded). */
  codeMs: number;
  /** Loading the engine's data files and core fonts (0 when already loaded). */
  fontsMs: number;
  /** Loading the other fonts this score uses (0 when already loaded). */
  scoreFontsMs: number;
  importMs: number;
  layoutMs: number;
  /** Times the score was read and laid out: more than 1 when a font was found missing in layout. */
  passes: number;
}

// Every font and data file muse-encore asks for, emitted by Vite as hashed
// assets (long-cached) and fetched only when asked for.
const FONT_FILES = import.meta.glob('/vendor/muse-encore/fonts/**/*.{otf,ttf,json,xml,mss}', {
  query: '?url',
  import: 'default',
}) as Record<string, () => Promise<string>>;
const FONT_ROOT = '/vendor/muse-encore/fonts/';

interface LoadedEngine {
  me: MuseEncore;
  codeMs: number;
  fontsMs: number;
}
let enginePromise: Promise<LoadedEngine> | null = null;
/** Whether a score has been opened with the loaded engine: only the first reports its load times. */
let engineTimingsReported = false;

/** Loads muse-encore, its data files and the core fonts once per page load. */
function loadEngine(): Promise<LoadedEngine> {
  enginePromise ??= (async () => {
    const t0 = performance.now();
    const me = await import('muse-encore');
    const t1 = performance.now();
    if (!me.fontsInitialized()) {
      await me.initEngravingFonts(async (path) => {
        const urlOf = FONT_FILES[FONT_ROOT + path];
        if (!urlOf) throw new Error(`Missing score font file: ${path}`);
        const res = await fetch(await urlOf());
        if (!res.ok) throw new Error(`Score font ${path} failed to load (${res.status})`);
        return res.arrayBuffer();
      }, { fonts: CORE_FONTS });
    }
    return { me, codeMs: t1 - t0, fontsMs: performance.now() - t1 };
  })();
  // Let a failed load (offline, say) be retried next time.
  enginePromise.catch(() => { enginePromise = null; });
  return enginePromise;
}

/**
 * Starts loading the engine and its fonts without waiting for them, so they
 * download while something else (the song's audio, the score file) does.
 * Resolves when they're ready; never rejects (a failure is retried by
 * whoever needs the engine next).
 */
export function preloadScoreEngine(): Promise<void> {
  return loadEngine().then(() => undefined, () => undefined);
}

export class ScoreEngine {
  private layoutKey = '';
  private rects: (MeasureRect | null)[] | null = null;

  private readonly me: MuseEncore;
  private readonly input: ScoreInput;
  private score: MasterScore;
  private layout: ScoreLayout;
  /** Parts the file itself hides. */
  private readonly sourceHidden: ReadonlySet<number>;
  private hidden: ReadonlySet<number>;
  /** Half steps the score is transposed by, and the latest asked for. */
  private semitones = 0;
  private wantedSemitones = 0;
  readonly timings: EngineTimings;

  private constructor(me: MuseEncore, input: ScoreInput, score: MasterScore, layout: ScoreLayout, sourceHidden: ReadonlySet<number>, timings: EngineTimings) {
    this.me = me;
    this.input = input;
    this.score = score;
    this.layout = layout;
    this.sourceHidden = sourceHidden;
    this.hidden = sourceHidden;
    this.timings = timings;
  }

  /** Opens a score, transposed by `semitones` half steps, and lays it out with the parts its file hides hidden. */
  static async open(source: ScoreSource, layout: ScoreLayout, semitones = 0): Promise<ScoreEngine> {
    const loaded = await loadEngine();
    const { me } = loaded;
    const first = !engineTimingsReported;
    engineTimingsReported = true;
    const timings: EngineTimings = {
      codeMs: first ? loaded.codeMs : 0,
      fontsMs: first ? loaded.fontsMs : 0,
      scoreFontsMs: 0,
      importMs: 0,
      layoutMs: 0,
      passes: 1,
    };
    const t0 = performance.now();
    const input = toInput(me, source);
    timings.importMs += performance.now() - t0;
    const t1 = performance.now();
    await me.ensureEngravingFonts(input.fonts);
    timings.scoreFontsMs += performance.now() - t1;
    const n = clampTranspose(semitones);
    const { score, sourceHidden } = await readAndLayOut(me, input, (s, hidden) => {
      ScoreEngine.layOut(me, s, layout, n, hidden, hidden);
    }, timings);
    const engine = new ScoreEngine(me, input, score, layout, sourceHidden, timings);
    engine.layoutKey = ScoreEngine.keyOf(layout);
    engine.semitones = n;
    engine.wantedSemitones = n;
    return engine;
  }

  /** Lays out a freshly read score: transposed, then with the hidden parts hidden. */
  private static layOut(
    me: MuseEncore, score: MasterScore, layout: ScoreLayout, semitones: number,
    hidden: ReadonlySet<number>, sourceHidden: ReadonlySet<number>,
  ): void {
    // Empty stretches always collapse to multi-measure rests, as in a
    // MuseScore part. MuseScore only checks the parts that are shown, so
    // hiding parts collapses whatever they leave empty. A file can't switch
    // this off (MuseScore doesn't save the default off), but its own breaks
    // still hold: "Break multimeasure rest", rehearsal marks, repeats, key
    // and time changes and the like.
    score.style().set(me.Sid.createMultiMeasureRests, true);
    ScoreEngine.applyLayoutMode(me, score, layout);
    if (semitones !== 0) {
      // Transposed with every part shown: hiding first changes how hidden parts are spelled.
      me.layoutScore(score);
      transposeScore(me, score, semitones);
    }
    score.parts().forEach((p, i) => p.setShow(!hidden.has(i)));
    keepScoreBreaks(score, sameParts(hidden, sourceHidden));
    me.layoutScore(score);
  }

  /** Half steps the score is shown transposed by. */
  get transposition(): number {
    return this.semitones;
  }

  /** The latest transposition asked for: the same, or one still being read in. */
  get wantedTransposition(): number {
    return this.wantedSemitones;
  }

  /**
   * Transposes the score by `semitones` half steps from as written (0 puts
   * it back), keeping the hidden parts and the layout. Reads the score again
   * from the file rather than undoing the last transposition, because
   * MuseScore's undo can respell chord symbols (C sharp comes back D flat).
   *
   * Resolves true when the score changed and needs drawing again; false when
   * nothing changed, or a later call took over while this one was reading.
   */
  async setTransposition(semitones: number): Promise<boolean> {
    const n = clampTranspose(semitones);
    if (n === this.wantedSemitones) return false;
    this.wantedSemitones = n;
    const timings: EngineTimings = { ...this.timings, scoreFontsMs: 0, importMs: 0, layoutMs: 0, passes: 1 };
    // Transposing can spell something the fonts loaded so far don't have.
    const { score } = await readAndLayOut(this.me, this.input, (s) => {
      if (this.wantedSemitones !== n) return;
      ScoreEngine.layOut(this.me, s, this.layout, n, this.hidden, this.sourceHidden);
    }, timings);
    if (this.wantedSemitones !== n) return false;
    this.score = score;
    this.semitones = n;
    this.timings.layoutMs = timings.importMs + timings.layoutMs;
    this.invalidate();
    return true;
  }

  private static applyLayoutMode(me: MuseEncore, score: MasterScore, layout: ScoreLayout): boolean {
    if (layout.mode === 'fit-width') return me.setViewMode(score, 'fit-width', layout.widthInches);
    return me.setViewMode(score, layout.mode === 'line' ? 'continuous-horizontal' : 'page');
  }

  private static keyOf(layout: ScoreLayout): string {
    return layout.mode === 'fit-width' ? `fit:${layout.widthInches.toFixed(2)}` : layout.mode;
  }

  /** Lays out again for a new layout. Returns false when nothing changed. */
  relayout(layout: ScoreLayout): boolean {
    const key = ScoreEngine.keyOf(layout);
    if (key === this.layoutKey) return false;
    const t0 = performance.now();
    ScoreEngine.applyLayoutMode(this.me, this.score, layout);
    this.timings.layoutMs = performance.now() - t0;
    this.layout = layout;
    this.layoutKey = key;
    this.invalidate();
    return true;
  }

  private bounds: { top: number; bottom: number } | null = null;
  private beatStarts: (number | null)[] | null = null;
  /** Each written measure's start tick and length (raw ticks); layout doesn't change them. */
  private measureTicks: { tick: number; len: number }[] | null = null;
  private beatXsCache = new Map<string, (number | null)[]>();

  private invalidate(): void {
    this.rects = null;
    this.bounds = null;
    this.beatStarts = null;
    this.beatXsCache.clear();
  }

  /**
   * The rows of page 0 that have ink on them, in inches: drawn once at low
   * resolution and scanned, so page margins can be cropped without guessing
   * how far chord symbols, marks or dynamics reach. For the 'line' layout.
   */
  contentBounds(): { top: number; bottom: number } {
    if (this.bounds) return this.bounds;
    const PROBE_DPI = 12;
    const size = this.pageSize(0);
    const fallback = { top: 0, bottom: size.height };
    const w = Math.min(16000, Math.ceil(size.width * PROBE_DPI));
    const h = Math.ceil(size.height * PROBE_DPI);
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx || w === 0 || h === 0) return (this.bounds = fallback);
    this.me.drawPage(this.score, 0, ctx, { dpi: PROBE_DPI, region: { x: 0, y: 0, width: w, height: h } });
    const data = ctx.getImageData(0, 0, w, h).data;
    let top = -1;
    let bottom = -1;
    for (let y = 0; y < h; y++) {
      let ink = false;
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        if (data[i] < 200 || data[i + 1] < 200 || data[i + 2] < 200) { ink = true; break; }
      }
      if (ink) { if (top < 0) top = y; bottom = y; }
    }
    if (top < 0) return (this.bounds = fallback);
    // One probe pixel of slack either side, for antialiased edges.
    this.bounds = {
      top: Math.max(0, (top - 1) / PROBE_DPI),
      bottom: Math.min(size.height, (bottom + 2) / PROBE_DPI),
    };
    return this.bounds;
  }

  get title(): string {
    return this.me.scoreTitle(this.score);
  }

  pageCount(): number {
    return this.me.pageCount(this.score);
  }

  /** Page size in inches. Fit-width layout has one long page. */
  pageSize(page = 0): { width: number; height: number } {
    return this.me.pageSize(this.score, page);
  }

  /**
   * Draws `region` (canvas pixels at `dpi`, from the page's top left) of a
   * page into `ctx`, whose canvas is the size of the region.
   */
  draw(
    ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
    page: number,
    dpi: number,
    region: { x: number; y: number; width: number; height: number },
  ): void {
    this.me.drawPage(this.score, page, ctx, { dpi, region });
  }

  /**
   * MuseScore's continuous panel for the 'line' layout: staff names, brackets,
   * and the clef, key and time signature in force at `leftInches` into the
   * page. See `drawContinuousPanel` in src/types/muse-encore.d.ts.
   */
  drawContinuousPanel(
    ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
    dpi: number,
    leftInches: number,
    topInches: number,
    shownKey?: string,
  ): { width: number; key: string; painted: boolean } | null {
    return this.me.drawContinuousPanel(this.score, ctx, { dpi, left: leftInches, top: topInches, shownKey });
  }

  /**
   * Rectangles of the measures in written order, indexed like
   * `MusicXMLStructure.measures` (and so like `UnfoldedStep.srcIndex`).
   * Measures inside a multi-measure rest each get an even share of it.
   * Built once per layout.
   */
  measureRects(): (MeasureRect | null)[] {
    if (!this.rects) this.buildMeasureGeometry();
    return this.rects!;
  }

  /**
   * Where each written measure's first beat is (x in inches on its page),
   * past any clef, key or time signature at the start of its system, or
   * null. Built once per layout.
   */
  measureBeatStarts(): (number | null)[] {
    if (!this.beatStarts) this.buildMeasureGeometry();
    return this.beatStarts!;
  }

  private buildMeasureGeometry(): void {
    const rects: (MeasureRect | null)[] = [];
    const starts: (number | null)[] = [];
    const ticks: { tick: number; len: number }[] = [];
    for (let m = this.score.firstMeasure(); m; m = m.nextMeasure()) {
      const tick = m.tick().ticks();
      ticks.push({ tick, len: m.ticks().ticks() });
      rects.push(this.me.playalongMeasureBounds(this.score, tick));
      starts.push(this.me.playbackCursorBounds(this.score, tick)?.x ?? null);
    }
    const split = splitMultiMeasureRests(rects, starts);
    this.rects = split.rects;
    this.beatStarts = split.beats;
    this.measureTicks = ticks;
  }

  /**
   * Where each of `beats` even parts of written measure `index` starts (x in
   * inches on its page): MuseScore's playback cursor at that tick, so a beat
   * lines up with its note. Null where it lands off the measure's page or
   * MuseScore has nothing there. Cached per layout.
   */
  beatXs(index: number, beats: number): (number | null)[] {
    if (!this.rects) this.buildMeasureGeometry();
    const m = this.measureTicks?.[index];
    const rect = this.rects?.[index];
    if (!m || !rect || beats < 1) return [];
    const key = `${index}:${beats}`;
    const cached = this.beatXsCache.get(key);
    if (cached) return cached;
    const xs: (number | null)[] = [];
    for (let k = 0; k < beats; k++) {
      const r = this.me.playbackCursorBounds(this.score, m.tick + Math.round((k * m.len) / beats));
      xs.push(r && r.page === rect.page ? r.x : null);
    }
    this.beatXsCache.set(key, xs);
    return xs;
  }

  /**
   * Where the first system's header begins (inches into the page): its
   * leftmost instrument name or bracket, less half a staff space, the same
   * point MuseScore's continuous panel draws its header from. So a panel
   * placed here matches the score's own header exactly.
   */
  headerLeft(): number | null {
    const score = this.score as unknown as InternalScore;
    const system = score.firstMeasure()?.system();
    if (!system) return null;
    const spatium = score.style().spatium();
    const staffStart = system.pagePos().x() + system.leftMargin();
    const items: InternalItem[] = [...system.brackets()];
    for (let i = 0; i < score.nstaves(); i++) {
      const staff = system.staff(i);
      if (staff?.show()) items.push(...staff.instrumentNames);
    }
    let left = staffStart;
    for (const item of items) {
      if (item.visible()) left = Math.min(left, item.pageBoundingRect().left() - 0.5 * spatium);
    }
    return left / UNITS_PER_INCH;
  }

  /** Where the first measure's first beat is (inches): past the clef, key and time signature. */
  firstBeatX(): number | null {
    const m = this.score.firstMeasure();
    return m ? this.me.playbackCursorBounds(this.score, m.tick().ticks())?.x ?? null : null;
  }

  /** Written measure index at a point on a page (inches), or -1. */
  measureAt(page: number, x: number, y: number): number {
    const rects = this.measureRects();
    return rects.findIndex((r) => !!r && r.page === page
      && x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height);
  }

  /** The score's parts, by the names on their staves. `hiddenInSource`: the score file itself hides it. */
  parts(): { name: string; hiddenInSource: boolean }[] {
    return this.score.parts().map((p, i) => ({ name: partDisplayName(p.longName(), p.partName()), hiddenInSource: this.sourceHidden.has(i) }));
  }

  /** Hides the parts at these indices (instrument order), shows the rest, and lays out again. */
  setHiddenParts(hiddenIndices: ReadonlySet<number>): boolean {
    this.hidden = new Set(hiddenIndices);
    let changed = false;
    this.score.parts().forEach((p, i) => {
      const show = !hiddenIndices.has(i);
      if (p.show() !== show) { p.setShow(show); changed = true; }
    });
    if (keepScoreBreaks(this.score, sameParts(this.hidden, this.sourceHidden))) changed = true;
    if (!changed) return false;
    this.me.layoutScore(this.score);
    this.invalidate();
    return true;
  }
}

/** Where a song's score files are, as resolved URLs. */
export interface SongScoreFiles {
  /** The MusicXML (.mxl) score: the repeat structure, and what's drawn without a .mscz. */
  mxlUrl: string;
  /** The original MuseScore file, drawn when present. */
  msczUrl?: string;
  /** YYYY-MM-DD date of the MuseScore file, for `$M`. */
  modified?: string;
}

/**
 * Fetches a song's score files: the MusicXML text (always, for the repeat
 * structure) and what to draw (the .mscz when there is one). A .mscz that
 * fails to download falls back to drawing the MusicXML.
 */
export async function fetchSongScore(files: SongScoreFiles): Promise<{ xml: string; source: ScoreSource }> {
  const fetchBytes = async (url: string) => {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Fetch failed (${res.status})`);
    return new Uint8Array(await res.arrayBuffer());
  };
  const [mxl, mscz] = await Promise.all([
    fetchBytes(files.mxlUrl),
    files.msczUrl ? fetchBytes(files.msczUrl).catch((e) => { console.warn('MuseScore file failed to load, drawing the MusicXML', e); return null; }) : null,
  ]);
  const xml = scoreBytesToXml(mxl);
  const source: ScoreSource = mscz ? { kind: 'mscz', bytes: mscz, modified: files.modified } : { kind: 'musicxml', xml };
  return { xml, source };
}

/** How long the score's files and the engine took to arrive, from when both were asked for. */
export interface SongScoreLoadTimings {
  startedAt: number;
  fetchMs: number;
  engineMs: number;
}

/**
 * Fetches a song's score files (`fetchSongScore`) while the engine (code and
 * core fonts) loads, timing each.
 */
export async function loadSongScore(files: SongScoreFiles): Promise<{ xml: string; source: ScoreSource; load: SongScoreLoadTimings }> {
  const startedAt = performance.now();
  let fetchMs = 0;
  let engineMs = 0;
  const [score] = await Promise.all([
    fetchSongScore(files).then((r) => { fetchMs = performance.now() - startedAt; return r; }),
    preloadScoreEngine().then(() => { engineMs = performance.now() - startedAt; }),
  ]);
  return { ...score, load: { startedAt, fetchMs, engineMs } };
}

/**
 * Logs where the time went opening a score, from asking for its files to
 * laid out (drawing is not included), so it can be checked on a phone.
 */
export function logScoreTimings(view: string, load: SongScoreLoadTimings, engine: ScoreEngine, source: ScoreSource): void {
  const t = engine.timings;
  const ms = (n: number) => `${Math.round(n)}ms`;
  console.info(
    `[score] ${view} (${source.kind}) ready in ${ms(performance.now() - load.startedAt)}:`
    + ` files ${ms(load.fetchMs)}, engine ${ms(load.engineMs)} (code ${ms(t.codeMs)}, core fonts ${ms(t.fontsMs)}),`
    + ` score fonts ${ms(t.scoreFontsMs)}, read ${ms(t.importMs)}, layout ${ms(t.layoutMs)}`
    + (t.passes > 1 ? `, ${t.passes} passes` : ''),
  );
}

/** MusicXML part ids in instrument order (saved hidden parts use them). */
export function scorePartIds(xml: string): string[] {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  return Array.from(doc.querySelectorAll('score-part')).map((el) => el.getAttribute('id') ?? '');
}
