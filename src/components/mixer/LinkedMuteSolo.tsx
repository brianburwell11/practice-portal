import { useLongPress } from '../../hooks/useLongPress';
import type { useMixerActions } from './useMixerActions';

/** M and S for every muted or soloed track at once: a press turns them on or off, a long press clears them. */
export function LinkedMuteSolo({ actions, buttonClassName }: { actions: ReturnType<typeof useMixerActions>; buttonClassName: string }) {
  const { anyMuted, anySoloed, globalMuteActive, globalSoloActive } = actions;
  const soloHandlers = useLongPress(actions.handleToggleSolo, actions.handleClearSolo);
  const muteHandlers = useLongPress(actions.handleToggleMute, actions.handleClearMute);
  return (
    <>
      <button
        {...(anyMuted ? muteHandlers : {})}
        disabled={!anyMuted}
        aria-label="Mute group on or off (long-press to clear)"
        data-help="All mutes on/off {M}"
        data-help-at="above"
        aria-pressed={anyMuted ? globalMuteActive : undefined}
        className={`${buttonClassName} flex items-center justify-center gap-0.5 font-medium transition-colors border-2 ${
          !anyMuted
            ? 'bg-transparent text-gray-600 border-gray-700 cursor-default'
            : globalMuteActive
              ? 'bg-red-600 text-white border-red-600'
              : 'bg-gray-700 text-gray-400 border-red-600'
        }`}
      >
        <span className="leading-none">M</span>
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="w-2.5 h-2.5">
          <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
          <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.72-1.71" />
        </svg>
      </button>
      <button
        {...(anySoloed ? soloHandlers : {})}
        disabled={!anySoloed}
        aria-label="Solo group on or off (long-press to clear)"
        data-help="All solos on/off {S}"
        data-help-at="above"
        aria-pressed={anySoloed ? globalSoloActive : undefined}
        className={`${buttonClassName} flex items-center justify-center gap-0.5 font-medium transition-colors border-2 ${
          !anySoloed
            ? 'bg-transparent text-gray-600 border-gray-700 cursor-default'
            : globalSoloActive
              ? 'bg-yellow-500 text-black border-yellow-500'
              : 'bg-gray-700 text-gray-400 border-yellow-500'
        }`}
      >
        <span className="leading-none">S</span>
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="w-2.5 h-2.5">
          <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
          <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.72-1.71" />
        </svg>
      </button>
    </>
  );
}
