import { describe, it, expect } from 'vitest';
import { channelPeak, clipVolume, computeStemEnvelope, mixEnvelopes, maxOf, panPeakGain } from './mixPeaks';

function fakeBuffer(channels: number[][], sampleRate: number): AudioBuffer {
  return {
    sampleRate,
    length: channels[0].length,
    numberOfChannels: channels.length,
    duration: channels[0].length / sampleRate,
    getChannelData: (ch: number) => Float32Array.from(channels[ch]),
  } as unknown as AudioBuffer;
}

const env = (...v: number[]) => Float32Array.from(v);

describe('computeStemEnvelope', () => {
  it('takes the peak of the mono downmix per bucket', () => {
    // 4 samples/sec, 2 buckets/sec → 2 samples per bucket
    const buf = fakeBuffer([[0.2, -0.6, 0, 1], [0.2, -0.2, 0, -1]], 4);
    const out = computeStemEnvelope(buf, 2);
    expect(Array.from(out)).toEqual([expect.closeTo(0.4), 0]);
  });

  it('downmixes more than two channels', () => {
    const buf = fakeBuffer([[0.3, 0], [0.3, 0], [-0.3, 0.9]], 2);
    expect(Array.from(computeStemEnvelope(buf, 1))).toEqual([expect.closeTo(0.3)]);
  });

  it('measures negative peaks too', () => {
    const buf = fakeBuffer([[-0.8, 0.2]], 2);
    expect(computeStemEnvelope(buf, 1)[0]).toBeCloseTo(0.8);
  });

  it('covers a partial last bucket', () => {
    const buf = fakeBuffer([[0.1, 0.1, 0.5]], 4);
    expect(computeStemEnvelope(buf, 2).length).toBe(2);
  });
});

describe('mixEnvelopes', () => {
  it('returns gain * env for a single stem', () => {
    const out = mixEnvelopes([{ env: env(0.5, 1), offsetSec: 0, gain: 0.5 }], 2, 1);
    expect(Array.from(out)).toEqual([0.25, 0.5]);
  });

  it('sizes the output to the duration', () => {
    expect(mixEnvelopes([], 2.5, 10).length).toBe(25);
  });

  it('shifts later for a positive offset', () => {
    const out = mixEnvelopes([{ env: env(1, 1), offsetSec: 1, gain: 1 }], 4, 1);
    expect(Array.from(out)).toEqual([0, 1, 1, 0]);
  });

  it('skips the start for a negative offset', () => {
    const out = mixEnvelopes([{ env: env(0.1, 0.2, 0.3), offsetSec: -1, gain: 1 }], 3, 1);
    expect(Array.from(out).map((v) => +v.toFixed(3))).toEqual([0.2, 0.3, 0]);
  });

  it('leaves out muted stems', () => {
    const out = mixEnvelopes(
      [
        { env: env(1, 1), offsetSec: 0, gain: 0 },
        { env: env(0.5, 0.5), offsetSec: 0, gain: 1 },
      ],
      2,
      1,
    );
    expect(Array.from(out)).toEqual([0.5, 0.5]);
  });

  it('combines stems as root-sum-square', () => {
    const out = mixEnvelopes(
      [
        { env: env(0.3), offsetSec: 0, gain: 1 },
        { env: env(0.4), offsetSec: 0, gain: 1 },
      ],
      1,
      1,
    );
    expect(out[0]).toBeCloseTo(0.5);
  });
});

describe('maxOf', () => {
  it('finds the largest value', () => {
    expect(maxOf(env(0.1, 0.7, 0.3))).toBeCloseTo(0.7);
    expect(maxOf(env())).toBe(0);
  });
});

describe('channelPeak', () => {
  it('takes the loudest sample on any one channel, negatives included', () => {
    expect(channelPeak(fakeBuffer([[0.2, -0.5], [0.9, -1.2]], 2))).toBeCloseTo(1.2);
  });
});

describe('panPeakGain', () => {
  it('follows the equal-power law', () => {
    expect(panPeakGain(0)).toBeCloseTo(Math.SQRT1_2);
    expect(panPeakGain(-1)).toBeCloseTo(1);
    expect(panPeakGain(1)).toBeCloseTo(1);
  });
});

describe('clipVolume', () => {
  it('is where peak times gain reaches full scale', () => {
    // Full-scale stem in stereo: anything over unity clips.
    expect(clipVolume({ peak: 1, groupVolume: 1, pan: 0, stereo: true })).toBeCloseTo(1);
    // Centered mono loses 3 dB to the panner, so it has that much headroom.
    expect(clipVolume({ peak: 1, groupVolume: 1, pan: 0, stereo: false })).toBeCloseTo(Math.SQRT2);
    // Hard panned, the full peak lands on one side.
    expect(clipVolume({ peak: 1, groupVolume: 1, pan: 1, stereo: false })).toBeCloseTo(1);
  });

  it('comes down as the group goes up', () => {
    expect(clipVolume({ peak: 0.5, groupVolume: 1.5, pan: 0, stereo: true })).toBeCloseTo(4 / 3);
  });

  it('never clips silence', () => {
    expect(clipVolume({ peak: 0, groupVolume: 1, pan: 0, stereo: true })).toBe(Infinity);
  });
});
