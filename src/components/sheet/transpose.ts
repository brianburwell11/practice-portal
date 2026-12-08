/**
 * Transposing the sheet music by half steps: the pure parts (range, key
 * choice, labels). The engine does the transposing itself, with MuseScore's
 * own Transpose command (`ScoreEngine.setTransposition`).
 *
 * Only the engraved score changes. The audio, and the chord lane under the
 * waveform, stay as recorded.
 */

/** As far as it goes either way: an octave. */
export const MAX_TRANSPOSE = 12;

/** A whole number of half steps within ±MAX_TRANSPOSE. */
export function clampTranspose(semitones: number): number {
  if (!Number.isFinite(semitones)) return 0;
  return Math.max(-MAX_TRANSPOSE, Math.min(MAX_TRANSPOSE, Math.round(semitones)));
}

/**
 * The key signature to transpose to, in fifths (-7 = C flat … 7 = C sharp,
 * MuseScore's `Key`), from the score's key moved by `semitones`.
 *
 * Spelled with the fewest accidentals, so up a half step from C is D flat,
 * not C sharp. Six accidentals either way is a tie: F sharp going up, G flat
 * going down. A whole octave keeps the key.
 */
export function transposedKey(fromKey: number, semitones: number): number {
  // Each half step is 7 fifths around the circle.
  let key = (((fromKey + 7 * semitones) % 12) + 12) % 12;
  if (key > 6) key -= 12;
  if (key === 6 && semitones < 0) key = -6;
  if (semitones % 12 === 0) return fromKey;
  return key;
}

/** "0", "+2", "−3" (a real minus sign). */
export function transposeLabel(semitones: number): string {
  if (semitones > 0) return `+${semitones}`;
  if (semitones < 0) return `−${-semitones}`;
  return '0';
}

/** For screen readers and tooltips: "not transposed", "up 1 half step", "down 3 half steps". */
export function transposeDescription(semitones: number): string {
  if (semitones === 0) return 'not transposed';
  const n = Math.abs(semitones);
  return `${semitones > 0 ? 'up' : 'down'} ${n} half ${n === 1 ? 'step' : 'steps'}`;
}
