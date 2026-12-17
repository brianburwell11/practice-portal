import { create } from 'zustand';
import type { TapMapEntry } from '../audio/types';
import { editorSwap } from '../utils/editorSwap';
import type { ScoreOrder } from '../components/sheet/scoreJumps';

const MAX_UNDO = 50;

const sortByTime = (entries: TapMapEntry[]) =>
  [...entries].sort((a, b) => a.time - b.time);

interface TapMapEditorState {
  isOpen: boolean;
  tapMap: TapMapEntry[];
  dirty: boolean;
  selectedIndex: number | null;
  /** A span dragged out on the waveform: every marker inside it is selected */
  rangeSelection: { start: number; end: number } | null;
  undoStack: TapMapEntry[][];
  onComplete: ((tapMap: TapMapEntry[]) => void) | null;
  /** The next click on a measure in the score preview links the selected tap to it */
  linkingScore: boolean;
  /** The score's own order, from the sheet music preview: numbers the timeline's measure markers */
  scoreOrder: ScoreOrder | null;

  open: (tapMap: TapMapEntry[], onComplete?: (tapMap: TapMapEntry[]) => void) => void;
  close: () => void;
  addEntry: (entry: TapMapEntry) => void;
  deleteEntry: (index: number) => void;
  moveEntry: (index: number, newTime: number) => void;
  updateSectionLabel: (index: number, label: string) => void;
  updateEntryType: (index: number, type: TapMapEntry['type'], label?: string) => void;
  /** Show this written measure (0-based) at a measure or section tap; undefined goes back to automatic */
  setScoreMeasure: (index: number, measure: number | undefined) => void;
  setLinkingScore: (linking: boolean) => void;
  setScoreOrder: (order: ScoreOrder | null) => void;
  deleteEntriesWhere: (predicate: (entry: TapMapEntry) => boolean) => void;
  setSelectedIndex: (index: number | null) => void;
  setRangeSelection: (range: { start: number; end: number } | null) => void;
  /** Delete every marker in the range selection, as one undo step */
  deleteRangeSelection: () => void;
  undo: () => void;
  importTapMap: (entries: TapMapEntry[]) => void;
}

const initialState = {
  isOpen: false,
  tapMap: [] as TapMapEntry[],
  dirty: false,
  selectedIndex: null as number | null,
  rangeSelection: null as { start: number; end: number } | null,
  undoStack: [] as TapMapEntry[][],
  onComplete: null as ((tapMap: TapMapEntry[]) => void) | null,
  linkingScore: false,
  scoreOrder: null as ScoreOrder | null,
};

const pushUndo = (stack: TapMapEntry[][], snapshot: TapMapEntry[]): TapMapEntry[][] => {
  const next = [...stack, snapshot];
  if (next.length > MAX_UNDO) next.shift();
  return next;
};

/** Where the selected marker is in `next`, or null if it's gone. */
const keepSelected = (state: TapMapEditorState, next: TapMapEntry[]): number | null => {
  const at = state.selectedIndex === null ? -1 : next.indexOf(state.tapMap[state.selectedIndex]);
  return at === -1 ? null : at;
};

export const useMarkerEditorStore = create<TapMapEditorState>((set, get) => ({
  ...initialState,

  open: (tapMap, onComplete) =>
    editorSwap(() =>
      set({
        isOpen: true,
        tapMap: sortByTime(tapMap),
        dirty: false,
        selectedIndex: null,
        rangeSelection: null,
        undoStack: [],
        onComplete: onComplete ?? null,
        linkingScore: false,
      }),
    ),

  // Only an actual close swaps the page; closing what's shut (a band
  // switch closes all three) just resets.
  close: () => (get().isOpen ? editorSwap(() => set({ ...initialState })) : set({ ...initialState })),

  addEntry: (entry) =>
    set((state) => {
      const next = sortByTime([...state.tapMap, entry]);
      return {
        undoStack: pushUndo(state.undoStack, state.tapMap),
        tapMap: next,
        selectedIndex: keepSelected(state, next),
        dirty: true,
      };
    }),

  deleteEntry: (index) =>
    set((state) => {
      const next = state.tapMap.filter((_, i) => i !== index);
      return {
        undoStack: pushUndo(state.undoStack, state.tapMap),
        tapMap: next,
        selectedIndex: keepSelected(state, next),
        dirty: true,
      };
    }),

  moveEntry: (index, newTime) =>
    set((state) => {
      const moved = { ...state.tapMap[index], time: newTime };
      const rest = state.tapMap.filter((_, i) => i !== index);
      const sorted = sortByTime([...rest, moved]);
      const newIndex = sorted.indexOf(moved);
      return {
        undoStack: pushUndo(state.undoStack, state.tapMap),
        tapMap: sorted,
        selectedIndex: newIndex,
        dirty: true,
      };
    }),

  updateSectionLabel: (index, label) =>
    set((state) => ({
      tapMap: state.tapMap.map((e, i) =>
        i === index ? { ...e, label } : e,
      ),
      dirty: true,
    })),

  updateEntryType: (index, type, label) =>
    set((state) => {
      const current = state.tapMap[index];
      if (!current || current.type === type) return state;
      const next: TapMapEntry =
        type === 'section'
          ? { time: current.time, type, label: label ?? current.label ?? '' }
          : { time: current.time, type };
      // A beat can't move the score; a measure or section keeps its link.
      if (type !== 'beat' && current.scoreMeasure !== undefined) next.scoreMeasure = current.scoreMeasure;
      return {
        undoStack: pushUndo(state.undoStack, state.tapMap),
        tapMap: state.tapMap.map((e, i) => (i === index ? next : e)),
        dirty: true,
      };
    }),

  setScoreMeasure: (index, measure) =>
    set((state) => {
      const current = state.tapMap[index];
      if (!current || current.type === 'beat' || current.scoreMeasure === measure) return { linkingScore: false };
      const next: TapMapEntry = { ...current };
      if (measure === undefined) delete next.scoreMeasure;
      else next.scoreMeasure = Math.max(0, Math.round(measure));
      return {
        undoStack: pushUndo(state.undoStack, state.tapMap),
        tapMap: state.tapMap.map((e, i) => (i === index ? next : e)),
        linkingScore: false,
        dirty: true,
      };
    }),

  setLinkingScore: (linking) => set({ linkingScore: linking }),

  setScoreOrder: (order) => set({ scoreOrder: order }),

  deleteEntriesWhere: (predicate) =>
    set((state) => {
      const selected =
        state.selectedIndex !== null ? state.tapMap[state.selectedIndex] : null;
      const next = state.tapMap.filter((e) => !predicate(e));
      if (next.length === state.tapMap.length) return state;
      const nextSelectedIndex =
        selected && !predicate(selected) ? next.indexOf(selected) : null;
      return {
        undoStack: pushUndo(state.undoStack, state.tapMap),
        tapMap: next,
        selectedIndex: nextSelectedIndex === -1 ? null : nextSelectedIndex,
        dirty: true,
      };
    }),

  setSelectedIndex: (index) => set({ selectedIndex: index, rangeSelection: null, linkingScore: false }),

  setRangeSelection: (range) => set({ rangeSelection: range, selectedIndex: null, linkingScore: false }),

  deleteRangeSelection: () =>
    set((state) => {
      const range = state.rangeSelection;
      if (!range) return state;
      const next = state.tapMap.filter((e) => e.time < range.start || e.time > range.end);
      if (next.length === state.tapMap.length) return { rangeSelection: null };
      return {
        undoStack: pushUndo(state.undoStack, state.tapMap),
        tapMap: next,
        rangeSelection: null,
        selectedIndex: null,
        dirty: true,
      };
    }),

  undo: () =>
    set((state) => {
      if (state.undoStack.length === 0) return state;
      const stack = [...state.undoStack];
      const previous = stack.pop()!;
      return {
        undoStack: stack,
        tapMap: previous,
        selectedIndex: keepSelected(state, previous),
        rangeSelection: null,
        dirty: true,
      };
    }),

  importTapMap: (entries) =>
    set((state) => ({
      undoStack: pushUndo(state.undoStack, state.tapMap),
      tapMap: sortByTime(entries),
      selectedIndex: null,
      rangeSelection: null,
      dirty: true,
    })),
}));
