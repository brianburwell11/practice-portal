import { useCallback, useEffect, useRef, useState } from 'react';
import type { Menu } from '../../admin/AdminRibbon';
import { isEndMarker, isInstrumentalAnnotation, isSectionMarker } from '../../audio/lyricSections';
import { useSongArrival } from '../../hooks/useSongArrival';
import { useTransportKeys } from '../../hooks/useTransportKeys';
import { SyncStatus } from '../../offline/SyncStatus';
import { SetupHint } from '../../onboarding/SetupHint';
import { nextNonBlankIndex, useLyricsEditorStore, type LyricsEditorMode } from '../../store/lyricsEditorStore';
import { useTransportStore } from '../../store/transportStore';
import { formatTime } from '../../utils/formatTime';
import { SignInError } from '../account/AccountMenu';
import { Dock, SongTime } from '../phone/Dock';
import { BookmarkIcon, CloseIcon, DotsIcon, ExportIcon, ImportIcon, MetronomeIcon, MixerIcon, NotesIcon } from '../phone/icons';
import { JumpSheet } from '../phone/JumpSheet';
import { MenuSheet } from '../phone/MenuSheet';
import { PhoneMixer } from '../phone/PhoneMixer';
import { PhoneSpeed } from '../phone/PhoneSpeed';
import { SongWaveform } from '../transport/SongWaveform';
import { DOCK_BUTTON, LoopButton, PlayPauseButton } from '../transport/TransportButtons';
import { TapPadButton } from '../ui/TapPadButton';
import { LyricsTextPane } from './LyricsTextPane';
import { formatPrecise, NUDGE, timedCount, useLyricTiming } from './useLyricTiming';

const ROUND = 'flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-gray-800 active:bg-gray-700';
const TUNE = 'flex h-11 shrink-0 items-center justify-center rounded-xl bg-gray-700 text-[15px] font-semibold active:bg-gray-600 disabled:text-gray-500';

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

/**
 * The lyrics editor on a phone, laid out like the rest of the phone's pages:
 * one row of controls on top, the lines as a list (or the words in a box),
 * and the player docked below with the timing controls in it.
 */
export function PhoneLyricsEditor({ songTitle, modes, saving, error, importKey, onSave, onClose, onImport, onExport }: Props) {
  const mode = useLyricsEditorStore((s) => s.mode);
  const setMode = useLyricsEditorStore((s) => s.setMode);
  const hasLines = useLyricsEditorStore((s) => nextNonBlankIndex(s.lines, 0) < s.lines.length);
  const [menuOpen, setMenuOpen] = useState(false);
  const [mixerOpen, setMixerOpen] = useState(false);
  const [speedOpen, setSpeedOpen] = useState(false);
  const closeSpeed = useCallback(() => setSpeedOpen(false), []);
  const timing = useLyricTiming(mode === 'timing');

  const menu: Menu = {
    id: 'song',
    kind: 'Lyrics',
    groups: [[
      { kind: 'action', label: 'Import .txt', icon: <ImportIcon />, show: true, enabled: true, onClick: onImport },
      { kind: 'action', label: 'Export .txt', icon: <ExportIcon />, show: true, enabled: true, onClick: onExport },
    ]],
  };
  const player = {
    speedOpen,
    onSpeed: () => setSpeedOpen((v) => !v),
    onMixer: () => { setSpeedOpen(false); setMixerOpen(true); },
  };

  return (
    <main className="editor-slot flex min-h-0 flex-1 flex-col">
      <h1 className="sr-only">Edit lyrics: {songTitle}</h1>
      {/* Everything above the dock, which the speed tray sits on top of. */}
      <div className="relative flex min-h-0 flex-1 flex-col">
        <header className="flex shrink-0 items-center gap-2 px-3 pb-2 pt-[max(0.875rem,env(safe-area-inset-top))]">
          <button type="button" onClick={onClose} aria-label="Close the lyrics editor" className={ROUND}>
            <CloseIcon />
          </button>
          <div role="tablist" aria-label="Editor mode" className="grid h-11 min-w-0 flex-1 grid-cols-2 gap-1 rounded-full bg-gray-800 p-1">
            {modes.map((m) => (
              <button
                key={m.id}
                type="button"
                role="tab"
                aria-selected={mode === m.id}
                onClick={() => setMode(m.id)}
                className={`min-w-0 rounded-full text-[15px] font-semibold ${mode === m.id ? 'text-gray-50' : 'text-gray-400'}`}
                style={mode === m.id ? { backgroundColor: 'var(--band-raised)' } : undefined}
              >
                {m.label}
              </button>
            ))}
          </div>
          <button type="button" onClick={() => setMenuOpen(true)} aria-label="Lyrics options" aria-haspopup="dialog" className={ROUND}>
            <DotsIcon />
          </button>
          <button type="button" onClick={onSave} disabled={saving} className="h-11 shrink-0 rounded-full bg-blue-600 px-4 text-[15px] font-semibold text-accent-ink active:brightness-90 disabled:opacity-40">
            {saving ? 'Saving…' : 'Save'}
          </button>
        </header>
        <div className="flex shrink-0 justify-end px-4 pb-1 empty:hidden"><SyncStatus /></div>
        <SignInError />
        {error && <p role="alert" className="mx-3 mb-2 shrink-0 rounded-xl bg-gray-800 px-3.5 py-3 text-sm text-red-400">{error}</p>}
        <SetupHint editor="lyrics" />
        {mode === 'lyrics' ? <LyricsTextPane key={importKey} phone /> : hasLines ? <TimingList pick={timing.pick} /> : <NoLines onWrite={() => setMode('lyrics')} />}
        <PhoneSpeed open={speedOpen} onClose={closeSpeed} />
      </div>
      <Dock label="Player" trayOpen={speedOpen}>
        <PlayerTop />
        {mode === 'timing' && hasLines && <TimingControls timing={timing} />}
        <Transport {...player} />
      </Dock>
      {menuOpen && <MenuSheet menu={menu} kind="Lyrics" name={songTitle} onClose={() => setMenuOpen(false)} />}
      {mixerOpen && <PhoneMixer onClose={() => setMixerOpen(false)} />}
    </main>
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
                <svg className="h-[18px] w-[18px] shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" role="img" aria-label="Being sung"><path d="M11 5L6 9H3v6h3l5 4V5z" /><path d="M15.5 8.5a5 5 0 0 1 0 7" /></svg>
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

/** The waveform, with how far along the timing and the song are. */
function PlayerTop() {
  useTransportKeys();
  const arrival = useSongArrival();
  const lines = useLyricsEditorStore((s) => s.lines);
  const { timed, total } = timedCount(lines);
  return (
    <>
      {/* Shorter than the player's, so more lyrics show. A phone on its side has no height to spare at all. */}
      <div className="[--waveform-height:52px] [@media(max-height:480px)]:hidden"><SongWaveform {...arrival} /></div>
      <div className="flex h-8 [@media(max-height:480px)]:hidden items-center justify-between gap-3 text-[13px] text-gray-300 tabular-nums">
        <span className="truncate">{total > 0 && `${timed} of ${total} lines timed`}</span>
        <span className="shrink-0"><SongTime /></span>
      </div>
    </>
  );
}

/** The big cue button, and the tools for the line just stamped (or tapped). */
function TimingControls({ timing }: { timing: ReturnType<typeof useLyricTiming> }) {
  const { stampNext, stepBack, nudge, replay, done, cueLabel, nextLabel, currentSyncIndex, reviewIndex, reviewTime } = timing;
  const none = reviewTime === null;
  return (
    <div className="flex flex-col gap-2 pb-2 [@media(max-height:480px)]:flex-row [@media(max-height:480px)]:items-center">
      <TapPadButton
        label={cueLabel}
        sublabel={nextLabel}
        color="bg-blue-500 text-on-accent"
        size="md"
        className="!min-h-16 !rounded-2xl [@media(max-height:480px)]:!min-h-12 [@media(max-height:480px)]:flex-1 [&>span]:opacity-100"
        onFire={stampNext}
        disabled={done}
      />
      <div className="flex items-center gap-2 max-[359px]:gap-1 [@media(max-height:480px)]:w-[21rem]">
        <button type="button" onClick={stepBack} disabled={currentSyncIndex === 0} aria-label="Back a line" className={`${TUNE} px-3.5 max-[359px]:px-2`}>Back</button>
        <button type="button" onClick={() => nudge(-NUDGE)} disabled={none} aria-label="0.1 seconds earlier" className={`${TUNE} w-11`}>
          <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true"><path d="M5 12h14" /></svg>
        </button>
        <div className="min-w-0 flex-1 text-center leading-tight tabular-nums">
          {none ? <span className="text-sm text-gray-400">Tap a line</span> : (
            <>
              <div className="truncate text-xs text-gray-400">Line {reviewIndex! + 1}</div>
              <div className="text-[15px] font-semibold">{formatPrecise(reviewTime)}</div>
            </>
          )}
        </div>
        <button type="button" onClick={() => nudge(NUDGE)} disabled={none} aria-label="0.1 seconds later" className={`${TUNE} w-11`}>
          <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
        </button>
        <button type="button" onClick={replay} disabled={none} aria-label="Replay the line" className={`${TUNE} px-3.5 max-[359px]:px-2`}>Replay</button>
      </div>
    </div>
  );
}

/** The player's own buttons, without the ones that change songs. */
function Transport({ speedOpen, onSpeed, onMixer }: { speedOpen: boolean; onSpeed: () => void; onMixer: () => void }) {
  const tempoRatio = useTransportStore((s) => s.tempoRatio);
  const [jumpOpen, setJumpOpen] = useState(false);
  const speed = speedOpen ? 'bg-blue-500 text-on-accent' : tempoRatio !== 1 ? 'bg-blue-500/20 text-blue-400' : 'active:bg-gray-700';
  return (
    <div className="flex items-center justify-between">
      <button type="button" onClick={() => setJumpOpen(true)} aria-label="Jump to a spot" aria-haspopup="dialog" className={`${DOCK_BUTTON} active:bg-gray-700`}>
        <BookmarkIcon />
      </button>
      <LoopButton size="dock" verb="Tap" />
      <PlayPauseButton size="dock" longPressStops />
      <button type="button" onClick={onSpeed} aria-label={`Speed, ${Math.round(tempoRatio * 100)}%`} aria-pressed={speedOpen} className={`${DOCK_BUTTON} ${speed}`}>
        <MetronomeIcon />
      </button>
      <button type="button" onClick={onMixer} aria-label="Mixer" aria-haspopup="dialog" className={`${DOCK_BUTTON} active:bg-gray-700`}>
        <MixerIcon />
      </button>
      {jumpOpen && <JumpSheet onClose={() => setJumpOpen(false)} />}
    </div>
  );
}
