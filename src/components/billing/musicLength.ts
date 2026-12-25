export const hoursWord = (n: number) => (n === 1 ? '1 hour' : `${n} hours`);
export const songsWord = (n: number) => (n === 1 ? '1 song' : `${n} songs`);

/** "48 minutes", "2.4 hours": how much music a band keeps. */
export const musicLength = (seconds: number) => {
  if (seconds < 3600) {
    const m = Math.round(seconds / 60);
    return m === 1 ? '1 minute' : `${m} minutes`;
  }
  const h = Math.round(seconds / 360) / 10;
  return h === 1 ? '1 hour' : `${h} hours`;
};
