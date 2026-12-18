import { useEffect, useRef } from 'react';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { useTransportStore } from '../../store/transportStore';
import { nextNonBlankIndex } from '../../store/lyricsEditorStore';
import { isSectionMarker, isInstrumentalAnnotation, isEndMarker } from '../../audio/lyricSections';
import { TapPadButton } from '../ui/TapPadButton';
import { formatPrecise, NUDGE, timedCount, useLyricTiming } from './useLyricTiming';

function formatTime(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

/**
 * Timing mode: stamp each line as it starts (Tab, or the big Next line
 * pad on touch), step back to redo one, and fine-tune the selected line
 * with nudges and a replay. The karaoke track above previews the result.
 */
export function LyricsTimingPane() {
  const position = useTransportStore((s) => s.position);
  const coarse = useMediaQuery('(pointer: coarse)');
  const {
    lines, currentSyncIndex, reviewIndex, reviewTime,
    stampNext, stepBack, nudge, replay, pick,
    done, cueLabel, nextLabel, pressed,
  } = useLyricTiming();
  const rowRefs = useRef<(HTMLDivElement | null)[]>([]);

  // Keep the next line to stamp in view.
  useEffect(() => {
    rowRefs.current[currentSyncIndex]?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [currentSyncIndex]);

  const stampableIdx = lines.map((_, i) => nextNonBlankIndex(lines, i) === i);
  const { timed: synced, total } = timedCount(lines);

  const lit = (id: string) => (pressed === id ? 'brightness-150 scale-[0.97]' : '');
  const kbd = (k: string) => <span className="ml-1 font-mono text-xs opacity-60">({k})</span>;
  const btn = 'rounded bg-gray-700 hover:bg-gray-600 disabled:opacity-40 disabled:cursor-not-allowed text-sm text-gray-300 transition-[background-color,filter,transform] duration-75';
  const status = (
    <span className="text-xs text-gray-500 whitespace-nowrap">
      {reviewTime !== null && <>Line {reviewIndex! + 1} at <span className="font-mono text-gray-300">{formatPrecise(reviewTime)}</span>, </>}
      {synced}/{total} synced
    </span>
  );

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      <div className="flex-1 min-h-[7rem] overflow-y-auto max-w-2xl w-full mx-auto rounded-lg border border-gray-700">
        {lines.length === 0 && (
          <p className="p-4 text-sm text-gray-500">No lyrics yet. Switch to Lyrics to add them.</p>
        )}
        {lines.map((line, i) => {
          const isTarget = i === currentSyncIndex;
          const isReview = i === reviewIndex;
          const isSection = !line.instrumental && (isSectionMarker(line.text) || isInstrumentalAnnotation(line.text));
          const isBlank = !line.instrumental && line.text === '';
          const isEnd = isEndMarker(line.text);
          return (
            <div
              key={i}
              ref={(el) => { rowRefs.current[i] = el; }}
              onClick={() => pick(i)}
              className={`flex items-center gap-2 px-3 ${isBlank ? 'h-3' : 'py-2 md:py-1.5'} border-l-2 transition-colors ${
                stampableIdx[i] ? 'cursor-pointer' : ''
              } ${
                isTarget
                  ? 'bg-blue-900/30 border-blue-400'
                  : isReview
                    ? 'bg-gray-800/60 border-yellow-500/70'
                    : 'border-transparent hover:bg-gray-800/30'
              }`}
            >
              {!isBlank && (
                <>
                  <span className="w-6 text-right text-xs font-mono shrink-0 text-gray-600">{i + 1}</span>
                  <span
                    className={`flex-1 min-w-0 truncate text-base md:text-sm ${
                      line.instrumental || isEnd
                        ? 'italic text-gray-500'
                        : isSection
                          ? 'font-mono font-semibold text-purple-300 uppercase tracking-wide'
                          : 'text-gray-200'
                    }`}
                  >
                    {line.instrumental ? '🎶' : isEnd ? 'End of lyrics' : line.text}
                  </span>
                  {stampableIdx[i] && (
                    <span className="w-14 shrink-0 text-right text-xs font-mono">
                      {isTarget && line.time === null ? (
                        <span className="text-white">{formatTime(position)}</span>
                      ) : line.time !== null ? (
                        <span className={isReview ? 'text-yellow-300' : 'text-green-400'}>{formatTime(line.time)}</span>
                      ) : (
                        <span className="text-gray-600">-</span>
                      )}
                    </span>
                  )}
                </>
              )}
            </div>
          );
        })}
      </div>

      <div className="mt-3 max-w-2xl w-full mx-auto px-3 md:px-0 pb-[max(0.75rem,env(safe-area-inset-bottom))] space-y-2">
        {coarse ? (
          <>
            <TapPadButton
              label={cueLabel}
              sublabel={nextLabel}
              color="bg-cyan-500 text-gray-900"
              onFire={stampNext}
              disabled={done}
            />
            <div className="grid grid-cols-4 gap-2">
              <button className={`${btn} py-2.5`} onClick={stepBack} disabled={currentSyncIndex === 0}>
                Back a line
              </button>
              <button className={`${btn} py-2.5`} onClick={() => nudge(-NUDGE)} disabled={reviewTime === null}>
                −0.1s
              </button>
              <button className={`${btn} py-2.5`} onClick={() => nudge(NUDGE)} disabled={reviewTime === null}>
                +0.1s
              </button>
              <button className={`${btn} py-2.5`} onClick={replay} disabled={reviewTime === null}>
                Replay
              </button>
            </div>
            <div className="text-center">{status}</div>
          </>
        ) : (
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                className={`px-4 py-1.5 rounded bg-cyan-500 hover:bg-cyan-400 disabled:opacity-40 disabled:cursor-not-allowed text-sm font-medium text-gray-900 transition-[background-color,filter,transform] duration-75 max-w-[18rem] truncate ${lit('cue')}`}
                onClick={stampNext}
                disabled={done}
                title="Stamp the highlighted line at the playhead"
              >
                {cueLabel}{!done && kbd('Tab')}
              </button>
              <button className={`${btn} px-3 py-1.5 ${lit('back')}`} onClick={stepBack} disabled={currentSyncIndex === 0}>
                Back a line{kbd('⇧Tab')}
              </button>
              <button className={`${btn} px-3 py-1.5 ${lit('nudge-')}`} onClick={() => nudge(-NUDGE)} disabled={reviewTime === null}>
                −0.1s{kbd('⌥←')}
              </button>
              <button className={`${btn} px-3 py-1.5 ${lit('nudge+')}`} onClick={() => nudge(NUDGE)} disabled={reviewTime === null}>
                +0.1s{kbd('⌥→')}
              </button>
              <button className={`${btn} px-3 py-1.5 ${lit('replay')}`} onClick={replay} disabled={reviewTime === null}>
                Replay{kbd('R')}
              </button>
            </div>
            {/* The line the cue button will stamp, beside the sync count.
                Reserves its height so the layout doesn't jump when
                everything is synced. */}
            <div className="mt-1 flex items-baseline gap-3 min-h-[1rem]">
              <span className="flex-1 min-w-0 truncate text-xs italic text-gray-500">{nextLabel}</span>
              {status}
            </div>
          </div>
        )}
      </div>

      {!coarse && (
        <div className="mt-auto flex flex-wrap items-center justify-center gap-x-4 gap-y-1 px-5 py-2 text-[10px] text-gray-600 border-t border-gray-700">
          <span><kbd className="px-1 py-0.5 bg-gray-800 rounded text-gray-400">Space</kbd> play/pause</span>
          <span><kbd className="px-1 py-0.5 bg-gray-800 rounded text-gray-400">Tab</kbd> cue next line</span>
          <span><kbd className="px-1 py-0.5 bg-gray-800 rounded text-gray-400">⇧Tab</kbd> back a line</span>
          <span><kbd className="px-1 py-0.5 bg-gray-800 rounded text-gray-400">⌥←→</kbd> nudge</span>
          <span><kbd className="px-1 py-0.5 bg-gray-800 rounded text-gray-400">R</kbd> replay</span>
          <span><kbd className="px-1 py-0.5 bg-gray-800 rounded text-gray-400">click</kbd> select line</span>
          <span><kbd className="px-1 py-0.5 bg-gray-800 rounded text-gray-400">⌘Z</kbd> undo</span>
          <span><kbd className="px-1 py-0.5 bg-gray-800 rounded text-gray-400">⌘⇧Z</kbd> redo</span>
        </div>
      )}
    </div>
  );
}
