import { useMediaQuery } from '../../hooks/useMediaQuery';
import { useSongArrival } from '../../hooks/useSongArrival';
import { useTransportKeys } from '../../hooks/useTransportKeys';
import { Skeleton } from '../ui/Loading';
import { MasterSliders } from './MasterSliders';
import { MeasureBeatJump, SectionJump, TimeJump } from './PositionJump';
import { PassagesControls } from './PracticeSnippets';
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
  const { songLoading, switching, arrived } = arrival;
  // While the next song loads, the controls rest dimmed; they're for the song that's leaving.
  const resting = `transition-opacity duration-200 ${switching ? 'opacity-50' : ''}`;
  const touch = useMediaQuery('(pointer: coarse)');

  return (
    <div inert={switching} className="flex flex-col md:flex-row md:items-center md:gap-4 tab:gap-5 px-4 py-3 border-b border-gray-700">
      {/* Desktop: controls cluster (buttons + sliders grouped together, shrink-0).
          The waveform's left edge is the reading point the lyrics, chords and
          score line up on, so this cluster keeps it off the screen's edge. */}
      <div className={`hidden md:flex md:flex-col md:gap-1 tab:gap-2 md:shrink-0 ${resting}`}>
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
          <div className="hidden md:flex md:w-48 md:flex-col md:items-stretch md:gap-2 shrink-0 tab:w-56">
            <Skeleton className="mx-auto h-5 w-24" />
            <Skeleton className="h-7 w-full tab:h-11" />
            <Skeleton className="h-7 w-full tab:h-11" />
          </div>
        ) : (
        // Where you are, then where to go: the readout leads, the two menus share one width under it.
        <div
          className={`hidden md:flex md:w-48 md:flex-col md:gap-2.5 shrink-0 tab:w-56 tab:gap-3 ${resting} ${arrived ? 'animate-ready-in' : ''}`}
          // Lands as the waveform's sweep reaches it.
          style={arrived ? { animationDelay: '0.25s' } : undefined}
        >
          <div
            className="flex flex-col items-center gap-1 font-mono tabular-nums"
            data-help="Click the time, measure or beat and type to jump there"
            data-help-at="left"
          >
            <TimeJump className="text-base font-semibold text-gray-100 tab:text-xl [&>span]:text-sm [&>span]:font-normal [&>span]:text-gray-500 tab:[&>span]:text-base" />
            <MeasureBeatJump labeled className="text-xs text-gray-400 tab:text-base [&_button]:text-gray-200" />
          </div>
          <div className="flex flex-col gap-1.5 tab:gap-2">
            <SectionJump className="h-7 w-full px-2 text-xs tab:h-11 tab:px-3 tab:text-sm" />
            {/* The box's border is outside: 2px less inside keeps both rows the same height. */}
            <PassagesControls className="h-[26px] px-2 text-xs tab:h-[42px] tab:px-3 tab:text-sm" />
          </div>
        </div>
        )}
      </div>

      {/* Phones, under an editor: play, with volume and speed beside it. */}
      <div className={`flex items-center gap-1.5 mt-2 md:hidden ${resting}`}>
        <PlayPauseButton size="lg" longPressStops />
        <MasterSliders className="flex-1 min-w-0 ml-1" />
      </div>
    </div>
  );
}
