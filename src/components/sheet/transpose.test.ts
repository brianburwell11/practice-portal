import { describe, expect, it } from 'vitest';
import { clampTranspose, transposeDescription, transposedKey, transposeLabel } from './transpose';

describe('transposedKey', () => {
  // Fifths: C 0, G 1, D 2, A 3, E 4, B 5, F# 6, F -1, Bb -2, Eb -3, Ab -4, Db -5, Gb -6.
  it('moves the key by half steps, spelled with the fewest accidentals', () => {
    expect(transposedKey(0, 1)).toBe(-5); // C up 1: Db, not C#
    expect(transposedKey(0, 2)).toBe(2); // C up 2: D
    expect(transposedKey(0, -1)).toBe(5); // C down 1: B
    expect(transposedKey(-3, 1)).toBe(4); // Eb up 1: E
    expect(transposedKey(-3, -1)).toBe(2); // Eb down 1: D
    expect(transposedKey(-3, 5)).toBe(-4); // Eb up 5: Ab
    expect(transposedKey(-3, -7)).toBe(-4); // Eb down 7: Ab
    expect(transposedKey(5, 1)).toBe(0); // B up 1: C
  });

  it('breaks the six-accidental tie by direction', () => {
    expect(transposedKey(0, 6)).toBe(6); // F#
    expect(transposedKey(0, -6)).toBe(-6); // Gb
  });

  it('keeps the key for a whole octave', () => {
    expect(transposedKey(-3, 12)).toBe(-3);
    expect(transposedKey(7, -12)).toBe(7);
  });

  it('respells extreme keys the simpler way', () => {
    expect(transposedKey(7, 1)).toBe(2); // C# up 1: D
    expect(transposedKey(-7, -1)).toBe(-2); // Cb down 1: Bb
  });
});

describe('clampTranspose', () => {
  it('rounds and stays within an octave', () => {
    expect(clampTranspose(2.4)).toBe(2);
    expect(clampTranspose(13)).toBe(12);
    expect(clampTranspose(-20)).toBe(-12);
    expect(clampTranspose(Number.NaN)).toBe(0);
  });
});

describe('labels', () => {
  it('shows the sign', () => {
    expect(transposeLabel(0)).toBe('0');
    expect(transposeLabel(3)).toBe('+3');
    expect(transposeLabel(-3)).toBe('−3');
  });

  it('describes it in words', () => {
    expect(transposeDescription(0)).toBe('not transposed');
    expect(transposeDescription(1)).toBe('up 1 half step');
    expect(transposeDescription(-4)).toBe('down 4 half steps');
  });
});
