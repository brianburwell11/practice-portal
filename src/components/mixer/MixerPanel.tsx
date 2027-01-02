import { useMemo, useRef, useEffect } from 'react';
import { useCan } from '../../store/sessionStore';
import { useSongStore } from '../../store/songStore';
import { useMixerStore } from '../../store/mixerStore';
import { usePanelMinimizeStore } from '../../store/panelMinimizeStore';
import { DesktopChannelStrip, StripHeader } from './DesktopChannelStrip';
import { DesktopGroupStrip } from './DesktopGroupStrip';
import { DesktopMasterStrip } from './DesktopMasterStrip';
import { usePanelShortcut } from '../../hooks/usePanelShortcut';
import { useIsTabletPortrait } from '../../hooks/useMediaQuery';
import { MINIMIZED_RIBBON_HEIGHT } from '../MinimizedRibbon';
import { MixerTemplateMenu } from './MixerTemplateMenu';
import { LinkedMuteSolo } from './LinkedMuteSolo';
import { useMixerActions } from './useMixerActions';
import { MixerBar } from './MixerBar';
import { resolveMixerOrder } from '../../audio/mixerOrder';
import { groupKey, stemKey, useFaderSelectionStore } from '../../store/faderSelectionStore';

/** The desktop mixer: Logic-style vertical strips. Phones have `PhoneMixer`.
 *  `inTray`: in the tray a tablet held upright opens over its player, where
 *  it's open whenever the tray is (no minimizing, no slim bar). */
export function MixerPanel({ inTray = false }: { inTray?: boolean } = {}) {
  // Saving the mix as the song's defaults rewrites its stems.
  const canSaveMix = useCan('song.audio.write');
  const selectedSong = useSongStore((s) => s.selectedSong);
  const songLoading = useSongStore((s) => s.loading);
  const actions = useMixerActions();
  const { handleResetAll, mixerIsAtDefaults, saveState, handleSaveClick } = actions;

  // Top-level mixer order: groups + ungrouped stems, ordered by
  // `mixerOrder` when set (with legacy fallback for missing items).
  const mixerItems = useMemo(() => resolveMixerOrder(selectedSong), [selectedSong]);

  // Fader selection (desktop): shift + click runs over the strips in the
  // order shown, open stacks' tracks included. A new song starts with none.
  // Keyed on which stacks are open, not the whole group state, so moving a
  // fader doesn't rebuild it.
  const openStacks = useMixerStore((s) => Object.keys(s.groups).filter((id) => s.groups[id].expanded).join(','));
  const selectionOrder = useMemo(() => {
    const open = new Set(openStacks.split(','));
    return mixerItems.flatMap((item) => (
      item.kind === 'group'
        ? [groupKey(item.id), ...(open.has(item.id) ? item.group.stemIds.map(stemKey) : [])]
        : [stemKey(item.id)]
    ));
  }, [mixerItems, openStacks]);
  const setSelectionOrder = useFaderSelectionStore((s) => s.setOrder);
  const clearSelection = useFaderSelectionStore((s) => s.clear);
  const hasSelection = useFaderSelectionStore((s) => s.selected.length > 0);
  useEffect(() => { setSelectionOrder(selectionOrder); }, [selectionOrder, setSelectionOrder]);
  useEffect(() => { clearSelection(); }, [selectedSong?.id, clearSelection]);
  useEffect(() => {
    if (!hasSelection) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !(e.target as HTMLElement)?.closest?.('input, textarea')) clearSelection();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [hasSelection, clearSelection]);

  // A tablet held upright opens it in a tray from the player's mixer button, so it has no minimize.
  const tabletPortrait = useIsTabletPortrait();
  const minimizedInStore = usePanelMinimizeStore((s) =>
    s.items.some((x) => x.kind === 'panel' && x.id === 'mixer'),
  );
  const minimized = minimizedInStore && !inTray;
  const minimizePanel = usePanelMinimizeStore((s) => s.minimizePanel);
  // `x` shows or hides the mixer (minimizes it to the ribbon).
  usePanelShortcut('x', 'mixer');
  // The minimized ribbon is fixed over the page's bottom edge (desktop only).
  const ribbonVisible = usePanelMinimizeStore((s) => s.items.length > 0) && !tabletPortrait && !inTray;
  // The slim bar watches this to know when the full strips are on screen.
  const panelRef = useRef<HTMLDivElement>(null);

  // `NoSongState` (App.tsx) has the screen until a song loads.
  if (!selectedSong) return null;

  const strips = mixerItems.map((item) => {
    if (item.kind !== 'group') return <DesktopChannelStrip key={item.id} stemConfig={item.stem} />;
    const stemConfigs = item.group.stemIds
      .map((id) => selectedSong.stems.find((s) => s.id === id))
      .filter((s) => s != null);
    return <DesktopGroupStrip key={item.id} groupConfig={item.group} stemConfigs={stemConfigs} />;
  });

  return (
    <>
    {/* Desktop: pinned to the bottom left, clear of the minimized ribbon. */}
    <div
      ref={panelRef}
      // While the next song loads, this song's strips rest, dimmed and inert, until it replaces them.
      inert={songLoading}
      // Desktop: grows to fill leftover height (so it sits at the bottom)
      // but never shrinks below its content, so a tall score pushes it down
      // the page's scroll instead of squeezing it away.
      className={`${inTray ? 'pt-1' : 'editor-slot flex-[1_0_auto]'} mixer-surfaces p-4 flex-col justify-end transition-opacity duration-200 ${songLoading ? 'opacity-50' : ''} ${minimized ? 'hidden' : 'flex'}`}
      style={ribbonVisible ? { paddingBottom: `calc(1rem + ${MINIMIZED_RIBBON_HEIGHT}px)` } : undefined}
    >
      {/* Global mute/solo + save defaults. On desktop, indented past the
          row-label column (w-[84px] + the strips' gap-1.5) to line up with
          the first channel strip. */}
      <div className="flex items-center gap-2 mb-3 pl-[90px] tab:pl-[78px]">
        <div className="flex gap-2 w-[230px] tab:w-[320px]">
          <LinkedMuteSolo actions={actions} buttonClassName="flex-1 text-xs tab:text-sm py-1 tab:min-h-11 rounded" />
        </div>
        {/* Reset, save and templates. */}
          <button
            onClick={handleResetAll}
            disabled={mixerIsAtDefaults}
            className={`inline-flex items-center justify-center gap-1.5 text-xs px-2 py-1 tab:min-h-11 tab:min-w-11 rounded font-medium transition-colors ${
              mixerIsAtDefaults ? 'text-gray-700 cursor-default' : 'text-gray-500 hover:text-gray-300'
            }`}
            title="Reset mixer to defaults"
            data-help="Reset to default mix"
            data-help-at="top-right"
            aria-label="Reset mixer to defaults"
          >
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" className="w-5 h-5">
              <path d="M12 2a10 10 0 0 1 8.5 4.7l-2.3-.4a1.2 1.2 0 1 0-.4 2.4l4.6.8a1.2 1.2 0 0 0 1.4-1l.8-4.6a1.2 1.2 0 0 0-2.4-.4l-.3 1.8A12 12 0 0 0 0 12a1.2 1.2 0 0 0 2.4 0A9.6 9.6 0 0 1 12 2ZM12 22a10 10 0 0 1-8.5-4.7l2.3.4a1.2 1.2 0 1 0 .4-2.4l-4.6-.8a1.2 1.2 0 0 0-1.4 1l-.8 4.6a1.2 1.2 0 0 0 2.4.4l.3-1.8A12 12 0 0 0 24 12a1.2 1.2 0 0 0-2.4 0A9.6 9.6 0 0 1 12 22Z" />
            </svg>
          </button>
          {canSaveMix && (
            <button
              onClick={handleSaveClick}
              className={`flex items-center gap-1.5 min-w-0 text-xs px-2 py-1 tab:min-h-11 tab:min-w-11 rounded font-medium transition-colors ${
                saveState === 'saved'
                  ? 'text-green-400'
                  : saveState === 'error'
                    ? 'text-red-400'
                    : saveState === 'cancelled'
                      ? 'text-gray-400'
                      : 'text-gray-500 hover:text-gray-300'
              }`}
              title="Save current mixer as default"
              data-help="Save as default mix"
              data-help-at="top-right"
              aria-label="Save current mixer as default"
            >
              {saveState === 'idle' && (
                <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z" />
                  <polyline points="17 21 17 13 7 13 7 21" />
                  <polyline points="7 3 7 8 15 8" />
                </svg>
              )}
              {(saveState === 'pending' || saveState === 'saving') && (
                <svg className="w-4 h-4 animate-spin" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <circle cx="12" cy="12" r="10" strokeOpacity="0.25" />
                  <path d="M12 2a10 10 0 0 1 10 10" strokeOpacity="1" />
                </svg>
              )}
              {saveState === 'cancelled' && (
                <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <line x1="18" y1="6" x2="6" y2="18" />
                  <line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              )}
              {saveState === 'saved' && (
                <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="20 6 9 17 4 12" />
                </svg>
              )}
              {saveState === 'error' && (
                <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <line x1="18" y1="6" x2="6" y2="18" />
                  <line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              )}
              {saveState === 'pending' && <span>Saving as the default mix. Click again to cancel</span>}
              {saveState === 'saving' && <span>Saving…</span>}
              {saveState === 'cancelled' && <span>Save cancelled</span>}
              {saveState === 'saved' && <span>Saved</span>}
              {saveState === 'error' && <span>Save failed</span>}
            </button>
          )}
          {canSaveMix && <MixerTemplateMenu />}
        {!tabletPortrait && <button
          onClick={() => minimizePanel('mixer')}
          className="inline-flex items-center justify-center gap-1 text-xs px-2 py-1 tab:min-h-11 tab:min-w-11 ml-auto rounded font-medium text-gray-500 hover:text-gray-300 transition-colors"
          title="Minimize mixer"
          data-help="Show/hide mixer {X}"
          data-help-at="left"
          aria-label="Minimize mixer"
        >
          <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <line x1="5" y1="19" x2="19" y2="19" />
          </svg>
        </button>}
      </div>

      {/* Groups and ungrouped stems, in user-configured display order. Desktop:
          one row of vertical strips that scrolls sideways when it overflows,
          with the Master strip pinned to the right outside the scroll. Both
          get pb-1 (room for the scrollbar) so their rows line up. */}
      <div className="flex gap-1.5 h-[300px] tab:h-[380px] shrink-0">
        <div data-tour="mixer" className="stagger-in flex flex-row flex-nowrap gap-1.5 flex-1 min-w-0 h-full overflow-x-auto pb-1">
          <StripHeader />
          {strips}
        </div>
        <div className="h-full pb-1 shrink-0 animate-ready-in">
          <DesktopMasterStrip />
        </div>
      </div>
    </div>
    {!minimized && !inTray && <MixerBar items={mixerItems} stems={selectedSong.stems} panelRef={panelRef} />}
    </>
  );
}
