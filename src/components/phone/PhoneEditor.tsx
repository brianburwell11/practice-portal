import { useCallback, useState, type CSSProperties, type ReactNode } from 'react';
import type { Menu } from '../../admin/AdminRibbon';
import { useKeyboardArea } from '../../hooks/useKeyboardArea';
import { useSongArrival } from '../../hooks/useSongArrival';
import { useTransportKeys } from '../../hooks/useTransportKeys';
import { SyncStatus } from '../../offline/SyncStatus';
import { SetupHint } from '../../onboarding/SetupHint';
import type { SetupEditor } from '../../onboarding/setupStore';
import { useTransportStore } from '../../store/transportStore';
import { SignInError } from '../account/AccountMenu';
import { SongWaveform } from '../transport/SongWaveform';
import { DOCK_BUTTON, LoopButton, PlayPauseButton } from '../transport/TransportButtons';
import { TapPadButton } from '../ui/TapPadButton';
import { Dock, SongTime } from './Dock';
import { BookmarkIcon, CloseIcon, DotsIcon, MetronomeIcon, MinusIcon, MixerIcon, PlusIcon } from './icons';
import { JumpSheet } from './JumpSheet';
import { MenuSheet } from './MenuSheet';
import { PhoneMixer } from './PhoneMixer';
import { PhoneSpeed } from './PhoneSpeed';

const ROUND = 'flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-gray-800 active:bg-gray-700';
/** A button in the dock, above the player's own. */
export const TOOL = 'flex h-11 shrink-0 items-center justify-center rounded-xl bg-gray-700 text-[15px] font-semibold active:bg-gray-600 disabled:text-gray-500';

interface Props<Mode extends string> {
  /** What it edits: "lyrics" or "chords". */
  editor: SetupEditor & ('lyrics' | 'chords');
  songTitle: string;
  modes: { id: Mode; label: string }[];
  mode: Mode;
  onMode: (mode: Mode) => void;
  menu: Menu;
  saving: boolean;
  error: string | null;
  onSave: () => void;
  onClose: () => void;
  /** Beside the song's time: how far along it is, or where the cursor is. */
  status: ReactNode;
  /** In the dock, above the player's buttons. */
  controls?: ReactNode;
  /** While the keyboard is up, fits in what's left, with only `status` and `controls` in the dock. */
  fitKeyboard?: boolean;
  /** What's being edited. Fills the room above the dock and scrolls itself. */
  children: ReactNode;
}

/**
 * An editor on a phone, laid out like the rest of the phone's pages: one row
 * of controls on top, what's being edited, and the player docked below with
 * the editor's own controls in it.
 */
export function PhoneEditor<Mode extends string>({
  editor, songTitle, modes, mode, onMode, menu, saving, error, onSave, onClose, status, controls, fitKeyboard = false, children,
}: Props<Mode>) {
  useTransportKeys();
  const arrival = useSongArrival();
  const [menuOpen, setMenuOpen] = useState(false);
  const [mixerOpen, setMixerOpen] = useState(false);
  const [speedOpen, setSpeedOpen] = useState(false);
  const closeSpeed = useCallback(() => setSpeedOpen(false), []);
  const area = useKeyboardArea(fitKeyboard);
  const fit: CSSProperties | undefined = area ? { position: 'fixed', insetInline: 0, top: area.top, height: area.height } : undefined;
  const name = editor[0].toUpperCase() + editor.slice(1);

  return (
    <main className="editor-slot flex min-h-0 flex-1 flex-col" style={fit}>
      <h1 className="sr-only">Edit {editor}: {songTitle}</h1>
      {/* Everything above the dock, which the speed tray sits on top of. */}
      <div className="relative flex min-h-0 flex-1 flex-col">
        <header className="flex shrink-0 items-center gap-2 px-3 pb-2 pt-[max(0.875rem,env(safe-area-inset-top))]">
          <button type="button" onClick={onClose} aria-label={`Close the ${editor} editor`} className={ROUND}>
            <CloseIcon />
          </button>
          <div role="tablist" aria-label="Editor mode" className="grid h-11 min-w-0 flex-1 grid-cols-2 gap-1 rounded-full bg-gray-800 p-1">
            {modes.map((m) => (
              <button
                key={m.id}
                type="button"
                role="tab"
                aria-selected={mode === m.id}
                onClick={() => onMode(m.id)}
                className={`min-w-0 rounded-full text-[15px] font-semibold ${mode === m.id ? 'text-gray-50' : 'text-gray-400'}`}
                style={mode === m.id ? { backgroundColor: 'var(--band-raised)' } : undefined}
              >
                {m.label}
              </button>
            ))}
          </div>
          <button type="button" onClick={() => setMenuOpen(true)} aria-label={`${name} options`} aria-haspopup="dialog" className={ROUND}>
            <DotsIcon />
          </button>
          <button type="button" onClick={onSave} disabled={saving} className="h-11 shrink-0 rounded-full bg-blue-600 px-4 text-[15px] font-semibold text-accent-ink active:brightness-90 disabled:opacity-40">
            {saving ? 'Saving…' : 'Save'}
          </button>
        </header>
        <div className="flex shrink-0 justify-end px-4 pb-1 empty:hidden"><SyncStatus /></div>
        <SignInError />
        {error && <p role="alert" className="mx-3 mb-2 shrink-0 rounded-xl bg-gray-800 px-3.5 py-3 text-sm text-red-400">{error}</p>}
        <SetupHint editor={editor} />
        {children}
        <PhoneSpeed open={speedOpen} onClose={closeSpeed} />
      </div>
      <Dock label="Player" trayOpen={speedOpen}>
        {/* Shorter than the player's, so more of the song's words or chords
            show. A phone on its side has no height to spare at all. */}
        <div className={`[--waveform-height:52px] [@media(max-height:480px)]:hidden ${area ? 'hidden' : ''}`}><SongWaveform {...arrival} /></div>
        <div className={`flex h-8 items-center justify-between gap-3 text-[13px] text-gray-300 tabular-nums ${area ? '' : '[@media(max-height:480px)]:hidden'}`}>
          <span className="min-w-0 truncate">{status}</span>
          <span className="shrink-0"><SongTime /></span>
        </div>
        {controls}
        {!area && <Transport speedOpen={speedOpen} onSpeed={() => setSpeedOpen((v) => !v)} onMixer={() => { setSpeedOpen(false); setMixerOpen(true); }} />}
      </Dock>
      {menuOpen && <MenuSheet menu={menu} kind={name} name={songTitle} onClose={() => setMenuOpen(false)} />}
      {mixerOpen && <PhoneMixer onClose={() => setMixerOpen(false)} />}
    </main>
  );
}

/** The player's own buttons, without the ones that change songs. */
function Transport({ speedOpen, onSpeed, onMixer }: { speedOpen: boolean; onSpeed: () => void; onMixer: () => void }) {
  const tempoRatio = useTransportStore((s) => s.tempoRatio);
  const [jumpOpen, setJumpOpen] = useState(false);
  const speed = speedOpen ? 'bg-blue-500 text-on-accent' : tempoRatio !== 1 ? 'bg-blue-500/20 text-blue-400' : 'active:bg-gray-700';
  return (
    <div className="flex items-center justify-between">
      <button type="button" onClick={() => setJumpOpen(true)} aria-label="Jump to a spot" aria-haspopup="dialog" className={`${DOCK_BUTTON} active:bg-gray-700`}>
        <BookmarkIcon />
      </button>
      <LoopButton size="dock" verb="Tap" />
      <PlayPauseButton size="dock" longPressStops />
      <button type="button" onClick={onSpeed} aria-label={`Speed, ${Math.round(tempoRatio * 100)}%`} aria-pressed={speedOpen} className={`${DOCK_BUTTON} ${speed}`}>
        <MetronomeIcon />
      </button>
      <button type="button" onClick={onMixer} aria-label="Mixer" aria-haspopup="dialog" className={`${DOCK_BUTTON} active:bg-gray-700`}>
        <MixerIcon />
      </button>
      {jumpOpen && <JumpSheet onClose={() => setJumpOpen(false)} />}
    </div>
  );
}

interface CueControlsProps {
  /** The big button that places the next one at the playhead. */
  label: string;
  sublabel?: string;
  onCue: () => void;
  cueDisabled: boolean;
  onBack: () => void;
  backLabel: string;
  backDisabled: boolean;
  /** The line or chord the rest acts on, and its time. */
  picked: { name: string; time: string } | null;
  /** Says how to pick one. */
  pickHint: string;
  /** Seconds one press moves it. */
  step: number;
  onNudge: (delta: number) => void;
  onReplay: () => void;
  replayLabel: string;
}

/** Placing things as the song plays: the big cue button, and the tools for the one just placed (or tapped). */
export function CueControls({
  label, sublabel, onCue, cueDisabled, onBack, backLabel, backDisabled, picked, pickHint, step, onNudge, onReplay, replayLabel,
}: CueControlsProps) {
  return (
    <div className="flex flex-col gap-2 pb-2 [@media(max-height:480px)]:flex-row [@media(max-height:480px)]:items-center">
      <TapPadButton
        label={label}
        sublabel={sublabel}
        color="bg-blue-500 text-on-accent"
        size="md"
        className="!min-h-16 !rounded-2xl [@media(max-height:480px)]:!min-h-12 [@media(max-height:480px)]:flex-1 [&>span]:opacity-100"
        onFire={onCue}
        disabled={cueDisabled}
      />
      <div className="flex items-center gap-2 max-[359px]:gap-1 [@media(max-height:480px)]:w-[21rem]">
        <button type="button" onClick={onBack} disabled={backDisabled} aria-label={backLabel} className={`${TOOL} px-3.5 max-[359px]:px-2`}>Back</button>
        <button type="button" onClick={() => onNudge(-step)} disabled={!picked} aria-label={`${step} seconds earlier`} className={`${TOOL} w-11`}><MinusIcon /></button>
        <div className="min-w-0 flex-1 text-center leading-tight tabular-nums">
          {picked ? (
            <>
              <div className="truncate text-xs text-gray-400">{picked.name}</div>
              <div className="text-[15px] font-semibold">{picked.time}</div>
            </>
          ) : <span className="text-sm text-gray-400">{pickHint}</span>}
        </div>
        <button type="button" onClick={() => onNudge(step)} disabled={!picked} aria-label={`${step} seconds later`} className={`${TOOL} w-11`}><PlusIcon /></button>
        <button type="button" onClick={onReplay} disabled={!picked} aria-label={replayLabel} className={`${TOOL} px-3.5 max-[359px]:px-2`}>Replay</button>
      </div>
    </div>
  );
}
