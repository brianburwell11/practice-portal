import { useEffect } from 'react';
import { useSessionStore } from '../store/sessionStore';
import { useSongStore } from '../store/songStore';
import { ControlLabels } from './ControlLabels';
import { isTyping, markTourSeen, tourSeen, useOnboardingStore } from './onboardingStore';
import { Tour } from './Tour';
import { HelpIcon } from './HelpIcon';
import { useSetupVisible } from './useSetupProgress';

/**
 * The header's ? button: labels on every control, plus a bar with the
 * keyboard shortcuts, the tour and the Help guides. The ? key does the same.
 */
export function HelpButton() {
  const labelsOpen = useOnboardingStore((s) => s.labelsOpen);
  const toggleLabels = useOnboardingStore((s) => s.toggleLabels);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '?' || e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target)) return;
      e.preventDefault();
      toggleLabels();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [toggleLabels]);

  return (
    <button
      onClick={toggleLabels}
      data-tour="help"
      aria-pressed={labelsOpen}
      aria-label="Help"
      title="Help: what each control does (?)"
      className={`shrink-0 size-9 rounded-full flex items-center justify-center transition-[color,background-color,transform] duration-100 motion-safe:active:scale-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 ${
        labelsOpen ? 'bg-blue-600 hover:bg-blue-500 text-accent-ink' : 'bg-gray-800 hover:bg-gray-700 text-gray-300'
      }`}
    >
      <HelpIcon className="size-5" />
    </button>
  );
}

/**
 * The band page's help layer: the ? panel (labels and shortcuts) and the tour. The
 * tour starts by itself the first time someone opens a song on this device
 * (once per person, whichever band), never over an editor.
 */
export function OnboardingLayer({ editorOpen }: { editorOpen: boolean }) {
  const songReady = useSongStore((s) => !!s.selectedSong && !s.loading);
  const sessionLoaded = useSessionStore((s) => s.loaded);
  const userId = useSessionStore((s) => s.user?.id);
  const startTour = useOnboardingStore((s) => s.startTour);
  const endTour = useOnboardingStore((s) => s.endTour);
  const hideLabels = useOnboardingStore((s) => s.hideLabels);
  // An owner setting up a band opens songs to edit them, not to practice:
  // the checklist offers the tour once setup is done.
  const settingUp = useSetupVisible().visible;

  useEffect(() => {
    if (!sessionLoaded || !songReady || editorOpen || settingUp) return;
    const person = userId ?? 'device';
    if (tourSeen(person)) return;
    // A beat for the player to settle into its layout first.
    const t = window.setTimeout(() => {
      markTourSeen(person);
      startTour();
    }, 900);
    return () => window.clearTimeout(t);
  }, [sessionLoaded, songReady, editorOpen, settingUp, userId, startTour]);

  // An editor takes the page over: put the help away.
  useEffect(() => {
    if (!editorOpen) return;
    endTour();
    hideLabels();
  }, [editorOpen, endTour, hideLabels]);

  return (
    <>
      <ControlLabels />
      <Tour />
    </>
  );
}
