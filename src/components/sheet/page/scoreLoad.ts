/**
 * Fetching a song's score files and logging how long opening it took. Runs on
 * the page; the engine itself runs in a worker (`scoreClient.ts`), so this
 * module never loads it.
 */
import { scoreBytesToXml } from '../../../utils/safeUnzip';
import type { EngineTimings, ScoreSource } from './museEncoreEngine';
import { preloadScoreEngine } from './scoreClient';

/** Where a song's score files are, as resolved URLs. */
export interface SongScoreFiles {
  /** The MusicXML (.mxl) score: the repeat structure, and what's drawn without a .mscz. */
  mxlUrl: string;
  /** The original MuseScore file, drawn when present. */
  msczUrl?: string;
  /** YYYY-MM-DD date of the MuseScore file, for `$M`. */
  modified?: string;
}

/**
 * Fetches a song's score files: the MusicXML text (always, for the repeat
 * structure) and what to draw (the .mscz when there is one). A .mscz that
 * fails to download falls back to drawing the MusicXML.
 */
export async function fetchSongScore(files: SongScoreFiles): Promise<{ xml: string; source: ScoreSource }> {
  const fetchBytes = async (url: string) => {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Fetch failed (${res.status})`);
    return new Uint8Array(await res.arrayBuffer());
  };
  const [mxl, mscz] = await Promise.all([
    fetchBytes(files.mxlUrl),
    files.msczUrl ? fetchBytes(files.msczUrl).catch((e) => { console.warn('MuseScore file failed to load, drawing the MusicXML', e); return null; }) : null,
  ]);
  const xml = scoreBytesToXml(mxl);
  const source: ScoreSource = mscz ? { kind: 'mscz', bytes: mscz, modified: files.modified } : { kind: 'musicxml', xml };
  return { xml, source };
}

/** How long the score's files and the engine took to arrive, from when both were asked for. */
export interface SongScoreLoadTimings {
  startedAt: number;
  fetchMs: number;
  engineMs: number;
}

/**
 * Fetches a song's score files (`fetchSongScore`) while the engine (code and
 * core fonts) loads in its worker, timing each.
 */
export async function loadSongScore(files: SongScoreFiles): Promise<{ xml: string; source: ScoreSource; load: SongScoreLoadTimings }> {
  const startedAt = performance.now();
  let fetchMs = 0;
  let engineMs = 0;
  const [score] = await Promise.all([
    fetchSongScore(files).then((r) => { fetchMs = performance.now() - startedAt; return r; }),
    preloadScoreEngine().then(() => { engineMs = performance.now() - startedAt; }),
  ]);
  return { ...score, load: { startedAt, fetchMs, engineMs } };
}

/**
 * Logs where the time went opening a score, from asking for its files to
 * laid out (drawing is not included), so it can be checked on a phone.
 * `worker`: whether the engine ran in its worker or, where the browser can't
 * draw in one, on the page.
 */
export function logScoreTimings(view: string, load: SongScoreLoadTimings, t: EngineTimings, kind: ScoreSource['kind'], worker: boolean): void {
  const ms = (n: number) => `${Math.round(n)}ms`;
  console.info(
    `[score] ${view} (${kind}${worker ? '' : ', on the page'}) ready in ${ms(performance.now() - load.startedAt)}:`
    + ` files ${ms(load.fetchMs)}, engine ${ms(load.engineMs)} (code ${ms(t.codeMs)}, core fonts ${ms(t.fontsMs)}),`
    + ` score fonts ${ms(t.scoreFontsMs)}, read ${ms(t.importMs)}, layout ${ms(t.layoutMs)}`
    + (t.passes > 1 ? `, ${t.passes} passes` : ''),
  );
}

/** MusicXML part ids in instrument order (saved hidden parts use them). */
export function scorePartIds(xml: string): string[] {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  return Array.from(doc.querySelectorAll('score-part')).map((el) => el.getAttribute('id') ?? '');
}
