import { useAudioEngine } from '../../hooks/useAudioEngine';
import { useMixerStore } from '../../store/mixerStore';
import { useTransportStore } from '../../store/transportStore';
import { CLIP_READOUT, MASTER_CLIP_TITLE } from './clip';
import { useBandStore } from '../../store/bandStore';
import { formatDb, parseDb } from '../../audio/db';
import { MAX_GAIN, VerticalFader } from './VerticalFader';
import { EditableReadout } from './EditableReadout';
import { NameBlock, StripFrame } from './DesktopChannelStrip';
import { textOn } from './textOn';
import { PORTAL_ACCENT } from '../../utils/bandTheme';
import { VolumeIcon, volumeWaves } from '../phone/icons';

/**
 * The Master strip (desktop): name and volume only, in the band's accent
 * color. It drives the same master volume as the transport bar's volume
 * slider, so the two stay in step, and shows the same speaker in the pan
 * knob's place. The empty slots keep its rows lined up with the channel
 * strips.
 */
export function DesktopMasterStrip() {
  const engine = useAudioEngine();
  const masterVolume = useMixerStore((s) => s.masterVolume);
  const setMasterVolume = useMixerStore((s) => s.setMasterVolume);
  const clipAt = useTransportStore((s) => s.masterClipAt);
  const clipping = masterVolume > clipAt;
  const accent = useBandStore((s) => s.currentBand?.colors.accent) || PORTAL_ACCENT;

  const setVolume = (v: number) => {
    const clamped = Math.max(0, Math.min(MAX_GAIN, v));
    setMasterVolume(clamped);
    engine.setMasterVolume(clamped);
  };

  return (
    <StripFrame
      className="w-[76px] tab:w-[96px] bg-gray-800 rounded-md"
      name={<NameBlock label="Master" />}
      nameStyle={{ backgroundColor: accent, color: textOn(accent) }}
      knob={(
        <span className="flex text-gray-400" aria-hidden="true">
          <VolumeIcon className="h-6 w-6 tab:h-8 tab:w-8" waves={volumeWaves(masterVolume)} />
        </span>
      )}
      fader={(
        <VerticalFader
          value={masterVolume}
          onChange={setVolume}
          resetValue={1}
          color={accent}
          label="Master volume"
          clipAt={clipAt}
        />
      )}
      dbReadout={(
        <EditableReadout
          text={formatDb(masterVolume)}
          parse={(t) => parseDb(t, MAX_GAIN)}
          onCommit={setVolume}
          label={`Master volume in dB${clipping ? ', clipping' : ''}`}
          className={clipping ? CLIP_READOUT : ''}
          title={clipping ? MASTER_CLIP_TITLE : undefined}
        />
      )}
    />
  );
}
