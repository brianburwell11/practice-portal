import { clampTranspose, MAX_TRANSPOSE, transposeDescription, transposeLabel } from './transpose';

interface Props {
  /** Half steps, -12 to 12. */
  value: number;
  onChange: (semitones: number) => void;
  /** Classes for each of the three buttons. */
  buttonClass: string;
  /** Let the middle (value) button take the spare width. */
  stretch?: boolean;
}

/**
 * Transpose the sheet music by half steps: down, the amount (click it to go
 * back to as written), up. The audio doesn't change.
 */
export function TransposeControl({ value, onChange, buttonClass, stretch = false }: Props) {
  const set = (n: number) => onChange(clampTranspose(n));
  const edge = 'disabled:cursor-not-allowed disabled:opacity-40';
  const transposed = value !== 0;
  return (
    <div className={`flex items-center gap-1 ${stretch ? 'w-full' : ''}`} role="group" aria-label="Transpose sheet music">
      <button
        className={`${buttonClass} ${edge}`}
        onClick={() => set(value - 1)}
        disabled={value <= -MAX_TRANSPOSE}
        aria-label="Transpose down a half step"
        title="Down a half step"
        data-help="Transpose down a half step"
      >−</button>
      <button
        className={`${buttonClass} tabular-nums ${stretch ? 'flex-1' : 'min-w-10'} ${transposed ? 'bg-blue-600 text-accent-ink hover:bg-blue-500' : ''}`}
        onClick={() => set(0)}
        aria-label={transposed ? `Sheet music transposed ${transposeDescription(value)}, back to as written` : 'Sheet music not transposed'}
        title={transposed ? `Transposed ${transposeDescription(value)}. Click for as written` : 'Not transposed'}
        data-help="Half steps transposed, click for as written"
      >{transposeLabel(value)}</button>
      <button
        className={`${buttonClass} ${edge}`}
        onClick={() => set(value + 1)}
        disabled={value >= MAX_TRANSPOSE}
        aria-label="Transpose up a half step"
        title="Up a half step"
        data-help="Transpose up a half step"
      >+</button>
    </div>
  );
}
