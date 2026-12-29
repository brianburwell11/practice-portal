import { useState, useCallback, useEffect, useMemo, useRef, lazy, Suspense } from 'react';
import type { CSSProperties } from 'react';
import { AudioEngineContext, useCreateEngine } from './hooks/useAudioEngine';
import { SongList } from './components/song-select/SongList';
import { useSyncedDocs } from './offline/useSyncedDocs';
import { TransportBar } from './components/transport/TransportBar';
import { LyricsDisplay } from './components/LyricsDisplay';
import { NotesLayer } from './components/notes/NotesLayer';
import { ChordLane } from './components/chords/ChordLane';
import { UndoToast } from './components/notes/UndoToast';
import { useNotesKeyboard } from './hooks/useNotesKeyboard';
import { ScrollingScore } from './components/sheet/ScrollingScore';
import { MixerPanel } from './components/mixer/MixerPanel';
import { PhoneDock } from './components/phone/PhoneDock';
import { PhoneHeader } from './components/phone/PhoneHeader';
import { PhoneHome } from './components/phone/PhoneHome';
import { SetlistBar, TabletHome } from './components/phone/TabletHome';
import { TabletMixerTray } from './components/phone/TabletMixerTray';
import { PhoneMixer } from './components/phone/PhoneMixer';
import { PhoneSongs } from './components/phone/PhoneSongs';
import { PhoneSpeed } from './components/phone/PhoneSpeed';
import { NoSongState } from './components/song-select/NoSongState';
import { MinimizedRibbon } from './components/MinimizedRibbon';
import { SongVideo } from './components/youtube/SongVideo';
import { MarkerEditorModal } from './components/marker-editor/MarkerEditorModal';
import { LyricsEditorModal } from './components/lyrics-editor/LyricsEditorModal';
import { ChordsEditorModal } from './components/chords-editor/ChordsEditorModal';
import { DeleteSongModal } from './components/song-select/DeleteSongModal';
import { AdminRibbon, useMenus, type MenuId } from './admin/AdminRibbon';
import { BandHeader } from './components/BandHeader';
import { MembersModal } from './components/account/MembersModal';
import { HomeScreenOffer } from './components/HomeScreen';
import { useSessionStore } from './store/sessionStore';
import { copyItemGuestLink } from './utils/guestLink';
import { confirmDiscard } from './store/dialogStore';
import { useMarkerEditorStore } from './store/markerEditorStore';
import { useBackGuard } from './hooks/useBackGuard';
import { useLyricsEditorStore } from './store/lyricsEditorStore';
import { usePanelMinimizeStore } from './store/panelMinimizeStore';
import { useLyricsStore } from './store/lyricsStore';
import { useChordsStore } from './store/chordsStore';
import { useChordsEditorStore } from './store/chordsEditorStore';
import { useSheetMusicStore } from './store/sheetMusicStore';
import { chordsDataSchema } from './config/schema';
import { useSongStore } from './store/songStore';
import { useBandStore } from './store/bandStore';
import { useBandTheme } from './hooks/useBandTheme';
import { useSetlistStore } from './store/setlistStore';
import { useNavigate } from 'react-router-dom';
import { useMixerPersistence } from './hooks/useMixerPersistence';
import { useIsTabletPortrait, useMediaQuery } from './hooks/useMediaQuery';
import { usePhoneReading } from './hooks/usePhoneReading';
import { readDoc } from './offline/sync';
import { OnboardingLayer } from './onboarding/Onboarding';
import { SetupActionsContext } from './onboarding/setupActions';
import { SetupLayer } from './onboarding/SetupLayer';
import { editorSwap } from './utils/editorSwap';
import type { NewScore } from './admin/ScoreStartPanel';
import { LockedSongsNotice } from './components/billing/LockedSongsNotice';
import { NewSongStepsLayer } from './onboarding/NewSongSteps';
import { PhonePanelContext, usePhonePanelStore } from './store/phonePanelStore';


const SetlistModal = lazy(() => import('./admin/SetlistModal').then((m) => ({ default: m.SetlistModal })));
const DeleteSetlistModal = lazy(() => import('./admin/DeleteSetlistModal').then((m) => ({ default: m.DeleteSetlistModal })));
const ViewAllSetlistsModal = lazy(() => import('./admin/ViewAllSetlistsModal').then((m) => ({ default: m.ViewAllSetlistsModal })));
const loadEditBandModal = () => import('./admin/EditBandModal');
const EditBandModal = lazy(() => loadEditBandModal().then((m) => ({ default: m.EditBandModal })));
const ScoreEditorPanel = lazy(() => import('./admin/ScoreEditorPanel').then((m) => ({ default: m.ScoreEditorPanel })));
const loadScoreStartPanel = () => import('./admin/ScoreStartPanel');
const ScoreStartPanel = lazy(() => loadScoreStartPanel().then((m) => ({ default: m.ScoreStartPanel })));
const DeleteBandModal = lazy(() => import('./admin/DeleteBandModal').then((m) => ({ default: m.DeleteBandModal })));

const LYRICS_UNSAVED = 'You have unsaved lyrics changes.';
const TAPMAP_UNSAVED = 'You have unsaved beat map changes.';
const CHORDS_UNSAVED = 'You have unsaved chord changes.';

export default function App() {
  const engine = useCreateEngine();
  useMixerPersistence();
  useSyncedDocs();
  useNotesKeyboard();
  const selectedSong = useSongStore((s) => s.selectedSong);
  const openMarkerEditor = useMarkerEditorStore((s) => s.open);
  const closeMarkerEditor = useMarkerEditorStore((s) => s.close);
  const markerEditorOpen = useMarkerEditorStore((s) => s.isOpen);
  const markerEditorDirty = useMarkerEditorStore((s) => s.dirty);
  const openLyricsEditor = useLyricsEditorStore((s) => s.open);
  const closeLyricsEditor = useLyricsEditorStore((s) => s.close);
  const lyricsEditorOpen = useLyricsEditorStore((s) => s.isOpen);
  const editorLines = useLyricsEditorStore((s) => s.lines);
  const lyricsEditorMode = useLyricsEditorStore((s) => s.mode);
  const openChordsEditor = useChordsEditorStore((s) => s.open);
  const chordsEditorOpen = useChordsEditorStore((s) => s.isOpen);
  const editorChords = useChordsEditorStore((s) => s.chords);
  const lyricsEditorDirty = useLyricsEditorStore((s) => s.isOpen && s.dirty);
  const chordsEditorDirty = useChordsEditorStore((s) => s.isOpen && s.dirty);
  // The on-page editors hide the pickers, the ribbon and most transport
  // buttons so a stray tap can't switch songs mid-session.
  // The Sheet Music Editor: 'start' is its on-page start screen (a song with
  // no sheet music yet), 'full' the full screen MuseEncore editor.
  const [scoreEditor, setScoreEditor] = useState<'start' | 'full' | null>(null);
  /** The score the start screen picked, for the full screen editor to open. */
  const [newScore, setNewScore] = useState<NewScore | null>(null);
  const showScoreStart = scoreEditor === 'start';
  const editorFocus = markerEditorOpen || lyricsEditorOpen || chordsEditorOpen || showScoreStart;
  // Full screen sheet music floats the notes over the score itself.
  const sheetFullViewOpen = useSheetMusicStore((s) => s.fullViewOpen);

  // The editors need the room: videos minimize while one is open, and the
  // ones minimized for it come back when it closes. Videos already
  // minimized by hand stay that way.
  const editorHidVideosRef = useRef<string[]>([]);
  useEffect(() => {
    const store = usePanelMinimizeStore.getState();
    if (editorFocus) {
      const showing = (selectedSong?.videos ?? []).map((v) => v.id).filter((id) => !store.isVideoMinimized(id));
      for (const id of showing) store.minimizeVideo(id, { remember: false });
      editorHidVideosRef.current = showing;
      return;
    }
    for (const id of editorHidVideosRef.current) store.restoreVideo(id);
    editorHidVideosRef.current = [];
    // Only on an editor opening or closing, not on every song edit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editorFocus]);

  /** Close whichever on-page editor is open (except `keep`), asking first if
   *  it has unsaved changes. False if the user chose to stay. */
  const closeOtherEditors = async (keep?: 'tapmap' | 'lyrics' | 'chords'): Promise<boolean> => {
    if (keep !== 'lyrics' && lyricsEditorOpen) {
      if (useLyricsEditorStore.getState().dirty && !(await confirmDiscard(LYRICS_UNSAVED))) return false;
      closeLyricsEditor();
    }
    if (keep !== 'tapmap' && markerEditorOpen) {
      if (markerEditorDirty && !(await confirmDiscard(TAPMAP_UNSAVED))) return false;
      closeMarkerEditor();
    }
    if (keep !== 'chords' && chordsEditorOpen) {
      if (useChordsEditorStore.getState().dirty && !(await confirmDiscard(CHORDS_UNSAVED))) return false;
      useChordsEditorStore.getState().close();
    }
    return true;
  };
  // Going back (the browser's button, a phone's swipe) asks before unsaved
  // editor changes are thrown away, then closes the editor on the way out.
  useBackGuard(
    (markerEditorOpen && markerEditorDirty) || lyricsEditorDirty || chordsEditorDirty,
    () => confirmDiscard(lyricsEditorDirty ? LYRICS_UNSAVED : chordsEditorDirty ? CHORDS_UNSAVED : TAPMAP_UNSAVED),
    () => {
      closeLyricsEditor();
      closeMarkerEditor();
      useChordsEditorStore.getState().close();
    },
  );
  // Phones and desktop lay the header out differently (one picker each,
  // so their effects don't run twice).
  const isDesktop = useMediaQuery('(min-width: 768px)');
  // A tablet held upright gets the phone's frame (header, song drawer, docked
  // player) with the mixer on the page. Its editors stay the desktop ones.
  const tabletPortrait = useIsTabletPortrait();
  const currentBand = useBandStore((s) => s.currentBand);
  const theme = useBandTheme();
  const navigate = useNavigate();
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [showSetlistModal, setShowSetlistModal] = useState(false);
  const [editSetlistId, setEditSetlistId] = useState<string | undefined>(undefined);
  const [copySetlistId, setCopySetlistId] = useState<string | undefined>(undefined);
  const [showDeleteSetlistModal, setShowDeleteSetlistModal] = useState(false);
  const [showViewAllSetlistsModal, setShowViewAllSetlistsModal] = useState(false);
  const [showEditBandModal, setShowEditBandModalNow] = useState(false);
  // Band settings is an on-page editor too: it swaps with the mixer the same way.
  const setShowEditBandModal = (show: boolean) => {
    if (show !== showEditBandModal) editorSwap(() => setShowEditBandModalNow(show));
  };
  /** Phones have their own layout (the song list over a docked player), except
   *  over an editor, which fills the page under the header and transport. */
  const phoneHome = (!isDesktop || tabletPortrait) && !editorFocus && !showEditBandModal;
  /** The beat map, lyrics and chords editors fill a phone, with their own top row and player. */
  const phoneEditor = !isDesktop && (markerEditorOpen || lyricsEditorOpen || chordsEditorOpen) && !!selectedSong;
  // Edit band takes the whole page on a phone too, like the song editors.
  const phoneBandEditor = !isDesktop && showEditBandModal && !!currentBand;
  // In a store, so the tour can open each of these to show it.
  const mixerOpen = usePhonePanelStore((s) => s.open.mixer);
  const speedOpen = usePhonePanelStore((s) => s.open.speed);
  const songsOpen = usePhonePanelStore((s) => s.open.songs);
  const { show: showPanel, hide: hidePanel, toggle: togglePanel } = usePhonePanelStore.getState();
  const closeSpeed = useCallback(() => usePhonePanelStore.getState().hide('speed'), []);
  const { reading } = usePhoneReading();
  // A tablet's song list is always a tap away, from the setlist's name or the song's.
  const openSongs = reading || tabletPortrait ? () => showPanel('songs') : undefined;
  const [showMembersModal, setShowMembersModal] = useState(false);
  const myCaps = useSessionStore((s) => s.capabilitiesIn(currentBand?.id));
  const signedIn = useSessionStore((s) => !!s.user);
  const canEditContent = !!myCaps?.includes('song.content.write');
  const canInvite = !!myCaps?.includes('member.invite');

  // An access-request email links here with ?requests=1: Members & Sharing
  // opens once the session says you may, and the address is tidied.
  const [fromRequestsLink, setFromRequestsLink] = useState(() => new URLSearchParams(window.location.search).has('requests'));
  const membersOpen = showMembersModal || (fromRequestsLink && canInvite);
  useEffect(() => {
    if (!fromRequestsLink || !canInvite) return;
    const params = new URLSearchParams(window.location.search);
    params.delete('requests');
    const qs = params.toString();
    window.history.replaceState(null, '', window.location.pathname + (qs ? `?${qs}` : '') + window.location.hash);
  }, [fromRequestsLink, canInvite]);
  const [showDeleteBandModal, setShowDeleteBandModal] = useState(false);
  const activeSetlist = useSetlistStore((s) => s.activeSetlist);
  const sheetMinimized = usePanelMinimizeStore((s) =>
    s.items.some((x) => x.kind === 'panel' && x.id === 'sheet'),
  );
  const lyricsLoaded = useLyricsStore((s) => s.loaded);
  const lyricsLineCount = useLyricsStore((s) => s.lines.length);
  const chordsLoaded = useChordsStore((s) => s.loaded);
  const chordCount = useChordsStore((s) => s.chords.length);

  // When the loaded song changes: scope per-song video minimize memory
  // (saved video chips for this song are restored from localStorage; the
  // previous song's video chips are dropped). Sheet music chip is pruned
  // synchronously when the new song has no `sheetMusicUrl`. Mixer and
  // lyrics chips persist by default — lyrics is pruned in a separate
  // effect once the lyrics store finishes loading (it loads async).
  useEffect(() => {
    const store = usePanelMinimizeStore.getState();
    store.setCurrentSongId(selectedSong?.id ?? null);
    if (!selectedSong?.sheetMusicUrl) store.restorePanel('sheet');
  }, [selectedSong?.id, selectedSong?.sheetMusicUrl]);

  // Prune the lyrics chip when the new song has no lyrics. Gated on
  // `loaded` so we don't false-fire during the brief empty window
  // between `clear()` and the fetch settling.
  useEffect(() => {
    if (lyricsLoaded && lyricsLineCount === 0) {
      usePanelMinimizeStore.getState().restorePanel('lyrics');
    }
  }, [lyricsLoaded, lyricsLineCount]);

  // Same for the chords chip.
  useEffect(() => {
    if (chordsLoaded && chordCount === 0) {
      usePanelMinimizeStore.getState().restorePanel('chords');
    }
  }, [chordsLoaded, chordCount]);

  const bandRoute = currentBand?.route ?? '';

  // The admin actions: the ribbon on desktop, the phone's menus otherwise.
  const adminProps = {
    setlistNavLinks: activeSetlist?.navLinks,
    songNavLinks: selectedSong?.navLinks,
    hasBand: !!currentBand,
    hasSong: !!selectedSong,
    hasSetlist: !!activeSetlist,
    songTitle: selectedSong?.title,
    setlistName: activeSetlist?.name,
    onManageMembers: () => setShowMembersModal(true),
    onEditBand: async () => {
      if (!(await closeOtherEditors())) return;
      // Its code first, so the swap lands on the editor, not an empty slot.
      await loadEditBandModal().catch(() => {});
      setShowEditBandModal(true);
    },
    onAddSong: () => navigate(`/${bandRoute}/admin/add-song`),
    onEditSong: () => selectedSong && navigate(`/${bandRoute}/admin/edit-song/${selectedSong.id}`),
    onTapMapEditor: async () => {
      if (!selectedSong) return;
      if (!(await closeOtherEditors('tapmap'))) return;
      openMarkerEditor(selectedSong.tapMap ?? []);
    },
    onChordsEditor: async () => {
      if (!selectedSong || !currentBand) return;
      if (!(await closeOtherEditors('chords'))) return;
      setShowEditBandModal(false);
      // The saved chords, not the store's: the store may lag a save made elsewhere.
      readDoc(`${currentBand.id}/songs/${selectedSong.id}/chords.json`)
        .then((r) => (r.ok ? r.json() : { chords: [] }))
        .then((data) => {
          const parsed = chordsDataSchema.safeParse(data);
          openChordsEditor(parsed.success ? parsed.data.chords : []);
        })
        .catch(() => openChordsEditor([]));
    },
    onLyricsEditor: async () => {
      if (!selectedSong || !currentBand) return;
      if (!(await closeOtherEditors('lyrics'))) return;
      setShowEditBandModal(false);
      readDoc(`${currentBand.id}/songs/${selectedSong.id}/lyrics.json`)
        .then((r) => (r.ok ? r.json() : { lines: [] }))
        .then((data) => openLyricsEditor(data.lines ?? []))
        .catch(() => openLyricsEditor([]));
    },
    onSheetMusicEditor: async () => {
      if (!selectedSong) return;
      if (!(await closeOtherEditors())) return;
      setNewScore(null);
      if (selectedSong.sheetMusicUrl) {
        setScoreEditor('full');
        return;
      }
      setShowEditBandModal(false);
      // Loaded first, so the start screen slides into the mixer's place in one movement.
      await loadScoreStartPanel();
      editorSwap(() => setScoreEditor('start'));
    },
    onDeleteSong: () => setShowDeleteModal(true),
    onAddSetlist: () => { setEditSetlistId(undefined); setCopySetlistId(undefined); setShowSetlistModal(true); },
    onEditSetlist: () => { if (activeSetlist) { setEditSetlistId(activeSetlist.id); setCopySetlistId(undefined); setShowSetlistModal(true); } },
    onCopySetlist: () => { if (activeSetlist) { setEditSetlistId(undefined); setCopySetlistId(activeSetlist.id); setShowSetlistModal(true); } },
    onDeleteSetlist: () => setShowDeleteSetlistModal(true),
    onViewAllSetlists: () => setShowViewAllSetlistsModal(true),
  };
  const phoneMenus = useMenus(adminProps, true);
  const phoneMenu = (id: MenuId) => phoneMenus.find((m) => m.id === id);
  const hasPlayer = useSongStore((s) => !!s.selectedSong || s.loading);
  // A tablet's mixer opens in a tray over the player, in place of speed's.
  const toggleTabletMixer = () => {
    hidePanel('speed');
    togglePanel('mixer');
  };
  const setupActions = useMemo(
    () => ({ onAddSetlist: adminProps.onAddSetlist, onInvite: () => setShowMembersModal(true) }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- onAddSetlist only sets state
    [],
  );

  return (
    <AudioEngineContext.Provider value={engine}>
      <SetupActionsContext.Provider value={setupActions}>
      <div
        // dvh, not vh: a phone in landscape gets this layout, and iOS's 100vh there is
        // taller than the visible screen, which scrolls the page and throws taps off.
        className="flex h-dvh flex-col overflow-hidden"
        style={{
          ...(theme?.vars as CSSProperties | undefined),
          backgroundColor: 'var(--band-bg, var(--color-page))',
          color: theme ? theme.ink : '#f3f4f6',
        }}
      >
        {/* Phones: everything above the docked player, which the mixer covers
            when it's open. Otherwise the wrapper isn't there to the layout. */}
        <div className={phoneHome ? 'relative flex min-h-0 flex-1 flex-col' : 'contents'}>
        {phoneHome
          ? (
            <PhoneHeader
              bandMenu={phoneMenu('band')}
              onSongs={tabletPortrait ? undefined : openSongs}
              // With no song open the list fills the page, with its own title.
              setlist={tabletPortrait && hasPlayer ? <SetlistBar setlistMenu={phoneMenu('setlist')} onSongs={() => showPanel('songs')} /> : undefined}
            />
          )
          : !phoneEditor && !phoneBandEditor && <BandHeader editorFocus={editorFocus} isDesktop={isDesktop} />}
        {/* First-run tour and control labels, in the band's colors. */}
        <OnboardingLayer editorOpen={editorFocus || showEditBandModal} />
        <SetupLayer
          onTapMap={adminProps.onTapMapEditor}
          onChords={adminProps.onChordsEditor}
          onLyrics={adminProps.onLyricsEditor}
          membersOpen={membersOpen}
        />
        {membersOpen && currentBand && (
          <MembersModal
            bandId={currentBand.id}
            bandName={currentBand.name}
            onClose={() => { setShowMembersModal(false); setFromRequestsLink(false); }}
          />
        )}

        {/* Some songs locked: the band's plan doesn't cover them (docs: locked-songs-plan). */}
        {!editorFocus && <LockedSongsNotice />}

        {/* A song just added: its optional beat map, lyrics, chords and sheet
            music, one at a time, each skippable. */}
        <NewSongStepsLayer
          editorOpen={editorFocus || scoreEditor !== null}
          isDesktop={isDesktop}
          openers={{
            tapmap: adminProps.onTapMapEditor,
            lyrics: adminProps.onLyricsEditor,
            chords: adminProps.onChordsEditor,
            sheet: adminProps.onSheetMusicEditor,
          }}
        />

        {/* Admin toolbar: setlist, song and band menus, each with what you
            may do there (and its links). Phones get the same from their
            own menus. */}
        {!editorFocus && !!currentBand && isDesktop && !phoneHome && <AdminRibbon {...adminProps} />}

        {/* Song loader (headless — runs effects only) */}
        <SongList />

        {phoneHome ? (
          <>
            {tabletPortrait ? (
              <TabletHome
                setlistMenu={phoneMenu('setlist')}
                onAddSong={adminProps.onAddSong}
                onEditSetlist={adminProps.onEditSetlist}
                onAddSetlist={adminProps.onAddSetlist}
                onManageSetlists={adminProps.onViewAllSetlists}
                onInvite={() => setShowMembersModal(true)}
              />
            ) : (
              <PhoneHome
                setlistMenu={phoneMenu('setlist')}
                onAddSong={adminProps.onAddSong}
                onEditSetlist={adminProps.onEditSetlist}
                onAddSetlist={adminProps.onAddSetlist}
                onManageSetlists={adminProps.onViewAllSetlists}
                onInvite={() => setShowMembersModal(true)}
              />
            )}
            {songsOpen && (
              <PhonePanelContext.Provider value="songs">
                <PhoneSongs
                  // On a tablet it slides in from the side, and stays until a
                  // song is chosen (with none open, the list is on the page too).
                  from={tabletPortrait ? 'left' : 'bottom'}
                  reading={tabletPortrait ? hasPlayer : reading}
                  onClose={() => hidePanel('songs')}
                  setlistMenu={phoneMenu('setlist')}
                  onAddSong={adminProps.onAddSong}
                  onEditSetlist={adminProps.onEditSetlist}
                  onAddSetlist={adminProps.onAddSetlist}
                  onManageSetlists={adminProps.onViewAllSetlists}
                />
              </PhonePanelContext.Provider>
            )}
            {tabletPortrait && <TabletMixerTray open={mixerOpen} onClose={() => hidePanel('mixer')} />}
            {mixerOpen && !tabletPortrait && (
              <PhonePanelContext.Provider value="mixer">
                <PhoneMixer onClose={() => hidePanel('mixer')} />
              </PhonePanelContext.Provider>
            )}
            <PhoneSpeed open={speedOpen} onClose={closeSpeed} />
          </>
        ) : phoneEditor ? (
          markerEditorOpen ? <MarkerEditorModal /> : lyricsEditorOpen ? <LyricsEditorModal /> : <ChordsEditorModal />
        ) : phoneBandEditor && currentBand ? (
          <Suspense fallback={null}>
            <EditBandModal band={currentBand} onClose={() => setShowEditBandModal(false)} onDeleteBand={() => setShowDeleteBandModal(true)} />
          </Suspense>
        ) : (
        <>
        {/* Transport controls */}
        <TransportBar />

        {/* Everything under the transport scrolls as one column, so a tall
            score (many instruments) can be scrolled past to the mixer below
            it instead of squeezing the mixer out of view. The editors fill
            it (flex-1 min-h-0) and scroll themselves, as before. */}
        <div className="flex-1 min-h-0 flex flex-col overflow-y-auto">
          {/* Timestamp notes — sticky-note pop-ups anchored to playhead-windowed timestamps */}
          {!editorFocus && !showEditBandModal && !sheetFullViewOpen && <NotesLayer />}

          {/* Chord lane: below notes, above lyrics. On desktop the current
              chord starts on the lyric reading point. Under the chords
              editor it previews the draft. */}
          {!markerEditorOpen && !lyricsEditorOpen && !showScoreStart && !showEditBandModal && (
            <ChordLane overrideChords={chordsEditorOpen ? editorChords : undefined} />
          )}

          {/* Lyrics display \u2014 hidden when the tapMap or band editors
              occupy the page. Stays visible under the lyrics editor so
              the admin can sync against the live karaoke view. */}
          {!markerEditorOpen && !showScoreStart && !showEditBandModal && !(lyricsEditorOpen && lyricsEditorMode === 'lyrics') && (
            <LyricsDisplay
              overrideLines={lyricsEditorOpen ? editorLines : undefined}
              only={lyricsEditorOpen || chordsEditorOpen ? 'desktop' : undefined}
            />
          )}

          {/* Sheet music: the scrolling strip. Hidden under any of the on-page
              editors to give the editor full vertical space. */}
          {!editorFocus && !showEditBandModal && !sheetMinimized && (
            <ScrollingScore />
          )}

          {/* Editor replaces mixer when open */}
          {markerEditorOpen ? (
            <MarkerEditorModal />
          ) : lyricsEditorOpen ? (
            <LyricsEditorModal />
          ) : chordsEditorOpen ? (
            <ChordsEditorModal />
          ) : showScoreStart && selectedSong ? (
            <Suspense fallback={null}>
              <ScoreStartPanel
                song={selectedSong}
                onOpen={(score) => { setNewScore(score); setScoreEditor('full'); }}
                onClose={() => editorSwap(() => setScoreEditor(null))}
              />
            </Suspense>
          ) : showEditBandModal && currentBand ? (
            <Suspense fallback={null}>
              <EditBandModal band={currentBand} onClose={() => setShowEditBandModal(false)} onDeleteBand={() => setShowDeleteBandModal(true)} />
            </Suspense>
          ) : !selectedSong ? (
            <NoSongState onInvite={() => setShowMembersModal(true)} onEditSetlist={adminProps.onEditSetlist} />
          ) : (
            <MixerPanel />
          )}
        </div>
        </>
        )}
        </div>
        {phoneHome && hasPlayer && (
          <PhoneDock
            songMenu={phoneMenu('song')}
            speedOpen={speedOpen}
            onSpeed={() => { if (tabletPortrait) hidePanel('mixer'); togglePanel('speed'); }}
            onMixer={tabletPortrait ? toggleTabletMixer : () => { hidePanel('speed'); showPanel('mixer'); }}
            mixerShown={tabletPortrait ? mixerOpen : undefined}
            onSongs={openSongs}
          />
        )}
      </div>
      {scoreEditor === 'full' && selectedSong && currentBand && (
        <Suspense fallback={null}>
          <ScoreEditorPanel
            bandId={currentBand.id}
            song={selectedSong}
            newScore={newScore ?? undefined}
            onClose={() => { setScoreEditor(null); setNewScore(null); }}
          />
        </Suspense>
      )}
      {showDeleteModal && selectedSong && (
        <DeleteSongModal
          songId={selectedSong.id}
          songTitle={selectedSong.title}
          onClose={() => setShowDeleteModal(false)}
        />
      )}
      {showSetlistModal && (
        <Suspense fallback={null}>
          <SetlistModal
            setlistId={editSetlistId}
            copyFromSetlistId={copySetlistId}
            onClose={() => { setShowSetlistModal(false); setEditSetlistId(undefined); setCopySetlistId(undefined); }}
          />
        </Suspense>
      )}
      {showDeleteSetlistModal && activeSetlist && (
        <Suspense fallback={null}>
          <DeleteSetlistModal
            setlistId={activeSetlist.id}
            setlistName={activeSetlist.name}
            onClose={() => setShowDeleteSetlistModal(false)}
          />
        </Suspense>
      )}
      {showViewAllSetlistsModal && (
        <Suspense fallback={null}>
          <ViewAllSetlistsModal
            onClose={() => setShowViewAllSetlistsModal(false)}
            onEdit={(id) => {
              // The editor sits beneath this list, so close the list first.
              setShowViewAllSetlistsModal(false);
              setEditSetlistId(id);
              setCopySetlistId(undefined);
              setShowSetlistModal(true);
            }}
            onShare={currentBand && canInvite
              ? (s) => copyItemGuestLink(currentBand.id, 'setlist', s.id)
              : undefined}
          />
        </Suspense>
      )}
      {showDeleteBandModal && currentBand && (
        <Suspense fallback={null}>
          <DeleteBandModal band={currentBand} onClose={() => setShowDeleteBandModal(false)} />
        </Suspense>
      )}
      {selectedSong?.videos && selectedSong.videos.length > 0 && (
        <SongVideo
          videos={selectedSong.videos}
          admin={canEditContent}
          bandId={currentBand?.id}
        />
      )}
      <MinimizedRibbon />
      <UndoToast />
      {/* Not for guests: their access doesn't carry over to the home screen app. */}
      {signedIn && <HomeScreenOffer />}
      </SetupActionsContext.Provider>
    </AudioEngineContext.Provider>
  );
}
