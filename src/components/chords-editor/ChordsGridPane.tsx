import { useChordsEditorStore } from '../../store/chordsEditorStore';
import { displayChord } from '../../audio/chordSymbols';
import type { ChordEvent } from '../../audio/chordsTypes';
import { formatPrecise } from './time';
import { useChordGrid } from './useChordGrid';

/**
 * Grid mode: type chords onto the song's beat grid, one cell per beat.
 * Space = next beat, Tab = next bar, Shift goes back, `/` repeats the last
 * chord, `%` copies the previous bar, `<` pushes a chord to the "and"
 * before its beat. The cursor cell is a real text input, so the app's
 * single-key shortcuts (m, s, n…) stay out of the way while typing.
 */
export function ChordsGridPane() {
  const setMode = useChordsEditorStore((s) => s.setMode);
  const {
    grid, bars, rows, barOf, byCell, free, playing, playIdx,
    cursor, anchor, rangeLo, rangeHi, buffer, error, lastTyped,
    inputRef, rowRefs, cellTime, barStart,
    commit, moveTo, togglePush, removeAtCursor, playFromCursor, type, onKeyDown, onCellDown,
  } = useChordGrid({ beatsPerRow: 16 });

  if (grid.length === 0) {
    return (
      <div className="flex-1 overflow-y-auto max-w-2xl w-full mx-auto py-4 text-sm text-gray-400 space-y-2">
        <p>This song has no beat map, so there's no beat grid to type on.</p>
        <p>
          Use{' '}
          <button type="button" className="underline text-gray-200" onClick={() => setMode('stamp')}>Stamp</button>{' '}
          to tap chords in as the song plays, or add a beat map in the beat map editor first.
        </p>
        <FreeTimeList chords={free} />
      </div>
    );
  }

  const tool = 'rounded bg-gray-700 hover:bg-gray-600 px-2.5 py-1.5 text-xs text-gray-300';
  // Toolbar buttons mustn't take focus from the cursor cell's input.
  const noFocus = (e: React.PointerEvent) => e.preventDefault();
  const cursorChord = byCell.get(cursor);

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      <div className="flex flex-wrap items-center gap-2 px-5 pb-2">
        {anchor !== null ? (
          <span className="text-xs text-blue-300">
            {barOf[rangeLo] === barOf[rangeHi] ? `Bar ${barOf[rangeLo] + 1}` : `Bars ${barOf[rangeLo] + 1}–${barOf[rangeHi] + 1}`} selected
            ({rangeHi - rangeLo + 1} {rangeHi === rangeLo ? 'beat' : 'beats'}): <Kbd>⌘C</Kbd> copy, <Kbd>⌘X</Kbd> cut, <Kbd>⌘V</Kbd> paste, <Kbd>⌫</Kbd> delete
          </span>
        ) : (
          <span className="text-xs text-gray-500 font-mono">
            Bar {barOf[cursor] + 1}, beat {cursor - barStart(cursor) + 1} · {formatPrecise(cellTime(cursor))}
          </span>
        )}
        <span className="flex-1" />
        <button type="button" className={tool} onPointerDown={noFocus} onClick={() => { if (commit()) moveTo(cursor - 1); }}>‹ Beat</button>
        <button type="button" className={tool} onPointerDown={noFocus} onClick={() => { if (commit()) moveTo(cursor + 1); }}>Beat ›</button>
        <button type="button" className={tool} onPointerDown={noFocus} onClick={() => { if (commit()) moveTo(bars[barOf[cursor] + 1]?.cells[0] ?? cursor); }}>Bar ›</button>
        <button type="button" className={tool} disabled={!cursorChord} onPointerDown={noFocus} onClick={() => { if (commit()) togglePush(); }}>
          {cursorChord?.push ? 'Unpush' : 'Push'}
        </button>
        <button type="button" className={tool} disabled={!cursorChord} onPointerDown={noFocus} onClick={removeAtCursor}>Delete</button>
        <button type="button" className={tool} onPointerDown={noFocus} onClick={() => { if (commit()) playFromCursor(); }}>
          {playing ? 'Pause' : 'Play from here'}
        </button>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto px-5 pb-3">
        <FreeTimeList chords={free} onStamp={() => setMode('stamp')} />
        <div className="space-y-2">
          {rows.map((row, ri) => (
            <div key={ri} ref={(el) => { rowRefs.current[ri] = el; }} className="grid gap-0" style={{ gridTemplateColumns: `repeat(${row.cols}, minmax(0, 1fr))` }}>
              {row.bars.map((bi) => {
                const bar = bars[bi];
                return (
                  <div
                    key={bi}
                    data-bar={bi}
                    className="relative grid border-l-2 border-gray-500"
                    style={{ gridColumn: `span ${bar.cells.length}`, gridTemplateColumns: `repeat(${bar.cells.length}, minmax(0, 1fr))` }}
                  >
                    <span className="absolute -top-0.5 left-1 right-1 flex items-baseline gap-1 text-[9px] text-gray-500 pointer-events-none whitespace-nowrap overflow-hidden">
                      {bi + 1}
                      {bar.label && <span className="truncate text-[10px] font-semibold text-amber-500">{bar.label}</span>}
                    </span>
                    {bar.cells.map((ci) => {
                      const placed = byCell.get(ci);
                      const isCursor = ci === cursor;
                      const isSelected = anchor !== null && ci >= rangeLo && ci <= rangeHi;
                      const isPlaying = ci === playIdx;
                      return (
                        <div
                          key={ci}
                          data-cell={ci}
                          onPointerDown={onCellDown(ci)}
                          className={`relative h-11 flex items-end px-1 pb-1.5 border-r border-dashed border-gray-700 cursor-text select-none ${
                            isCursor ? 'bg-blue-900/40' : isSelected ? 'bg-blue-500/15' : 'hover:bg-gray-800/40'
                          } ${isPlaying ? 'shadow-[inset_0_-3px_0_0_rgb(251,191,36)]' : ''}`}
                        >
                          {isCursor ? (
                            <input
                              ref={inputRef}
                              autoFocus
                              value={buffer}
                              onChange={(e) => type(e.target.value)}
                              onKeyDown={onKeyDown}
                              spellCheck={false}
                              autoCapitalize="off"
                              autoCorrect="off"
                              autoComplete="off"
                              aria-label={`Chord at bar ${bi + 1}, beat ${ci - bar.cells[0] + 1}`}
                              className={`absolute inset-0 w-full bg-transparent px-1 pt-3 text-sm font-mono outline-none ${
                                error ? 'text-red-400' : 'text-white'
                              } ${buffer ? '' : 'caret-blue-400'}`}
                            />
                          ) : null}
                          {placed && !(isCursor && buffer) && (
                            <span
                              className={`relative text-sm font-semibold whitespace-nowrap truncate pointer-events-none ${
                                isPlaying ? 'text-amber-300' : 'text-gray-100'
                              }`}
                              title={placed.offGrid ? 'Off the grid since the beat map changed' : placed.push ? 'Pushed: comes in on the "and" before' : undefined}
                            >
                              {placed.push && <span className="text-amber-400 mr-px">›</span>}
                              {displayChord(placed.chord.symbol)}
                              {placed.offGrid && <span className="ml-0.5 text-orange-400">•</span>}
                            </span>
                          )}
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

      <div className="min-h-[1.5rem] px-5 pb-1 text-xs">
        {error ? (
          <span className="text-red-400">{error}. Esc to clear.</span>
        ) : lastTyped ? (
          <span className="text-gray-500">
            <span className="font-mono">{lastTyped.typed}</span> saved as <span className="text-gray-200 font-semibold">{displayChord(lastTyped.stored)}</span>
          </span>
        ) : (
          <span className="text-gray-600">Sloppy spellings are fine: am7, c-7, bbmaj7, f#ø, d/f#, nc</span>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 px-5 py-2 text-[10px] text-gray-600 border-t border-gray-700">
        <span><Kbd>Space</Kbd> next beat</span>
        <span><Kbd>Tab</Kbd> next bar</span>
        <span><Kbd>⇧</Kbd> back</span>
        <span><Kbd>/</Kbd> repeat last chord</span>
        <span><Kbd>%</Kbd> copy previous bar</span>
        <span><Kbd>&lt;</Kbd> push to the &quot;and&quot;</span>
        <span><Kbd>⌫</Kbd> delete</span>
        <span><Kbd>⇧click</Kbd> select</span>
        <span><Kbd>⌘C</Kbd> <Kbd>⌘X</Kbd> <Kbd>⌘V</Kbd> copy, cut, paste</span>
        <span><Kbd>⌘↵</Kbd> play from here</span>
        <span><Kbd>⌘Z</Kbd> undo</span>
      </div>
    </div>
  );
}

function Kbd({ children }: { children: React.ReactNode }) {
  return <kbd className="px-1 py-0.5 bg-gray-800 rounded text-gray-400">{children}</kbd>;
}

/** Chords where there's no grid (before the first tap, after the last). */
export function FreeTimeList({ chords, onStamp }: { chords: ChordEvent[]; onStamp?: () => void }) {
  if (chords.length === 0) return null;
  return (
    <div className="mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-xs text-gray-500">
      <span className="italic">Free time:</span>
      {chords.map((c) => (
        <span key={c.time}>
          <span className="font-semibold text-gray-200">{displayChord(c.symbol)}</span> <span className="font-mono">{formatPrecise(c.time)}</span>
        </span>
      ))}
      {onStamp && (
        <button type="button" className="underline hover:text-gray-300" onClick={onStamp}>edit in Stamp</button>
      )}
    </div>
  );
}
