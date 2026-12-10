/**
 * The chord chart as an iReal Pro song: an `irealb://` link, the format
 * iReal Pro writes itself (see docs: chord-chart-plan). The older documented
 * `irealbook://` format squeezed our bars together in the app, so it's not used.
 *
 * The progression is a string of cells, one per beat: a chord, or a space for
 * a beat with no new chord. Two chords on beats next to each other are joined
 * with a comma, since a chord takes its own cell. Bars are split by `|`,
 * sections open with `[` and a mark (`*A`, `*V`, `*i`), the song ends with `Z`.
 * The progression is then lightly scrambled, the way iReal Pro expects
 * (`irealScramble`). */
import { chartBars, type ChartBar, type ChartItem } from './chordChart';
import { foldChart } from './chordFold';
import type { ChordEvent } from './chordsTypes';
import type { TimeSignatureEntry } from './types';
import { toCamelotCode } from '../utils/camelot';

/** Every chord quality iReal Pro accepts, from its file format page. */
export const IREAL_QUALITIES = new Set([
  '', '5', '2', 'add9', '+', 'o', 'h', 'sus', '^', '-', '^7', '-7', '7', '7sus', 'h7', 'o7', '^9', '^13', '6', '69',
  '^7#11', '^9#11', '^7#5', '-6', '-69', '-^7', '-^9', '-9', '-11', '-7b5', 'h9', '-b6', '-#5', '9', '7b9', '7#9',
  '7#11', '7b5', '7#5', '9#11', '9b5', '9#5', '7b13', '7#9#5', '7#9b5', '7#9#11', '7b9#11', '7b9b5', '7b9#5',
  '7b9#9', '7b9b13', '7alt', '13', '13#11', '13b9', '13#9', '7b9sus', '7susadd3', '9sus', '13sus', '7b13sus', '11',
  'min13', 'min^11', 'min^13', 'maj13#11', 'maj7b5', 'maj7#9', 'min7b6', 'min9b6', 'maj(add4)', 'min(add4)', '7(add13)',
]);

/** Our stored spelling of a quality (see `normalizeChord`) to iReal's. Only
 *  the names that differ; the rest are tried as they are. */
const QUALITY_MAP: Record<string, string> = {
  m: '-', m6: '-6', 'm6/9': '-69', m7: '-7', m9: '-9', m11: '-11', m13: 'min13',
  mb6: '-b6', 'm#5': '-#5', m7b6: 'min7b6', m9b6: 'min9b6',
  'm(maj7)': '-^7', 'm(maj9)': '-^9', 'm(maj11)': 'min^11', 'm(maj13)': 'min^13',
  m7b5: 'h7', m9b5: 'h9',
  maj7: '^7', maj9: '^9', maj13: '^13', 'maj7#11': '^7#11', 'maj9#11': '^9#11', 'maj7#5': '^7#5',
  dim: 'o', dim7: 'o7', aug: '+',
  '6/9': '69',
  sus4: 'sus', sus2: '2', '7sus4': '7sus', '9sus4': '9sus', '13sus4': '13sus', '7b9sus4': '7b9sus', '7b13sus4': '7b13sus',
  madd11: 'min(add4)', add11: 'maj(add4)',
};

/** The parts of a stored quality, from the end, that can be dropped to simplify it. */
const TRAILING_PART = /(\(no[35]\)|add\d+|[b#]\d+|sus[24]|alt)$/;

function toIrealQuality(q: string): string | null {
  const mapped = QUALITY_MAP[q] ?? q;
  return IREAL_QUALITIES.has(mapped) ? mapped : null;
}

/** iReal roots are these spellings only. */
const ROOT_SPELLING: Record<string, string> = { Cb: 'B', Fb: 'E', 'E#': 'F', 'B#': 'C' };

/**
 * A stored chord name in iReal's spelling. A quality iReal doesn't have is
 * simplified (its last alteration, add or sus dropped, until one fits);
 * `approx` says so.
 */
export function irealChord(symbol: string): { chord: string; approx: boolean } {
  if (symbol === 'N.C.') return { chord: 'n', approx: false };
  const m = /^([A-G][b#]?)(.*?)(?:\/([A-G][b#]?))?$/.exec(symbol);
  if (!m) return { chord: 'n', approx: true };
  const root = ROOT_SPELLING[m[1]] ?? m[1];
  const bass = m[3] ? `/${ROOT_SPELLING[m[3]] ?? m[3]}` : '';
  let q = m[2];
  let approx = false;
  let found = toIrealQuality(q);
  while (found === null && TRAILING_PART.test(q)) {
    q = q.replace(TRAILING_PART, '');
    approx = true;
    found = toIrealQuality(q);
  }
  if (found === null) {
    // Last resort: the bare triad (minor, diminished, augmented or major).
    approx = true;
    found = /^m(?!aj)/.test(m[2]) ? '-' : m[2].startsWith('dim') ? 'o' : m[2].startsWith('aug') ? '+' : '';
  }
  return { chord: root + found + bass, approx };
}

/** iReal's keys: majors as a root, minors with a trailing `-`, indexed by Camelot number. */
const MAJOR_BY_CAMELOT = ['', 'B', 'Gb', 'Db', 'Ab', 'Eb', 'Bb', 'F', 'C', 'G', 'D', 'A', 'E'];
const MINOR_BY_CAMELOT = ['', 'G#-', 'Eb-', 'Bb-', 'F-', 'C-', 'G-', 'D-', 'A-', 'E-', 'B-', 'F#-', 'C#-'];
export const IREAL_KEYS = [...MAJOR_BY_CAMELOT.slice(1), ...MINOR_BY_CAMELOT.slice(1)];

/** A song's key ("Bbm", "F# minor", "8B") as iReal writes it, or null if it can't be read. */
export function irealKey(raw: string | undefined): string | null {
  const code = raw ? toCamelotCode(raw) : null;
  if (!code) return null;
  const n = parseInt(code, 10);
  return code.endsWith('A') ? MINOR_BY_CAMELOT[n] : MAJOR_BY_CAMELOT[n];
}

/** Time signatures iReal can show, as written after `T`. */
const IREAL_TIMES = new Set(['44', '34', '24', '54', '64', '74', '22', '32', '58', '68', '78', '98', '12']);

/** iReal's own styles, for the dialog's suggestions (it accepts any text). */
export const IREAL_STYLES = [
  'Pop', 'Rock', 'Rock Pop', 'Slow Rock', 'Funk', 'Soul', 'R&B', 'Country', 'Shuffle', 'Reggae',
  'Medium Swing', 'Up Tempo Swing', 'Ballad', 'Waltz', 'Bossa Nova', 'Latin', 'Samba', 'Afro', 'Even 8ths',
];

export interface IrealSong {
  title: string;
  composer: string;
  style: string;
  key: string;
}

export interface IrealExport {
  url: string;
  /** Things the chart couldn't carry exactly, to show before exporting. */
  warnings: string[];
}

/**
 * The chart as an `irealb://` link. Pushes are written on their beat
 * (iReal has no push mark); free time goes in as a bar of its own at the
 * start or end.
 */
export function irealExport(
  items: ChartItem[],
  song: IrealSong,
  timeSignatureMap: TimeSignatureEntry[] = [],
  { fold = false }: { fold?: boolean } = {},
): IrealExport {
  const warnings: string[] = [];
  const approx = new Set<string>();
  const denominator = timeSignatureMap[0]?.denominator ?? 4;
  if (items.length === 0) return { url: '', warnings: ['There are no chords to export.'] };
  if (items.some((it) => it.kind === 'free')) warnings.push('Free time (no beat map) is written as a bar of its own, with its chords in order.');

  const groups = foldChart(items, fold).items;
  const marks = sectionMarks(groups.flatMap((g) => (g.kind === 'group' && g.section ? [g.section] : [])));
  let out = '';
  let time = '';
  /** The bracket left open: `[` closes with `]`; a repeat's `{` closes itself. */
  let open: '[' | null = null;
  let prev: { single: string | null; beats: number } | null = null;
  const odd = new Set<number>();

  const writeBar = (bar: ChartBar) => {
    const t = timeCode(bar.cells.length, denominator);
    if (!t.ok) odd.add(bar.cells.length);
    if (t.code !== time) {
      out += `T${t.code}`;
      time = t.code;
    }
    out += barCells(bar, prev, approx);
    prev = { single: singleChord(bar), beats: bar.cells.length };
  };

  groups.forEach((g, k) => {
    if (g.kind === 'free') {
      out += k === 0 ? '[' : out.endsWith('}') ? '' : '|';
      if (k === 0) open = '[';
      out += freeCells(g.free.chords, approx);
      prev = null;
      return;
    }
    const repeated = g.times > 1;
    if (g.section || repeated) {
      // A new section or repeat: "same bar again" doesn't reach back past it.
      prev = null;
      if (open) out += ']';
      out += repeated ? '{' : '[';
      open = repeated ? null : '[';
      const mark = g.section ? marks.get(g.section) : undefined;
      if (mark?.mark) out += mark.mark;
      if (mark?.text) out += `<${mark.text}>`;
      // Two passes is iReal's default; more are written as text.
      if (g.times > 2) out += `<${g.times}x>`;
    } else if (k === 0) {
      out += '[';
      open = '[';
    } else if (!out.endsWith('}')) out += '|'; // a repeat's `}` is already a barline
    g.body.forEach((bar, i) => {
      if (i > 0) out += '|';
      writeBar(bar);
    });
    // After a repeat closes, the next bar is written out, not as `x`.
    if (repeated && g.endings.length === 0) {
      out += '}';
      prev = null;
    }
    g.endings.forEach((e, ei) => {
      prev = null;
      out += `${ei > 0 ? ' ' : ''}|N${Math.min(3, ei + 1)}`;
      e.bars.forEach((bar, i) => {
        if (i > 0) out += '|';
        writeBar(bar);
      });
      // Every ending but the last repeats back.
      if (ei < g.endings.length - 1) out += '}';
    });
  });
  if (!out.endsWith('}')) out += 'Z';

  if (approx.size) warnings.push(`Simplified to chords iReal Pro has: ${[...approx].join(', ')}.`);
  if (odd.size) warnings.push(`Bars of ${[...odd].join(', ')} beats use the nearest time signature iReal Pro has.`);

  // See irealScramble: a length of 50n + 1 reads differently in some readers.
  if (out.length % 50 === 1) out = out.endsWith('Z') ? `${out.slice(0, -1)} Z` : `${out} `;
  const bpm = averageBpm(chartBars(items));
  // Title, composer, (unused), style, key, transpose, music, groove, BPM, repeats.
  const fields = [irealTitle(song.title), irealComposer(song.composer), '', song.style, song.key, '', MUSIC_PREFIX + irealScramble(out), '', bpm ? String(bpm) : '', ''];
  return { url: `irealb://${fields.map(encodeField).join('=')}`, warnings };
}

/**
 * One bar's cells: a chord or a space per beat. A bar that's just one chord
 * on beat 1, the same as the bar before, is written `x` (repeat the bar), as
 * charts do; a bar with no new chord writes the held chord again.
 */
function barCells(bar: ChartBar, prev: { single: string | null; beats: number } | null, approx: Set<string>): string {
  const fill = ' '.repeat(Math.max(0, bar.cells.length - 1));
  const single = singleChord(bar);
  if (single && prev?.single === single && prev.beats === bar.cells.length) return `x${fill}`;
  if (!bar.cells.some((c) => c.symbol)) return bar.held ? chordToken(bar.held, approx) + fill : fill + ' ';
  let s = '';
  let lastWasChord = false;
  for (const cell of bar.cells) {
    if (cell.symbol) {
      s += (lastWasChord ? ',' : '') + chordToken(cell.symbol, approx);
      lastWasChord = true;
    } else {
      s += ' ';
      lastWasChord = false;
    }
  }
  return s;
}

/** The chord a bar is all one of: one chord on beat 1, or none (the held one). */
function singleChord(bar: ChartBar): string | null {
  const written = bar.cells.filter((c) => c.symbol);
  if (written.length === 0) return bar.held ?? null;
  return written.length === 1 && bar.cells[0].symbol ? bar.cells[0].symbol : null;
}

function chordToken(symbol: string, approx: Set<string>): string {
  const r = irealChord(symbol);
  if (r.approx) approx.add(symbol);
  return r.chord;
}

/** A free-time run of chords as one bar: in order, a chord to a cell, at least four cells. */
function freeCells(chords: ChordEvent[], approx: Set<string>): string {
  const s = chords.map((c) => chordToken(c.symbol, approx)).join(',');
  return s + ' '.repeat(Math.max(0, 4 - chords.length));
}

/** Marks the start of a scrambled progression. */
const MUSIC_PREFIX = '1r34LbKcu7';

/**
 * iReal Pro's progression scrambling: in each whole 50-character block
 * (while more than 51 characters are left), characters 0-4 swap with 45-49
 * and 10-23 with 26-39. It undoes itself, so the same function reads and
 * writes. From the open-source readers (ireal-musicxml, after Stephen
 * Irons' Accompaniser).
 */
export function irealScramble(s: string): string {
  let out = '';
  let rest = s;
  while (rest.length > 51) {
    out += swap50(rest.slice(0, 50));
    rest = rest.slice(50);
  }
  return out + rest;
}

function swap50(s: string): string {
  const c = s.split('');
  for (let i = 0; i < 5; i++) [c[i], c[49 - i]] = [s[49 - i], s[i]];
  for (let i = 10; i < 24; i++) [c[i], c[49 - i]] = [s[49 - i], s[i]];
  return c.join('');
}

/** The song's tempo from its bars, for iReal's BPM field; 0 if there are none. */
function averageBpm(bars: ChartBar[]): number {
  const beats = bars.slice(0, -1).reduce((n, b) => n + b.cells.length, 0);
  const secs = bars.length > 1 ? bars[bars.length - 1].start - bars[0].start : 0;
  return secs > 0 ? Math.round((beats * 60) / secs) : 0;
}

/** `T` code for a bar of `beats` beats, or the nearest iReal has. */
function timeCode(beats: number, denominator: number): { code: string; ok: boolean } {
  const code = beats === 12 && denominator === 8 ? '12' : `${beats}${denominator}`;
  if (IREAL_TIMES.has(code)) return { code, ok: true };
  if (denominator === 8) return { code: beats > 9 ? '12' : '68', ok: false };
  return { code: beats > 7 ? '44' : beats < 2 ? '24' : '44', ok: false };
}

/**
 * A mark for each section name: `*i` for an intro, `*V` for verses, and
 * `*A` to `*D` for the others by first appearance. Numbered names ("Verse
 * 2") share their name's mark. The full name goes above as text, since the
 * marks are only letters.
 */
function sectionMarks(names: string[]): Map<string, { mark: string; text?: string }> {
  const out = new Map<string, { mark: string; text?: string }>();
  const byBase = new Map<string, string>();
  // Sections already named by a letter keep it; other names get the letters left.
  const named = new Set(names.flatMap((n) => (/^[A-D]$/i.test(n.trim()) ? [n.trim().toUpperCase()] : [])));
  const letters = ['A', 'B', 'C', 'D'].filter((l) => !named.has(l)).map((l) => `*${l}`);
  for (const name of names) {
    if (out.has(name)) continue;
    const base = name.replace(/\s*\d+$/, '').trim().toLowerCase();
    let mark = byBase.get(base);
    if (!mark) {
      if (/^[a-d]$/.test(base)) mark = `*${base.toUpperCase()}`;
      else if (base === 'intro') mark = '*i';
      else if (base === 'verse') mark = '*V';
      else mark = letters.shift() ?? '';
      byBase.set(base, mark);
    }
    const plainLetter = /^[A-D]$/i.test(name.trim()) && mark === `*${name.trim().toUpperCase()}`;
    out.set(name, { mark, ...(plainLetter ? {} : { text: name }) });
  }
  return out;
}

/** iReal sorts titles without a leading "The" or "A": "The Weight" → "Weight, The". */
function irealTitle(title: string): string {
  const m = /^(the|a)\s+(.+)$/i.exec(title.trim());
  return m ? `${m[2]}, ${m[1][0].toUpperCase()}${m[1].slice(1).toLowerCase()}` : title.trim();
}

/** iReal stores a two-word composer "Last First" and flips it to show, so
 *  a two-word artist is written flipped ("The Band" → "Band The"). */
function irealComposer(name: string): string {
  const words = name.trim().split(/\s+/);
  return words.length === 2 ? `${words[1]} ${words[0]}` : name.trim();
}

/** Percent-encoded, keeping `/` and `*` as iReal's own links do. `#` stays
 *  encoded, so the link survives inside the share page's address. */
function encodeField(s: string): string {
  return encodeURIComponent(s.replace(/=/g, '-')).replace(/%2F/g, '/').replace(/%2A/g, '*');
}

/** A web address for the chart: the share page, carrying the link after the
 *  #, so it can be sent anywhere a link can (apps don't link `irealb://`).
 *  The title and artist also go in the query, where the server can read them
 *  for the page's title and link previews. */
export function irealShareUrl(origin: string, url: string, song?: { title?: string; artist?: string }): string {
  const query = new URLSearchParams();
  if (song?.title?.trim()) query.set('title', song.title.trim());
  if (song?.artist?.trim()) query.set('artist', song.artist.trim());
  const q = query.size ? `?${query}` : '';
  return `${origin}/ireal.html${q}#${url.replace(/^irealb:\/\//, '')}`;
}
