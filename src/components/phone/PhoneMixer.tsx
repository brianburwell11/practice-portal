import { useMemo, useState } from 'react';
import { resolveMixerOrder } from '../../audio/mixerOrder';
import type { StemConfig, StemGroupConfig } from '../../audio/types';
import { useAudioEngine } from '../../hooks/useAudioEngine';
import { useMixerStore } from '../../store/mixerStore';
import { useCan } from '../../store/sessionStore';
import { useSongStore } from '../../store/songStore';
import { CLIP_READOUT, CLIP_TITLE, MASTER_CLIP_TITLE } from '../mixer/clip';
import { useTransportStore } from '../../store/transportStore';
import { LinkedMuteSolo } from '../mixer/LinkedMuteSolo';
import { MixerTemplateMenu } from '../mixer/MixerTemplateMenu';
import { GroupMuteSolo, StemMuteSolo } from '../mixer/MuteSoloButtons';
import { ResetIcon } from '../mixer/ResetIcon';
import { useGroupControls } from '../mixer/useGroupControls';
import { useMixerActions } from '../mixer/useMixerActions';
import { formatPan, useStemControls } from '../mixer/useStemControls';
import { Skeleton } from '../ui/Loading';
import { StemLoadMark } from '../mixer/StemLoadMark';
import { CloseIcon, DotsIcon, MixerIcon, SaveIcon } from './icons';
import { useViewFocus } from '../../hooks/useViewFocus';
import { InPlace } from './InPlace';
import { PhoneSlider } from './PhoneSlider';
import { Sheet, SHEET_ROW } from './Sheet';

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

/** The phone's mixer, in a sheet over the player. The music keeps going. */
export function PhoneMixer({ onClose }: { onClose: () => void }) {
  return <Sheet label="Mixer" fill onClose={onClose}>{() => <MixerContent />}</Sheet>;
}

/**
 * What the phone's mixer holds, for its sheet and for the side tray over
 * full screen sheet music on bigger screens: the mix's title row and menu,
 * the linked mutes and solos, then a row per part. Fills a flex column and
 * scrolls its rows. `onClose`: a close button at the end of the title row.
 */
export function MixerContent({ onClose }: { onClose?: () => void } = {}) {
  const actions = useMixerActions();
  const canSave = useCan('song.audio.write');
  const [view, setView] = useState<'mix' | 'menu'>('mix');
  const viewRef = useViewFocus(view);
  const back = () => setView('mix');
  return (
    <div ref={viewRef} tabIndex={-1} className="focus-quiet flex min-h-0 flex-1 flex-col">
      {view === 'mix' && (
        <>
          <MixerHead actions={actions} canSave={canSave} onMenu={() => setView('menu')} onClose={onClose} />
          <MixerRows />
        </>
      )}
      {/* Always here: the templates' dialog outlasts the menu that opens it. */}
      {canSave && <MixerTemplateMenu trigger={(openTemplates) => view === 'menu' && <MixMenu actions={actions} onTemplates={openTemplates} onBack={back} />} />}
    </div>
  );
}

function MixerRows() {
  const song = useSongStore((s) => s.selectedSong);
  const loading = useSongStore((s) => s.loading);
  const items = useMemo(() => resolveMixerOrder(song), [song]);
  return (
    <div
      // While the next song loads, this song's rows rest, dimmed and inert, until it replaces them.
      inert={loading && !!song}
      className={`min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] transition-opacity duration-200 ${loading && song ? 'opacity-50' : ''}`}
      data-tour="mixer"
    >
      {!song ? <RowsSkeleton /> : (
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
  );
}

const SAVE_WORDS = { idle: '', pending: 'Cancel save', saving: 'Saving…', saved: 'Saved', cancelled: 'Cancelled', error: 'Couldn’t save' };

type Actions = ReturnType<typeof useMixerActions>;

/** The title row, with the mix's menu (save, templates, reset), and the linked mutes and solos. */
function MixerHead({ actions, canSave, onMenu, onClose }: { actions: Actions; canSave: boolean; onMenu: () => void; onClose?: () => void }) {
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
            <button type="button" onClick={onMenu} aria-label="Mix options" className={`${onClose ? '' : '-mr-2'} flex h-11 w-11 shrink-0 items-center justify-center rounded-full hover:bg-gray-800 active:bg-gray-700`}>
              <DotsIcon />
            </button>
          </>
        ) : (
          <button type="button" onClick={actions.handleResetAll} disabled={actions.mixerIsAtDefaults} className={`${PILL} bg-gray-700 px-3.5 disabled:bg-transparent disabled:text-gray-500`}>
            Reset mix
          </button>
        )}
        {onClose && (
          <button type="button" onClick={onClose} aria-label="Close the mixer" title="Close (X)" className="-mr-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-full hover:bg-gray-800 active:bg-gray-700">
            <CloseIcon />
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

function MixMenu({ actions, onTemplates, onBack }: { actions: Actions; onTemplates: () => void; onBack: () => void }) {
  return (
    <InPlace title="Mix options" backTo="the mixer" onBack={onBack}>
      <button
        type="button"
        disabled={actions.saveState !== 'idle'}
        onClick={() => { void actions.handleSaveClick(); onBack(); }}
        className={`${SHEET_ROW} disabled:text-gray-500`}
      >
        <SaveIcon />
        Save as default mix
      </button>
      <button type="button" onClick={() => { onTemplates(); onBack(); }} className={SHEET_ROW}>
        <MixerIcon />
        Load or save a template
      </button>
      <button
        type="button"
        disabled={actions.mixerIsAtDefaults}
        onClick={() => { actions.handleResetAll(); onBack(); }}
        className={`${SHEET_ROW} disabled:text-gray-500`}
      >
        <span className="flex w-[22px] justify-center"><ResetIcon className="h-5 w-5" /></span>
        Reset to default mix
      </button>
    </InPlace>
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
  const clipAt = useTransportStore((s) => s.masterClipAt);
  const clipping = volume > clipAt;
  const words = `${Math.round(volume * 100)}%`;
  return (
    <div className="border-b border-gray-700 pt-1.5">
      <div className="flex h-7 items-center justify-between gap-2">
        <span className="text-base font-bold">Master volume</span>
        <span
          className={`text-sm tabular-nums text-gray-300 ${clipping ? `rounded px-1 ${CLIP_READOUT}` : ''}`}
          title={clipping ? MASTER_CLIP_TITLE : undefined}
        >
          {words}
        </span>
      </div>
      <PhoneSlider min={0} max={1.5} value={volume} onChange={change} resetTo={1} label="Master volume" valueText={`${words}${clipping ? ', clipping' : ''}`} clipAt={clipAt} className={SLIDER} />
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
          <span
            className={`${VALUE} ${c.clipping ? `rounded px-1 ${CLIP_READOUT}` : ''}`}
            title={c.clipping ? CLIP_TITLE : undefined}
          >
            {Math.round(volume * 100)}
          </span>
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
        <PhoneSlider min={0} max={1.5} value={volume} onChange={c.setVolume} resetTo={stem.defaultVolume} label={`${stem.label} volume`} valueText={`${Math.round(volume * 100)}%${c.clipping ? ', clipping' : ''}`} quiet={quiet} clipAt={c.clipAt} className={SLIDER} />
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

/** The rows' shape while the first song loads; once its config is here, its stems, each checking off as it arrives. */
function RowsSkeleton() {
  const stems = useSongStore((s) => s.pendingConfig?.stems);
  if (stems) {
    return (
      <div role="status">
        <span className="sr-only">Loading the song</span>
        {stems.map((stem) => (
          <div key={stem.id} className={ROW}>
            <div className="flex h-9 items-center gap-2">
              <span aria-hidden="true" className="h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: stem.color }} />
              <span className="min-w-0 flex-1 truncate text-base text-gray-300">{stem.label}</span>
              <StemLoadMark stemId={stem.id} className="h-6 w-6" />
            </div>
            <div className="flex h-9 items-center"><Skeleton className="h-1.5 flex-1 rounded-full" /></div>
          </div>
        ))}
      </div>
    );
  }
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
