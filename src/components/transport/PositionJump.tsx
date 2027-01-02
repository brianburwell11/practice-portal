import { useState } from 'react';
import { measureBeatAt, measureBeatToTime } from '../../audio/tempoUtils';
import { useAudioEngine } from '../../hooks/useAudioEngine';
import { useSongStore } from '../../store/songStore';
import { useTransportStore } from '../../store/transportStore';
import { formatTime } from '../../utils/formatTime';
import { formatTimeInput, parseTimeDigits } from '../../utils/timeInput';
import { ChevronDownIcon } from '../phone/icons';

/** A number you can click and type over: dashed underline, like a field waiting for input. */
const EDITABLE = 'cursor-text border-b border-dashed border-gray-600 hover:border-gray-300 hover:text-gray-50 focus-visible:border-gray-300';

const INPUT = 'text-sm bg-gray-700 border border-gray-500 rounded px-0.5 outline-none focus:border-blue-500 text-gray-300 font-mono';

/** Where playback is, as "m:ss / m:ss". Click the time to type one and jump there. */
export function TimeJump({ className = '', inputClassName = INPUT }: { className?: string; inputClassName?: string }) {
  const engine = useAudioEngine();
  const position = useTransportStore((s) => s.position);
  const duration = useTransportStore((s) => s.duration);
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState('');

  const commit = () => {
    setEditing(false);
    const t = parseTimeDigits(value);
    if (t !== null && t >= 0 && t <= duration) engine.seek(t);
  };

  return (
    <div className={className}>
      {editing ? (
        <input
          type="text"
          inputMode="numeric"
          autoFocus
          value={formatTimeInput(value)}
          onChange={(e) => setValue(e.target.value.replace(/\D/g, '').slice(0, 4))}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit();
            if (e.key === 'Escape') { e.stopPropagation(); setEditing(false); }
          }}
          aria-label="Jump to time, minutes and seconds"
          className={`w-[5ch] text-center ${inputClassName}`}
        />
      ) : (
        <button
          onClick={() => { setValue(''); setEditing(true); }}
          className={EDITABLE}
          aria-label={`Time ${formatTime(position)}. Type a time to jump there`}
          title="Type a time to jump there"
        >{formatTime(position)}</button>
      )}
      <span> / {formatTime(duration)}</span>
    </div>
  );
}

/**
 * The measure|beat playback is at, by the song's tapMap. Click either number
 * to type one and jump there. Nothing without a tapMap.
 */
export function MeasureBeatJump({ className = '', inputClassName = INPUT, labeled = false }: {
  className?: string;
  inputClassName?: string;
  /** "Measure 12, beat 3" in words, where there's room, instead of "12 | 3". */
  labeled?: boolean;
}) {
  const engine = useAudioEngine();
  const position = useTransportStore((s) => s.position);
  const tapMap = useSongStore((s) => s.selectedSong?.tapMap);
  const [editing, setEditing] = useState<'measure' | 'beat' | null>(null);
  const [value, setValue] = useState('');

  if (!tapMap || tapMap.length === 0) return null;
  const mb = measureBeatAt(tapMap, position);
  const measure = mb?.measure ?? 0;
  const beat = mb?.beat ?? 0;

  const commit = () => {
    const field = editing;
    setEditing(null);
    const num = parseInt(value, 10);
    if (isNaN(num) || num <= 0) return;
    const t = field === 'measure'
      ? measureBeatToTime(tapMap, num, 1)
      : measureBeatToTime(tapMap, measure || 1, num);
    if (t !== null) engine.seek(t);
  };
  const start = (field: 'measure' | 'beat') => {
    setValue(String(field === 'measure' ? measure : beat));
    setEditing(field);
  };
  const input = (field: 'measure' | 'beat') => (
    <input
      type="text"
      inputMode="numeric"
      autoFocus
      onFocus={(e) => e.target.select()}
      value={value}
      onChange={(e) => setValue(e.target.value.replace(/\D/g, ''))}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit();
        if (e.key === 'Escape') { e.stopPropagation(); setEditing(null); }
      }}
      aria-label={field === 'measure' ? 'Jump to measure' : 'Jump to beat'}
      className={`${field === 'measure' ? 'w-[3ch] text-right' : 'w-[2ch]'} ${inputClassName}`}
    />
  );

  return (
    <div className={`flex items-center ${className}`}>
      {labeled && <span className="mr-1 font-sans">Measure</span>}
      {editing === 'measure' ? input('measure') : (
        <button onClick={() => start('measure')} aria-label={`Measure ${measure}. Type a measure to jump there`} title="Type a measure to jump there" className={`inline-block ${labeled ? '' : 'min-w-[2.5ch] text-right'} ${EDITABLE}`}>{measure}</button>
      )}
      {labeled
        ? <span className="mr-1 font-sans">, beat</span>
        : <span className="text-gray-600 mx-0.5">|</span>}
      {editing === 'beat' ? input('beat') : (
        <button onClick={() => start('beat')} aria-label={`Beat ${beat}. Type a beat to jump there`} title="Type a beat to jump there" className={`inline-block min-w-[1.5ch] text-left ${EDITABLE}`}>{beat}</button>
      )}
    </div>
  );
}

/** Jump to a section of the song by name. Nothing when it has none. */
export function SectionJump({ className }: { className: string }) {
  const engine = useAudioEngine();
  const tapMap = useSongStore((s) => s.selectedSong?.tapMap);
  const sections = tapMap?.filter((e) => e.type === 'section');
  if (!sections || sections.length === 0) return null;
  return (
    // The drawn chevron, not the browser's: it matches My passages beside it.
    <div className="relative">
      <select
        className={`w-full appearance-none bg-gray-700 border border-gray-600 rounded text-gray-300 hover:text-gray-100 cursor-pointer outline-none focus:border-blue-500 font-sans pr-6 tab:pr-8 ${className}`}
        value=""
        aria-label="Jump to section"
        onChange={(e) => {
          const time = parseFloat(e.target.value);
          // Jump with the music still going: musicians jump to the chorus mid-take.
          if (!isNaN(time)) engine.seek(time);
          e.target.value = '';
        }}
      >
        <option value="" disabled>Jump to section</option>
        {sections.map((s, i) => (
          <option key={i} value={s.time}>{s.label || `Section ${i + 1}`}</option>
        ))}
      </select>
      <ChevronDownIcon className="pointer-events-none absolute right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-gray-300 tab:right-3 tab:h-4 tab:w-4" />
    </div>
  );
}
