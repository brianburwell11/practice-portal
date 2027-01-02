import { useCallback, useRef, useState } from 'react';
import type { WizardState, WizardAction, StemEntry } from '../wizardReducer';
import {
  audioExtensions, detectStem, deduplicateLabels, isAudioFile, MAX_STEM_BYTES, oversizedStemsMessage, sortStems,
} from '../utils/stemDetection';
import { getAudioInfo } from '../utils/audioConvert';
import { previewStem } from '../utils/stemPreview';
import { StemColorPicker } from '../StemColorPicker';
import { SheetMusicUploader } from '../SheetMusicUploader';
import { MixerOrderEditor, shouldShowMixerOrderEditor } from '../components/MixerOrderEditor';
import { AbletonImportPanel } from '../components/AbletonImportPanel';
import type { DroppedFile } from '../ableton/projectFiles';
import { collectDroppedFiles, findSets } from '../ableton/projectFiles';
import { ACTION_BAR, BUTTON, GripHandle, PRIMARY_BUTTON, ROW_BUTTON, ROW_FIELD, RemoveButton } from '../components/rowControls';
import { usePointerReorder } from '../components/usePointerReorder';
import { PlayIcon, StopIcon } from '../../components/phone/icons';

interface Props {
  state: WizardState;
  dispatch: React.Dispatch<WizardAction>;
}

const groupColors = [
  '#ef4444', '#f97316', '#eab308', '#22c55e', '#3b82f6',
  '#8b5cf6', '#ec4899', '#14b8a6',
];

function buildStems(files: File[]): StemEntry[] {
  const detected = files.map((file) => ({
    file,
    ...detectStem(file.name),
    channels: 1,
    stereo: false,
    offsetSec: 0,
  }));
  return deduplicateLabels(sortStems(detected));
}

export function StemsStep({ state, dispatch }: Props) {
  const filesInputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [loading, setLoading] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [previewingIdx, setPreviewingIdx] = useState<number | null>(null);
  const stopRef = useRef<(() => void) | null>(null);
  const [ableton, setAbleton] = useState<DroppedFile[] | null>(null);

  // Group creation state
  const [groupLabel, setGroupLabel] = useState('');
  const [groupColor, setGroupColor] = useState(groupColors[0]);
  const [selectedStemIds, setSelectedStemIds] = useState<Set<string>>(new Set());

  const handleFiles = useCallback(
    async (picked: File[]) => {
      setFileError(oversizedStemsMessage(picked));
      const files = picked.filter((f) => f.size <= MAX_STEM_BYTES);
      if (files.length === 0) return;
      setLoading(true);
      try {
        const infos = await Promise.all(files.map(getAudioInfo));
        const stems = buildStems(files);
        // Attach detected channel counts + decoded buffers (buildStems reorders, so match by file ref)
        const infoMap = new Map(files.map((f, i) => [f, infos[i]]));
        for (const stem of stems) {
          const info = infoMap.get(stem.file);
          stem.channels = info?.channels ?? 1;
          stem.buffer = info?.buffer;
        }
        const duration = infos[0].duration;
        dispatch({ type: 'SET_STEMS', stems, durationSeconds: Math.round(duration * 100) / 100 });
      } catch {
        setFileError('Couldn’t read one of these files as audio. Try exporting it again as WAV or MP3.');
      } finally {
        setLoading(false);
      }
    },
    [dispatch],
  );

  const onDrop = useCallback(
    async (e: React.DragEvent) => {
      e.preventDefault();
      setDragging(false);
      const dropped = await collectDroppedFiles(e.dataTransfer);
      if (findSets(dropped).length > 0) {
        setAbleton(dropped);
        return;
      }
      handleFiles(dropped.map((f) => f.file).filter((f) => isAudioFile(f.name)));
    },
    [handleFiles],
  );

  const onFileInput = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const fileList = e.target.files;
      if (!fileList) return;
      const files = Array.from(fileList).filter((f) => isAudioFile(f.name));
      handleFiles(files);
    },
    [handleFiles],
  );

  const reorder = usePointerReorder(state.stems.length, (from, to) => dispatch({ type: 'MOVE_STEM', from, to }));

  const togglePreview = async (idx: number, file: File) => {
    if (previewingIdx === idx) {
      stopRef.current?.();
      stopRef.current = null;
      setPreviewingIdx(null);
      return;
    }
    stopRef.current?.();
    setPreviewingIdx(idx);
    const { stop } = await previewStem(file, () => {
      setPreviewingIdx((cur) => (cur === idx ? null : cur));
      stopRef.current = null;
    });
    stopRef.current = stop;
  };

  // Group helpers
  const assignedStemIds = new Set(state.groups.flatMap((g) => g.stemIds));
  const availableStems = state.stems.filter((s) => !assignedStemIds.has(s.id));
  const canAddGroup = groupLabel.trim() !== '' && selectedStemIds.size > 0;

  const handleAddGroup = () => {
    const id = groupLabel
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
    dispatch({
      type: 'ADD_GROUP',
      group: { id, label: groupLabel.trim(), color: groupColor, stemIds: Array.from(selectedStemIds) },
    });
    setGroupLabel('');
    setSelectedStemIds(new Set());
    setGroupColor(groupColors[(state.groups.length + 1) % groupColors.length]);
  };

  const toggleStem = (stemId: string) => {
    setSelectedStemIds((prev) => {
      const next = new Set(prev);
      if (next.has(stemId)) next.delete(stemId);
      else next.add(stemId);
      return next;
    });
  };

  const canProceed = state.stems.length > 0;
  const hasStems = state.stems.length > 0;
  const kebab = (stem: StemEntry) => stem.label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || stem.id;

  return (
    // A tablet, once there are stems: where they come from on the left, the
    // stems and their groups on the right.
    <div className={`space-y-6 ${hasStems ? 'tab:grid tab:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] tab:items-start tab:gap-x-10 tab:gap-y-6 tab:space-y-0' : ''}`}>
      <h2 className="text-xl font-semibold tab:col-span-2">Stems & groups</h2>

      <div className="space-y-6">
      {ableton && (
        <AbletonImportPanel
          files={ableton}
          dispatch={dispatch}
          onClose={() => setAbleton(null)}
        />
      )}

      {/* Drop zone. A touch screen can't drag files in, so it gets the button alone. */}
      <div
        hidden={!!ableton}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        className={`border-2 border-dashed rounded-lg p-8 text-center transition-colors pointer-coarse:p-5 ${
          dragging
            ? 'border-blue-500 bg-blue-500/10'
            : 'border-gray-600 hover:border-gray-500'
        }`}
      >
        {loading ? (
          <p className="text-gray-400">Processing stems...</p>
        ) : (
          <>
            <p className="text-gray-300 mb-2 pointer-coarse:hidden">Drag a folder or audio files here</p>
            <p className="text-gray-500 text-xs mb-2 pointer-coarse:hidden">Dropping an Ableton project folder renders its tracks into stems</p>
            <p className="text-gray-500 text-sm mb-3 pointer-coarse:hidden">or</p>
            {!hasStems && <p className="hidden text-gray-300 mb-3 pointer-coarse:block">One audio file for each part</p>}
            <button
              onClick={() => filesInputRef.current?.click()}
              className={BUTTON}
            >
              {hasStems ? 'Choose other files' : 'Browse files'}
            </button>
            <input
              ref={filesInputRef}
              type="file"
              accept={audioExtensions.join(',')}
              multiple
              onChange={onFileInput}
              className="hidden"
            />
          </>
        )}
      </div>
      {fileError && (
        <p role="alert" className="-mt-4 text-sm text-red-400">{fileError}</p>
      )}

      {/* Normalize toggle: the server turns each stem toward -16 LUFS while
          transcoding (server/core/media/ffmpeg.ts). Tooltip explains the
          trade-off so curators can opt out for mixes that are already balanced. */}
      <label
        className="flex items-center gap-2 text-xs text-gray-400 cursor-pointer w-fit pointer-coarse:min-h-11 pointer-coarse:text-sm"
        title="Turns each stem up or down toward the same loudness (-16 LUFS), without squashing its dynamics. Background noise isn't turned up with it. Leave this off for stems that are already balanced as a mix, since leveling each one changes that balance."
      >
        <input
          type="checkbox"
          checked={state.normalize}
          onChange={(e) => dispatch({ type: 'SET_NORMALIZE', value: e.target.checked })}
          className="accent-blue-500 pointer-coarse:size-5"
        />
        <span>Normalize stem loudness on upload</span>
      </label>

      {/* Optional sheet music */}
      <SheetMusicUploader
        pendingFile={state.sheetMusicFile}
        onSelect={(file) => dispatch({ type: 'SET_SHEET_MUSIC_FILE', file })}
        onDiscardPending={() => dispatch({ type: 'SET_SHEET_MUSIC_FILE', file: null })}
        onRemoveExisting={() => dispatch({ type: 'SET_SHEET_MUSIC_FILE', file: null })}
      />
      {state.sheetMusicFile && (
        <label className="flex items-center gap-2 text-xs text-gray-400 cursor-pointer pointer-coarse:min-h-11 pointer-coarse:text-sm">
          <input
            type="checkbox"
            checked={state.repeatAfterDcDs}
            onChange={(e) => dispatch({ type: 'SET_REPEAT_AFTER_DC_DS', value: e.target.checked })}
            className="accent-blue-500 pointer-coarse:size-5"
          />
          <span>Repeat internal sections after D.C. / D.S.</span>
        </label>
      )}
      </div>

      {hasStems && (
      <div className="space-y-6">
      {/* Stem list */}
        <div className="space-y-3">
          <div className="flex items-center justify-between text-sm text-gray-400">
            <span>{state.stems.length} stems</span>
            <span>Duration: {state.durationSeconds.toFixed(1)}s</span>
          </div>

          {state.stems.map((stem, i) => (
            <div
              key={stem.id + i}
              {...reorder.rowProps(i)}
              className={`@container bg-gray-800 rounded-lg py-2 pl-1 pr-2 space-y-1 transition-opacity ${reorder.rowState(i)}`}
            >
              <div className="flex items-center gap-2">
                <GripHandle label={`Move ${stem.label}`} {...reorder.handleProps(i)} />

                {/* Color circle (click to pick color) + stereo toggle */}
                <div className="shrink-0 flex items-center">
                  <StemColorPicker
                    value={stem.color}
                    onChange={(color) =>
                      dispatch({ type: 'UPDATE_STEM', index: i, updates: { color } })
                    }
                  >
                    <div className="w-6 h-6 rounded-full border-2 border-gray-600 pointer-coarse:size-7" style={{ backgroundColor: stem.color }} />
                  </StemColorPicker>
                  {stem.channels >= 2 && (
                    <button
                      onClick={() =>
                        dispatch({ type: 'UPDATE_STEM', index: i, updates: { stereo: !stem.stereo } })
                      }
                      className="-ml-2"
                      title={stem.stereo ? 'Stereo. Click for mono.' : 'Mono. Click for stereo.'}
                      aria-label={stem.stereo ? 'Stereo. Click for mono.' : 'Mono. Click for stereo.'}
                    >
                      <div
                        className="w-6 h-6 rounded-full border-2 border-gray-600 pointer-coarse:size-7"
                        style={{
                          backgroundColor: stem.stereo ? stem.color : 'transparent',
                          borderColor: stem.stereo ? stem.color : undefined,
                        }}
                      />
                    </button>
                  )}
                </div>

                {/* Label */}
                <input
                  type="text"
                  value={stem.label}
                  aria-label="Stem name"
                  onChange={(e) =>
                    dispatch({ type: 'UPDATE_STEM', index: i, updates: { label: e.target.value } })
                  }
                  className={`${ROW_FIELD} flex-1`}
                />

                {/* Filename, here when the row is wide enough */}
                <span className="hidden text-xs text-gray-500 truncate max-w-48 @lg:inline">{stem.file.name}</span>

                {/* Preview */}
                <button
                  onClick={() => togglePreview(i, stem.file)}
                  className={`${ROW_BUTTON} hover:text-blue-400 ${previewingIdx === i ? 'text-blue-400' : 'text-gray-400'}`}
                  title={previewingIdx === i ? 'Stop preview' : 'Preview stem'}
                  aria-label={previewingIdx === i ? 'Stop preview' : 'Preview stem'}
                >
                  {previewingIdx === i ? <StopIcon className="h-4 w-4" /> : <PlayIcon className="h-4 w-4" />}
                </button>

                <RemoveButton label={`Remove ${stem.label}`} onClick={() => dispatch({ type: 'REMOVE_STEM', index: i })} />
              </div>

              <div className="flex items-center gap-3 text-xs pl-8 pointer-coarse:pl-11">
                <span className="min-w-0 truncate text-gray-500 @lg:hidden">{stem.file.name}</span>
                <span className="text-gray-600 ml-auto shrink-0 font-mono">{kebab(stem)}</span>
              </div>
            </div>
          ))}
        </div>

      {/* Groups section */}
        <div className="space-y-4 border-t border-gray-700 pt-6">
          <div>
            <h3 className="text-lg font-medium">Groups</h3>
            <p className="text-sm text-gray-400">
              Optionally group related stems (e.g., drum mics) for collective mixing control.
            </p>
          </div>

          {/* Existing groups */}
          {state.groups.map((group, i) => (
            <div key={i} className="@container bg-gray-800 rounded-lg py-2 pl-3 pr-2">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <div className="w-4 h-4 rounded" style={{ backgroundColor: group.color }} />
                <span className="font-medium">{group.label}</span>
                <span className="text-sm text-gray-400">
                  {group.stemIds.length} stems
                </span>
                <span className="order-last basis-full pl-7 text-xs text-gray-500 font-mono @md:order-none @md:basis-auto @md:ml-auto @md:pl-0">
                  {group.stemIds
                    .map((id) => {
                      const stem = state.stems.find((s) => s.id === id);
                      return stem ? kebab(stem) : id;
                    })
                    .join(', ')}
                </span>
                <span className="ml-auto @md:ml-0">
                  <RemoveButton label={`Remove the ${group.label} group`} onClick={() => dispatch({ type: 'REMOVE_GROUP', index: i })} />
                </span>
              </div>
            </div>
          ))}

          {/* Add new group */}
          {availableStems.length > 0 && (
            <div className="bg-gray-800 rounded-lg p-4 space-y-3">
              <div className="flex items-center gap-3">
                <StemColorPicker value={groupColor} onChange={setGroupColor}>
                  <div className="w-8 h-8 rounded border border-gray-600 pointer-coarse:size-10" style={{ backgroundColor: groupColor }} />
                </StemColorPicker>
                <input
                  type="text"
                  value={groupLabel}
                  onChange={(e) => setGroupLabel(e.target.value)}
                  placeholder="Group name (e.g., Drums)"
                  aria-label="Group name"
                  className={`${ROW_FIELD} flex-1 px-3`}
                />
                <button
                  disabled={!canAddGroup}
                  onClick={handleAddGroup}
                  className={`${PRIMARY_BUTTON} px-3`}
                >
                  Add
                </button>
              </div>

              <div className="flex flex-wrap gap-2">
                {availableStems.map((stem) => (
                  <button
                    key={stem.id}
                    onClick={() => toggleStem(stem.id)}
                    aria-pressed={selectedStemIds.has(stem.id)}
                    className={`px-3 py-1 rounded text-sm border transition-colors pointer-coarse:py-2 ${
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
        </div>

      {/* Mixer display order — combines groups and ungrouped stems
          into a single ordered list. Only shown when there's at least
          one group AND multiple top-level items to reorder. */}
      {shouldShowMixerOrderEditor({ stems: state.stems, groups: state.groups, mixerOrder: state.mixerOrder }) && (
        <div className="space-y-3 border-t border-gray-700 pt-6">
          <div>
            <h3 className="text-lg font-medium">Mixer order</h3>
            <p className="text-sm text-gray-400">
              Drag to reorder how groups and stems appear in the mixer.
            </p>
          </div>
          <MixerOrderEditor
            song={{ stems: state.stems, groups: state.groups, mixerOrder: state.mixerOrder }}
            onChange={(order) => dispatch({ type: 'SET_MIXER_ORDER', order })}
          />
        </div>
      )}
      </div>
      )}

      <div className={`${ACTION_BAR} justify-between tab:col-span-2`}>
        <button
          onClick={() => dispatch({ type: 'PREV_STEP' })}
          className={BUTTON}
        >
          Back
        </button>
        <button
          disabled={!canProceed}
          onClick={() => dispatch({ type: 'NEXT_STEP' })}
          className={PRIMARY_BUTTON}
        >
          Next: Review
        </button>
      </div>
    </div>
  );
}
