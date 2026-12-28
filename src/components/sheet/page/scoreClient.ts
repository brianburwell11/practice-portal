/**
 * The page's side of the score worker. `RemoteScore` is a score open in the
 * worker: what's laid out (page sizes, measure positions, parts) is read
 * straight from its latest snapshot, and changing it or drawing it is a call
 * that resolves when the worker is done, so the page never waits on the
 * engine.
 *
 * One worker serves every score on the page, so the engine's code and fonts
 * load once. Where the browser can't draw in a worker (no OffscreenCanvas
 * with 2D), the same host runs on the page instead, as before the worker.
 */
import { clampTranspose } from '../transpose';
import type { EngineTimings, MeasureRect, ScoreLayout, ScoreSource } from './museEncoreEngine';
import { SUPERSEDED, type FromHost, type PanelResult, type Region, type ScoreRequest, type ScoreSnapshot, type ToHost } from './scoreProtocol';

class Connection {
  private nextId = 1;
  private readonly pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();

  private readonly post: (msg: ToHost, transfer: Transferable[]) => void;
  readonly inWorker: boolean;

  constructor(post: (msg: ToHost, transfer: Transferable[]) => void, inWorker: boolean) {
    this.post = post;
    this.inWorker = inWorker;
  }

  receive(msg: FromHost): void {
    const p = this.pending.get(msg.id);
    if (!p) return;
    this.pending.delete(msg.id);
    if (msg.ok) p.resolve(msg.result);
    else p.reject(new Error(msg.error));
  }

  /** Rejects every call still waiting (the worker died). */
  failAll(error: Error): void {
    for (const p of this.pending.values()) p.reject(error);
    this.pending.clear();
  }

  /** Resolves with the result, or `SUPERSEDED` when cancelled or overtaken before it ran. */
  call<T>(scoreId: number, req: ScoreRequest, opts: { signal?: AbortSignal; transfer?: Transferable[] } = {}): Promise<T | typeof SUPERSEDED> {
    const { signal, transfer = [] } = opts;
    if (signal?.aborted) return Promise.resolve(SUPERSEDED);
    const id = this.nextId++;
    return new Promise<T | typeof SUPERSEDED>((resolve, reject) => {
      const onAbort = () => this.post({ kind: 'cancel', ids: [id] }, []);
      signal?.addEventListener('abort', onAbort, { once: true });
      this.pending.set(id, {
        resolve: (v) => { signal?.removeEventListener('abort', onAbort); resolve(v as T | typeof SUPERSEDED); },
        reject: (e) => { signal?.removeEventListener('abort', onAbort); reject(e); },
      });
      this.post({ kind: 'call', id, scoreId, req }, transfer);
    });
  }
}

let connection: Connection | null = null;

/** Whether a worker can draw: a module worker and OffscreenCanvas with a 2D context (Safari 16.4 and up). */
function canDrawInWorker(): boolean {
  try {
    return typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined'
      && new OffscreenCanvas(1, 1).getContext('2d') !== null;
  } catch {
    return false;
  }
}

function connect(): Connection {
  if (connection) return connection;
  if (canDrawInWorker()) {
    const worker = new Worker(new URL('./score.worker.ts', import.meta.url), { type: 'module' });
    const c = new Connection((msg, transfer) => worker.postMessage(msg, transfer), true);
    worker.onmessage = (e: MessageEvent<FromHost>) => c.receive(e.data);
    worker.onerror = (e) => {
      // The worker failed to load or crashed: fail what's waiting, and start a new one next time.
      e.preventDefault();
      console.error('Score worker failed', e.message);
      worker.terminate();
      if (connection === c) connection = null;
      c.failAll(new Error(e.message || 'The score worker stopped'));
    };
    connection = c;
    return c;
  }
  // On the page: the host loads with the engine, on first use.
  let deliver: ((msg: ToHost) => void) | null = null;
  const waiting: ToHost[] = [];
  const c = new Connection((msg) => (deliver ? deliver(msg) : waiting.push(msg)), false);
  void import('./scoreHost').then(
    ({ createScoreHost }) => {
      const host = createScoreHost((msg) => c.receive(msg));
      deliver = (msg) => host.receive(msg);
      waiting.splice(0).forEach(deliver);
    },
    (err: unknown) => {
      if (connection === c) connection = null;
      c.failAll(err instanceof Error ? err : new Error(String(err)));
    },
  );
  connection = c;
  return c;
}

/**
 * Starts the engine and its core fonts loading in the worker without waiting
 * for them. Resolves when they're ready; never rejects (a failure is retried
 * by whoever needs the engine next).
 */
export function preloadScoreEngine(): Promise<void> {
  try {
    return connect().call(0, { op: 'preload' }).then(() => undefined, () => undefined);
  } catch {
    return Promise.resolve();
  }
}

let nextScoreId = 1;

const layoutKey = (layout: ScoreLayout) => (layout.mode === 'fit-width' ? `fit:${layout.widthInches.toFixed(2)}` : layout.mode);

/** A score open in the score worker. Close it when done with it. */
export class RemoteScore {
  private snap: ScoreSnapshot;
  private layoutKey: string;
  private wanted: number;
  private closed = false;
  /** `beatXs` answers at the current rev, by `index:beats`. */
  private beatXsCache = new Map<string, (number | null)[]>();

  private readonly connection: Connection;
  private readonly id: number;

  private constructor(connection: Connection, id: number, snap: ScoreSnapshot, layout: ScoreLayout) {
    this.connection = connection;
    this.id = id;
    this.snap = snap;
    this.layoutKey = layoutKey(layout);
    this.wanted = snap.transposition;
  }

  /**
   * Opens a score in the worker, transposed by `semitones` half steps, and
   * lays it out. A .mscz's bytes are handed over to the worker (the caller's
   * copy is emptied).
   */
  static async open(source: ScoreSource, layout: ScoreLayout, semitones = 0): Promise<RemoteScore> {
    const c = connect();
    const id = nextScoreId++;
    const transfer = source.kind === 'mscz' ? [source.bytes.buffer as ArrayBuffer] : [];
    const snap = await c.call<ScoreSnapshot>(id, { op: 'open', source, layout, semitones: clampTranspose(semitones) }, { transfer });
    if (snap === SUPERSEDED) throw new Error('The score was closed while it opened');
    return new RemoteScore(c, id, snap, layout);
  }

  /** Whether the engine runs in its worker (false: on the page). */
  get inWorker(): boolean { return this.connection.inWorker; }
  /** Bumped on every change to the layout. */
  get rev(): number { return this.snap.rev; }
  get timings(): EngineTimings { return this.snap.timings; }
  get transposition(): number { return this.snap.transposition; }
  /** The latest transposition asked for: the same, or one still being worked on. */
  get wantedTransposition(): number { return this.wanted; }

  pageCount(): number { return this.snap.pageSizes.length; }
  /** Page size in inches. */
  pageSize(page = 0): { width: number; height: number } { return this.snap.pageSizes[page] ?? { width: 0, height: 0 }; }
  measureRects(): (MeasureRect | null)[] { return this.snap.measureRects; }
  measureBeatStarts(): (number | null)[] { return this.snap.beatStarts; }
  firstBeatX(): number | null { return this.snap.firstBeatX; }
  headerLeft(): number | null { return this.snap.headerLeft; }
  /** The inked rows of page 0 in inches ('line' layout only; else the whole page). */
  contentBounds(): { top: number; bottom: number } {
    return this.snap.contentBounds ?? { top: 0, bottom: this.pageSize(0).height };
  }
  parts(): { name: string; hiddenInSource: boolean }[] { return this.snap.parts; }

  /** Written measure index at a point on a page (inches), or -1. */
  measureAt(page: number, x: number, y: number): number {
    return this.snap.measureRects.findIndex((r) => !!r && r.page === page
      && x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height);
  }

  private take(result: ScoreSnapshot | null | typeof SUPERSEDED): boolean {
    if (!result || result === SUPERSEDED || this.closed) return false;
    this.snap = result;
    this.beatXsCache.clear();
    return true;
  }

  /** Hides the parts at these indices (instrument order), shows the rest. Resolves true when the layout changed. */
  async setHiddenParts(hidden: ReadonlySet<number>): Promise<boolean> {
    return this.take(await this.connection.call<ScoreSnapshot | null>(this.id, { op: 'hideParts', hidden: [...hidden] }));
  }

  /** Lays out again for a new layout. Resolves true when the layout changed. */
  async relayout(layout: ScoreLayout): Promise<boolean> {
    const key = layoutKey(layout);
    if (key === this.layoutKey) return false;
    this.layoutKey = key;
    return this.take(await this.connection.call<ScoreSnapshot | null>(this.id, { op: 'relayout', layout }));
  }

  /**
   * Transposes by `semitones` half steps from as written. Resolves true when
   * the score changed; false when nothing did, or a later call took over.
   */
  async setTransposition(semitones: number): Promise<boolean> {
    const n = clampTranspose(semitones);
    if (n === this.wanted) return false;
    this.wanted = n;
    return this.take(await this.connection.call<ScoreSnapshot | null>(this.id, { op: 'transpose', semitones: n }));
  }

  /** `beatXs` already fetched at this layout (see `loadBeatXs`), or null. */
  cachedBeatXs(index: number, beats: number): (number | null)[] | null {
    return this.beatXsCache.get(`${index}:${beats}`) ?? null;
  }

  /**
   * Fetches where each of `beats` even parts of written measure `index`
   * starts (x in inches on its page), for each item not already fetched.
   * Resolves true when anything new arrived (read it with `cachedBeatXs`).
   */
  async loadBeatXs(items: readonly [index: number, beats: number][]): Promise<boolean> {
    const missing = items.filter(([i, b]) => !this.beatXsCache.has(`${i}:${b}`));
    if (missing.length === 0) return false;
    const rev = this.rev;
    const result = await this.connection.call<(number | null)[][]>(this.id, { op: 'beatXs', items: missing });
    if (result === SUPERSEDED || rev !== this.rev) return false;
    missing.forEach(([i, b], k) => this.beatXsCache.set(`${i}:${b}`, result[k] ?? []));
    return true;
  }

  /**
   * Draws `region` (canvas pixels at `dpi`) of a page as laid out at `rev`
   * (the rev its positions were measured at). Null when cancelled, or when
   * the layout has changed since.
   */
  async drawTile(rev: number, page: number, dpi: number, region: Region, signal?: AbortSignal): Promise<ImageBitmap | null> {
    const result = await this.connection.call<ImageBitmap>(this.id, { op: 'tile', rev, page, dpi, region }, { signal });
    return result === SUPERSEDED ? null : result;
  }

  /**
   * MuseScore's continuous panel ('line' layout) at `left` inches into the
   * page, cropped to `crop`, as laid out at `rev`; see
   * `ScoreEngine.drawContinuousPanel`. Its bitmap is null when its contents
   * match `shownKey`. Resolves `SUPERSEDED` when a newer panel call took
   * over first, or the layout has changed since.
   */
  panel(args: { rev: number; dpi: number; left: number; top: number; shownKey?: string; crop: { y: number; width: number; height: number } }): Promise<PanelResult | typeof SUPERSEDED> {
    return this.connection.call<PanelResult>(this.id, { op: 'panel', ...args });
  }

  /** Frees the score in the worker. */
  close(): void {
    if (this.closed) return;
    this.closed = true;
    void this.connection.call(this.id, { op: 'close' }).catch(() => undefined);
  }
}
