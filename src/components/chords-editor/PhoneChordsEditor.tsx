import { useEffect, useRef, useState } from 'react';
import { TrashIcon, type Menu } from '../../admin/AdminRibbon';
import { isOffGrid, lastAtOrBefore } from '../../audio/chordGrid';
import { displayChord } from '../../audio/chordSymbols';
import { useChordsEditorStore, type ChordsEditorMode } from '../../store/chordsEditorStore';
import { useTransportStore } from '../../store/transportStore';
import { ChevronDownIcon, ChevronRightIcon, ImportIcon, RedoIcon, SpeakerIcon, UndoIcon } from '../phone/icons';
import { CueControls, PhoneEditor, TOOL } from '../phone/PhoneEditor';
import { Sheet, SHEET_ROW } from '../phone/Sheet';
import { ChordSheetImport } from './ChordSheetImport';
import { FreeTimeList } from './ChordsGridPane';
import { formatPrecise } from './time';
import { useChordGrid, type ChordGrid } from './useChordGrid';
import { barBeat, NUDGE, SNAP_OPTIONS, useChordStamping } from './useChordStamping';

type Stamping = ReturnType<typeof useChordStamping>;

/** Two bars of 4/4 across a phone. */
const BEATS_PER_ROW = 8;

interface Props {
  songTitle: string;
  modes: { id: ChordsEditorMode; label: string }[];
  saving: boolean;
  error: string | null;
  /** How many chords a beat map edit left between beats. */
  offGrid: number;
  onSnapAll: () => void;
  onSave: () => void;
  onClose: () => void;
}

/** The chords editor on a phone: the song's bars to type on, or the chords as a list to stamp in. */
export function PhoneChordsEditor({ songTitle, modes, saving, error, offGrid, onSnapAll, onSave, onClose }: Props) {
  const { mode, setMode, undo, redo, undoStack, redoStack } = useChordsEditorStore();
  const g = useChordGrid({ beatsPerRow: BEATS_PER_ROW, phone: true });
  const stamping = useChordStamping(mode === 'stamp');
  const [importing, setImporting] = useState(false);
  const onGrid = mode === 'grid' && g.grid.length > 0;

  const menu: Menu = {
    id: 'song',
    kind: 'Chords',
    groups: [[
      { kind: 'action', label: 'Undo', icon: <UndoIcon />, show: true, enabled: undoStack.length > 0, onClick: undo },
      { kind: 'action', label: 'Redo', icon: <RedoIcon />, show: true, enabled: redoStack.length > 0, onClick: redo },
    ], [
      { kind: 'action', label: 'Import a chord sheet', icon: <ImportIcon />, show: true, enabled: true, onClick: () => setImporting(true) },
    ]],
  };

  const { chords, selected } = stamping;
  const picked = chords.find((c) => c.time === selected);

  return (
    <PhoneEditor
      editor="chords"
      songTitle={songTitle}
      modes={modes}
      mode={mode}
      // A chord still being typed goes in first.
      onMode={(m) => { if (mode !== 'grid' || g.commit()) setMode(m); }}
      menu={menu}
      saving={saving}
      error={error}
      onSave={() => { if (g.commit()) onSave(); }}
      onClose={onClose}
      fitKeyboard={mode === 'grid'}
      status={mode === 'stamp'
        ? `${chords.length} ${chords.length === 1 ? 'chord' : 'chords'}`
        : onGrid && (g.error
          ? <span role="alert" className="text-red-400">{g.error}</span>
          : `Bar ${g.barOf[g.cursor] + 1}, beat ${g.cursor - g.barStart(g.cursor) + 1}`)}
      controls={mode === 'stamp' ? (
        <CueControls
          label={stamping.stampLabel}
          onCue={stamping.stampNext}
          cueDisabled={!stamping.next}
          onBack={stamping.takeBack}
          backLabel="Take back the last chord"
          backDisabled={stamping.stamped.length === 0}
          picked={picked ? { name: displayChord(picked.symbol), time: formatPrecise(picked.time) } : null}
          pickHint="Tap a chord"
          step={NUDGE}
          onNudge={(delta) => { if (selected !== null) stamping.nudge(selected, delta); }}
          onReplay={stamping.replay}
          replayLabel="Replay the chord"
        />
      ) : onGrid && <BeatTools g={g} />}
    >
      {/* Stamp marks them in its list instead, and the keyboard leaves no room. */}
      {offGrid > 0 && onGrid && !g.typing && (
        <div className="mx-3 mb-2 flex shrink-0 items-center gap-3 rounded-xl bg-gray-800 py-1 pl-3.5 pr-1 text-sm">
          <span className="min-w-0 flex-1 text-orange-400">{offGrid} {offGrid === 1 ? 'chord is' : 'chords are'} off the grid</span>
          <button type="button" onClick={onSnapAll} className="h-11 shrink-0 rounded-lg px-3 font-semibold text-blue-400">Snap to grid</button>
        </div>
      )}
      {mode === 'stamp' ? <StampList s={stamping} /> : onGrid ? <BarGrid g={g} onStamp={() => setMode('stamp')} /> : <NoBeatMap onStamp={() => setMode('stamp')} />}
      {importing && (
        <Sheet label="Import a chord sheet" onClose={() => setImporting(false)}>
          {(close) => (
            <ChordSheetImport
              phone
              onClose={() => close()}
              onAdd={(items) => {
                stamping.setQueue([...stamping.queue, ...items]);
                setMode('stamp');
                close(false);
              }}
            />
          )}
        </Sheet>
      )}
    </PhoneEditor>
  );
}

function NoBeatMap({ onStamp }: { onStamp: () => void }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-4 p-6 text-center">
      <p className="text-gray-300 text-balance">This song has no beat map, so there are no bars to type on. Stamp the chords in as it plays instead.</p>
      <button type="button" onClick={onStamp} className="h-11 rounded-xl bg-gray-700 px-4 font-semibold active:bg-gray-600">Stamp chords</button>
    </div>
  );
}

/** Grid: the song's bars, one box per beat. Tap a beat to type its chord. */
function BarGrid({ g, onStamp }: { g: ChordGrid; onStamp: () => void }) {
  const { rows, bars, byCell, cursor, playIdx, buffer, error, typing, setTyping, inputRef, rowRefs } = g;
  return (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-3">
      <FreeTimeList chords={g.free} onStamp={onStamp} />
      <div className="flex flex-col gap-1">
        {rows.map((row, ri) => (
          <div key={ri} ref={(el) => { rowRefs.current[ri] = el; }} className="grid scroll-my-2 gap-x-1" style={{ gridTemplateColumns: `repeat(${row.cols}, minmax(0, 1fr))` }}>
            {row.bars.map((bi) => {
              const bar = bars[bi];
              return (
                <div
                  key={bi}
                  className="relative grid overflow-hidden rounded-[10px] bg-gray-800/60"
                  style={{ gridColumn: `span ${bar.cells.length}`, gridTemplateColumns: `repeat(${bar.cells.length}, minmax(0, 1fr))` }}
                >
                  <span className="pointer-events-none absolute inset-x-1.5 top-1 z-10 flex items-baseline gap-1.5 text-[11px] leading-none text-gray-400 tabular-nums">
                    {bi + 1}
                    {bar.label && <span className="truncate font-semibold text-amber-500">{bar.label}</span>}
                  </span>
                  {bar.cells.map((ci, beat) => {
                    const placed = byCell.get(ci);
                    const here = ci === cursor;
                    const sounding = ci === playIdx;
                    // A long name runs on over the empty beats after it.
                    let room = 1;
                    while (beat + room < bar.cells.length && !byCell.has(ci + room) && ci + room !== cursor) room++;
                    return (
                      <div
                        key={ci}
                        // Keeps the keyboard up while the cursor moves to the tapped beat.
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => g.tapCell(ci)}
                        className={`relative flex h-14 items-end px-1 pb-2 ${beat > 0 ? 'border-l border-gray-700' : ''} ${here ? 'bg-blue-500/20 ring-2 ring-inset ring-blue-500' : ''}`}
                      >
                        {here && (
                          <input
                            ref={inputRef}
                            autoFocus={typing}
                            value={buffer}
                            onChange={(e) => g.type(e.target.value)}
                            onKeyDown={g.onKeyDown}
                            onFocus={() => setTyping(true)}
                            onBlur={() => setTyping(false)}
                            enterKeyHint="next"
                            spellCheck={false}
                            autoCapitalize="off"
                            autoCorrect="off"
                            autoComplete="off"
                            aria-label={`Chord at bar ${bi + 1}, beat ${beat + 1}`}
                            // 16px, or an iPhone zooms in on it.
                            className={`focus-quiet absolute inset-0 w-full bg-transparent px-1 pt-5 text-base font-semibold outline-none ${error ? 'text-red-400' : 'text-gray-50'}`}
                          />
                        )}
                        {placed && !(here && buffer) && (
                          <span className={`pointer-events-none absolute bottom-2 left-1 z-[1] truncate text-[15px] font-semibold ${sounding ? 'text-amber-300' : 'text-gray-50'}`} style={{ maxWidth: `calc(${room * 100}% - 0.375rem)` }}>
                            {placed.push && <span className="mr-px text-amber-400">›</span>}
                            {displayChord(placed.chord.symbol)}
                            {placed.offGrid && <span className="ml-0.5 text-orange-400">•</span>}
                          </span>
                        )}
                        {sounding && <span aria-hidden="true" className="absolute inset-x-1 bottom-0.5 h-[3px] rounded-full bg-amber-400" />}
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

/** Getting around the beats, and what to do with the chord on this one. */
function BeatTools({ g }: { g: ChordGrid }) {
  const { cursor, bars, barOf, byCell } = g;
  const chord = byCell.get(cursor);
  const last = cursor === g.grid.length - 1;
  // These never take the keyboard away from the beat being typed on.
  const keep = { onPointerDown: (e: React.PointerEvent) => e.preventDefault(), onMouseDown: (e: React.MouseEvent) => e.preventDefault() };
  return (
    <div className="flex items-center gap-2 pb-2 max-[359px]:gap-1">
      <button type="button" {...keep} onClick={() => g.stepTo(cursor - 1)} disabled={cursor === 0} aria-label="Previous beat" className={`${TOOL} w-11`}>
        <span className="rotate-180"><ChevronRightIcon /></span>
      </button>
      <button type="button" {...keep} onClick={() => g.stepTo(cursor + 1)} disabled={last} aria-label="Next beat" className={`${TOOL} w-11`}><ChevronRightIcon /></button>
      <button type="button" {...keep} onClick={() => g.stepTo(bars[barOf[cursor] + 1].cells[0])} disabled={barOf[cursor] === bars.length - 1} className={`${TOOL} min-w-0 flex-1`}>Next bar</button>
      <button
        type="button"
        {...keep}
        onClick={() => { if (g.commit()) g.togglePush(); }}
        disabled={!chord && !g.buffer}
        aria-label="Push to the “and” before the beat"
        aria-pressed={!!chord?.push}
        className={chord?.push ? `${TOOL} min-w-0 flex-1 !bg-blue-500 text-on-accent` : `${TOOL} min-w-0 flex-1`}
      >
        Push
      </button>
      <button type="button" {...keep} onClick={g.removeAtCursor} disabled={!chord} aria-label="Delete the chord" className={`${TOOL} w-11`}>
        <TrashIcon className="h-5 w-5" />
      </button>
    </div>
  );
}

const SNAP_WORDS = { off: 'Off', beat: 'Beat', half: 'Half beat', quarter: 'Quarter beat' };

/** Stamp: the chords waiting their turn, then every chord placed so far. */
function StampList({ s }: { s: Stamping }) {
  const { chords, queue, grid, selected, engine } = s;
  const [snapOpen, setSnapOpen] = useState(false);
  const playing = useTransportStore((t) => t.playing);
  const sounding = useTransportStore((t) => lastAtOrBefore(chords, t.position));
  const rows = useRef<Map<number, HTMLLIElement | null>>(new Map());
  const soundingTime = chords[sounding]?.time;
  const show = (time: number | null | undefined) => {
    if (time != null) rows.current.get(time)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  };
  useEffect(() => { if (playing) show(soundingTime); }, [playing, soundingTime]);
  useEffect(() => { show(selected); }, [selected]);

  return (
    <>
      <form className="flex shrink-0 gap-2 px-3" onSubmit={(e) => { e.preventDefault(); s.addToQueue(); }}>
        <input
          value={s.text}
          onChange={(e) => s.setText(e.target.value)}
          placeholder="Chords in order: G Em7 C D"
          aria-label="Chords to place, in order"
          enterKeyHint="done"
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          autoComplete="off"
          className="h-11 min-w-0 flex-1 rounded-xl bg-gray-800 px-3.5 text-base text-gray-50 placeholder:text-gray-400"
        />
        <button type="submit" disabled={!s.text.trim()} className="h-11 shrink-0 rounded-xl bg-gray-700 px-4 text-[15px] font-semibold active:bg-gray-600 disabled:text-gray-500">Add</button>
      </form>
      {s.bad.length > 0 && <p role="alert" className="shrink-0 px-4 pt-2 text-sm text-red-400">Not chord names I know: {s.bad.join(', ')}. Fix them and tap Add again.</p>}
      <div className="flex h-14 shrink-0 items-center gap-2 pr-3">
        <div className="flex h-full min-w-0 flex-1 items-center gap-1.5 overflow-x-auto overscroll-contain pl-3 scrollbar-none">
          {queue.length === 0 && <span className="px-1 text-sm text-gray-400">Nothing waiting to stamp</span>}
          {queue.map((q, i) => (
            <span key={i} className="flex shrink-0 items-center gap-1.5">
              {q.section && <span className={`text-[13px] font-semibold text-amber-500 ${i > 0 ? 'ml-1.5' : ''}`}>{q.section}</span>}
              <span className={`rounded-lg px-2.5 py-1 text-[15px] font-semibold ${i === 0 ? 'bg-blue-500 text-on-accent' : 'bg-gray-800 text-gray-300'}`}>{displayChord(q.symbol)}</span>
            </span>
          ))}
          {queue.length > 0 && <button type="button" onClick={() => s.setQueue([])} className="h-11 shrink-0 px-2 text-[15px] font-semibold text-blue-400">Clear</button>}
        </div>
        <button type="button" onClick={() => setSnapOpen(true)} aria-haspopup="dialog" className="flex h-11 shrink-0 items-center gap-1 rounded-full bg-gray-800 pl-3.5 pr-2.5 text-[15px] font-semibold active:bg-gray-700">
          Snap: {SNAP_OPTIONS.find((o) => o.value === s.snap)!.label}
          <ChevronDownIcon className="h-4 w-4" />
        </button>
      </div>

      {chords.length === 0 ? (
        <p className="flex min-h-0 flex-1 items-center justify-center px-8 text-center text-gray-300 text-balance">Add the chords above, play the song, and stamp each one as it starts.</p>
      ) : (
        <ol className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto overscroll-contain px-3 pb-3">
          {chords.map((c, i) => {
            const on = c.time === selected;
            return (
              <li
                key={c.time}
                ref={(el) => { if (el) rows.current.set(c.time, el); else rows.current.delete(c.time); }}
                className={`flex shrink-0 scroll-my-1 items-center rounded-[10px] text-gray-50 ${on ? 'border-l-4 border-gray-50' : 'bg-gray-800/60'}`}
                style={on ? { backgroundColor: 'var(--band-raised)' } : undefined}
              >
                <button
                  type="button"
                  aria-current={on || undefined}
                  onClick={() => { s.setRangeAnchor(null); s.select(c.time); engine.seek(c.time); }}
                  className={`flex h-11 min-w-0 flex-1 items-center gap-3 rounded-[10px] pr-3.5 text-left ${on ? 'pl-2.5' : 'pl-3.5 active:bg-gray-700'}`}
                >
                  <span className="flex w-9 shrink-0 justify-end text-sm text-gray-400 tabular-nums">{i === sounding ? <SpeakerIcon label="Playing now" /> : barBeat(c.time, grid)}</span>
                  <span className="min-w-0 flex-1 truncate text-[17px] font-semibold">{displayChord(c.symbol)}</span>
                  {isOffGrid(c.time, grid) && <span className="shrink-0 text-sm text-orange-400">off grid</span>}
                  <span className={`shrink-0 text-[15px] tabular-nums ${on ? 'font-semibold text-yellow-300' : 'text-gray-300'}`}>{formatPrecise(c.time)}</span>
                </button>
                {on && (
                  <button type="button" onClick={s.remove} aria-label={`Delete ${displayChord(c.symbol)}`} className="-ml-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-[10px]">
                    <TrashIcon className="h-5 w-5" />
                  </button>
                )}
              </li>
            );
          })}
        </ol>
      )}

      {snapOpen && (
        <Sheet label="Snap" onClose={() => setSnapOpen(false)}>
          {(close) => (
            <>
              <h2 className="px-3 pt-1 text-xl font-bold">Snap to</h2>
              <p className="px-3 pb-2.5 pt-1 text-sm text-gray-400">
                {grid.length === 0 ? 'This song has no beat map, so there’s nothing to snap to.' : 'Lines your stamps up with the beat. Never where there are no bars.'}
              </p>
              {SNAP_OPTIONS.map((o) => (
                <button key={o.value} type="button" aria-pressed={s.snap === o.value} onClick={() => { s.setSnap(o.value); close(); }} className={`${SHEET_ROW} ${s.snap === o.value ? 'bg-gray-800' : ''}`}>
                  <span className="flex-1">{SNAP_WORDS[o.value]}</span>
                  {s.snap === o.value && (
                    <svg className="h-[22px] w-[22px] shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12l5 5 9-10" /></svg>
                  )}
                </button>
              ))}
            </>
          )}
        </Sheet>
      )}
    </>
  );
}
