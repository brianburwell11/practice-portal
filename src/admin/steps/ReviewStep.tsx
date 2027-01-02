import { useEffect, useState } from 'react';
import type { MixerTemplate } from '../../audio/types';
import { useNavigate, useParams } from 'react-router-dom';
import type { WizardState, WizardAction } from '../wizardReducer';
import { buildConfig } from '../utils/buildConfig';
import { songConfigSchema } from '../../config/schema';
import { uploadFileWithProgress, uploadFormWithProgress } from '../utils/uploadWithProgress';
import { retryStem, uploadStems, waitForStems, type StemJobState } from '../utils/stemJobs';
import { StemProgress } from '../components/StemProgress';
import { ACTION_BAR, BUTTON, PRIMARY_BUTTON } from '../components/rowControls';
import { prepareSheetMusicUpload, sheetMusicConfigFields } from '../utils/sheetMusic';
import { dataUrl } from '../../utils/url';
import { useBandStore } from '../../store/bandStore';
import { loadDefaultMixerTemplate } from '../../store/mixerTemplateStore';
import { slugify } from '../../utils/deriveId';
import { reportLimit } from '../../utils/planLimit';
import { useSessionStore } from '../../store/sessionStore';
import { NEW_SONG_STEPS, STEP_CAPABILITY, useNewSongSteps } from '../../onboarding/newSongStepsStore';

interface Props {
  state: WizardState;
  dispatch: React.Dispatch<WizardAction>;
  /** The song is saved: nothing left to lose by leaving. */
  onSaved: () => void;
  /** Start the wizard over for the next song. */
  onAddAnother: () => void;
}

export function ReviewStep({ state, dispatch, onSaved, onAddAnother }: Props) {
  const [result, setResult] = useState<'success' | null>(null);
  /** Per-stem upload and transcode progress, once saving starts. */
  const [stemStates, setStemStates] = useState<StemJobState[] | null>(null);
  /** Where a retried save picks up. */
  const [pending, setPending] = useState<{ bandId: string; publicBase: string } | null>(null);
  const { bandSlug = '' } = useParams();
  const navigate = useNavigate();
  const bandName = useBandStore((s) => s.currentBand?.name ?? '');
  const currentBandId = useBandStore((s) => s.currentBand?.id);
  // The band's starred mixer template sets the starting mix of untouched tracks.
  const [mixerTemplate, setMixerTemplate] = useState<MixerTemplate | null>(null);
  useEffect(() => {
    if (!currentBandId) return;
    let live = true;
    loadDefaultMixerTemplate(currentBandId).then((t) => { if (live) setMixerTemplate(t); });
    return () => { live = false; };
  }, [currentBandId]);
  const config = buildConfig(state, bandName, mixerTemplate);
  const caps = useSessionStore((s) => s.capabilitiesIn(currentBandId));
  const beginSteps = useNewSongSteps((s) => s.begin);
  const stepCount = useNewSongSteps((s) => (s.saved?.songId === state.id ? s.saved.steps.length : 0));
  const validation = songConfigSchema.safeParse(config);

  /** After the stems: sheet music, the config, the discography entry. */
  const saveRest = async (bandId: string, publicBase: string) => {
    let transcodedConfig: typeof config = {
      ...config,
      stems: config.stems.map((stem) => ({ ...stem, file: `${stem.id}.opus` })),
    };

    // 2b. Upload sheet music (optional). Two paths depending on format:
    // - `.mxl` / `.musicxml` / `.xml` → presigned PUT straight to R2;
    //   plain XML gets zipped to MXL client-side (20–50× smaller).
    // - `.mscz` → POST to the server-side conversion endpoint, which
    //   shells out to the `mscore` CLI and writes `score.mxl` on R2.
    // In both cases `sheetMusicUrl` lands on the canonical `score.mxl`.
    if (state.sheetMusicFile) {
      const prepared = await prepareSheetMusicUpload(state.sheetMusicFile);
      if (!prepared) throw new Error('Unsupported sheet music file type');
      if (prepared.mode === 'server-convert') {
        const { file, filename } = prepared;
        const sheetForm = new FormData();
        sheetForm.append('sheetMusic', file, file.name);
        dispatch({ type: 'SET_UPLOAD_PROGRESS', progress: {
          fileIndex: 0, fileCount: 1, bytesSent: 0, bytesTotal: file.size,
        }});
        const convertResult = await uploadFormWithProgress(
          `/api/r2/mscz-convert-upload/${bandId}/${state.id}?filename=${encodeURIComponent(filename)}`,
          sheetForm,
          (bytesSent, bytesTotal) => {
            dispatch({ type: 'SET_UPLOAD_PROGRESS', progress: {
              fileIndex: 0, fileCount: 1, bytesSent, bytesTotal,
            }});
          },
        );
        if (!convertResult.ok) throw new Error(convertResult.error ?? 'MSCZ conversion failed');
        dispatch({ type: 'SET_UPLOAD_PROGRESS', progress: null });
      } else {
        const { blob, filename } = prepared;
        const presignRes = await fetch('/api/r2/presign', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ bandId, songId: state.id, files: [filename], sizes: [blob.size] }),
        });
        if (!presignRes.ok) {
          const err = await presignRes.json().catch(() => ({}));
          reportLimit('/api/r2/presign', presignRes.status, err, bandId);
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
      transcodedConfig = { ...transcodedConfig, ...sheetMusicConfigFields(prepared) };
    }

    const configRes = await fetch(`/api/bands/${bandId}/songs/${state.id}/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(transcodedConfig),
    });
    if (!configRes.ok) {
      const err = await configRes.json().catch(() => ({}));
      reportLimit(configRes.url || `/api/bands/${bandId}/songs`, configRes.status, err, bandId);
      throw new Error(err.error || 'Config save failed');
    }

    // 4. Update discography with R2 audio path
    const finalSlug = slugify(state.slug);
    const discographyRes = await fetch(`/api/bands/${bandId}/songs/discography`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: state.id,
        ...(finalSlug ? { slug: finalSlug } : {}),
        title: state.title,
        artist: state.artist,
        audioBasePath: publicBase,
      }),
    });
    if (!discographyRes.ok) {
      const err = await discographyRes.json().catch(() => ({}));
      reportLimit('/api/bands/discography', discographyRes.status, err, bandId);
      throw new Error(err.error || 'Discography update failed');
    }
    // The optional steps after it, in the header's New song checklist for
    // this session: the ones this person may do and the song doesn't have
    // yet (an Ableton set brings its beat map; the sheet music may have come
    // with the stems).
    beginSteps({
      bandId,
      songId: state.id,
      songTitle: state.title,
      steps: NEW_SONG_STEPS.filter((step) =>
        !!caps?.includes(STEP_CAPABILITY[step])
        && !(step === 'tapmap' && state.timingMode === 'ableton')
        && !(step === 'sheet' && state.sheetMusicFile)),
    });
    setResult('success');
    onSaved();
  };

  /**
   * Wait for every stem's transcode, then save the rest. A failed stem stops
   * here with Retry beside it; nothing else is saved until every stem is done.
   */
  const finish = async (bandId: string, publicBase: string, stems: StemJobState[]) => {
    const final = await waitForStems(bandId, state.id, stems, setStemStates);
    if (final.some((s) => s.phase === 'failed')) {
      throw new Error('Some stems couldn’t be prepared. Retry them below, or go back and replace the file.');
    }
    await saveRest(bandId, publicBase);
  };

  const run = async (work: () => Promise<void>) => {
    dispatch({ type: 'SET_SAVING', saving: true });
    dispatch({ type: 'SET_ERROR', error: null });
    try {
      await work();
    } catch (err) {
      dispatch({ type: 'SET_ERROR', error: (err as Error).message });
    } finally {
      dispatch({ type: 'SET_SAVING', saving: false });
    }
  };

  const handleSave = () => run(async () => {
      // Resolve band first so we can use bandId in all subsequent calls
      const bandsRes = await fetch(dataUrl('registry.json'));
      const bandsData = await bandsRes.json();
      const band = (bandsData.bands as { id: string; route: string }[]).find((b) => b.route === bandSlug);
      const bandId = band?.id ?? '';

      // Pre-flight collision check: refuse if a song already exists at this
      // derived id. Without this, the stem uploads + config POST would
      // silently overwrite that song's R2 files. (The server returns 409 as
      // a backstop, but by then the stems are already on R2.)
      let collision = false;
      try {
        const discRes = await fetch(dataUrl(`${bandId}/songs/discography.json`));
        if (discRes.ok) {
          const disc = await discRes.json();
          collision = Array.isArray(disc?.songs) && disc.songs.some((s: { id: string }) => s.id === state.id);
        }
        // Non-OK (e.g. 404 on a fresh bucket) → no collision possible.
      } catch {
        // Network/parse failure — fall through and let the server 409 guard it.
      }
      if (collision) {
        throw new Error(
          `A song with id "${state.id}" already exists. Delete it first or change the title/artist.`,
        );
      }

      // 1. Stems go straight to storage, then the server's job queue
      // transcodes each to `${stemId}.opus` (Phase 9). Alignment offsets
      // aren't baked in — they live in config.json's offsetSec fields.
      const { states, publicBase } = await uploadStems(
        bandId,
        state.id,
        state.stems.map((entry, i) => ({ stemId: config.stems[i].id, file: entry.file })),
        state.normalize,
        setStemStates,
      );
      setPending({ bandId, publicBase });
      await finish(bandId, publicBase, states);
  });

  const handleRetry = (jobId: string) => run(async () => {
    if (!pending || !stemStates) return;
    const stem = stemStates.find((s) => s.jobId === jobId);
    if (!stem) return;
    const file = state.stems.find((_, i) => config.stems[i]?.id === stem.stemId)?.file;
    let states = stemStates;
    const updated = await retryStem(pending.bandId, state.id, stem, file, (next) => {
      states = states.map((s) => (s.jobId === jobId ? next : s));
      setStemStates(states);
    });
    if (updated.phase === 'failed') throw new Error(updated.error ?? `${stem.filename} still couldn’t upload`);
    await finish(pending.bandId, pending.publicBase, states);
  });

  if (result === 'success') {
    const songPath = `/${bandSlug}?song=${encodeURIComponent(slugify(state.slug) || state.id)}`;
    const summary: [string, string][] = [
      ...(state.key ? [['Key', state.key] as [string, string]] : []),
      ...(state.groups.length > 0 ? [['Groups', state.groups.map((g) => g.label).join(', ')] as [string, string]] : []),
      ...(state.timingMode === 'ableton' ? [['Beat map', 'From the Ableton set'] as [string, string]] : []),
      ...(state.sheetMusicFile ? [['Sheet music', state.sheetMusicFile.name] as [string, string]] : []),
    ];
    return (
      <div className="space-y-6 py-6">
        <div className="text-center space-y-2">
          <p className="text-2xl text-green-400">Song added!</p>
          <p className="text-gray-400">
            <span className="text-gray-200">{state.title}</span>
            {state.artist && <> by <span className="text-gray-300">{state.artist}</span></>} has been saved.
          </p>
        </div>

        {summary.length > 0 && <dl className="mx-auto grid max-w-md grid-cols-[auto_1fr] gap-x-6 gap-y-1.5 text-sm">
          {summary.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-gray-400">{label}</dt>
              <dd className="min-w-0 truncate text-gray-100">{value}</dd>
            </div>
          ))}
        </dl>}

        {stepCount > 0 && (
          <p className="mx-auto max-w-md text-center text-sm text-gray-400 text-pretty">
            Continue to add beats, lyrics, chords, and more.
          </p>
        )}

        <div className="flex flex-col-reverse justify-center gap-3 sm:flex-row">
          <button onClick={onAddAnother} className={BUTTON}>
            Add another song
          </button>
          <button
            onClick={() => navigate(songPath)}
            className={`${PRIMARY_BUTTON} sm:order-first`}
          >
            {stepCount > 0 ? 'Continue' : 'Open song'}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <h2 className="text-xl font-semibold">Review & save</h2>

      {/* Summary */}
      <div className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2 sm:gap-4">
        <div>
          <span className="text-gray-400">Title:</span>{' '}
          <span className="text-gray-100">{state.title}</span>
        </div>
        <div>
          <span className="text-gray-400">Artist:</span>{' '}
          <span className="text-gray-100">{state.artist}</span>
        </div>
        <div>
          <span className="text-gray-400">Key:</span>{' '}
          <span className="text-gray-100">{state.key || '(none)'}</span>
        </div>
        <div>
          <span className="text-gray-400">ID:</span>{' '}
          <span className="font-mono text-gray-100 break-all">{state.id}</span>
        </div>
        <div>
          <span className="text-gray-400">Stems:</span>{' '}
          <span className="text-gray-100">{state.stems.length}</span>
        </div>
        <div>
          <span className="text-gray-400">Duration:</span>{' '}
          <span className="text-gray-100">{config.durationSeconds.toFixed(2)}s</span>
        </div>
        {/* Only an Ableton set brings a beat map; otherwise it's tapped after saving. */}
        {state.timingMode === 'ableton' && (
          <div>
            <span className="text-gray-400">Beat map:</span>{' '}
            <span className="text-gray-100">
              {`From Ableton set: ${config.timeSignatureMap[0].numerator}/${config.timeSignatureMap[0].denominator}, ` +
                `${state.tapMap.filter((e) => e.type === 'section').length} sections, ` +
                `${state.tapMap.filter((e) => e.type !== 'beat').length} measures`}
            </span>
          </div>
        )}
        <div>
          <span className="text-gray-400">Groups:</span>{' '}
          <span className="text-gray-100">
            {state.groups.length > 0 ? state.groups.map((g) => g.label).join(', ') : 'None'}
          </span>
        </div>
      </div>

      {/* Validation */}
      {!validation.success && (
        <div className="bg-red-900/30 border border-red-700 rounded p-3 text-sm text-red-300">
          <p className="font-medium mb-1">Validation errors:</p>
          {validation.error.issues.map((issue, i) => (
            <p key={i}>
              {issue.path.join('.')}: {issue.message}
            </p>
          ))}
        </div>
      )}

      {/* Config JSON */}
      <details className="group">
        <summary className="text-sm text-gray-400 cursor-pointer hover:text-gray-300">
          View config.json
        </summary>
        <pre className="mt-2 bg-gray-800 rounded p-3 text-xs text-gray-300 overflow-x-auto max-h-96">
          {JSON.stringify(config, null, 2)}
        </pre>
      </details>

      {/* Error */}
      {state.error && (
        <div className="bg-red-900/30 border border-red-700 rounded p-3 text-sm text-red-300">
          {state.error}
        </div>
      )}

      {/* Stems: upload, then the server's transcode, one row each */}
      {stemStates && <StemProgress stems={stemStates} onRetry={handleRetry} retrying={state.saving} />}

      {/* Sheet music upload */}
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

      <div className={`${ACTION_BAR} justify-between`}>
        <button
          onClick={() => dispatch({ type: 'PREV_STEP' })}
          disabled={state.saving}
          className={BUTTON}
        >
          Back
        </button>
        <button
          disabled={!validation.success || state.saving}
          onClick={handleSave}
          className="px-4 py-2 bg-green-600 hover:bg-green-500 disabled:bg-gray-700 disabled:text-gray-500 rounded text-sm font-medium pointer-coarse:py-2.5"
        >
          {state.saving
            ? stemStates?.some((s) => s.phase !== 'done') ? 'Preparing stems...' : 'Saving...'
            : 'Save song'}
        </button>
      </div>
    </div>
  );
}
