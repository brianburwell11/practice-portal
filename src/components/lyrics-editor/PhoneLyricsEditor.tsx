import { useEffect, useRef } from 'react';
import type { Menu } from '../../admin/AdminRibbon';
import { isEndMarker, isInstrumentalAnnotation, isSectionMarker } from '../../audio/lyricSections';
import { nextNonBlankIndex, useLyricsEditorStore, type LyricsEditorMode } from '../../store/lyricsEditorStore';
import { useTransportStore } from '../../store/transportStore';
import { formatTime } from '../../utils/formatTime';
import { ExportIcon, ImportIcon, NotesIcon, SpeakerIcon } from '../phone/icons';
import { CueControls, PhoneEditor } from '../phone/PhoneEditor';
import { LyricsTextPane } from './LyricsTextPane';
import { formatPrecise, NUDGE, timedCount, useLyricTiming } from './useLyricTiming';

interface Props {
  songTitle: string;
  modes: { id: LyricsEditorMode; label: string }[];
  saving: boolean;
  error: string | null;
  /** Changes on import, so the text box reloads. */
  importKey: number;
  onSave: () => void;
  onClose: () => void;
  onImport: () => void;
  onExport: () => void;
}

/** The lyrics editor on a phone: the lines and their times as a list, or the words in a box. */
export function PhoneLyricsEditor({ songTitle, modes, saving, error, importKey, onSave, onClose, onImport, onExport }: Props) {
  const { mode, setMode, lines } = useLyricsEditorStore();
  const hasLines = nextNonBlankIndex(lines, 0) < lines.length;
  const timing = useLyricTiming(mode === 'timing');
  const { timed, total } = timedCount(lines);

  const menu: Menu = {
    id: 'song',
    kind: 'Lyrics',
    groups: [[
      { kind: 'action', label: 'Import .txt', icon: <ImportIcon />, show: true, enabled: true, onClick: onImport },
      { kind: 'action', label: 'Export .txt', icon: <ExportIcon />, show: true, enabled: true, onClick: onExport },
    ]],
  };

  return (
    <PhoneEditor
      editor="lyrics"
      songTitle={songTitle}
      modes={modes}
      mode={mode}
      onMode={setMode}
      menu={menu}
      saving={saving}
      error={error}
      onSave={onSave}
      onClose={onClose}
      status={total > 0 && `${timed} of ${total} lines timed`}
      controls={mode === 'timing' && hasLines && (
        <CueControls
          label={timing.cueLabel}
          sublabel={timing.nextLabel}
          onCue={timing.stampNext}
          cueDisabled={timing.done}
          onBack={timing.stepBack}
          backLabel="Back a line"
          backDisabled={timing.currentSyncIndex === 0}
          picked={timing.reviewTime === null ? null : { name: `Line ${timing.reviewIndex! + 1}`, time: formatPrecise(timing.reviewTime) }}
          pickHint="Tap a line"
          step={NUDGE}
          onNudge={timing.nudge}
          onReplay={timing.replay}
          replayLabel="Replay the line"
        />
      )}
    >
      {mode === 'lyrics' ? <LyricsTextPane key={importKey} phone /> : hasLines ? <TimingList pick={timing.pick} /> : <NoLines onWrite={() => setMode('lyrics')} />}
    </PhoneEditor>
  );
}

/** The line being sung: the latest one whose time has passed. -1 before the first. */
function useSungIndex(): number {
  const lines = useLyricsEditorStore((s) => s.lines);
  return useTransportStore((s) => {
    let sung = -1;
    lines.forEach((l, i) => {
      if (l.time !== null && l.time <= s.position && (sung < 0 || l.time >= lines[sung].time!)) sung = i;
    });
    return sung;
  });
}

function NoLines({ onWrite }: { onWrite: () => void }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-4 p-6 text-center">
      <p className="text-gray-300">Add the words first, then time each line here.</p>
      <button type="button" onClick={onWrite} className="h-11 rounded-xl bg-gray-700 px-4 font-semibold active:bg-gray-600">Write the lyrics</button>
    </div>
  );
}

/** Room above the line to cue, in px: the line before it. */
const LEAD = 56;
/** A list this short (a small phone) gives that room to the lines ahead. */
const SHORT = 240;
/** How many lines (blank ones and sections included) count as around the line to cue. */
const NEAR = 4;

/** Timing: every line and its time. The next one to stamp is lit, and the one being sung is marked. */
function TimingList({ pick }: { pick: (index: number) => void }) {
  const { lines, currentSyncIndex, reviewIndex } = useLyricsEditorStore();
  const playing = useTransportStore((s) => s.playing);
  const sung = useSungIndex();
  const rows = useRef<(HTMLButtonElement | null)[]>([]);
  const listRef = useRef<HTMLOListElement>(null);
  // Near the top, under the line before it if there's room, so the next few lines show below.
  const show = (i: number) => {
    const list = listRef.current;
    const row = rows.current[i];
    if (!list || !row) return;
    const top = row.getBoundingClientRect().top - list.getBoundingClientRect().top + list.scrollTop;
    list.scrollTo({ top: top - (list.clientHeight < SHORT ? 0 : LEAD), behavior: 'smooth' });
  };

  useEffect(() => { show(currentSyncIndex); }, [currentSyncIndex]);
  // Playing some other part of the song, the list follows along. Around the
  // line to cue it stays put, even as old times there go by.
  const nearCue = sung >= currentSyncIndex - NEAR && sung <= currentSyncIndex + NEAR;
  useEffect(() => { if (playing && !nearCue) show(sung); }, [playing, sung, nearCue]);

  return (
    <ol ref={listRef} className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto overscroll-contain px-3 pb-3">
      {lines.map((line, i) => {
        const instrumental = line.instrumental || isInstrumentalAnnotation(line.text);
        if (!instrumental && line.text.trim() === '') return <li key={i} aria-hidden="true" className="h-1 shrink-0" />;
        if (!instrumental && isSectionMarker(line.text)) {
          return (
            <li key={i} className="shrink-0 truncate px-3.5 pb-0.5 pt-2 text-[13px] font-semibold uppercase tracking-[0.06em] text-gray-400">
              {line.text.trim().replace(/^#|^\[|\]$/g, '')}
            </li>
          );
        }
        const target = i === currentSyncIndex;
        const end = isEndMarker(line.text);
        return (
          <li key={i} className="shrink-0">
            <button
              type="button"
              ref={(el) => { rows.current[i] = el; }}
              aria-current={target || undefined}
              onClick={() => pick(i)}
              className={`flex min-h-11 w-full items-center gap-3 rounded-[10px] py-1.5 pr-3.5 text-left text-gray-50 ${
                target ? 'border-l-4 border-gray-50 pl-2.5' : 'bg-gray-800/60 pl-3.5 active:bg-gray-700'
              }`}
              style={target ? { backgroundColor: 'var(--band-raised)' } : undefined}
            >
              {i === sung ? (
                <SpeakerIcon label="Being sung" />
              ) : (
                <span className="w-[18px] shrink-0 text-right text-sm text-gray-400 tabular-nums">{i + 1}</span>
              )}
              <span className={`flex min-w-0 flex-1 items-center gap-2 text-base leading-snug ${target ? 'font-semibold' : ''} ${end ? 'text-gray-300' : ''}`}>
                {instrumental ? <><NotesIcon className="h-[18px] w-[18px]" />Instrumental</> : end ? 'End of lyrics' : line.text}
              </span>
              {line.time !== null ? (
                // The line the nudge buttons move is the bright one.
                <span className={`shrink-0 text-right text-[15px] tabular-nums ${i === reviewIndex ? 'font-semibold text-yellow-300' : 'text-gray-300'}`}>{formatTime(line.time)}</span>
              ) : (
                <span className="shrink-0 text-sm text-gray-400">{target ? 'Next' : ''}</span>
              )}
            </button>
          </li>
        );
      })}
    </ol>
  );
}
