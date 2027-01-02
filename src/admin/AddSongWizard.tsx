import { useEffect, useReducer, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { wizardReducer, createInitialState } from './wizardReducer';
import { MetadataStep } from './steps/MetadataStep';
import { StemsStep } from './steps/StemsStep';
import { ReviewStep } from './steps/ReviewStep';
import { CloseButton, PageBar } from '../components/phone/PageBar';
import { confirmDiscard } from '../store/dialogStore';

const stepLabels = ['Metadata', 'Stems & groups', 'Review'];

export default function AddSongWizard() {
  // A new key starts a fresh wizard, for "Add another song".
  const [run, setRun] = useState(0);
  return <Wizard key={run} onAddAnother={() => setRun((r) => r + 1)} />;
}

function Wizard({ onAddAnother }: { onAddAnother: () => void }) {
  const [state, dispatch] = useReducer(wizardReducer, undefined, createInitialState);
  const [saved, setSaved] = useState(false);
  const { bandSlug = '' } = useParams();
  const navigate = useNavigate();
  // Which way the steps last moved, so the next one slides in from that side.
  const [shownStep, setShownStep] = useState(state.step);
  const [forward, setForward] = useState(true);
  if (shownStep !== state.step) {
    setForward(state.step > shownStep);
    setShownStep(state.step);
  }

  // Everything lives in memory until Save, so leaving loses it.
  const dirty = !saved && (state.title.trim() !== '' || state.stems.length > 0 || !!state.sheetMusicFile);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const leave = async () => {
    if (dirty) {
      const message = state.saving
        ? 'The song is still uploading. If you leave now, it won’t be saved.'
        : 'This song hasn’t been saved yet.';
      if (!(await confirmDiscard(message))) return;
    }
    navigate(`/${bandSlug}`);
  };

  return (
    <div className="touch-fields min-h-screen bg-page text-gray-100">
      {/* A phone has no room for the step row: the step is under the title. */}
      <PageBar center lead={<CloseButton label="Back to the band" onClick={leave} />} title="Add song" subtitle={`Step ${state.step} of 3: ${stepLabels[state.step - 1]}`} />
      {/* Header */}
      <header className="px-4 py-3 border-b border-gray-700 flex items-center justify-between max-md:hidden">
        <h1 className="text-lg font-semibold tracking-tight">Add song</h1>
        <button
          onClick={leave}
          className="text-sm text-gray-400 hover:text-gray-200 tab:min-h-11 tab:px-2"
        >
          Back to app
        </button>
      </header>

      {/* Step indicator */}
      <div className="flex items-center justify-center gap-1 py-4 px-4 max-md:hidden">
        {stepLabels.map((label, i) => {
          const stepNum = (i + 1) as 1 | 2 | 3;
          const isCurrent = state.step === stepNum;
          const isCompleted = state.step > stepNum;

          return (
            <div key={label} className="flex items-center">
              {i > 0 && (
                <div
                  className={`w-8 h-px mx-1 transition-colors duration-300 ${isCompleted ? 'bg-blue-500' : 'bg-gray-700'}`}
                />
              )}
              <div className="flex items-center gap-1.5">
                <div
                  className={`w-6 h-6 rounded-full text-xs flex items-center justify-center font-medium transition-colors duration-300 ${
                    isCurrent
                      ? 'bg-blue-600 text-accent-ink'
                      : isCompleted
                        ? 'bg-blue-500/30 text-blue-400'
                        : 'bg-gray-700 text-gray-500'
                  }`}
                >
                  {stepNum}
                </div>
                <span
                  className={`text-xs hidden sm:inline transition-colors duration-300 ${
                    isCurrent ? 'text-gray-200' : 'text-gray-500'
                  }`}
                >
                  {label}
                </span>
              </div>
            </div>
          );
        })}
      </div>

      {/* Step content */}
      <main className={`max-w-2xl mx-auto px-4 py-6 max-md:pt-3 ${state.step === 2 ? 'tab:max-w-6xl' : ''}`}>
        {/* Keyed by step: each one slides in from the side it lies on. The
            first step just appears, with the page. */}
        <div key={state.step} className={shownStep === 1 && forward ? '' : forward ? 'animate-step-forward' : 'animate-step-back'}>
          {state.step === 1 && <MetadataStep state={state} dispatch={dispatch} />}
          {state.step === 2 && <StemsStep state={state} dispatch={dispatch} />}
          {state.step === 3 && <ReviewStep state={state} dispatch={dispatch} onSaved={() => setSaved(true)} onAddAnother={onAddAnother} />}
        </div>
      </main>
    </div>
  );
}
