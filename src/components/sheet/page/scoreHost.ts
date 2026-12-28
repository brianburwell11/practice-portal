/**
 * Runs the sheet music engine for the page: in the score worker
 * (`score.worker.ts`), or on the page itself where the browser can't draw in
 * a worker (`scoreClient.ts`). Holds every open score, by the id the page
 * gave it.
 *
 * Calls run one at a time, in order. Between them it lets messages in, so a
 * call cancelled (a tile scrolled away) or overtaken (a newer panel or
 * transposition for the same score) before it starts is answered
 * `SUPERSEDED` without running.
 */
import { makeCanvas, preloadScoreEngine, ScoreEngine } from './museEncoreEngine';
import { SUPERSEDED, type FromHost, type ScoreRequest, type ScoreSnapshot, type ToHost } from './scoreProtocol';

interface Open {
  engine: ScoreEngine;
  rev: number;
  /** The panel's full-height canvas, kept while its size stays the same. */
  panelScratch?: { key: string; canvas: OffscreenCanvas | HTMLCanvasElement };
}

type Call = Extract<ToHost, { kind: 'call' }>;
type Post = (msg: FromHost, transfer: Transferable[]) => void;

/** Calls of these kinds overtake a queued one for the same score: only the latest matters. */
const LATEST_ONLY: ReadonlySet<ScoreRequest['op']> = new Set(['panel', 'transpose']);

export function createScoreHost(post: Post): { receive(msg: ToHost): void } {
  const scores = new Map<number, Open>();
  const queue: Call[] = [];
  let running = false;

  const answer = (id: number, result: unknown, transfer: Transferable[] = []) => post({ id, ok: true, result }, transfer);

  function receive(msg: ToHost): void {
    if (msg.kind === 'cancel') {
      const ids = new Set(msg.ids);
      for (let i = queue.length - 1; i >= 0; i--) {
        if (ids.has(queue[i].id)) answer(queue.splice(i, 1)[0].id, SUPERSEDED);
      }
      return;
    }
    if (LATEST_ONLY.has(msg.req.op)) {
      for (let i = queue.length - 1; i >= 0; i--) {
        const q = queue[i];
        if (q.scoreId === msg.scoreId && q.req.op === msg.req.op) answer(queue.splice(i, 1)[0].id, SUPERSEDED);
      }
    }
    queue.push(msg);
    void pump();
  }

  async function pump(): Promise<void> {
    if (running) return;
    running = true;
    try {
      for (;;) {
        // Let cancels and newer calls in before choosing the next.
        await yieldToMessages();
        const call = queue.shift();
        if (!call) break;
        try {
          const { result, transfer } = await run(call);
          answer(call.id, result, transfer);
        } catch (err) {
          post({ id: call.id, ok: false, error: err instanceof Error ? err.message : String(err) }, []);
        }
      }
    } finally {
      running = false;
    }
  }

  async function run({ scoreId, req }: Call): Promise<{ result: unknown; transfer?: Transferable[] }> {
    if (req.op === 'preload') {
      await preloadScoreEngine();
      return { result: null };
    }
    if (req.op === 'open') {
      const engine = await ScoreEngine.open(req.source, req.layout, req.semitones);
      const open: Open = { engine, rev: 1 };
      scores.set(scoreId, open);
      return { result: snapshot(open) };
    }
    const open = scores.get(scoreId);
    if (!open) return { result: SUPERSEDED };
    const { engine } = open;
    switch (req.op) {
      case 'close':
        scores.delete(scoreId);
        return { result: null };
      case 'hideParts':
        return { result: changed(open, engine.setHiddenParts(new Set(req.hidden))) };
      case 'relayout':
        return { result: changed(open, engine.relayout(req.layout)) };
      case 'transpose':
        return { result: changed(open, await engine.setTransposition(req.semitones)) };
      case 'beatXs':
        return { result: req.items.map(([index, beats]) => engine.beatXs(index, beats)) };
      case 'tile': {
        if (req.rev !== open.rev) return { result: SUPERSEDED };
        const canvas = makeCanvas(req.region.width, req.region.height);
        const ctx = canvas.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
        if (!ctx) throw new Error('No 2D canvas to draw the score in');
        engine.draw(ctx, req.page, req.dpi, req.region);
        const bitmap = await toBitmap(canvas);
        return { result: bitmap, transfer: [bitmap] };
      }
      case 'panel': {
        if (req.rev !== open.rev) return { result: SUPERSEDED };
        // muse-encore paints the panel over the page's full height, so it
        // goes to a scratch canvas and only the strip's band is kept.
        const height = Math.ceil(engine.pageSize(0).height * req.dpi);
        const key = `${req.crop.width}x${height}`;
        if (open.panelScratch?.key !== key) open.panelScratch = { key, canvas: makeCanvas(req.crop.width, height) };
        const scratch = open.panelScratch.canvas;
        const sctx = scratch.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
        if (!sctx) throw new Error('No 2D canvas to draw the score in');
        const drawn = engine.drawContinuousPanel(sctx, req.dpi, req.left, req.top, req.shownKey);
        if (!drawn) return { result: { panel: null } };
        let bitmap: ImageBitmap | null = null;
        if (drawn.painted) {
          const band = makeCanvas(req.crop.width, req.crop.height);
          const bctx = band.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
          if (!bctx) throw new Error('No 2D canvas to draw the score in');
          const { y, width: w, height: h } = req.crop;
          bctx.drawImage(scratch, 0, y, w, h, 0, 0, w, h);
          bitmap = await toBitmap(band);
        }
        return {
          result: { panel: { width: drawn.width, key: drawn.key, bitmap } },
          transfer: bitmap ? [bitmap] : [],
        };
      }
    }
  }

  /** The new snapshot when the score changed, else null. */
  function changed(open: Open, didChange: boolean): ScoreSnapshot | null {
    if (!didChange) return null;
    open.rev++;
    return snapshot(open);
  }

  return { receive };
}

function snapshot(open: Open): ScoreSnapshot {
  const e = open.engine;
  return {
    rev: open.rev,
    pageSizes: Array.from({ length: e.pageCount() }, (_, p) => e.pageSize(p)),
    measureRects: e.measureRects(),
    beatStarts: e.measureBeatStarts(),
    firstBeatX: e.firstBeatX(),
    headerLeft: e.headerLeft(),
    contentBounds: e.layoutMode === 'line' ? e.contentBounds() : null,
    parts: e.parts(),
    transposition: e.transposition,
    timings: { ...e.timings },
  };
}

async function toBitmap(canvas: OffscreenCanvas | HTMLCanvasElement): Promise<ImageBitmap> {
  return 'transferToImageBitmap' in canvas ? canvas.transferToImageBitmap() : createImageBitmap(canvas);
}

/** Resolves once pending messages have had a chance to arrive (a macrotask, without setTimeout's clamping). */
function yieldToMessages(): Promise<void> {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => { channel.port1.close(); resolve(); };
    channel.port2.postMessage(null);
  });
}
