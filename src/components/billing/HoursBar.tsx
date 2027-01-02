import type { ReactNode } from 'react';

import { hoursWord, musicLength, songsWord } from './musicLength';

/**
 * How much of the plan's room the band's music fills: a bar per hour, as on
 * Plan and billing, or one long bar past a dozen hours.
 */
export function HoursBar({ seconds, total, rates, upTo = false, note }: {
  seconds: number;
  /** The hours the bar shows: the plan's, or how far it may grow. */
  total: number;
  /** The usage plan's included hours, said on the right. */
  rates?: { includedHours: number };
  /** The plan grows on its own: `total` is how far. */
  upTo?: boolean;
  /** On the right, in place of what's included. */
  note?: ReactNode;
}) {
  const usedHours = seconds / 3600;
  const extra = rates ? Math.max(0, total - rates.includedHours) : 0;
  const right = note ?? (rates && !upTo
    ? extra === 0 ? `${hoursWord(rates.includedHours)} included` : `${rates.includedHours} included + ${extra} additional`
    : null);
  return (
    <Meter
      used={usedHours} total={total}
      label="Hours of music used"
      valueNow={Math.round(usedHours * 10) / 10}
      valueText={`${musicLength(seconds)} of ${hoursWord(total)}`}
      amount={seconds > 0 ? musicLength(seconds) : 'No music yet'}
      of={` of ${upTo ? 'up to ' : ''}${hoursWord(total)}`}
      note={right}
    />
  );
}

/** The same, counted in songs: the Free plan's room. */
export function SongsBar({ songs, total, note }: { songs: number; total: number; note?: ReactNode }) {
  return (
    <Meter
      used={songs} total={total}
      label="Songs used"
      valueNow={songs}
      valueText={`${songsWord(songs)} of ${total}`}
      amount={songs > 0 ? songsWord(songs) : 'No songs yet'}
      of={` of ${total}`}
      note={note}
    />
  );
}

function Meter({ used, total, label, valueNow, valueText, amount, of, note }: {
  used: number; total: number; label: string; valueNow: number; valueText: string;
  amount: string; of: string; note?: ReactNode;
}) {
  const segmented = total <= 12;
  const pct = Math.min(100, (used / total) * 100);
  return (
    <div className="space-y-2 text-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <span className="text-gray-100">
          <span className="font-medium tabular-nums">{amount}</span>
          <span className="text-gray-400">{of}</span>
        </span>
        {note && <span className="text-gray-400">{note}</span>}
      </div>
      <div
        role="progressbar" aria-label={label}
        aria-valuemin={0} aria-valuemax={total} aria-valuenow={valueNow}
        aria-valuetext={valueText}
        className="flex h-2.5 gap-0.5"
      >
        {segmented
          ? Array.from({ length: Math.ceil(total) }, (_, i) => {
              const fill = Math.max(0, Math.min(1, used - i)) * 100;
              return (
                <div key={i} className="h-full flex-1 overflow-hidden rounded-sm bg-gray-800">
                  <div className="h-full bg-gray-200" style={{ width: `${fill}%` }} />
                </div>
              );
            })
          : (
            <div className="h-full flex-1 overflow-hidden rounded-full bg-gray-800">
              <div className="h-full rounded-full bg-gray-200" style={{ width: `${pct}%` }} />
            </div>
          )}
      </div>
    </div>
  );
}
