import { useMemo, useState } from 'react';
import { tapScoreMeasures } from '../sheet/scoreJumps';
import { useMarkerEditorStore } from '../../store/markerEditorStore';

/**
 * The popover a measure badge on the beat map timeline opens: which score
 * measure the sheet music shows at that tap. Empty follows the score's own
 * order. A number (or a click on the score preview after Link) sends the
 * cursor to that measure, for vamps, cuts and jumps the chart doesn't show.
 *
 * Measure numbers here are 1-based; `scoreMeasure` is stored 0-based.
 */
export function ScoreLinkFields({ entryIndex, canPick, onClose }: { entryIndex: number; canPick: boolean; onClose: () => void }) {
  const linked = useMarkerEditorStore((s) => s.tapMap[entryIndex]?.scoreMeasure);
  // Keyed so the field starts over from the stored link when it changes elsewhere (undo).
  return <Fields key={`${entryIndex}:${linked}`} entryIndex={entryIndex} canPick={canPick} onClose={onClose} />;
}

function Fields({ entryIndex, canPick, onClose }: { entryIndex: number; canPick: boolean; onClose: () => void }) {
  const entry = useMarkerEditorStore((s) => s.tapMap[entryIndex]);
  const setScoreMeasure = useMarkerEditorStore((s) => s.setScoreMeasure);
  const setLinking = useMarkerEditorStore((s) => s.setLinkingScore);
  const tapMap = useMarkerEditorStore((s) => s.tapMap);
  const scoreOrder = useMarkerEditorStore((s) => s.scoreOrder);
  const linked = entry?.scoreMeasure;
  // The measure it shows without a link of its own: the placeholder.
  const auto = useMemo(() => {
    const unlinked = tapMap.map((e, i) => (i === entryIndex ? { ...e, scoreMeasure: undefined } : e));
    return tapScoreMeasures(unlinked, scoreOrder)[entryIndex];
  }, [tapMap, scoreOrder, entryIndex]);
  const [text, setText] = useState(linked === undefined ? '' : String(linked + 1));
  if (!entry || entry.type === 'beat') return null;

  const commit = () => {
    const n = Number.parseInt(text, 10);
    setScoreMeasure(entryIndex, Number.isFinite(n) && n >= 1 ? n - 1 : undefined);
  };
  const small = 'px-2 py-1 rounded bg-gray-700 hover:bg-gray-600 text-xs text-gray-200 transition-colors';

  return (
    <form
      className="flex items-center gap-1.5 p-1.5"
      onSubmit={(e) => { e.preventDefault(); commit(); onClose(); }}
    >
      <label htmlFor="score-link-measure" className="pl-1 text-xs text-gray-300 whitespace-nowrap">Score m.</label>
      <input
        id="score-link-measure"
        type="number"
        inputMode="numeric"
        min={1}
        autoFocus
        value={text}
        placeholder={auto == null ? 'Auto' : String(auto)}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        className="w-16 rounded bg-gray-900 border border-gray-600 px-1.5 py-0.5 text-xs text-gray-100 placeholder:text-gray-500"
        data-help="Which measure of the sheet music to show here. The score carries on from it. Leave it empty to follow the score's own order."
      />
      {canPick && (
        <button
          type="button"
          className={small}
          onMouseDown={(e) => e.preventDefault()} // keep a typed number from committing first
          onClick={() => { setLinking(true); onClose(); }}
          title="Click a measure in the sheet music to show it here"
        >
          Link
        </button>
      )}
      {linked !== undefined && (
        <button
          type="button"
          className={small}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => { setScoreMeasure(entryIndex, undefined); onClose(); }}
          title="Follow the score's own order here"
        >
          Auto
        </button>
      )}
    </form>
  );
}
