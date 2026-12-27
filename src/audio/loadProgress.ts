/**
 * How far a song load has got, as one number from 0 to 1, and a bar that
 * shows it in a way that feels quick:
 *
 * - It starts a little way along the moment a song is tapped.
 * - It never moves backward.
 * - It eases toward the real figure, and while nothing arrives it keeps
 *   creeping a little ahead of it, slower and slower, so it never looks stuck.
 * - It speeds up into the finish.
 */

export type StemPhase = 'download' | 'decode' | 'done';

export interface StemProgress {
  phase: StemPhase;
  /** Downloaded, 0 to 1 */
  fraction: number;
  /** Decoded before the song can play */
  audible: boolean;
}

export interface LoadState {
  /** The song's config has arrived (its stems are known) */
  configured: boolean;
  stems: Record<string, StemProgress>;
}

/** Shares of the bar: config, then all downloads (by bytes), then decoding the audible stems. */
export const WEIGHTS = { config: 0.05, download: 0.7, decode: 0.25 } as const;
/** Where the bar starts the moment a song is tapped. */
export const START = 0.04;
/** How long the finish takes, ms. */
export const FINISH_MS = 260;

/** The real progress, 0 to 1. */
export function targetProgress({ configured, stems }: LoadState): number {
  if (!configured) return 0;
  const all = Object.values(stems);
  if (all.length === 0) return WEIGHTS.config;
  const downloaded = all.reduce((sum, s) => sum + (s.phase === 'download' ? s.fraction : 1), 0) / all.length;
  const audible = all.filter((s) => s.audible);
  const decoded = audible.length === 0
    ? (downloaded === 1 ? 1 : 0)
    : audible.filter((s) => s.phase === 'done').length / audible.length;
  return WEIGHTS.config + WEIGHTS.download * downloaded + WEIGHTS.decode * decoded;
}

/** What the caption under the bar says. */
export function loadCaption({ configured, stems }: LoadState): string {
  if (!configured) return 'Opening the song';
  const all = Object.values(stems);
  const downloaded = all.filter((s) => s.phase !== 'download').length;
  if (downloaded < all.length) return `Downloading stems, ${downloaded} of ${all.length}`;
  return 'Getting the mix ready';
}

/** The number the bar shows, moved along one frame at a time. */
export class ProgressSmoother {
  shown = START;
  private finishFrom: number | null = null;
  private finishElapsed = 0;

  /**
   * Advance by `dtMs` toward `target`. Once `done`, it runs to 1 over
   * `FINISH_MS`, gathering speed. Returns the value to show.
   */
  step(target: number, dtMs: number, done = false): number {
    if (done) {
      if (this.finishFrom === null) {
        this.finishFrom = this.shown;
        this.finishElapsed = 0;
      }
      this.finishElapsed += dtMs;
      const t = Math.min(1, this.finishElapsed / FINISH_MS);
      this.shown = Math.max(this.shown, this.finishFrom + (1 - this.finishFrom) * t * t);
      return this.shown;
    }
    // A little ahead of the real figure is as far as creeping goes.
    const ceiling = Math.min(0.97, target + 0.12 * (1 - target));
    const next = this.shown < target
      ? this.shown + (target - this.shown) * (1 - Math.exp(-dtMs / 180))
      : this.shown + (ceiling - this.shown) * (1 - Math.exp(-dtMs / 5000));
    this.shown = Math.max(this.shown, Math.min(next, Math.max(ceiling, this.shown)));
    return this.shown;
  }

  /** Whether the finish has reached the end. */
  get finished(): boolean {
    return this.finishFrom !== null && this.shown >= 1;
  }
}
