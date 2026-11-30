import { useEffect } from 'react';
import { useSetupStore, type SetupEditor } from './setupStore';

const HINTS: Record<SetupEditor, string> = {
  tapmap:
    'Play the song and tap along: + Section where a new part starts, + Measure on each downbeat, + Beat on the beats between. Save when you reach the end.',
  chords: 'Grid places chords bar by bar; Stamp drops them in as the song plays. Save when you’re done.',
  lyrics: 'Paste the words under Lyrics, then switch to Timing and tap each line as it’s sung. Save when you’re done.',
};

/**
 * One line of how-to at the top of an editor, only when the setup checklist
 * opened it. Closing it, or the editor, puts it away.
 */
export function SetupHint({ editor }: { editor: SetupEditor }) {
  const fromSetup = useSetupStore((s) => s.fromSetup);
  const clearHint = useSetupStore((s) => s.clearHint);

  // The hint belongs to this visit to the editor.
  useEffect(() => () => clearHint(), [clearHint]);

  if (fromSetup !== editor) return null;

  return (
    <div className="mx-3 mb-1 md:mx-auto md:w-full md:max-w-2xl flex items-start gap-3 rounded-lg border border-gray-700 bg-gray-800 px-3 py-2 text-sm text-gray-300 motion-safe:animate-ready-in">
      <p className="flex-1 min-w-0">{HINTS[editor]}</p>
      <button
        type="button"
        onClick={clearHint}
        aria-label="Hide this tip"
        className="shrink-0 -mr-1 rounded p-0.5 text-gray-400 hover:text-gray-200 transition-colors"
      >
        <svg className="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M18 6 6 18M6 6l12 12" />
        </svg>
      </button>
    </div>
  );
}
