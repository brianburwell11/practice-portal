import { useState } from 'react';

const relative = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });

/** "3 days ago", with the exact time on hover. */
export function When({ at }: { at: string | null }) {
  // The page's "now", read once: times don't tick while you look.
  const [now] = useState(() => Date.now());
  if (!at) return <span className="text-gray-600">Never</span>;
  const ms = new Date(at).getTime() - now;
  const steps: [Intl.RelativeTimeFormatUnit, number][] = [['year', 31536e6], ['month', 2592e6], ['day', 864e5], ['hour', 36e5], ['minute', 6e4]];
  const [unit, size] = steps.find(([, s]) => Math.abs(ms) >= s) ?? ['minute', 6e4];
  return <span title={new Date(at).toLocaleString()}>{relative.format(Math.round(ms / size), unit)}</span>;
}
