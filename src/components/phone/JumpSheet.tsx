import { useState } from 'react';
import { measureBeatAt, measureBeatToTime } from '../../audio/tempoUtils';
import { useAudioEngine } from '../../hooks/useAudioEngine';
import { useSongStore } from '../../store/songStore';
import { useTransportStore } from '../../store/transportStore';
import { formatTime } from '../../utils/formatTime';
import { formatTimeInput, parseTimeDigits } from '../../utils/timeInput';
import { Sheet } from './Sheet';

const revealCurrent = (el: HTMLElement | null) => el?.scrollIntoView({ block: 'center' });

/** Everywhere in the song to go: a time, a measure, or one of its sections. The music keeps going. */
export function JumpSheet({ onClose }: { onClose: () => void }) {
  const engine = useAudioEngine();
  const tapMap = useSongStore((s) => s.selectedSong?.tapMap) ?? [];
  const duration = useTransportStore((s) => s.duration);
  const now = useTransportStore((s) => formatTime(s.position));
  const measure = useTransportStore((s) => measureBeatAt(tapMap, s.position)?.measure ?? 1);
  const sections = tapMap.filter((e) => e.type === 'section');
  const current = useTransportStore((s) => sections.filter((e) => e.time <= s.position).length - 1);

  return (
    <Sheet label="Jump to a spot" onClose={onClose}>
      {(close) => {
        const go = (time: number) => {
          engine.seek(time);
          close();
        };
        return (
          <>
            <div className="sticky top-0 z-10 shrink-0 bg-gray-900 pb-3">
              <div className="flex items-center px-1 pb-1.5">
                <h2 className="flex-1 text-xl font-bold">Jump to</h2>
                <button type="button" onClick={() => close()} className="h-11 px-2 text-base font-semibold text-blue-400">Done</button>
              </div>
              <div className="flex gap-2">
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
            </div>
            {sections.length > 0 && (
              <div className="flex flex-col gap-1">
                {sections.map((s, i) => {
                  const on = i === current;
                  return (
                    <button
                      key={i}
                      ref={on ? revealCurrent : undefined}
                      type="button"
                      aria-current={on || undefined}
                      onClick={() => go(s.time)}
                      className={`flex min-h-[52px] w-full shrink-0 items-center gap-3 rounded-xl px-3.5 text-left active:bg-gray-700 ${on ? 'bg-gray-800' : ''}`}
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
      }}
    </Sheet>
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
