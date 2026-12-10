import { chordParts } from '../../audio/chordSymbols';

/** Rough widths in em of a root letter, and of the smaller quality and bass letters. */
const ROOT_EM = 0.68;
const SMALL_EM = 0.46;
const PUSH_EM = 0.4;

/**
 * A chord name in Real Book style: the root full size, the quality smaller
 * and raised, then the bass. With `fit`, it shrinks to the room it has
 * (`cqi`, the width of its slot) rather than being cut off, on screen and in
 * print; otherwise it takes its size from `className` or the text around it.
 */
export function ChordName({ symbol, push, held, fit = false, className = '' }: {
  symbol: string;
  push?: boolean;
  held?: boolean;
  /** Shrink to the width of the nearest `container-type: inline-size` box. */
  fit?: boolean;
  className?: string;
}) {
  const { root, quality, bass } = chordParts(symbol);
  const em = root.length * ROOT_EM + (quality.length + (bass ? bass.length + 1 : 0)) * SMALL_EM + (push ? PUSH_EM : 0) + 0.1;
  return (
    <span
      className={`whitespace-nowrap leading-none ${held ? 'font-medium text-gray-600' : 'font-semibold text-gray-100'} ${className}`}
      style={fit ? { fontSize: `clamp(0.55rem, calc((100cqi - 0.5rem) / ${em.toFixed(2)}), 1.25rem)` } : undefined}
      {...(held ? { 'data-held': true, title: 'Still ringing from before' } : {})}
      data-chord-name
    >
      {push && <span className="text-amber-300" title="Pushed: sounds on the and before">›</span>}
      {root}
      {quality && <sup className="ml-px text-[0.68em] align-[0.3em]">{quality}</sup>}
      {bass && <span className="text-[0.68em]">/{bass}</span>}
    </span>
  );
}
