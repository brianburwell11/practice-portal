import { useState } from 'react';
import { useAudioEngine } from '../../hooks/useAudioEngine';
import { useTransportStore } from '../../store/transportStore';
import { TouchSlider } from '../ui/TouchSlider';
import { MetronomeIcon } from '../phone/icons';

const MIN = 0.25;
const MAX = 1.5;

function clampRatio(v: number): number {
  return Math.max(MIN, Math.min(MAX, v));
}

export function TempoControl() {
  const engine = useAudioEngine();
  const tempoRatio = useTransportStore((s) => s.tempoRatio);
  const setTempoRatio = useTransportStore((s) => s.setTempoRatio);
  const [editing, setEditing] = useState(false);
  const [editValue, setEditValue] = useState('');

  const handleChange = (ratio: number) => {
    const clamped = clampRatio(ratio);
    engine.setTempo(clamped);
    setTempoRatio(clamped);
  };

  const commitEdit = () => {
    const parsed = parseInt(editValue, 10);
    if (!isNaN(parsed)) {
      handleChange(parsed / 100);
    }
    setEditing(false);
  };

  return (
    <>
      <span className="flex h-5 md:h-4 tab:h-8 items-center justify-center text-gray-400" aria-hidden="true"><MetronomeIcon className="h-5 w-5 tab:h-6 tab:w-6" /></span>
      <TouchSlider
        min={MIN}
        max={MAX}
        step={0.05}
        value={tempoRatio}
        onChange={handleChange}
        onDoubleClick={() => handleChange(1.0)}
        label="Speed"
        help="Adjust playback speed"
        helpAt="right"
      />
      {editing ? (
        <input
          type="text"
          autoFocus
          value={editValue}
          onChange={(e) => setEditValue(e.target.value)}
          onBlur={commitEdit}
          aria-label="Speed, percent"
          onKeyDown={(e) => {
            if (e.key === 'Enter') commitEdit();
            if (e.key === 'Escape') setEditing(false);
          }}
          className="w-full text-xs text-gray-300 font-mono text-right bg-gray-700 border border-gray-500 rounded px-1 py-0.5 outline-none focus:border-blue-500"
        />
      ) : (
        <button
          onClick={() => {
            setEditValue(String(Math.round(tempoRatio * 100)));
            setEditing(true);
          }}
          className="text-xs tab:text-sm text-gray-300 font-mono text-right hover:text-gray-50 cursor-text"
          aria-label={`Speed ${Math.round(tempoRatio * 100)}%. Type a speed`}
        >
          {Math.round(tempoRatio * 100)}%
        </button>
      )}
    </>
  );
}
