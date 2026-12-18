import { useEffect, useRef, useState } from 'react';
import { TrashIcon, type Menu } from '../../admin/AdminRibbon';
import { autoLabelSection, findEnclosingSectionIndex, inSection, sectionRows, type SectionRow } from '../../audio/tapMapUtils';
import { measureBeatAt } from '../../audio/tempoUtils';
import type { TapMapEntry } from '../../audio/types';
import { useAudioEngine } from '../../hooks/useAudioEngine';
import { useMarkerEditorStore } from '../../store/markerEditorStore';
import { useTransportStore } from '../../store/transportStore';
import { formatTime } from '../../utils/formatTime';
import { CheckIcon, ChevronDownIcon, DotsIcon, ExportIcon, ImportIcon, MetronomeIcon, MinusIcon, PencilIcon, PlayIcon, PlusIcon, SpeakerIcon } from '../phone/icons';
import { PhoneEditor, TOOL } from '../phone/PhoneEditor';
import { Sheet, SHEET_ROW, SheetDivider } from '../phone/Sheet';
import { tapScoreMeasures } from '../sheet/scoreJumps';
import { TapPadButton } from '../ui/TapPadButton';

/** Seconds one press of − or + moves a mark. */
const NUDGE = 0.02;
/** Playing from a mark starts this many seconds before it. */
const REPLAY_LEAD = 1;

const TYPES = [
  { type: 'section', label: 'Section' },
  { type: 'measure', label: 'Measure' },
  { type: 'beat', label: 'Beat' },
] as const;

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

function formatPrecise(seconds: number): string {
  const hundredths = Math.round(seconds * 100);
  return `${Math.floor(hundredths / 6000)}:${((hundredths % 6000) / 100).toFixed(2).padStart(5, '0')}`;
}

interface Props {
  songTitle: string;
  saving: boolean;
  exporting: boolean;
  error: string | null;
  /** Places a mark at the playhead, and selects it. */
  onTap: (type: TapMapEntry['type']) => void;
  onSave: () => void;
  onClose: () => void;
  onImport: () => void;
  onExportXsc: () => void;
  onExportMusicXml: () => void;
  onLatency: () => void;
}

/** The beat map editor on a phone: its sections as a list, and the buttons to tap along with in the dock. */
export function PhoneBeatMapEditor({
  songTitle, saving, exporting, error, onTap, onSave, onClose, onImport, onExportXsc, onExportMusicXml, onLatency,
}: Props) {
  const tapMap = useMarkerEditorStore((s) => s.tapMap);
  const dirty = useMarkerEditorStore((s) => s.dirty);
  const [renaming, setRenaming] = useState(false);
  const canExport = tapMap.length > 0 && !exporting;

  const menu: Menu = {
    id: 'song',
    kind: 'Beat map',
    groups: [[
      { kind: 'action', label: 'Import .xsc', icon: <ImportIcon />, show: true, enabled: true, onClick: onImport },
      { kind: 'action', label: exporting ? 'Exporting…' : 'Export .xsc', icon: <ExportIcon />, show: true, enabled: canExport, onClick: onExportXsc },
      { kind: 'action', label: 'Export MusicXML', icon: <ExportIcon />, show: true, enabled: canExport, onClick: onExportMusicXml },
    ], [
      { kind: 'action', label: 'Calibrate audio latency', icon: <MetronomeIcon />, show: true, enabled: true, onClick: onLatency },
    ]],
  };

  return (
    <PhoneEditor
      editor="tapmap"
      songTitle={songTitle}
      menu={menu}
      saving={saving}
      saveDisabled={!dirty}
      error={error}
      onSave={onSave}
      onClose={onClose}
      onWaveform
      fitKeyboard={renaming}
      status={<NowAt />}
      controls={!renaming && (
        <div className="flex flex-col gap-2 pb-2 [@media(max-height:480px)]:flex-row [@media(max-height:480px)]:pb-1 [@media(max-height:480px)]:pt-1.5 [@media(max-height:480px)]:items-center">
          <Pads onTap={onTap} />
          <MarkTools />
        </div>
      )}
    >
      <Sections renaming={renaming} setRenaming={setRenaming} />
    </PhoneEditor>
  );
}

/** Where the song is, by the marks so far. */
function NowAt() {
  const tapMap = useMarkerEditorStore((s) => s.tapMap);
  return useTransportStore((s) => {
    const at = measureBeatAt(tapMap, s.position);
    return at ? `Measure ${at.measure}, beat ${at.beat}` : '';
  });
}

/** The buttons to tap along with, each with what its next mark would be. */
function Pads({ onTap }: { onTap: Props['onTap'] }) {
  const tapMap = useMarkerEditorStore((s) => s.tapMap);
  const measure = useTransportStore((s) => (measureBeatAt(tapMap, s.position)?.measure ?? 0) + 1);
  const beat = useTransportStore((s) => {
    const at = measureBeatAt(tapMap, s.position);
    return at ? at.beat + 1 : tapMap.filter((e) => e.time <= s.position).length + 1;
  });
  const pad = '!min-h-16 !rounded-2xl [@media(max-height:480px)]:!min-h-11 [@media(max-height:480px)]:!py-0.5 [&>span]:opacity-100';
  // Each in the color of the line it draws on the waveform: section gold,
  // measures in the text color, beats the same but fainter.
  return (
    <div className="grid grid-cols-3 gap-2 [@media(max-height:480px)]:flex-1">
      <TapPadButton size="md" label="Section" sublabel={autoLabelSection(tapMap)} color="bg-[#f59e0b] text-[var(--band-bg)]" className={pad} onFire={() => onTap('section')} />
      <TapPadButton size="md" label="Measure" sublabel={String(measure)} color="bg-[var(--band-ink)] text-[var(--band-bg)]" className={pad} onFire={() => onTap('measure')} />
      <TapPadButton size="md" label="Beat" sublabel={String(beat)} color="bg-[color-mix(in_oklab,var(--band-ink)_28%,transparent)] text-[var(--band-ink)]" className={pad} onFire={() => onTap('beat')} />
    </div>
  );
}

/** Undo, and what to do with the mark just placed or tapped, or the stretch of them held and dragged over. */
function MarkTools() {
  const { tapMap, selectedIndex, rangeSelection, scoreOrder, undoStack, undo, moveEntry, deleteEntry, setRangeSelection, deleteRangeSelection } = useMarkerEditorStore();
  const [sheetOpen, setSheetOpen] = useState(false);
  const row = 'flex h-11 items-center gap-2 max-[359px]:gap-1 [@media(max-height:480px)]:w-[21rem]';

  if (rangeSelection) {
    const n = tapMap.filter((e) => e.time >= rangeSelection.start && e.time <= rangeSelection.end).length;
    return (
      <div className={row}>
        <span aria-live="polite" className="min-w-0 flex-1 truncate text-[15px]">{n === 0 ? 'No marks there' : `${count(n, 'mark')} selected`}</span>
        <button type="button" onClick={() => setRangeSelection(null)} className={`${TOOL} px-3.5`}>Clear</button>
        {n > 0 && <button type="button" onClick={deleteRangeSelection} className={`${TOOL} px-3.5`}>Delete</button>}
      </div>
    );
  }

  const mark = selectedIndex === null ? undefined : tapMap[selectedIndex];
  const undoButton = <button type="button" onClick={undo} disabled={undoStack.length === 0} className={`${TOOL} px-3.5 max-[359px]:px-2`}>Undo</button>;
  if (!mark || selectedIndex === null) {
    return (
      <div className={row}>
        {undoButton}
        <span className="min-w-0 flex-1 text-center text-sm text-gray-400">Tap a mark above to adjust it</span>
      </div>
    );
  }

  // Numbered as they are on the waveform.
  const name = mark.type === 'section'
    ? mark.label || 'Section'
    : mark.type === 'measure'
      ? `Measure ${tapScoreMeasures(tapMap, scoreOrder)[selectedIndex] ?? ''}`.trim()
      : `Beat ${measureBeatAt(tapMap, mark.time)?.beat ?? ''}`.trim();
  const move = (delta: number) => moveEntry(selectedIndex, Math.max(0, mark.time + delta));
  return (
    <div className={row}>
      {undoButton}
      <button type="button" onClick={() => move(-NUDGE)} disabled={mark.time === 0} aria-label={`${NUDGE} seconds earlier`} className={`${TOOL} w-11`}><MinusIcon /></button>
      <button type="button" onClick={() => setSheetOpen(true)} aria-label={`${name}, ${formatPrecise(mark.time)}. Options`} aria-haspopup="dialog" className="h-11 min-w-0 flex-1 rounded-xl text-center leading-tight tabular-nums active:bg-gray-700">
        <span className="flex items-center justify-center gap-0.5 text-xs text-gray-400">
          <span className="truncate">{name}</span>
          <ChevronDownIcon className="h-3.5 w-3.5 shrink-0" />
        </span>
        <span className="block text-[15px] font-semibold">{formatPrecise(mark.time)}</span>
      </button>
      <button type="button" onClick={() => move(NUDGE)} aria-label={`${NUDGE} seconds later`} className={`${TOOL} w-11`}><PlusIcon /></button>
      <button type="button" onClick={() => deleteEntry(selectedIndex)} aria-label={`Delete ${name}`} className={`${TOOL} w-11`}><TrashIcon className="h-5 w-5" /></button>
      {sheetOpen && <MarkSheet index={selectedIndex} mark={mark} name={name} onClose={() => setSheetOpen(false)} />}
    </div>
  );
}

/** What kind of mark it is, and hearing it. */
function MarkSheet({ index, mark, name, onClose }: { index: number; mark: TapMapEntry; name: string; onClose: () => void }) {
  const engine = useAudioEngine();
  const { tapMap, updateEntryType } = useMarkerEditorStore();
  return (
    <Sheet label={name} onClose={onClose}>
      {(close) => (
        <>
          <h2 className="truncate px-3 pb-2.5 pt-1 text-xl font-bold">{name}</h2>
          {TYPES.map(({ type, label }) => (
            <button
              key={type}
              type="button"
              aria-pressed={mark.type === type}
              onClick={() => { updateEntryType(index, type, type === 'section' ? autoLabelSection(tapMap) : undefined); close(); }}
              className={`${SHEET_ROW} ${mark.type === type ? 'bg-gray-800' : ''}`}
            >
              <span className="flex-1">{label}</span>
              {mark.type === type && <CheckIcon />}
            </button>
          ))}
          <SheetDivider />
          <button
            type="button"
            onClick={() => {
              engine.seek(Math.max(0, mark.time - REPLAY_LEAD));
              if (!useTransportStore.getState().playing) engine.play();
              close();
            }}
            className={SHEET_ROW}
          >
            <PlayIcon />
            Play from here
          </button>
        </>
      )}
    </Sheet>
  );
}

/** The song's sections. Tap one to go there, and again on its name to change it. */
function Sections({ renaming, setRenaming }: { renaming: boolean; setRenaming: (renaming: boolean) => void }) {
  const engine = useAudioEngine();
  const { tapMap, selectedIndex, setSelectedIndex, updateSectionLabel } = useMarkerEditorStore();
  const sections = sectionRows(tapMap);
  const playing = useTransportStore((s) => s.playing);
  const sounding = useTransportStore((s) => sections.findLast((r) => r.entry.time <= s.position)?.index);
  const [menuFor, setMenuFor] = useState<number | null>(null);
  /** The name before this change, for Escape. */
  const before = useRef('');
  const rows = useRef<Map<number, HTMLLIElement | null>>(new Map());

  const show = (index: number | null | undefined) => {
    if (index != null) rows.current.get(index)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  };
  const selectedSection = selectedIndex === null || !tapMap[selectedIndex] ? null : findEnclosingSectionIndex(tapMap, selectedIndex);
  useEffect(() => { if (playing) show(sounding); }, [playing, sounding]);
  useEffect(() => { show(selectedSection); }, [selectedSection, renaming]);

  if (sections.length === 0) {
    return (
      <p className="flex min-h-0 flex-1 items-center justify-center px-8 text-center text-gray-300 text-balance">
        Play the song. Tap Section where each part starts, and Measure at the start of each measure in between.
      </p>
    );
  }

  const menuRow = sections.find((r) => r.index === menuFor);
  return (
    <>
      <ol className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto overscroll-contain px-3 pb-3">
        {sections.map(({ index, entry, measures, links }) => {
          const on = index === selectedIndex;
          const name = entry.label || 'Unnamed';
          const lead = (
            <span className="flex w-9 shrink-0 justify-end text-sm text-gray-400 tabular-nums">
              {index === sounding ? <SpeakerIcon label="Playing now" /> : formatTime(entry.time)}
            </span>
          );
          return (
            <li
              key={index}
              ref={(el) => { if (el) rows.current.set(index, el); else rows.current.delete(index); }}
              className={`flex h-11 shrink-0 scroll-my-1 items-center rounded-[10px] text-gray-50 ${on ? 'border-l-4 border-gray-50' : 'bg-gray-800/60'}`}
              style={on ? { backgroundColor: 'var(--band-raised)' } : undefined}
            >
              {on && renaming ? (
                <div className="flex h-full min-w-0 flex-1 items-center gap-3 pl-2.5 pr-3.5">
                  {lead}
                  <input
                    autoFocus
                    // Kept as it's typed: a phone's Save doesn't take the focus from here first.
                    value={entry.label ?? ''}
                    onChange={(e) => updateSectionLabel(index, e.target.value)}
                    onFocus={(e) => { before.current = entry.label ?? ''; e.target.select(); }}
                    onBlur={() => setRenaming(false)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') updateSectionLabel(index, before.current);
                      if (e.key === 'Enter' || e.key === 'Escape') setRenaming(false);
                    }}
                    enterKeyHint="done"
                    autoCapitalize="words"
                    autoComplete="off"
                    aria-label="Section name"
                    className="focus-quiet h-full min-w-0 flex-1 bg-transparent text-[17px] font-semibold outline-none"
                  />
                </div>
              ) : (
                <button
                  type="button"
                  aria-current={on || undefined}
                  aria-label={on ? `Rename ${name}` : undefined}
                  onClick={() => {
                    if (on) { setRenaming(true); return; }
                    setSelectedIndex(index);
                    engine.seek(entry.time);
                  }}
                  className={`flex h-full min-w-0 flex-1 items-center gap-3 rounded-[10px] text-left ${on ? 'pl-2.5' : 'pl-3.5 pr-3.5 active:bg-gray-700'}`}
                >
                  {lead}
                  <span className="flex min-w-0 flex-1 items-center gap-2">
                    <span className={`truncate text-[17px] font-semibold ${entry.label ? '' : 'text-gray-400'}`}>{name}</span>
                    {on && <PencilIcon className="h-4 w-4 shrink-0" />}
                  </span>
                  {links.length > 0 && <span className="max-w-[40%] shrink-0 truncate text-sm text-red-300">→ m. {links.join(', ')}</span>}
                  {!on && <span className="shrink-0 text-[15px] text-gray-300 tabular-nums">{count(measures, 'measure')}</span>}
                </button>
              )}
              {on && !renaming && (
                <button type="button" onClick={() => setMenuFor(index)} aria-label={`${name} options`} aria-haspopup="dialog" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[10px]">
                  <DotsIcon />
                </button>
              )}
            </li>
          );
        })}
      </ol>
      {menuRow && <SectionSheet row={menuRow} onClose={() => setMenuFor(null)} />}
    </>
  );
}

/** Clearing a section out, or removing its mark. */
function SectionSheet({ row, onClose }: { row: SectionRow; onClose: () => void }) {
  const { tapMap, deleteEntriesWhere, deleteEntry } = useMarkerEditorStore();
  const inside = row.measures - 1;
  const actions: { label: string; n: number; kinds: ('beat' | 'measure')[] }[] = [
    { label: 'Delete its beats', n: row.beats, kinds: ['beat'] },
    { label: 'Delete its measures', n: inside, kinds: ['measure'] },
    { label: 'Delete both', n: row.beats + inside, kinds: ['beat', 'measure'] },
  ];
  const name = row.entry.label || 'Unnamed';
  return (
    <Sheet label={`${name} options`} onClose={onClose}>
      {(close) => (
        <>
          <h2 className="truncate px-3 pb-2.5 pt-1 text-xl font-bold">{name}</h2>
          {actions.map((a) => (
            <button
              key={a.label}
              type="button"
              disabled={a.n === 0}
              onClick={() => { deleteEntriesWhere(inSection(tapMap, row.index, a.kinds)); close(); }}
              className={`${SHEET_ROW} disabled:text-gray-500`}
            >
              <span className="flex-1">{a.label}</span>
              <span className="text-[15px] text-gray-400 tabular-nums">{a.n}</span>
            </button>
          ))}
          <SheetDivider />
          <button type="button" onClick={() => { deleteEntry(row.index); close(false); }} className={`${SHEET_ROW} text-red-400`}>
            <TrashIcon className="h-[22px] w-[22px]" />
            Delete section
          </button>
        </>
      )}
    </Sheet>
  );
}
