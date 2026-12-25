/**
 * The part of muse-encore's API the page view uses.
 *
 * muse-encore (GPL-3.0-only, vendored as a submodule at `vendor/muse-encore`)
 * is TypeScript written for a looser compiler setup than ours (it uses enums,
 * which `erasableSyntaxOnly` rejects). So `tsc` never reads its source: it sees
 * only these declarations, and Vite compiles the real `src/index.ts` through
 * the `muse-encore` alias in `vite.config.ts`.
 *
 * Keep this in step with the pinned commit when bumping the submodule.
 */
declare module 'muse-encore' {
  /** An imported score. Opaque apart from the few members used here. */
  export interface MasterScore {
    parts(): MuseEncorePart[];
    /** First measure in written order; walk on with `nextMeasure()`. */
    firstMeasure(): MuseEncoreMeasure | null;
    style(): MuseEncoreStyle;
  }

  /** A score's style settings, by `Sid`. */
  export interface MuseEncoreStyle {
    set(id: Sid, value: boolean | number | string): void;
  }

  /** Style setting ids (a numeric enum); only those used here. */
  export const Sid: { readonly createMultiMeasureRests: Sid };
  export type Sid = number & { readonly __sid: unique symbol };

  export interface MuseEncoreMeasure {
    nextMeasure(): MuseEncoreMeasure | null;
    /** Start position; `.ticks()` is the raw tick. */
    tick(): { ticks(): number };
    /** Length; `.ticks()` is the raw tick count. */
    ticks(): { ticks(): number };
    /** 0-based measure number. */
    no(): number;
  }

  export interface MuseEncorePart {
    /** The instrument's track name ("Trumpet in B♭"), shared by parts of one instrument. */
    partName(): string;
    /** The name written on the part's staves ("Trumpet 1"), in MuseScore's text markup. */
    longName(): string;
    show(): boolean;
    setShow(val: boolean): void;
    staves(): readonly MuseEncoreStaff[];
  }

  export interface MuseEncoreStaff {
    /** The staff's own visibility; it's drawn when its part is shown too. */
    visible(): boolean;
    setVisible(val: boolean): void;
  }

  export type FontFileLoader = (path: string) => Promise<ArrayBuffer | Uint8Array>;

  export interface InitEngravingFontsOptions {
    /** Loads only these font families or SMuFL names now; the rest with `ensureEngravingFonts`. Default: every font. */
    fonts?: readonly string[];
  }

  /** Loads the music and text fonts and the engraving data files. Call once, before importing. */
  export function initEngravingFonts(load: FontFileLoader, options?: InitEngravingFontsOptions): Promise<void>;
  export function fontsInitialized(): boolean;
  /** Every font family and SMuFL font name the engine can load. */
  export function engravingFontNames(): string[];
  /** Loads the fonts of these families or SMuFL names (case ignored) not loaded yet; unknown names are ignored. */
  export function ensureEngravingFonts(names: Iterable<string>): Promise<void>;
  /**
   * The fonts asked for since the last call that weren't loaded, so whatever used them fell back.
   * Load them and read and lay out again to get the exact result.
   */
  export function takeMissingEngravingFonts(): string[];

  /** Reads a MuseScore file: a .mscz archive or plain .mscx text. Fonts must be initialized first. */
  export function loadScore(data: Uint8Array | ArrayBuffer): MasterScore;

  /** Imports a MusicXML (or other) file; the suffix of `fileName` picks the reader. */
  export function importScore(
    data: Uint8Array | ArrayBuffer,
    fileName: string,
    options?: { forceMode?: boolean },
  ): Promise<MasterScore>;

  export function layoutScore(score: MasterScore): void;

  export type ViewMode = 'page' | 'continuous-horizontal' | 'continuous-vertical' | 'fit-width';
  /** Sets the layout mode; `width` (inches) is the system width for 'fit-width'. True if it re-laid out. */
  export function setViewMode(score: MasterScore, mode: ViewMode, width?: number): boolean;

  export function pageCount(score: MasterScore): number;
  /** Page size in inches. */
  export function pageSize(score: MasterScore, pageIdx?: number): { width: number; height: number };
  export function scoreTitle(score: MasterScore): string;

  export interface DrawPageOptions {
    /** Canvas pixels per inch (default 100). */
    dpi?: number;
    /** Fill the page white first (default true). */
    background?: boolean;
    /** Draw like printing (default true). */
    printing?: boolean;
    /** Only this part of the page, in canvas pixels at `dpi` from the page's top left. */
    region?: { x: number; y: number; width: number; height: number };
  }
  export function drawPage(
    score: MasterScore,
    pageIdx: number,
    ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
    options?: DrawPageOptions,
  ): void;

  /**
   * MuseScore's continuous panel (horizontal continuous view only): the staff
   * names, brackets, staff lines, and the clef, key and time signature in
   * force, at the left edge of a view whose left edge is `left` inches into
   * the page (`top`: the view's top, for the measure number). Paints the page's
   * full height from y = 0, with its own white background. Null while the
   * start of the score is in view; `painted` is false when the contents match
   * `shownKey` (nothing drawn).
   */
  export function drawContinuousPanel(
    score: MasterScore,
    ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
    options: { dpi: number; left: number; top?: number; shownKey?: string },
  ): { width: number; key: string; painted: boolean } | null;

  export interface PlayalongMeasure {
    /** Index in the played order. */
    index: number;
    /** Raw start tick (the same measure can be played several times). */
    tick: number;
    /** Start tick in the played (unrolled) order. */
    utick: number;
    ticks: number;
    /** Measure number shown to the user (1-based). */
    number: number;
    /** Repeat segment the measure is played in. */
    repeatSegment: number;
  }
  /** The measures in the order they are played, repeats expanded. */
  export function playalongMeasures(score: MasterScore, partIds?: readonly string[] | null): PlayalongMeasure[];

  /** The playback cursor at a raw tick (inches from its page's top left): where the note at that tick is. */
  export function playbackCursorBounds(
    score: MasterScore,
    tick: number,
  ): { page: number; x: number; y: number; width: number; height: number } | null;

  /** MuseScore's TransposeMode and TransposeDirection (runtime enums in muse-encore). */
  export const TransposeMode: { readonly TO_KEY: 0; readonly BY_INTERVAL: 1; readonly DIATONICALLY: 2 };
  export type TransposeMode = 0 | 1 | 2 | 3;
  export const TransposeDirection: { readonly UP: 0; readonly DOWN: 1; readonly CLOSEST: 2 };
  export type TransposeDirection = 0 | 1 | 2 | 3;

  /** MuseScore's Transpose dialog settings. */
  export interface TransposeOptions {
    mode: TransposeMode;
    direction: TransposeDirection;
    /** Target key in fifths (-7 = C flat … 7 = C sharp), for TO_KEY. */
    key: number;
    /** Index into MuseScore's interval table (25 = perfect octave), for BY_INTERVAL. */
    interval: number;
    needTransposeKeys: boolean;
    needTransposeChordNames: boolean;
    needTransposeDoubleSharpsFlats: boolean;
  }

  export interface TransposeSelectionInfo {
    /** Nothing was selected, so the whole score was; pass to `transposeSelection` to clear it after. */
    allSelected: boolean;
    rangeSelection: boolean;
    hasChordNames: boolean;
  }

  /** Selects the whole score when nothing is selected, like MuseScore's Transpose dialog. */
  export function prepareTransposeSelection(score: MasterScore): TransposeSelectionInfo;
  /** Transposes the selection (an undoable command). False if a note went out of range. */
  export function transposeSelection(score: MasterScore, options: TransposeOptions, allSelected?: boolean): boolean;

  /** The measure's rectangle (inches from its page's top left; the height of its system). */
  export function playalongMeasureBounds(
    score: MasterScore,
    tick: number,
  ): { page: number; x: number; y: number; width: number; height: number } | null;
}
