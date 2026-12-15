/** "48 min", "2.4 h": music a band keeps, on /admin. */
export const musicShort = (seconds: number) =>
  seconds < 3600 ? `${Math.round(seconds / 60)} min` : `${Math.round(seconds / 360) / 10} h`;
