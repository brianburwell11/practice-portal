import { useState } from 'react';
import { useAudioEngine } from '../../hooks/useAudioEngine';
import { useMixerStore } from '../../store/mixerStore';
import { useTransportStore } from '../../store/transportStore';
import { CLIP_READOUT, MASTER_CLIP_TITLE } from '../mixer/clip';
import { TouchSlider } from '../ui/TouchSlider';
import { TapTempoButton, TempoControl } from './TempoControl';
import { VolumeIcon, volumeWaves } from '../phone/icons';

interface Props {
  className?: string;
  /** Where the tap tempo popover opens: over the row when it's docked at the bottom. */
  tapAt?: 'below' | 'above';
}

export function MasterSliders({ className = '', tapAt }: Props) {
  const engine = useAudioEngine();
  const { masterVolume, setMasterVolume } = useMixerStore();
  const clipping = masterVolume > useTransportStore((s) => s.masterClipAt);
  const [volEditing, setVolEditing] = useState(false);
  const [volEditValue, setVolEditValue] = useState('');

  const handleMasterVolume = (v: number) => {
    const clamped = Math.max(0, Math.min(1.5, v));
    setMasterVolume(clamped);
    engine.setMasterVolume(clamped);
  };

  const commitVolEdit = () => {
    const parsed = parseInt(volEditValue, 10);
    if (!isNaN(parsed)) {
      handleMasterVolume(parsed / 100);
    }
    setVolEditing(false);
  };

  return (
    <div
      data-tour="speed"
      className={`grid grid-cols-[2rem_1fr_2.5rem_auto] md:grid-cols-[2rem_6rem_2.5rem_auto] tab:grid-cols-[2.5rem_6rem_2.5rem_auto] gap-x-2 gap-y-0.5 tab:gap-y-1.5 items-center ${className}`}
    >
      <span className="flex h-5 md:h-4 tab:h-8 items-center justify-center text-gray-400" aria-hidden="true"><VolumeIcon className="h-5 w-5 tab:h-6 tab:w-6" waves={volumeWaves(masterVolume)} /></span>
      <TouchSlider
        min={0}
        max={1.5}
        step={0.01}
        value={masterVolume}
        onChange={handleMasterVolume}
        onDoubleClick={() => handleMasterVolume(1.0)}
        label="Master volume"
        help="Adjust master volume"
        helpAt="right"
      />
      {volEditing ? (
        <input
          type="text"
          autoFocus
          value={volEditValue}
          onChange={(e) => setVolEditValue(e.target.value)}
          onBlur={commitVolEdit}
          aria-label="Master volume, percent"
          onKeyDown={(e) => {
            if (e.key === 'Enter') commitVolEdit();
            if (e.key === 'Escape') setVolEditing(false);
          }}
          className="w-full text-xs text-gray-300 font-mono text-right bg-gray-700 border border-gray-500 rounded px-1 py-0.5 outline-none focus:border-blue-500"
        />
      ) : (
        <button
          onClick={() => {
            setVolEditValue(String(Math.round(masterVolume * 100)));
            setVolEditing(true);
          }}
          className={`text-xs tab:text-sm text-gray-300 font-mono text-right hover:text-gray-50 cursor-text ${clipping ? `rounded px-1 ${CLIP_READOUT}` : ''}`}
          title={clipping ? MASTER_CLIP_TITLE : undefined}
          aria-label={`Master volume ${Math.round(masterVolume * 100)}%${clipping ? ', clipping' : ''}. Type a volume`}
        >
          {Math.round(masterVolume * 100)}%
        </button>
      )}
      {/* Beside both rows, so the block stays square: more for them, the tap tempo pad. */}
      <TapTempoButton at={tapAt} />
      <TempoControl />
    </div>
  );
}
