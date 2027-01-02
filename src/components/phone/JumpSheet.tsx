import { useState } from 'react';
import { measureBeatAt, measureBeatToTime } from '../../audio/tempoUtils';
import { useAudioEngine } from '../../hooks/useAudioEngine';
import { useSnippetsStore } from '../../store/snippetsStore';
import { useSongStore } from '../../store/songStore';
import { useTransportStore } from '../../store/transportStore';
import { formatTime } from '../../utils/formatTime';
import { formatTimeInput, parseTimeDigits } from '../../utils/timeInput';
import { SnippetList } from '../transport/PracticeSnippets';
import { Sheet } from './Sheet';

const revealCurrent = (el: HTMLElement | null) => el?.scrollIntoView({ block: 'center' });

export type JumpTab = 'jump' | 'passages';

/**
 * Everywhere in the song to go: a time, a measure, or one of its sections.
 * The music keeps going. For someone signed in, a second tab holds their
 * passages, with the star that saves the loop as one. `tab` and `onTab`
 * let the dock remember which tab was used last.
 */
export function JumpSheet({ onClose, tab = 'jump', onTab }: { onClose: () => void; tab?: JumpTab; onTab?: (tab: JumpTab) => void }) {
  return (
    <Sheet label="Jump to a spot" onClose={onClose}>
      {(close) => <JumpContent tab={tab} onTab={onTab} onDone={() => close()} />}
    </Sheet>
  );
}

/**
 * What the jump sheet holds, for the phone's sheet and the tray over the
 * sheet music on bigger screens: the Jump to and My passages tabs, the
 * time and measure fields, the sections, and the passages. `onDone` is
 * called after a jump or a passage starts playing. Its own top row sticks
 * while the rest scrolls, on a gray-900 background.
 */
export function JumpContent({ tab = 'jump', onTab, onDone }: { tab?: JumpTab; onTab?: (tab: JumpTab) => void; onDone: () => void }) {
  const hasPassages = useSnippetsStore((s) => s.loaded);
  const passageCount = useSnippetsStore((s) => s.snippets.length);
  const [chosen, setChosen] = useState<JumpTab>(tab);
  const showing: JumpTab = hasPassages ? chosen : 'jump';
  const choose = (t: JumpTab) => {
    setChosen(t);
    onTab?.(t);
  };
  const engine = useAudioEngine();
  const tapMap = useSongStore((s) => s.selectedSong?.tapMap) ?? [];
  const duration = useTransportStore((s) => s.duration);
  const now = useTransportStore((s) => formatTime(s.position));
  const measure = useTransportStore((s) => measureBeatAt(tapMap, s.position)?.measure ?? 1);
  const sections = tapMap.filter((e) => e.type === 'section');
  const current = useTransportStore((s) => sections.filter((e) => e.time <= s.position).length - 1);

  const go = (time: number) => {
    engine.seek(time);
    onDone();
  };
  return (
    <>
      <div className="sticky top-0 z-10 shrink-0 bg-gray-900 pb-3">
        {hasPassages ? (
          <div role="tablist" aria-label="Jump to, or your passages" className="mb-3 grid grid-cols-2 gap-1 rounded-xl bg-gray-800 p-1">
            {([['jump', 'Jump to'], ['passages', 'My passages']] as const).map(([t, name]) => (
              <button
                key={t}
                type="button"
                role="tab"
                aria-selected={showing === t}
                onClick={() => choose(t)}
                className={`min-h-11 rounded-lg text-[15px] font-semibold transition-colors ${showing === t ? 'bg-gray-600 text-gray-50' : 'text-gray-400 hover:text-gray-200 active:text-gray-200'}`}
              >
                {name}
                {t === 'passages' && passageCount > 0 && <span className="font-normal text-gray-300 tabular-nums"> ({passageCount})</span>}
              </button>
            ))}
          </div>
        ) : (
          <h2 className="px-1 pb-3 pt-1 text-xl font-bold">Jump to</h2>
        )}
        {showing === 'jump' && (
        <div key="jump" className={`flex gap-2 ${hasPassages ? 'animate-fade-in' : ''}`}>
          <JumpField
            label="Time"
            now={now}
            show={formatTimeInput}
            maxDigits={4}
            toTime={(digits) => {
              const t = parseTimeDigits(digits);
              return t !== null && t <= duration ? t : null;
            }}
            onGo={go}
          />
          {tapMap.length > 0 && (
            <JumpField
              label="Measure"
              now={String(measure)}
              maxDigits={4}
              toTime={(digits) => (Number(digits) > 0 ? measureBeatToTime(tapMap, Number(digits), 1) : null)}
              onGo={go}
            />
          )}
        </div>
        )}
      </div>
      {showing === 'passages' && (
        <div key="passages" className="animate-fade-in">
          <SnippetList phone onPlay={onDone} />
        </div>
      )}
      {showing === 'jump' && sections.length > 0 && (
        <div className={`flex flex-col gap-1 ${hasPassages ? 'animate-fade-in' : ''}`}>
          {sections.map((s, i) => {
            const on = i === current;
            return (
              <button
                key={i}
                ref={on ? revealCurrent : undefined}
                type="button"
                aria-current={on || undefined}
                onClick={() => go(s.time)}
                className={`flex min-h-[52px] w-full shrink-0 items-center gap-3 rounded-xl px-3.5 text-left hover:bg-gray-800 active:bg-gray-700 ${on ? 'bg-gray-800' : ''}`}
              >
                <span className={`min-w-0 flex-1 truncate text-[17px] ${on ? 'font-bold' : 'font-medium'}`}>{s.label || `Section ${i + 1}`}</span>
                <span className="text-sm text-gray-400 tabular-nums">Measure {measureBeatAt(tapMap, s.time)?.measure ?? 1}</span>
                <span className="w-11 text-right text-[15px] text-gray-200 tabular-nums">{formatTime(s.time)}</span>
              </button>
            );
          })}
        </div>
      )}
    </>
  );
}

/** A spot to type. It shows where the song is until then, and Go once there's somewhere to go: number pads have no Enter. */
function JumpField({ label, now, show = (d) => d, maxDigits, toTime, onGo }: {
  label: string;
  now: string;
  show?: (digits: string) => string;
  maxDigits: number;
  /** The typed digits as a time in the song, or null when there's no such spot. */
  toTime: (digits: string) => number | null;
  onGo: (time: number) => void;
}) {
  const [digits, setDigits] = useState('');
  const time = digits ? toTime(digits) : null;
  return (
    <form
      className="flex h-[60px] min-w-0 flex-1 items-center rounded-xl border border-gray-700 bg-gray-800 pr-2 has-[input:focus]:outline-2 has-[input:focus]:outline-gray-200"
      onSubmit={(e) => {
        e.preventDefault();
        if (time !== null) onGo(time);
      }}
    >
      <label className="flex h-full min-w-0 flex-1 cursor-text flex-col justify-center pl-3.5">
        <span className="text-[13px] text-gray-400">{label}</span>
        <input
          type="text"
          inputMode="numeric"
          enterKeyHint="go"
          autoComplete="off"
          value={digits && show(digits)}
          placeholder={now}
          onChange={(e) => setDigits(e.target.value.replace(/\D/g, '').replace(/^0+/, '').slice(0, maxDigits))}
          className="focus-quiet w-full bg-transparent text-lg font-semibold tabular-nums text-gray-100 placeholder:text-gray-300"
        />
      </label>
      {digits && (
        <button type="submit" disabled={time === null} className="h-11 shrink-0 rounded-lg bg-blue-600 px-3.5 text-[15px] font-semibold text-accent-ink active:bg-blue-500 disabled:bg-gray-700 disabled:text-gray-400">Go</button>
      )}
    </form>
  );
}
