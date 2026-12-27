/**
 * Stem downloads started ahead of a song being opened (the next song in a
 * setlist, on Wi-Fi). The service worker keeps each finished one under its
 * versioned URL, so opening the song later reads it from the device. One
 * still on its way when the song opens is handed to the player instead of
 * downloading it twice.
 */

const inflight = new Map<string, Promise<ArrayBuffer>>();

/** Start downloading a stem at low priority, unless it already is. */
export function prefetchStem(url: string): void {
  if (inflight.has(url)) return;
  const download = fetch(url, { priority: 'low' }).then((res) => {
    if (!res.ok) throw new Error(`${url}: ${res.status}`);
    return res.arrayBuffer();
  });
  inflight.set(url, download);
  download.catch(() => undefined).finally(() => {
    if (inflight.get(url) === download) inflight.delete(url);
  });
}

/** The stem's download if one is still on its way, handed out once. */
export function takeInflightStem(url: string): Promise<ArrayBuffer> | undefined {
  const download = inflight.get(url);
  inflight.delete(url);
  return download;
}
