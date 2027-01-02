import { useRef, useState, type ReactNode } from 'react';
import { CheckIcon, ChevronRightIcon, CloseIcon, DotsIcon } from '../../phone/icons';
import { Dock } from '../../phone/Dock';
import { PhoneMixer } from '../../phone/PhoneMixer';
import { PhoneTransport, ROUND } from '../../phone/PhoneEditor';
import { Sheet, SHEET_ROW, SheetDivider } from '../../phone/Sheet';
import { WaveformTimeline } from '../../transport/WaveformTimeline';
import type { PartInfo } from '../EngravedStripRenderer';
import { usePartsDraft } from '../usePartsDraft';
import { TransposeControl } from '../TransposeControl';
import type { PageLayoutMode } from './PageScoreView';

/** The full screen sheet music's top row on a phone (and the chords', on a
 *  tablet held upright): close, the song, and its options. */
export function PhoneScoreHeader({ title, onClose, onOptions, what = 'sheet music' }: {
  title: string;
  onClose: () => void;
  onOptions: () => void;
  /** What's full screen, for the buttons' names. */
  what?: string;
}) {
  return (
    <header className="flex shrink-0 items-center gap-2 px-3 pb-2 pt-[max(0.875rem,env(safe-area-inset-top))] [@media(max-height:480px)]:pb-1 [@media(max-height:480px)]:pt-[max(0.25rem,env(safe-area-inset-top))]">
      <button type="button" onClick={onClose} aria-label={`Close the ${what}`} className={`${ROUND} tab:h-12 tab:w-12`}>
        <CloseIcon />
      </button>
      <h2 className="min-w-0 flex-1 truncate text-center text-[17px] font-semibold tab:text-xl tab:font-bold">{title}</h2>
      <button type="button" onClick={onOptions} aria-label={`${what[0].toUpperCase()}${what.slice(1)} options`} aria-haspopup="dialog" className={`${ROUND} tab:h-12 tab:w-12`}>
        <DotsIcon />
      </button>
    </header>
  );
}

/**
 * The player under the full screen sheet music or chords: a short waveform,
 * then the player's buttons. On a phone the mixer opens in its sheet. On a
 * tablet held upright it's a tray (`trayMixer`), which the page puts over
 * what's above the player, as it does the speed tray.
 */
export function PhoneScorePlayer({ speedOpen, onSpeed, trayMixer }: {
  speedOpen: boolean;
  onSpeed: () => void;
  trayMixer?: { open: boolean; onToggle: () => void };
}) {
  const [mixerOpen, setMixerOpen] = useState(false);
  return (
    <Dock label="Player" trayOpen={speedOpen || !!trayMixer?.open}>
      {/* As short as it can be and still be tapped (a tablet has room for more).
          A phone on its side has no room for it. */}
      <div className="mb-1 [--waveform-compact-height:32px] tab:[--waveform-compact-height:52px] [@media(max-height:480px)]:hidden">
        <WaveformTimeline compact />
      </div>
      <PhoneTransport
        speedOpen={speedOpen}
        onSpeed={onSpeed}
        mixerOpen={trayMixer?.open}
        onMixer={trayMixer ? trayMixer.onToggle : () => { if (speedOpen) onSpeed(); setMixerOpen(true); }}
      />
      {mixerOpen && <PhoneMixer onClose={() => setMixerOpen(false)} />}
    </Dock>
  );
}

const LAYOUTS: { value: PageLayoutMode; label: string }[] = [
  { value: 'auto', label: 'Auto' },
  { value: 'page', label: 'Pages' },
  { value: 'fit-width', label: 'Fit width' },
];

const STEP = 'h-11 min-w-11 rounded-xl bg-gray-800 text-[17px] font-semibold tabular-nums active:bg-gray-700';

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="px-3 py-2">
      <div className="pb-1.5 text-sm text-gray-400">{label}</div>
      {children}
    </div>
  );
}

interface OptionsProps {
  layout: PageLayoutMode;
  onLayout: (layout: PageLayoutMode) => void;
  zoom: number;
  onZoom: (zoom: number) => void;
  transpose: number;
  onTranspose: (semitones: number) => void;
  invert: boolean;
  onInvert: (invert: boolean) => void;
  parts: PartInfo[];
  hiddenPartIds: ReadonlySet<string>;
  /** Closed, or `'parts'`: on to picking the parts. */
  onClose: (next?: 'parts') => void;
}

/** How the sheet music looks, on a phone: what the toolbar holds on bigger screens. */
export function PhoneScoreOptions({
  layout, onLayout, zoom, onZoom, transpose, onTranspose, invert, onInvert, parts, hiddenPartIds, onClose,
}: OptionsProps) {
  const next = useRef<'parts' | undefined>(undefined);
  const showing = parts.length - hiddenPartIds.size;

  return (
    <Sheet label="Sheet music options" onClose={() => onClose(next.current)}>
      {(close) => (
        <>
          <h2 className="px-3 pt-1 text-xl font-bold">Sheet music</h2>
          <Field label="Layout">
            <div role="group" aria-label="Layout" className="grid h-11 grid-cols-3 gap-1 rounded-full bg-gray-800 p-1">
              {LAYOUTS.map((l) => (
                <button
                  key={l.value}
                  type="button"
                  aria-pressed={layout === l.value}
                  onClick={() => onLayout(l.value)}
                  className={`rounded-full text-[15px] font-semibold ${layout === l.value ? 'bg-blue-600 text-accent-ink' : 'text-gray-300 active:bg-gray-700'}`}
                >
                  {l.label}
                </button>
              ))}
            </div>
          </Field>
          <Field label="Zoom">
            <div className="flex items-center gap-1">
              <button type="button" onClick={() => onZoom(zoom / 1.15)} aria-label="Zoom out" className={STEP}>−</button>
              <button type="button" onClick={() => onZoom(1)} aria-label={`Zoom ${Math.round(zoom * 100)}%, fit to the screen`} className={`${STEP} flex-1`}>{Math.round(zoom * 100)}%</button>
              <button type="button" onClick={() => onZoom(zoom * 1.15)} aria-label="Zoom in" className={STEP}>+</button>
            </div>
          </Field>
          <Field label="Transpose (the audio stays in its key)">
            <TransposeControl value={transpose} onChange={onTranspose} buttonClass={STEP} stretch />
          </Field>
          <SheetDivider />
          <button type="button" aria-pressed={invert} onClick={() => onInvert(!invert)} className={SHEET_ROW}>
            <span className="flex-1">Dark pages</span>
            {invert && <CheckIcon />}
          </button>
          {parts.length > 1 && (
            <button type="button" onClick={() => { next.current = 'parts'; close(false); }} aria-haspopup="dialog" className={SHEET_ROW}>
              <span className="flex-1">Parts</span>
              <span className="text-[15px] text-gray-400">{showing === parts.length ? 'All' : `${showing} of ${parts.length}`}</span>
              <ChevronRightIcon />
            </button>
          )}
        </>
      )}
    </Sheet>
  );
}

/** Which parts to show, then Show: the score redraws once, not on every tap. */
export function PhonePartsSheet({ parts, hiddenPartIds, onApply, onClose }: { parts: PartInfo[]; hiddenPartIds: ReadonlySet<string>; onApply: (hidden: Set<string>) => void; onClose: () => void }) {
  const { draft, differs, toggle } = usePartsDraft(parts, hiddenPartIds);
  return (
    <Sheet label="Parts" onClose={onClose}>
      {(close) => (
        <>
          <h2 className="px-3 pt-1 text-xl font-bold">Parts</h2>
          <p className="px-3 pb-2.5 pt-1 text-sm text-gray-400">Pick the parts to show. At least one stays.</p>
          {parts.map((p) => {
            const on = !draft.has(p.id);
            const last = on && parts.length - draft.size <= 1;
            return (
              <button key={p.id} type="button" aria-pressed={on} aria-disabled={last} onClick={() => toggle(p.id)} className={`${SHEET_ROW} ${last ? 'text-gray-400' : ''}`}>
                <span className="min-w-0 flex-1 truncate">{p.name}</span>
                {on && <CheckIcon />}
              </button>
            );
          })}
          <button
            type="button"
            disabled={!differs}
            onClick={() => { onApply(new Set(draft)); close(); }}
            className="mx-3 mt-3 h-12 shrink-0 rounded-xl bg-blue-600 text-[17px] font-semibold text-accent-ink disabled:opacity-40"
          >
            Show these parts
          </button>
        </>
      )}
    </Sheet>
  );
}
