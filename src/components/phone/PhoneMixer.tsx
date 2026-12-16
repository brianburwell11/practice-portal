import { useEffect, useMemo, useRef, useState } from 'react';
import { resolveMixerOrder } from '../../audio/mixerOrder';
import type { StemConfig, StemGroupConfig } from '../../audio/types';
import { useAudioEngine } from '../../hooks/useAudioEngine';
import { useMixerStore } from '../../store/mixerStore';
import { useCan } from '../../store/sessionStore';
import { useSongStore } from '../../store/songStore';
import { LinkedMuteSolo } from '../mixer/LinkedMuteSolo';
import { MixerTemplateMenu } from '../mixer/MixerTemplateMenu';
import { GroupMuteSolo, StemMuteSolo } from '../mixer/MuteSoloButtons';
import { ResetIcon } from '../mixer/ResetIcon';
import { useGroupControls } from '../mixer/useGroupControls';
import { useMixerActions } from '../mixer/useMixerActions';
import { formatPan, useStemControls } from '../mixer/useStemControls';
import { Skeleton } from '../ui/Loading';
import { DotsIcon, MixerIcon, SaveIcon } from './icons';
import { PhoneSlider } from './PhoneSlider';
import { Sheet, SHEET_ROW } from './Sheet';
import { SheetHandle } from './SheetHandle';
import { useLeaving } from './useLeaving';

const MUTE_SOLO = 'h-9 w-10 shrink-0 text-sm !rounded-lg !font-bold';
const PILL = 'flex h-10 shrink-0 items-center gap-1.5 rounded-full text-[15px] font-semibold';
/** A part's row: its name, level, mute and solo, with the slider the full width below. */
const ROW = 'border-b border-gray-800 pt-1';
const NAME = 'flex h-full min-w-0 flex-1 items-center gap-2 text-left text-base leading-tight';
const VALUE = 'w-8 shrink-0 text-right text-sm tabular-nums text-gray-300';
/** Out far enough that the track's ends sit near the row's. */
const SLIDER = '-mx-2';
/** Pan this close to the middle snaps to it. */
const PAN_SNAP = 0.04;

/** The phone's mixer: a sheet over the song list that leaves the player, and its controls, in reach. */
export function PhoneMixer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [shown, setShown] = useState(open);
  if (open && !shown) setShown(true);
  return shown ? <MixerSheet open={open} onClose={onClose} onGone={() => setShown(false)} /> : null;
}

function MixerSheet({ open, onClose, onGone }: { open: boolean; onClose: () => void; onGone: () => void }) {
  const rootRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const { leaving, leave } = useLeaving(rootRef, onGone);
  useEffect(() => { if (!open) leave(); }, [open, leave]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Not while a dialog or menu opened from here has the keyboard.
      if (e.key === 'Escape' && !document.querySelector('[aria-modal="true"]')) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const song = useSongStore((s) => s.selectedSong);
  const loading = useSongStore((s) => s.loading);
  const items = useMemo(() => resolveMixerOrder(song), [song]);

  return (
    <div ref={rootRef} className={`absolute inset-0 z-40 ${leaving ? 'pointer-events-none' : ''}`}>
      <div className={`absolute inset-0 bg-black/55 ${leaving ? 'animate-backdrop-out' : 'animate-backdrop-in'}`} onClick={onClose} />
      <section
        ref={panelRef}
        aria-label="Mixer"
        className={`theme-default absolute inset-x-0 bottom-0 top-14 [@media(max-height:480px)]:top-0 flex flex-col rounded-t-[22px] border-t border-gray-700 bg-gray-900 pt-1 ${leaving ? 'animate-sheet-out' : 'animate-sheet-in'}`}
        style={{ boxShadow: 'none' }}
      >
        <SheetHandle sheetRef={panelRef} onClose={onClose} />
        <MixerHead />
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-4" data-tour="mixer">
          {loading || !song ? <RowsSkeleton /> : (
            <>
              <MasterRow />
              {items.map((item) => (item.kind === 'group' ? (
                <GroupRow
                  key={`${song.id}:${item.id}`}
                  group={item.group}
                  stems={item.group.stemIds.map((id) => song.stems.find((s) => s.id === id)).filter((s) => s != null)}
                />
              ) : <StemRow key={`${song.id}:${item.id}`} stem={item.stem} />))}
            </>
          )}
        </div>
      </section>
    </div>
  );
}

const SAVE_WORDS = { idle: '', pending: 'Cancel save', saving: 'Saving…', saved: 'Saved', cancelled: 'Cancelled', error: 'Couldn’t save' };

/** The title row, with the mix's menu (save, templates, reset), and the linked mutes and solos. */
function MixerHead() {
  const actions = useMixerActions();
  const canSave = useCan('song.audio.write');
  return (
    <div className="shrink-0 px-4">
      <div className="flex items-center gap-2 pb-2.5">
        <h2 className="min-w-0 flex-1 text-[22px] font-bold">Mix</h2>
        {canSave ? (
          <>
            {/* Saving waits a few seconds first. The menu has closed by then, so this is where to cancel. */}
            <span role="status">
              {actions.saveState === 'pending' ? (
                <button type="button" onClick={() => void actions.handleSaveClick()} className={`${PILL} bg-gray-700 px-3.5`}>
                  {SAVE_WORDS.pending}
                </button>
              ) : (
                <span className="text-[15px] text-gray-300">{SAVE_WORDS[actions.saveState]}</span>
              )}
            </span>
            <MixerTemplateMenu trigger={(openTemplates) => <MixMenu actions={actions} onTemplates={openTemplates} />} />
          </>
        ) : (
          <button type="button" onClick={actions.handleResetAll} disabled={actions.mixerIsAtDefaults} className={`${PILL} bg-gray-700 px-3.5 disabled:bg-transparent disabled:text-gray-500`}>
            Reset mix
          </button>
        )}
      </div>
      <div className="flex h-12 items-center gap-2 border-b border-gray-700">
        <span className="flex-1 text-sm font-semibold text-gray-400">All linked tracks</span>
        <LinkedMuteSolo actions={actions} buttonClassName={MUTE_SOLO} />
      </div>
    </div>
  );
}

function MixMenu({ actions, onTemplates }: { actions: ReturnType<typeof useMixerActions>; onTemplates: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-label="Mix options" aria-haspopup="dialog" className="-mr-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-full active:bg-gray-700">
        <DotsIcon />
      </button>
      {open && (
        <Sheet label="Mix options" onClose={() => setOpen(false)}>
          {(close) => (
            <>
              <button
                type="button"
                disabled={actions.saveState !== 'idle'}
                onClick={() => { void actions.handleSaveClick(); close(); }}
                className={`${SHEET_ROW} disabled:text-gray-500`}
              >
                <SaveIcon />
                Save as default mix
              </button>
              <button type="button" onClick={() => { onTemplates(); close(false); }} className={SHEET_ROW}>
                <MixerIcon />
                Load or save a template
              </button>
              <button
                type="button"
                disabled={actions.mixerIsAtDefaults}
                onClick={() => { actions.handleResetAll(); close(); }}
                className={`${SHEET_ROW} disabled:text-gray-500`}
              >
                <span className="flex w-[22px] justify-center"><ResetIcon className="h-5 w-5" /></span>
                Reset to default mix
              </button>
            </>
          )}
        </Sheet>
      )}
    </>
  );
}

/** The volume of everything, above the tracks it carries. */
function MasterRow() {
  const engine = useAudioEngine();
  const volume = useMixerStore((s) => s.masterVolume);
  const setMasterVolume = useMixerStore((s) => s.setMasterVolume);
  const change = (v: number) => {
    setMasterVolume(v);
    engine.setMasterVolume(v);
  };
  const words = `${Math.round(volume * 100)}%`;
  return (
    <div className="border-b border-gray-700 pt-1.5">
      <div className="flex h-7 items-center justify-between gap-2">
        <span className="text-base font-bold">Master volume</span>
        <span className="text-sm tabular-nums text-gray-300">{words}</span>
      </div>
      <PhoneSlider min={0} max={1.5} value={volume} onChange={change} resetTo={1} label="Master volume" valueText={words} className={SLIDER} />
    </div>
  );
}

function GroupRow({ group, stems }: { group: StemGroupConfig; stems: StemConfig[] }) {
  const g = useGroupControls(group, stems);
  if (!g) return null;
  const { expanded, volume } = g.groupState;
  const quiet = g.allMuted && g.globalMuteActive;
  return (
    <>
      <div className={ROW}>
        <div className="flex h-9 items-center gap-2">
          <button type="button" onClick={g.toggleExpanded} aria-expanded={expanded} className={NAME}>
            <svg className={`h-3.5 w-3.5 shrink-0 transition-transform motion-reduce:transition-none ${expanded ? 'rotate-90' : ''}`} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5l11 7-11 7z" /></svg>
            <span className="h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: group.color }} />
            <span className={`min-w-0 truncate font-bold ${quiet ? 'text-gray-400' : ''}`}>{group.label}</span>
          </button>
          <span className={VALUE}>{Math.round(volume * 100)}</span>
          <GroupMuteSolo
            label={group.label}
            mutedCount={g.mutedCount}
            soloedCount={g.soloedCount}
            allMuted={g.allMuted}
            allSoloed={g.allSoloed}
            globalMuteActive={g.globalMuteActive}
            globalSoloActive={g.globalSoloActive}
            onMute={g.toggleMute}
            onSolo={g.toggleSolo}
            buttonClassName={MUTE_SOLO}
          />
        </div>
        <PhoneSlider min={0} max={1.5} value={volume} onChange={g.setVolume} resetTo={group.defaultVolume ?? 1} label={`${group.label} volume`} valueText={`${Math.round(volume * 100)}%`} quiet={quiet} className={SLIDER} />
      </div>
      {expanded && (
        <div className="ml-1.5 border-l-2 border-gray-600 pl-3">
          {stems.map((stem) => <StemRow key={stem.id} stem={stem} />)}
        </div>
      )}
    </>
  );
}

const revealPan = (el: HTMLElement | null) => el?.scrollIntoView({ block: 'nearest' });

function StemRow({ stem }: { stem: StemConfig }) {
  const c = useStemControls(stem);
  const [panOpen, setPanOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  if (!c) return null;
  const { volume, pan, muted, soloed, stereo } = c.stemState;
  const quiet = muted && c.globalMuteActive;
  const panWords = formatPan(pan);
  const twoChannel = c.sourceChannels >= 2;
  return (
    <>
      <div className={ROW}>
        <div className="flex h-9 items-center gap-2">
          <button type="button" onClick={() => setPanOpen((v) => !v)} aria-expanded={panOpen} aria-label={`${stem.label}, pan`} className={NAME}>
            <span className="flex shrink-0">
              <span className="h-3 w-3 rounded-full" style={{ backgroundColor: stem.color }} />
              {stereo && <span className="-ml-1.5 h-3 w-3 rounded-full opacity-60" style={{ backgroundColor: stem.color }} />}
            </span>
            <span className="min-w-0 flex-1">
              <span className={`block truncate font-medium ${quiet ? 'text-gray-400' : ''}`}>{stem.label}</span>
              {!panOpen && !stereo && pan !== 0 && <span className="block text-xs tabular-nums text-gray-400">{panWords}</span>}
            </span>
          </button>
          <span className={VALUE}>{Math.round(volume * 100)}</span>
          <StemMuteSolo
            label={stem.label}
            muted={muted}
            soloed={soloed}
            globalMuteActive={c.globalMuteActive}
            globalSoloActive={c.globalSoloActive}
            onMute={c.toggleMute}
            onSolo={c.toggleSolo}
            buttonClassName={MUTE_SOLO}
          />
        </div>
        <PhoneSlider min={0} max={1.5} value={volume} onChange={c.setVolume} resetTo={stem.defaultVolume} label={`${stem.label} volume`} valueText={`${Math.round(volume * 100)}%`} quiet={quiet} className={SLIDER} />
      </div>
      {panOpen && (
        <div
          // Opening near the bottom edge, it would otherwise be out of sight.
          ref={revealPan}
          className={`my-2 rounded-xl px-3 py-2.5 transition-colors ${dragging ? 'bg-gray-700' : 'bg-gray-800'}`}
        >
          <div className="flex items-center justify-between pb-1">
            <span className="text-[13px] font-semibold text-gray-400">Pan</span>
            {twoChannel && (
              <button type="button" onClick={c.toggleStereo} aria-pressed={stereo} aria-label={`${stem.label} stereo`} className={`-my-2 flex h-9 items-center rounded-full bg-gray-700 px-3 text-[13px] font-semibold ${dragging ? 'invisible' : ''}`}>
                {stereo ? 'Stereo' : 'Mono'}
              </button>
            )}
            <span className="min-w-10 text-right text-[15px] font-bold tabular-nums">{stereo ? '' : panWords}</span>
          </div>
          {stereo ? (
            <p className="py-1.5 text-[13px] text-gray-400">Stereo tracks keep their own left and right. Tap Stereo to make it mono and pan it.</p>
          ) : (
            <>
              <PhoneSlider
                min={-1}
                max={1}
                value={pan}
                onChange={(v) => c.setPan(Math.abs(v) < PAN_SNAP ? 0 : v)}
                resetTo={0}
                origin={0}
                centered
                label={`${stem.label} pan`}
                valueText={panWords}
                onDragging={setDragging}
              />
              <div className="flex justify-between px-2 text-xs font-semibold text-gray-400">
                <span>L</span><span>{dragging ? 'Double-tap to center · snaps at C' : 'C'}</span><span>R</span>
              </div>
            </>
          )}
        </div>
      )}
    </>
  );
}

function RowsSkeleton() {
  return (
    <div role="status">
      <span className="sr-only">Loading the song</span>
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <div key={i} className={ROW}>
          <div className="flex h-9 items-center gap-2">
            <Skeleton className="h-3 w-3 rounded-full" />
            <Skeleton className="h-4 w-24" />
            <span className="flex-1" />
            <Skeleton className="h-9 w-10" />
            <Skeleton className="h-9 w-10" />
          </div>
          <div className="flex h-9 items-center"><Skeleton className="h-1.5 flex-1 rounded-full" /></div>
        </div>
      ))}
    </div>
  );
}
