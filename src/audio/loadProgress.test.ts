import { describe, expect, it } from 'vitest';
import { FINISH_MS, ProgressSmoother, START, WEIGHTS, loadCaption, targetProgress, type LoadState } from './loadProgress';

const state = (stems: LoadState['stems'], configured = true): LoadState => ({ configured, stems });

describe('targetProgress', () => {
  it('is zero before the config and the config share once it lands', () => {
    expect(targetProgress(state({}, false))).toBe(0);
    expect(targetProgress(state({}))).toBe(WEIGHTS.config);
  });

  it('counts downloads by fraction and decodes of audible stems only', () => {
    const half = targetProgress(state({
      a: { phase: 'download', fraction: 0.5, audible: true },
      b: { phase: 'download', fraction: 0.5, audible: false },
    }));
    expect(half).toBeCloseTo(WEIGHTS.config + WEIGHTS.download * 0.5);

    const muteDone = targetProgress(state({
      a: { phase: 'decode', fraction: 1, audible: true },
      b: { phase: 'done', fraction: 1, audible: false },
    }));
    expect(muteDone).toBeCloseTo(WEIGHTS.config + WEIGHTS.download);
  });

  it('reaches 1 when every stem is done', () => {
    expect(targetProgress(state({
      a: { phase: 'done', fraction: 1, audible: true },
      b: { phase: 'done', fraction: 1, audible: false },
    }))).toBeCloseTo(1);
  });
});

describe('loadCaption', () => {
  it('names the stage', () => {
    expect(loadCaption(state({}, false))).toBe('Opening the song');
    expect(loadCaption(state({
      a: { phase: 'decode', fraction: 1, audible: true },
      b: { phase: 'download', fraction: 0.2, audible: true },
    }))).toBe('Downloading stems, 1 of 2');
    expect(loadCaption(state({ a: { phase: 'decode', fraction: 1, audible: true } }))).toBe('Getting the mix ready');
  });
});

describe('ProgressSmoother', () => {
  it('starts a little way along', () => {
    expect(new ProgressSmoother().shown).toBe(START);
  });

  it('eases toward the target and never moves back', () => {
    const s = new ProgressSmoother();
    let last = s.shown;
    for (const target of [0.3, 0.3, 0.2, 0.5, 0.1, 0.6]) {
      for (let i = 0; i < 30; i++) {
        const v = s.step(target, 16);
        expect(v).toBeGreaterThanOrEqual(last);
        last = v;
      }
    }
    expect(last).toBeGreaterThan(0.5);
  });

  it('keeps creeping while stalled, but stays below the next stretch', () => {
    const s = new ProgressSmoother();
    for (let i = 0; i < 100; i++) s.step(0.4, 16);
    const settled = s.shown;
    for (let i = 0; i < 60 * 60; i++) s.step(0.4, 16); // a minute with nothing new
    expect(s.shown).toBeGreaterThan(settled);
    expect(s.shown).toBeLessThan(0.4 + 0.12 * 0.6);
  });

  it('never passes 97% before the finish', () => {
    const s = new ProgressSmoother();
    for (let i = 0; i < 60 * 600; i++) s.step(1, 16);
    expect(s.shown).toBeLessThanOrEqual(0.97);
  });

  it('runs to 1 over the finish, faster at the end', () => {
    const s = new ProgressSmoother();
    for (let i = 0; i < 50; i++) s.step(0.6, 16);
    const steps: number[] = [];
    let prev = s.shown;
    for (let t = 0; t < FINISH_MS; t += 20) {
      const v = s.step(0.6, 20, true);
      steps.push(v - prev);
      prev = v;
    }
    s.step(0.6, 20, true);
    expect(s.shown).toBe(1);
    expect(s.finished).toBe(true);
    expect(steps.at(-1)!).toBeGreaterThan(steps[0]);
  });
});
