import { useAudioEngine } from '../../hooks/useAudioEngine';
import { useIsTabletPortrait } from '../../hooks/useMediaQuery';
import { useTransportStore } from '../../store/transportStore';
import { DockTray } from './DockTray';
import { PhoneSlider } from './PhoneSlider';
import { TapTempoPad } from '../transport/TapTempo';

const MIN = 0.25;
const MAX = 1.5;
const STEP = 'flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gray-700 active:bg-gray-600 disabled:text-gray-500';

/** How fast the song plays: the slider moves by 5%, the buttons by 1%, or tap the tempo you want. */
export function PhoneSpeed({ open, onClose }: { open: boolean; onClose: () => void }) {
  const engine = useAudioEngine();
  const ratio = useTransportStore((s) => s.tempoRatio);
  const setTempoRatio = useTransportStore((s) => s.setTempoRatio);
  const change = (v: number) => {
    const next = Math.min(MAX, Math.max(MIN, Math.round(v * 100) / 100));
    if (next === ratio) return;
    engine.setTempo(next);
    setTempoRatio(next);
  };
  const words = `${Math.round(ratio * 100)}%`;
  const tabletPortrait = useIsTabletPortrait();

  return (
    <DockTray open={open} onClose={onClose} label="Speed">
      <div className="px-4 pb-3">
        <div className="flex h-9 items-center gap-3">
          <h2 className="text-xl font-bold">Speed</h2>
          <span className="flex-1 text-xl tabular-nums text-gray-300">{words}</span>
          {/* On a tablet the tap row below has its own Reset. */}
          {ratio !== 1 && !tabletPortrait && (
            <button type="button" onClick={() => change(1)} className="-mr-2 h-11 px-2 text-base font-semibold text-blue-400">Reset</button>
          )}
        </div>
        <div className="mt-1.5 flex items-center gap-1">
          <button type="button" onClick={() => change(ratio - 0.01)} disabled={ratio <= MIN} aria-label="Slower by 1%" className={STEP}>
            <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true"><path d="M5 12h14" /></svg>
          </button>
          <PhoneSlider min={MIN} max={MAX} step={0.05} value={ratio} onChange={change} resetTo={1} label="Speed" valueText={words} />
          <button type="button" onClick={() => change(ratio + 0.01)} disabled={ratio >= MAX} aria-label="Faster by 1%" className={STEP}>
            <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
          </button>
        </div>
        <div className="mt-4 border-t border-gray-800 pt-3">
          {/* A tablet held upright has the room for the desktop's one row: tempo, Tap, Reset. */}
          {tabletPortrait ? (
            <TapTempoPad compact />
          ) : (
            <>
              <h3 className="mb-1 text-base font-semibold">Tap a tempo</h3>
              <TapTempoPad size="lg" />
            </>
          )}
        </div>
      </div>
    </DockTray>
  );
}
