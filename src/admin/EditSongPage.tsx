import { useReducer, useEffect, useMemo, useRef, useState, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { editSongReducer, initialEditState, isDirty } from './editSongReducer';
import { songConfigSchema } from '../config/schema';
import { detectStem, isAudioFile, isUntouchedStem, oversizedStemsMessage } from './utils/stemDetection';
import { loadDefaultMixerTemplate } from '../store/mixerTemplateStore';
import { applyTemplateToConfig } from '../utils/mixerTemplates';
import { getAudioInfo } from './utils/audioConvert';
import { uploadFileWithProgress } from './utils/uploadWithProgress';
import { uploadStems, waitForStems, type StemJobState } from './utils/stemJobs';
import { StemProgress } from './components/StemProgress';
import { PageLoader } from '../components/ui/Loading';
import { prepareSheetMusicUpload, sheetMusicConfigFields, uploadMsczForConversion } from './utils/sheetMusic';
import { SheetMusicUploader } from './SheetMusicUploader';
import { slugify } from '../utils/deriveId';
import { dedupeSlug } from '../utils/dedupeSlug';
import { generateId } from '../utils/generateId';
import { parseYouTubeId } from '../utils/parseYouTubeId';
import { useBandStore } from '../store/bandStore';
import { useSongStore } from '../store/songStore';
import { useSetlistStore } from '../store/setlistStore';
import type { StemConfig, StemGroupConfig } from '../audio/types';
import { TagInput } from './TagInput';
import { SongKeyInput } from './SongKeyInput';
import { StemColorPicker } from './StemColorPicker';
import { MixerOrderEditor, shouldShowMixerOrderEditor } from './components/MixerOrderEditor';
import { confirmDiscard, toast } from '../store/dialogStore';
import { fetchDoc, saveDoc } from '../utils/docRevs';
import { reportLimit } from '../utils/planLimit';
import { CloseButton, PageBar } from '../components/phone/PageBar';
import { onlineOrSay } from '../offline/connectivity';

const groupColors = [
  '#ef4444', '#f97316', '#eab308', '#22c55e', '#3b82f6',
  '#8b5cf6', '#ec4899', '#14b8a6',
];

function toKebab(str: string): string {
  return str.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

export default function EditSongPage() {
  const { songId = '', bandSlug = '' } = useParams();
  const navigate = useNavigate();
  const currentBand = useBandStore((s) => s.currentBand);
  const manifest = useSongStore((s) => s.manifest);
  const setManifest = useSongStore((s) => s.setManifest);
  const activeSetlist = useSetlistStore((s) => s.activeSetlist);
  const setActiveSetlist = useSetlistStore((s) => s.setActiveSetlist);
  const [state, dispatch] = useReducer(editSongReducer, initialEditState);
  const [loadError, setLoadError] = useState<string | null>(null);
  // Tracks stems added in this edit session. `channels` is captured at
  // add-time so the UI can offer a mono/stereo choice (matching the wizard)
  // without re-decoding the file on every render.
  const [newStemFiles] = useState(() => new Map<string, { file: File; channels: number }>());
  /** Per-stem upload and transcode progress for new stem files, while saving. */
  const [stemStates, setStemStates] = useState<StemJobState[] | null>(null);
  // Sheet music file staged this session but not yet uploaded. Saved
  // during handleSave via /api/r2/presign + PUT; cleared on success.
  const [newSheetMusicFile, setNewSheetMusicFile] = useState<File | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Drag-to-reorder state
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [dropIdx, setDropIdx] = useState<number | null>(null);

  // Group creation state
  const [groupLabel, setGroupLabel] = useState('');
  const [groupColor, setGroupColor] = useState(groupColors[0]);
  const [selectedStemIds, setSelectedStemIds] = useState<Set<string>>(new Set());

  // Nav link creation state
  const [newLinkTitle, setNewLinkTitle] = useState('');
  const [newLinkUrl, setNewLinkUrl] = useState('');

  // Video creation state
  const [newVideoUrl, setNewVideoUrl] = useState('');
  const [addingVideo, setAddingVideo] = useState(false);

  const handleAddVideo = useCallback(async () => {
    const videoId = parseYouTubeId(newVideoUrl);
    if (!videoId) return;
    setAddingVideo(true);
    let title: string | undefined;
    try {
      const res = await fetch(
        `https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=${videoId}&format=json`,
      );
      if (res.ok) {
        const data = await res.json();
        if (typeof data.title === 'string') title = data.title;
      }
    } catch {
      // oEmbed lookup failed; admin can fill in the title manually below.
    }
    dispatch({
      type: 'ADD_VIDEO',
      video: {
        id: generateId(),
        videoId,
        title,
        offsetSeconds: 0,
        addedAt: new Date().toISOString(),
      },
    });
    setNewVideoUrl('');
    setAddingVideo(false);
  }, [newVideoUrl]);

  // Nav link drag-to-reorder state
  const [linkDragIdx, setLinkDragIdx] = useState<number | null>(null);
  const [linkDropIdx, setLinkDropIdx] = useState<number | null>(null);
  const onLinkDragStart = (idx: number) => setLinkDragIdx(idx);
  const onLinkDragOver = (e: React.DragEvent, idx: number) => { e.preventDefault(); setLinkDropIdx(idx); };
  const onLinkDragEnd = () => {
    if (linkDragIdx !== null && linkDropIdx !== null && linkDragIdx !== linkDropIdx) {
      dispatch({ type: 'MOVE_NAV_LINK', from: linkDragIdx, to: linkDropIdx });
    }
    setLinkDragIdx(null);
    setLinkDropIdx(null);
  };

  const ensureProtocol = (url: string) =>
    url && !/^https?:\/\//i.test(url) ? `http://${url}` : url;

  // Load config on mount (only once — skip if already loaded)
  const configLoaded = useRef(false);
  useEffect(() => {
    if (configLoaded.current) return;
    if (!songId || !currentBand) { if (!songId) setLoadError('No song ID in URL'); return; }
    // Locked songs (docs: locked-songs-plan) can't be changed; the server refuses the save too.
    if (useSongStore.getState().manifest?.songs.find((s) => s.id === songId)?.locked) {
      setLoadError('This song is locked, so it can’t be changed. The band’s plan doesn’t cover it.');
      return;
    }
    (async () => {
      try {
        const configRes = await fetchDoc(`${currentBand.id}/songs/${songId}/config.json`);
        if (!configRes.ok) { setLoadError(`Song "${songId}" config not found`); return; }
        const config = songConfigSchema.parse(await configRes.json());
        dispatch({ type: 'INIT', config });
        configLoaded.current = true;
      } catch (err: any) {
        setLoadError(err.message ?? 'Failed to load config');
      }
    })();
  }, [songId, currentBand]);

  // Dirty-state warning
  useEffect(() => {
    if (!isDirty(state) && !newSheetMusicFile) return;
    const handler = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [state, newSheetMusicFile]);

  const handleBack = useCallback(async () => {
    const dirty = isDirty(state) || !!newSheetMusicFile;
    if (dirty && !(await confirmDiscard())) return;
    navigate(`/${bandSlug}`);
  }, [state, newSheetMusicFile, navigate, bandSlug]);

  // Stem reorder handlers
  const onStemDragStart = (idx: number) => setDragIdx(idx);
  const onStemDragOver = (e: React.DragEvent, idx: number) => {
    e.preventDefault();
    setDropIdx(idx);
  };
  const onStemDragEnd = () => {
    if (dragIdx !== null && dropIdx !== null && dragIdx !== dropIdx) {
      dispatch({ type: 'MOVE_STEM', from: dragIdx, to: dropIdx });
    }
    setDragIdx(null);
    setDropIdx(null);
  };

  // Add stem via file input
  const handleAddStemFile = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file || !isAudioFile(file.name)) return;
      const tooBig = oversizedStemsMessage([file]);
      if (tooBig) { toast(tooBig, 'error'); return; }
      const detected = detectStem(file.name);
      // Deduplicate ID against existing stems
      const existingIds = new Set(state.config?.stems.map((s) => s.id) ?? []);
      let id = detected.id;
      let suffix = 2;
      while (existingIds.has(id)) { id = `${detected.id}-${suffix++}`; }

      let channels = 1;
      try {
        const info = await getAudioInfo(file);
        channels = info.channels;
      } catch {
        // Decoding failed (unsupported codec / corrupt file). Fall back to mono;
        // the stereo toggle just won't render.
      }

      const stem: StemConfig = {
        id,
        label: detected.label,
        file: file.name,
        defaultVolume: detected.defaultVolume,
        defaultPan: detected.defaultPan,
        color: detected.color,
      };
      newStemFiles.set(id, { file, channels });
      dispatch({ type: 'ADD_STEM', stem });
    },
    [state.config, newStemFiles],
  );

  // Finalize a newly-added stem's id from its label on blur. Doing this on
  // every keystroke churns the row's React key (`stem.id + i`) and the
  // label input loses focus; blur is the natural finalize point. Existing
  // stems keep their id — renaming one would orphan the R2 audio.
  const finalizeStemIdFromLabel = useCallback(
    (index: number, stem: StemConfig) => {
      if (!newStemFiles.has(stem.id)) return;
      const base = toKebab(stem.label);
      if (!base) return;
      const otherIds = new Set(
        (state.config?.stems ?? []).filter((_, i) => i !== index).map((s) => s.id),
      );
      let newId = base;
      let n = 2;
      while (otherIds.has(newId)) newId = `${base}-${n++}`;
      if (newId === stem.id) return;

      const entry = newStemFiles.get(stem.id);
      if (entry) {
        newStemFiles.delete(stem.id);
        newStemFiles.set(newId, entry);
      }
      dispatch({ type: 'UPDATE_STEM', index, updates: { id: newId } });
    },
    [state.config, newStemFiles],
  );

  // Group helpers
  const config = state.config;
  const assignedStemIds = new Set((config?.groups ?? []).flatMap((g) => g.stemIds));
  const availableStems = (config?.stems ?? []).filter((s) => !assignedStemIds.has(s.id));
  const canAddGroup = groupLabel.trim() !== '' && selectedStemIds.size > 0;

  const handleAddGroup = () => {
    const id = groupLabel.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const group: StemGroupConfig = {
      id,
      label: groupLabel.trim(),
      color: groupColor,
      stemIds: Array.from(selectedStemIds),
    };
    dispatch({ type: 'ADD_GROUP', group });
    setGroupLabel('');
    setSelectedStemIds(new Set());
    setGroupColor(groupColors[((config?.groups ?? []).length + 1) % groupColors.length]);
  };

  const toggleStem = (stemId: string) => {
    setSelectedStemIds((prev) => {
      const next = new Set(prev);
      if (next.has(stemId)) next.delete(stemId);
      else next.add(stemId);
      return next;
    });
  };

  // Slugs of *other* songs in this band — used for auto-derive dedup
  // and inline collision detection.
  const takenSlugs = useMemo(() => {
    return new Set(
      (manifest?.songs ?? [])
        .filter((s) => s.id !== config?.id)
        .map((s) => s.slug)
        .filter((x): x is string => !!x),
    );
  }, [manifest, config?.id]);
  const slugCollides = !!config?.slug && takenSlugs.has(slugify(config.slug));

  // Save. A staged sheet-music file lives outside the reducer's config
  // (it's held in local useState until upload), so picking one wouldn't
  // flip `isDirty` on its own — include it explicitly or the Save button
  // stays disabled on add/replace. Remove clears config.sheetMusicUrl
  // via dispatch and flips dirty the normal way.
  const validation = config ? songConfigSchema.safeParse(config) : null;
  const canSave = (isDirty(state) || !!newSheetMusicFile) && validation?.success && !state.saving && !slugCollides;

  const handleSave = async () => {
    if (!config || !currentBand) return;
    if (!onlineOrSay()) return;
    dispatch({ type: 'SET_SAVING', saving: true });
    try {
      const oldId = state.original!.id;
      const newId = config.id;
      const idChanged = oldId !== newId;

      // Normalize the slug at the save boundary. The reducer stores a
      // permissive live-edited form (trailing hyphens allowed while
      // typing); strip edges here so what lands on R2 is the canonical
      // slug.
      const normalizedSlug = config.slug ? slugify(config.slug) : undefined;

      // Start from the current config; rebind if transcode rewrites filenames
      // so the POST below doesn't send stale extensions (e.g. .wav when R2
      // actually stores .opus, which 404s the player on reload).
      let configToSave: typeof config = { ...config, slug: normalizedSlug };

      // Upload new stem files using OLD id (files still at old location),
      // straight to storage; the server's job queue transcodes each to the
      // canonical `${stemId}.opus` (Phase 9), so config.stems[].file matches.
      if (newStemFiles.size > 0) {
        setStemStates(null);
        const { states } = await uploadStems(
          currentBand.id,
          oldId,
          [...newStemFiles].map(([stemId, { file }]) => ({ stemId, file })),
          config.normalizeStems ?? true,
          setStemStates,
        );
        const final = await waitForStems(currentBand.id, oldId, states, setStemStates);
        if (final.some((st) => st.phase === 'failed')) {
          throw new Error('Some stems couldn’t be prepared (see below). Save again to retry, or choose a different file.');
        }

        // Update new-stem filenames to the canonical opus; existing stems
        // keep whatever the saved config already had.
        const updatedStems = config.stems.map((stem) => ({
          ...stem,
          file: newStemFiles.has(stem.id) ? `${stem.id}.opus` : stem.file,
        }));
        configToSave = { ...config, stems: updatedStems };
        // New tracks still at their starting gain and pan take the band's
        // starred mixer template, matched by name.
        const template = await loadDefaultMixerTemplate(currentBand.id);
        if (template) {
          configToSave = applyTemplateToConfig(configToSave, template, {
            stem: (stem) => newStemFiles.has(stem.id) && isUntouchedStem(stem),
            group: () => false,
          });
        }
        dispatch({ type: 'INIT', config: configToSave });
        dispatch({ type: 'SET_UPLOAD_PROGRESS', progress: null });
      }

      // Upload new sheet music, if any. Uses the same oldId path as stems
      // so a concurrent id-rename picks up the file via the /rename copy.
      // Two paths depending on format:
      // - `.mxl` / `.musicxml` / `.xml` → presigned PUT straight to R2;
      //   plain XML gets zipped to MXL client-side (20–50× smaller).
      // - `.mscz` → POSTed to the server-side conversion endpoint, which
      //   shells out to the `mscore` CLI and writes `score.mxl` on R2.
      if (newSheetMusicFile) {
        const prepared = await prepareSheetMusicUpload(newSheetMusicFile);
        if (!prepared) throw new Error('Unsupported sheet music file type');
        if (prepared.mode === 'server-convert') {
          const { file, filename } = prepared;
          dispatch({ type: 'SET_UPLOAD_PROGRESS', progress: {
            fileIndex: 0, fileCount: 1, bytesSent: 0, bytesTotal: file.size,
          }});
          await uploadMsczForConversion(currentBand.id, oldId, file, filename, (bytesSent, bytesTotal) => {
            dispatch({ type: 'SET_UPLOAD_PROGRESS', progress: {
              fileIndex: 0, fileCount: 1, bytesSent, bytesTotal,
            }});
          });
          dispatch({ type: 'SET_UPLOAD_PROGRESS', progress: null });
        } else {
          const { blob, filename } = prepared;
          const presignRes = await fetch('/api/r2/presign', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ bandId: currentBand.id, songId: oldId, files: [filename], sizes: [blob.size] }),
          });
          if (!presignRes.ok) {
            const err = await presignRes.json().catch(() => ({}));
            reportLimit('/api/r2/presign', presignRes.status, err, currentBand.id);
            throw new Error(err.error ?? 'Sheet music presign failed');
          }
          const { urls, contentTypes } = (await presignRes.json()) as {
            urls: Record<string, string>;
            contentTypes: Record<string, string>;
          };
          const putUrl = urls[filename];
          if (!putUrl) throw new Error('Sheet music presign returned no URL');
          dispatch({ type: 'SET_UPLOAD_PROGRESS', progress: {
            fileIndex: 0, fileCount: 1, bytesSent: 0, bytesTotal: blob.size,
          }});
          await uploadFileWithProgress(putUrl, blob, contentTypes[filename], (bytesSent, bytesTotal) => {
            dispatch({ type: 'SET_UPLOAD_PROGRESS', progress: {
              fileIndex: 0, fileCount: 1, bytesSent, bytesTotal,
            }});
          });
          dispatch({ type: 'SET_UPLOAD_PROGRESS', progress: null });
        }
        const fields = sheetMusicConfigFields(prepared);
        configToSave = { ...configToSave, ...fields };
        dispatch({ type: 'SET_SHEET_MUSIC', fields });
      }

      // Save config to R2 (persisted before rename)
      await saveDoc(
        `${currentBand.id}/songs/${oldId}/config.json`,
        `/api/bands/${currentBand.id}/songs/${oldId}/config`,
        { ...configToSave, id: oldId },
      );

      if (idChanged) {
        // Rename: copies R2 objects, updates discography/registry
        const renameRes = await fetch(`/api/bands/${currentBand.id}/songs/${oldId}/rename`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ newId }),
        });
        if (!renameRes.ok) {
          const err = await renameRes.json();
          throw new Error(err.error ?? 'Rename failed');
        }
      } else if (
        state.original &&
        (config.title !== state.original.title ||
          config.artist !== state.original.artist ||
          config.slug !== state.original.slug)
      ) {
        // Title / artist / slug changed but ID stayed the same —
        // update discography so the manifest's slug entry matches
        // the config. Without this, visiting `#{slug}` after an
        // edit falls through because the manifest still carries
        // the old slug (or none, for legacy songs).
        // overwrite:true because we're replacing the existing entry.
        await fetch(`/api/bands/${currentBand.id}/songs/discography`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: config.id,
            ...(config.slug ? { slug: config.slug } : {}),
            title: config.title,
            artist: config.artist,
            audioBasePath: `${import.meta.env.VITE_R2_PUBLIC_URL}/${currentBand.id}/songs/${config.id}`,
            overwrite: true,
          }),
        });
      }

      // Clean up orphaned sheet-music file. If the user removed or
      // replaced the score with a file of a different name, the old
      // one is now unreferenced in config.json but still sitting on R2.
      // Runs AFTER the rename (if any) so it targets the song's current
      // folder — the rename copies the whole folder, so the orphan
      // follows the song to its new location.
      // The same goes for the original MuseScore file kept next to it.
      const stillUsed = new Set([configToSave.sheetMusicUrl, configToSave.sheetMusicMsczUrl]);
      const orphans = [state.original?.sheetMusicUrl, state.original?.sheetMusicMsczUrl]
        .filter((f): f is string => !!f && !stillUsed.has(f));
      for (const orphan of orphans) {
        const finalId = idChanged ? newId : oldId;
        // Fire-and-forget — don't fail the save if cleanup fails; the
        // config is already authoritative and the orphan is harmless.
        fetch(
          `/api/bands/${currentBand.id}/songs/${finalId}/file/${encodeURIComponent(orphan)}`,
          { method: 'DELETE' },
        ).catch(() => { /* leave orphan on R2 rather than break save */ });
      }

      newStemFiles.clear();
      setNewSheetMusicFile(null);
      dispatch({ type: 'SET_SAVE_SUCCESS' });
      dispatch({ type: 'RESET_DIRTY' });

      if (idChanged) {
        // Update song manifest: replace old entry with new id
        if (manifest) {
          setManifest({
            songs: manifest.songs.map((s) =>
              s.id === oldId
                ? { ...s, id: newId, slug: config.slug, title: config.title, artist: config.artist, audioBasePath: `${import.meta.env.VITE_R2_PUBLIC_URL}/${currentBand.id}/songs/${newId}` }
                : s,
            ),
          });
        }

        // Update active setlist if it references the renamed song
        if (activeSetlist) {
          setActiveSetlist({
            ...activeSetlist,
            entries: activeSetlist.entries.map((e) =>
              e.type === 'song' && e.songId === oldId ? { ...e, songId: newId } : e,
            ),
          });
        }

        window.history.replaceState(null, '', `/${bandSlug}/admin/edit-song/${newId}`);
      } else if (
        manifest && state.original &&
        (config.title !== state.original.title ||
          config.artist !== state.original.artist ||
          config.slug !== state.original.slug)
      ) {
        // Title / artist / slug changed without ID change — update manifest
        setManifest({
          songs: manifest.songs.map((s) =>
            s.id === config.id ? { ...s, slug: config.slug, title: config.title, artist: config.artist } : s,
          ),
        });
      }
    } catch (err: any) {
      dispatch({ type: 'SET_ERROR', error: err.message ?? 'Save failed' });
    }
  };

  // Loading / error states
  if (loadError) {
    return (
      <div className="min-h-screen bg-page text-gray-100 p-8">
        <div className="max-w-2xl mx-auto space-y-4">
          <h1 className="text-2xl font-bold">Edit song</h1>
          <div className="bg-red-900/30 border border-red-700 rounded p-3 text-sm text-red-300">{loadError}</div>
          <button onClick={handleBack} className="text-sm text-gray-400 hover:text-gray-200">&larr; Back to app</button>
        </div>
      </div>
    );
  }

  if (!config) {
    return <PageLoader caption="Loading the song" />;
  }

  const openAlign = async () => {
    if ((isDirty(state) || newSheetMusicFile) && !(await confirmDiscard())) return;
    navigate(`/${bandSlug}/admin/align/${config.id}`);
  };

  return (
    <div className="min-h-screen bg-page text-gray-100">
      <PageBar
        center
        lead={<CloseButton label="Back to the band" onClick={handleBack} />}
        title="Edit song"
        subtitle={config.title}
        trail={<button type="button" onClick={openAlign} className="h-11 shrink-0 rounded-full bg-gray-800 px-4 text-[15px] font-semibold active:bg-gray-700">Align</button>}
      />
      {/* Header */}
      <header className="px-4 py-3 border-b border-gray-700 flex items-center gap-4 max-md:hidden">
        <button onClick={handleBack} className="text-sm text-gray-400 hover:text-gray-200">
          &larr; Back to app
        </button>
        <h1 className="text-lg font-semibold">Edit song</h1>
        <span className="text-sm text-gray-500 font-mono">{config.id}</span>
        <button
          onClick={openAlign}
          className="ml-auto text-sm px-3 py-1 bg-gray-800 border border-gray-700 hover:bg-gray-700 rounded text-gray-200"
        >
          Align stems
        </button>
      </header>

      <main className="max-w-2xl mx-auto px-4 py-6 space-y-8">
        {/* Metadata */}
        <section className="space-y-4">
          <h2 className="text-xl font-semibold">Metadata</h2>
          <div className="grid grid-cols-2 gap-4">
            <label className="space-y-1">
              <span className="text-sm text-gray-400">Title</span>
              <input
                type="text"
                value={config.title}
                onChange={(e) => dispatch({ type: 'SET_TITLE', title: e.target.value, takenSlugs })}
                className="w-full bg-gray-800 border border-gray-600 rounded px-3 py-2 text-gray-100 focus:outline-none focus:border-blue-500"
              />
            </label>
            <label className="space-y-1">
              <span className="text-sm text-gray-400">Artist</span>
              <input
                type="text"
                value={config.artist}
                onChange={(e) => dispatch({ type: 'SET_ARTIST', artist: e.target.value })}
                className="w-full bg-gray-800 border border-gray-600 rounded px-3 py-2 text-gray-100 focus:outline-none focus:border-blue-500"
              />
            </label>
            <label className="space-y-1">
              <span className="text-sm text-gray-400">Key</span>
              <SongKeyInput
                value={config.key}
                onChange={(key) => dispatch({ type: 'SET_KEY', key })}
              />
            </label>
            <div className="space-y-1">
              <span className="text-sm text-gray-400">Duration</span>
              <p className="px-3 py-2 text-gray-400">{Math.floor(config.durationSeconds / 60)}:{Math.floor(config.durationSeconds % 60).toString().padStart(2, '0')}</p>
            </div>
          </div>

          <div className="space-y-1">
            <span className="text-sm text-gray-400">Tags</span>
            <TagInput
              tags={config.tags ?? []}
              onChange={(tags) => dispatch({ type: 'SET_TAGS', tags })}
            />
            <p className="mt-1 text-xs text-gray-500">Each tag is also a collection the band can browse, like “christmas” or “wedding”.</p>
          </div>

          <label className="space-y-1 block">
            <span className="text-sm text-gray-400">
              Song link{' '}
              <span className="text-gray-600 text-xs">
                (lowercase, numbers, hyphens)
              </span>
            </span>
            <div className={`flex items-center gap-0 w-full bg-gray-800 border rounded focus-within:border-blue-500 ${slugCollides ? 'border-red-500' : 'border-gray-600'}`}>
              <span className="pl-3 py-2 text-gray-500 font-mono text-sm select-none whitespace-nowrap">
                /{bandSlug}?song=
              </span>
              <input
                type="text"
                value={config.slug ?? ''}
                onChange={(e) => dispatch({ type: 'SET_SLUG', slug: e.target.value })}
                className="flex-1 min-w-0 bg-transparent border-0 rounded-r px-1 py-2 text-gray-100 font-mono text-sm focus:outline-none"
                placeholder={dedupeSlug(slugify(config.title || 'Song title'), takenSlugs)}
              />
            </div>
            {slugCollides && (
              <p className="mt-1 text-xs text-red-400">Another song already uses this link.</p>
            )}
          </label>

          <SheetMusicUploader
            currentUrl={config.sheetMusicUrl}
            pendingFile={newSheetMusicFile}
            onSelect={(file) => setNewSheetMusicFile(file)}
            onDiscardPending={() => setNewSheetMusicFile(null)}
            onRemoveExisting={() => dispatch({ type: 'SET_SHEET_MUSIC', fields: { sheetMusicUrl: undefined, sheetMusicMsczUrl: undefined, sheetMusicModified: undefined } })}
            disabled={state.saving}
          />
          {(config.sheetMusicUrl || newSheetMusicFile) && (
            <label className="flex items-center gap-2 text-xs text-gray-400 cursor-pointer">
              <input
                type="checkbox"
                checked={!!config.repeatAfterDcDs}
                onChange={(e) => dispatch({ type: 'SET_REPEAT_AFTER_DC_DS', value: e.target.checked })}
                disabled={state.saving}
                className="accent-blue-500"
              />
              <span>Repeat internal sections after D.C. / D.S.</span>
            </label>
          )}

          {state.original && config.id !== state.original.id && (
            <div className="bg-yellow-900/30 border border-yellow-700 rounded p-3 text-sm text-yellow-300">
              Song ID will change: <code className="font-mono">{state.original.id}</code> &rarr; <code className="font-mono">{config.id}</code>
              <br />
              This will move all files and update all references.
            </div>
          )}
        </section>

        {/* Stems */}
        <section className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-xl font-semibold">Stems</h2>
            <span className="text-sm text-gray-400">{config.stems.length} stems</span>
          </div>

          <div className="space-y-3">
            {config.stems.map((stem, i) => (
              <div
                key={stem.id + i}
                draggable
                onDragStart={() => onStemDragStart(i)}
                onDragOver={(e) => onStemDragOver(e, i)}
                onDragEnd={onStemDragEnd}
                className={`bg-gray-800 rounded-lg p-3 space-y-2 transition-opacity ${
                  dragIdx === i ? 'opacity-40' : ''
                } ${dropIdx === i && dragIdx !== null ? 'ring-1 ring-blue-500' : ''}`}
              >
                <div className="flex items-center gap-3">
                  <span className="text-gray-600 cursor-grab active:cursor-grabbing select-none" title="Drag to reorder">
                    &#x2630;
                  </span>
                  {newStemFiles.has(stem.id) ? (
                    // New stem — match the wizard's circular color + stereo
                    // toggle style so the pair reads as one group.
                    <div className="shrink-0 flex items-center">
                      <StemColorPicker
                        value={stem.color}
                        onChange={(color) => dispatch({ type: 'UPDATE_STEM', index: i, updates: { color } })}
                      >
                        <div className="w-6 h-6 rounded-full border-2 border-gray-600" style={{ backgroundColor: stem.color }} />
                      </StemColorPicker>
                      {(newStemFiles.get(stem.id)?.channels ?? 0) >= 2 && (
                        <button
                          onClick={() => dispatch({ type: 'UPDATE_STEM', index: i, updates: { stereo: !stem.stereo } })}
                          className="-ml-2"
                          title={stem.stereo ? 'Stereo. Click for mono.' : 'Mono. Click for stereo.'}
                          aria-label={stem.stereo ? 'Stereo. Click for mono.' : 'Mono. Click for stereo.'}
                        >
                          <div
                            className="w-6 h-6 rounded-full border-2 border-gray-600"
                            style={{
                              backgroundColor: stem.stereo ? stem.color : 'transparent',
                              borderColor: stem.stereo ? stem.color : undefined,
                            }}
                          />
                        </button>
                      )}
                    </div>
                  ) : (
                    <StemColorPicker
                      value={stem.color}
                      onChange={(color) => dispatch({ type: 'UPDATE_STEM', index: i, updates: { color } })}
                    >
                      <div className="w-8 h-8 rounded border border-gray-600" style={{ backgroundColor: stem.color }} />
                    </StemColorPicker>
                  )}
                  <input
                    type="text"
                    value={stem.label}
                    onChange={(e) => dispatch({ type: 'UPDATE_STEM', index: i, updates: { label: e.target.value } })}
                    onBlur={() => finalizeStemIdFromLabel(i, stem)}
                    className="flex-1 bg-gray-700 border border-gray-600 rounded px-2 py-1 text-sm focus:outline-none focus:border-blue-500"
                  />
                  <span className="text-xs text-gray-500 truncate max-w-48">{stem.file}</span>
                  <button
                    onClick={() => dispatch({ type: 'REMOVE_STEM', index: i })}
                    className="text-gray-500 hover:text-red-400 text-sm px-1"
                  >
                    &times;
                  </button>
                </div>

                <div className="flex items-center text-xs text-gray-400 pl-8">
                  <span className="text-gray-600 ml-auto font-mono">{stem.id}</span>
                </div>
              </div>
            ))}
          </div>

          {/* Add stem */}
          <div className="flex items-center gap-3">
            <button
              onClick={() => fileInputRef.current?.click()}
              className="px-3 py-1.5 bg-gray-700 hover:bg-gray-600 rounded text-sm"
            >
              + Add stem
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="audio/*"
              onChange={handleAddStemFile}
              className="hidden"
            />
          </div>
          {newStemFiles.size > 0 && (
            <label
              className="flex items-center gap-2 text-xs text-gray-400 cursor-pointer w-fit"
              title="Matches how this song's stems were first uploaded. Leave it off when the new stem was exported from the same session as the others, so it keeps its place in the mix."
            >
              <input
                type="checkbox"
                checked={config.normalizeStems ?? true}
                onChange={(e) => dispatch({ type: 'SET_NORMALIZE_STEMS', value: e.target.checked })}
                disabled={state.saving}
                className="accent-blue-500"
              />
              <span>Normalize new stem loudness on upload</span>
            </label>
          )}
        </section>

        {/* Groups */}
        <section className="space-y-4 border-t border-gray-700 pt-6">
          <div>
            <h2 className="text-xl font-semibold">Groups</h2>
            <p className="text-sm text-gray-400">Group related stems for collective mixing control.</p>
          </div>

          {(config.groups ?? []).map((group, i) => (
            <div key={i} className="flex items-center gap-3 bg-gray-800 rounded-lg p-3">
              <div className="w-4 h-4 rounded" style={{ backgroundColor: group.color }} />
              <span className="font-medium">{group.label}</span>
              <span className="text-sm text-gray-400">{group.stemIds.length} stems</span>
              <span className="text-xs text-gray-500 ml-auto">{group.stemIds.join(', ')}</span>
              <button
                onClick={() => dispatch({ type: 'REMOVE_GROUP', index: i })}
                className="text-gray-500 hover:text-red-400 text-sm px-1"
              >
                &times;
              </button>
            </div>
          ))}

          {availableStems.length > 0 && (
            <div className="bg-gray-800 rounded-lg p-4 space-y-3">
              <div className="flex items-center gap-3">
                <StemColorPicker value={groupColor} onChange={setGroupColor}>
                  <div className="w-8 h-8 rounded border border-gray-600" style={{ backgroundColor: groupColor }} />
                </StemColorPicker>
                <input
                  type="text"
                  value={groupLabel}
                  onChange={(e) => setGroupLabel(e.target.value)}
                  placeholder="Group name (e.g., Drums)"
                  className="flex-1 bg-gray-700 border border-gray-600 rounded px-3 py-1.5 text-sm focus:outline-none focus:border-blue-500"
                />
                <button
                  disabled={!canAddGroup}
                  onClick={handleAddGroup}
                  className="px-3 py-1.5 bg-blue-600 hover:bg-blue-500 disabled:bg-gray-700 disabled:text-gray-500 rounded text-sm text-accent-ink"
                >
                  Add
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                {availableStems.map((stem) => (
                  <button
                    key={stem.id}
                    onClick={() => toggleStem(stem.id)}
                    className={`px-3 py-1 rounded text-sm border transition-colors ${
                      selectedStemIds.has(stem.id)
                        ? 'border-blue-500 bg-blue-500/20 text-blue-300'
                        : 'border-gray-600 text-gray-400 hover:border-gray-500'
                    }`}
                  >
                    {stem.label}
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* Mixer Order */}
        {shouldShowMixerOrderEditor(config) && (
          <section className="space-y-4 border-t border-gray-700 pt-6">
            <div>
              <h2 className="text-xl font-semibold">Mixer order</h2>
              <p className="text-sm text-gray-400">Drag to reorder how groups and stems appear in the mixer.</p>
            </div>
            <MixerOrderEditor
              song={config}
              onChange={(order) => dispatch({ type: 'SET_MIXER_ORDER', order })}
            />
          </section>
        )}

        {/* Nav Links */}
        <section className="space-y-4 border-t border-gray-700 pt-6">
          <div>
            <h2 className="text-xl font-semibold">Nav links</h2>
            <p className="text-sm text-gray-400">Links shown in the production navigation bar. Opens in a new tab.</p>
          </div>

          {(config.navLinks ?? []).map((link, i) => (
            <div
              key={i}
              draggable
              onDragStart={() => onLinkDragStart(i)}
              onDragOver={(e) => onLinkDragOver(e, i)}
              onDragEnd={onLinkDragEnd}
              className={`flex items-center gap-3 bg-gray-800 rounded-lg p-3 transition-opacity ${
                linkDragIdx === i ? 'opacity-40' : ''
              } ${linkDropIdx === i && linkDragIdx !== null ? 'ring-1 ring-blue-500' : ''}`}
            >
              <span className="text-gray-600 cursor-grab active:cursor-grabbing select-none" title="Drag to reorder">
                &#x2630;
              </span>
              <input
                type="text"
                value={link.title}
                maxLength={40}
                onChange={(e) => dispatch({ type: 'UPDATE_NAV_LINK', index: i, link: { ...link, title: e.target.value } })}
                className="flex-1 bg-gray-700 border border-gray-600 rounded px-2 py-1 text-sm focus:outline-none focus:border-blue-500"
                placeholder="Title"
                aria-label="Link title"
              />
              <input
                type="url"
                value={link.url}
                onChange={(e) => dispatch({ type: 'UPDATE_NAV_LINK', index: i, link: { ...link, url: e.target.value } })}
                onBlur={(e) => { const fixed = ensureProtocol(e.target.value.trim()); if (fixed !== link.url) dispatch({ type: 'UPDATE_NAV_LINK', index: i, link: { ...link, url: fixed } }); }}
                className="flex-[2] bg-gray-700 border border-gray-600 rounded px-2 py-1 text-sm focus:outline-none focus:border-blue-500"
                placeholder="https://..."
                aria-label="Link address"
              />
              <button
                onClick={() => dispatch({ type: 'REMOVE_NAV_LINK', index: i })}
                className="text-gray-500 hover:text-red-400 text-sm px-1"
              >
                &times;
              </button>
            </div>
          ))}

          <div className="flex items-center gap-3 bg-gray-800 rounded-lg p-4">
            <input
              type="text"
              value={newLinkTitle}
              maxLength={40}
              onChange={(e) => setNewLinkTitle(e.target.value)}
              placeholder="Link title"
              className="flex-1 bg-gray-700 border border-gray-600 rounded px-3 py-1.5 text-sm focus:outline-none focus:border-blue-500"
            />
            <input
              type="url"
              value={newLinkUrl}
              onChange={(e) => setNewLinkUrl(e.target.value)}
              placeholder="https://..."
              className="flex-[2] bg-gray-700 border border-gray-600 rounded px-3 py-1.5 text-sm focus:outline-none focus:border-blue-500"
            />
            <button
              disabled={!newLinkTitle.trim() || !newLinkUrl.trim()}
              onClick={() => {
                dispatch({ type: 'ADD_NAV_LINK', link: { title: newLinkTitle.trim(), url: ensureProtocol(newLinkUrl.trim()) } });
                setNewLinkTitle('');
                setNewLinkUrl('');
              }}
              className="px-3 py-1.5 bg-blue-600 hover:bg-blue-500 disabled:bg-gray-700 disabled:text-gray-500 rounded text-sm text-accent-ink"
            >
              Add
            </button>
          </div>
        </section>

        {/* Videos */}
        <section className="space-y-4 border-t border-gray-700 pt-6">
          <div>
            <h2 className="text-xl font-semibold">Video</h2>
            <p className="text-sm text-gray-400">
              A YouTube video that plays in sync with the song.
            </p>
          </div>

          {(config.videos ?? []).map((video, i) => (
            <div key={video.id} className="flex items-center gap-3 bg-gray-800 rounded-lg p-3">
              <img
                src={`https://img.youtube.com/vi/${video.videoId}/default.jpg`}
                alt=""
                className="w-20 h-[3.75rem] object-cover rounded bg-black"
              />
              <input
                type="text"
                value={video.title ?? ''}
                onChange={(e) =>
                  dispatch({ type: 'UPDATE_VIDEO', index: i, updates: { title: e.target.value } })
                }
                className="flex-1 bg-gray-700 border border-gray-600 rounded px-2 py-1 text-sm focus:outline-none focus:border-blue-500"
                placeholder="Title"
              />
              <label className="flex items-center gap-1 text-xs text-gray-400">
                Offset
                <input
                  type="number"
                  step="0.01"
                  value={video.offsetSeconds}
                  onChange={(e) =>
                    dispatch({
                      type: 'UPDATE_VIDEO',
                      index: i,
                      updates: { offsetSeconds: Number(e.target.value) || 0 },
                    })
                  }
                  className="w-20 bg-gray-700 border border-gray-600 rounded px-2 py-1 text-sm focus:outline-none focus:border-blue-500"
                />
                <span>s</span>
              </label>
              <a
                href={`https://youtu.be/${video.videoId}`}
                target="_blank"
                rel="noopener noreferrer"
                className="text-xs text-gray-500 hover:text-gray-300 font-mono"
                title="Open on YouTube"
              >
                {video.videoId}
              </a>
              <button
                onClick={() => dispatch({ type: 'REMOVE_VIDEO', index: i })}
                className="text-gray-500 hover:text-red-400 text-sm px-1"
              >
                &times;
              </button>
            </div>
          ))}

          {(config.videos?.length ?? 0) > 1 && (
            <div className="text-xs text-amber-400">Only the first video plays. Remove the others to keep just one.</div>
          )}

          {(config.videos?.length ?? 0) === 0 && (
            <div className="flex items-center gap-3 bg-gray-800 rounded-lg p-4">
              <input
                type="url"
                value={newVideoUrl}
                onChange={(e) => setNewVideoUrl(e.target.value)}
                placeholder="https://youtube.com/watch?v=..."
                className="flex-1 bg-gray-700 border border-gray-600 rounded px-3 py-1.5 text-sm focus:outline-none focus:border-blue-500"
                disabled={addingVideo}
              />
              <button
                disabled={!parseYouTubeId(newVideoUrl) || addingVideo}
                onClick={handleAddVideo}
                className="px-3 py-1.5 bg-blue-600 hover:bg-blue-500 disabled:bg-gray-700 disabled:text-gray-500 rounded text-sm text-accent-ink"
              >
                {addingVideo ? 'Adding…' : 'Add'}
              </button>
            </div>
          )}
        </section>

        {/* Save bar */}
        <section className="border-t border-gray-700 pt-6 space-y-3">
          {!validation?.success && validation?.error && (
            <div className="bg-red-900/30 border border-red-700 rounded p-3 text-sm text-red-300">
              {validation.error.issues.map((issue, i) => (
                <div key={i}>{issue.path.join('.')}: {issue.message}</div>
              ))}
            </div>
          )}

          {state.error && (
            <div className="bg-red-900/30 border border-red-700 rounded p-3 text-sm text-red-300">
              {state.error}
            </div>
          )}

          {stemStates && <StemProgress stems={stemStates} />}

          {state.uploadProgress && (() => {
            const pct = state.uploadProgress.bytesTotal
              ? Math.round((state.uploadProgress.bytesSent / state.uploadProgress.bytesTotal) * 100)
              : 0;
            const uploading = pct < 100;
            return (
              <div className="space-y-1">
                <p className="text-sm text-gray-400">
                  {uploading ? `Uploading sheet music (${pct}%)...` : 'Converting sheet music...'}
                </p>
                <div className="w-full bg-gray-700 rounded-full h-2">
                  <div
                    className={`h-2 rounded-full transition-all ${uploading ? 'bg-blue-500' : 'bg-blue-500 animate-pulse'}`}
                    style={{ width: uploading ? `${pct}%` : '100%' }}
                  />
                </div>
              </div>
            );
          })()}

          <div className="flex items-center justify-between">
            <span className={`text-sm ${state.saveSuccess ? 'text-green-400' : 'text-gray-500'}`}>
              {state.saveSuccess ? 'Saved successfully' : (isDirty(state) || newSheetMusicFile) ? 'Unsaved changes' : 'No changes'}
            </span>
            <div className="flex items-center gap-3">
              <button
                onClick={async () => {
                  if ((isDirty(state) || newSheetMusicFile) && !(await confirmDiscard())) return;
                  navigate(`/${bandSlug}?song=${encodeURIComponent(config.slug ?? config.id)}`);
                }}
                disabled={state.saving}
                className="px-4 py-2 bg-gray-700 hover:bg-gray-600 disabled:opacity-50 rounded text-sm font-medium"
              >
                Open song
              </button>
              <button
                disabled={!canSave}
                onClick={handleSave}
                className="px-4 py-2 bg-blue-600 hover:bg-blue-500 disabled:bg-gray-700 disabled:text-gray-500 rounded text-sm font-medium text-accent-ink"
              >
                {state.saving
                  ? state.uploadProgress ? 'Uploading...' : 'Saving...'
                  : 'Save'}
              </button>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
