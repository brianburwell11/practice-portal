/** Typed digits as seconds: 130 is 1:30. */
export function parseTimeDigits(digits: string): number | null {
  if (!digits) return null;
  const padded = digits.padStart(3, '0');
  const s = parseInt(padded.slice(-2), 10);
  const m = parseInt(padded.slice(0, -2) || '0', 10);
  return m * 60 + s;
}

/** Typed digits as they'll be read: 130 shows as 1:30. */
export function formatTimeInput(digits: string): string {
  if (!digits) return '0:00';
  const padded = digits.slice(0, 4).padStart(3, '0');
  const s = padded.slice(-2);
  const m = padded.slice(0, -2) || '0';
  return `${parseInt(m, 10)}:${s}`;
}
