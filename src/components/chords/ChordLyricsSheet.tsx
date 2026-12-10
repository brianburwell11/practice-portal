import { useEffect, useMemo, useRef } from 'react';
import { chordsOverLyrics, type ChordBar, type LyricPiece, type LyricRow } from '../../audio/chordsOverLyrics';
import type { ChordEvent } from '../../audio/chordsTypes';
import type { LyricsLine } from '../../audio/lyricsTypes';
import type { TapMapEntry } from '../../audio/types';
import { useAudioEngine } from '../../hooks/useAudioEngine';
import { useTransportStore } from '../../store/transportStore';
import { ChordName } from './ChordName';

/** A word (with the space after it) and the chords that start on it. */
interface Word {
  text: string;
  chords: ChordEvent[];
}

/** Pieces into words, so a line wraps between words on a narrow screen. */
function words(pieces: LyricPiece[]): Word[] {
  return pieces.flatMap((p) => {
    const parts = p.text.match(/\S+\s*|\s+/g) ?? [''];
    return parts.map((text, i) => ({ text, chords: i === 0 ? p.chords : [] }));
  });
}

/**
 * Chords over lyrics: each lyric line with its chords above the words they
 * start on, instrumental stretches as rows of bars, and section headings.
 * Click a line to play from it; the line being sung is lit.
 */
export function ChordLyricsSheet({ chords, lines, tapMap, follow = true }: {
  chords: ChordEvent[];
  lines: LyricsLine[];
  tapMap?: TapMapEntry[];
  /** Keep the line being played in view; off while the reader has scrolled away. */
  follow?: boolean;
}) {
  const engine = useAudioEngine();
  const rows = useMemo(() => chordsOverLyrics(chords, lines, tapMap), [chords, lines, tapMap]);
  const position = useTransportStore((s) => s.position);
  const playing = useTransportStore((s) => s.playing);
  const currentRef = useRef<HTMLDivElement | null>(null);

  // The row being played: the last timed row that has started.
  let current = -1;
  rows.forEach((r, i) => {
    const t = rowTime(r);
    if (r.kind !== 'heading' && t !== null && t <= position + 0.05) current = i;
  });

  useEffect(() => {
    if (playing && follow) currentRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [current, playing, follow]);

  if (rows.length === 0) return <p className="text-gray-400">No chords yet.</p>;

  return (
    <div className="flex flex-col" data-chord-lyrics>
      <p className="mb-4 text-xs text-gray-400" data-print-hide data-lyrics-disclaimer>
        Chords line up with the lyrics approximately. Lyrics are timed by line, not by word, so where a chord falls
        in a line is a close guess.
      </p>
      {sectionsOf(rows).map((block, b) => (
        // A section's heading and lines together, so a page break falls between sections.
        <div key={b} className="mt-5 first-of-type:mt-0" data-print-section>
        {block.map(({ row, i }) => {
        if (row.kind === 'heading') {
          return (
            <h3 key={i} className="mb-1 text-xs font-semibold uppercase tracking-wide text-amber-300" data-lyric-heading>
              {row.text}
            </h3>
          );
        }
        const t = rowTime(row);
        const isCurrent = i === current;
        return (
          <div
            key={i}
            ref={isCurrent ? currentRef : undefined}
            data-lyric-line
            data-current={isCurrent || undefined}
            role={t !== null ? 'button' : undefined}
            tabIndex={t !== null ? 0 : undefined}
            title={t !== null ? 'Play from here' : undefined}
            onClick={t !== null ? () => engine.seek(t) : undefined}
            onKeyDown={t !== null ? (e) => { if (e.key === 'Enter') engine.seek(t); } : undefined}
            className={`-mx-2 rounded px-2 py-1 ${t !== null ? 'cursor-pointer hover:bg-gray-800/60' : ''} ${isCurrent ? 'bg-gray-800/80' : ''}`}
          >
            {row.kind === 'chords' ? <ChordRow row={row} /> : <LyricLine row={row} />}
          </div>
        );
      })}
        </div>
      ))}
    </div>
  );
}

function rowTime(r: LyricRow): number | null {
  if (r.kind === 'chords') return r.time;
  if (r.kind === 'lyric') return r.time;
  return null;
}

function LyricLine({ row }: { row: Extract<LyricRow, { kind: 'lyric' }> }) {
  const ws = words(row.pieces);
  const anyChord = ws.some((w) => w.chords.length);
  return (
    <div className="flex flex-wrap items-end">
      {ws.map((w, i) => (
        <span key={i} className="inline-flex flex-col">
          {anyChord && (
            <span className="flex h-6 items-end gap-2 pr-2 text-base">
              {w.chords.map((c) => <ChordName key={c.time} symbol={c.symbol} />)}
            </span>
          )}
          <span className="whitespace-pre text-lg text-gray-200">{w.text || ' '}</span>
        </span>
      ))}
    </div>
  );
}

/** Most bars on one line of an instrumental row. */
const BARS_PER_LINE = 8;

/** An instrumental row: bars split by `|`, eight to a line, a held bar showing its chord dimmed. */
function ChordRow({ row }: { row: Extract<LyricRow, { kind: 'chords' }> }) {
  const lines: ChordBar[][] = [];
  for (let i = 0; i < row.bars.length; i += BARS_PER_LINE) lines.push(row.bars.slice(i, i + BARS_PER_LINE));
  const barred = row.bars.length > 1;
  return (
    <div className="flex flex-col gap-1" data-chord-row>
      {lines.map((bars, l) => (
        <div key={l} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-base" data-chord-row-line>
          {bars.map((bar, i) => (
            <span key={i} className="inline-flex items-baseline gap-3">
              {barred && <span className="text-gray-600" aria-hidden="true">|</span>}
              {bar.chords.length
                ? bar.chords.map((c) => <ChordName key={c.time} symbol={c.symbol} />)
                : bar.held ? <ChordName symbol={bar.held} held /> : <span className="text-gray-600">%</span>}
            </span>
          ))}
          {barred && <span className="text-gray-600" aria-hidden="true">|</span>}
        </div>
      ))}
    </div>
  );
}

/** Rows in sections: a new one at each heading. */
function sectionsOf(rows: LyricRow[]): { row: LyricRow; i: number }[][] {
  const out: { row: LyricRow; i: number }[][] = [];
  rows.forEach((row, i) => {
    if (out.length === 0 || row.kind === 'heading') out.push([]);
    out[out.length - 1].push({ row, i });
  });
  return out;
}
