import { useMediaQuery } from '../../hooks/useMediaQuery';
import { useSongArrival } from '../../hooks/useSongArrival';
import { useTransportKeys } from '../../hooks/useTransportKeys';
import { Skeleton } from '../ui/Loading';
import { MasterSliders } from './MasterSliders';
import { MeasureBeatJump, SectionJump, TimeJump } from './PositionJump';
import { SongWaveform } from './SongWaveform';
import { LoopButton, PlayPauseButton, StopButton } from './TransportButtons';

/**
 * The player across the top of the page: desktop always, and on phones only
 * over an open editor, with just play, volume and speed under the waveform.
 * A phone with no editor open has `PhoneDock` instead.
 */
export function TransportBar() {
  useTransportKeys();
  const arrival = useSongArrival();
  const { songLoading, arrived } = arrival;
  const touch = useMediaQuery('(pointer: coarse)');

  return (
    <div className="flex flex-col md:flex-row md:items-center md:gap-4 tab:gap-5 px-4 py-3 border-b border-gray-700">
      {/* Desktop: controls cluster (buttons + sliders grouped together, shrink-0).
          The waveform's left edge is the reading point the lyrics, chords and
          score line up on, so this cluster keeps it off the screen's edge. */}
      <div className="hidden md:flex md:flex-col md:gap-1 tab:gap-2 md:shrink-0">
        {/* Transport buttons — centered over sliders */}
        <div className="flex items-center justify-center gap-2 tab:gap-3">
          <StopButton />
          <PlayPauseButton />
          <LoopButton verb="Click" />
        </div>

        {/* Volume + Speed sliders */}
        <MasterSliders />
      </div>

      {/* Waveform + timestamp: full width on phones (row 1), flex-1 on desktop */}
      <div className="md:flex-1 md:min-w-0 flex items-center gap-2 tab:gap-4">
        <div
          className="flex-1 min-w-0"
          data-tour="waveform"
          data-help={touch ? 'Tap to jump. Hold, then drag, to loop a section.' : 'Click to jump. Click and drag to loop a section.'}
        >
          <SongWaveform {...arrival} />
        </div>
        {songLoading ? (
          <div className="hidden md:flex md:flex-col md:items-center md:gap-2 shrink-0">
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-4 w-10" />
          </div>
        ) : (
        <div
          className={`hidden md:flex md:flex-col md:items-center tab:gap-1 font-mono text-sm tab:text-lg text-gray-300 shrink-0 -mt-1 ${arrived ? 'animate-ready-in' : ''}`}
          // Lands as the waveform's sweep reaches it.
          style={arrived ? { animationDelay: '0.25s' } : undefined}
          data-help="Jump to specific section, timestamp, or measure|beat"
          data-help-at="left"
        >
          <TimeJump />
          <MeasureBeatJump className="text-gray-500" />
          <SectionJump className="text-xs tab:text-sm px-1 py-0.5 tab:px-2 tab:min-h-11" />
        </div>
        )}
      </div>

      {/* Phones, under an editor: play, with volume and speed beside it. */}
      <div className="flex items-center gap-1.5 mt-2 md:hidden">
        <PlayPauseButton size="lg" longPressStops />
        <MasterSliders className="flex-1 min-w-0 ml-1" />
      </div>
    </div>
  );
}
