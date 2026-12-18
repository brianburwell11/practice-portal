import { beforeEach, describe, expect, it } from 'vitest';
import { useMarkerEditorStore } from './markerEditorStore';
import type { TapMapEntry } from '../audio/types';

const MAP: TapMapEntry[] = [
  { time: 0, type: 'section', label: 'A' },
  { time: 1, type: 'beat' },
  { time: 2, type: 'measure' },
  { time: 3, type: 'beat' },
  { time: 4, type: 'section', label: 'B' },
];

const store = () => useMarkerEditorStore.getState();

describe('range selection', () => {
  beforeEach(() => store().open(MAP));

  it('deletes every marker inside the range, edges included, as one undo step', () => {
    store().setRangeSelection({ start: 1, end: 3 });
    store().deleteRangeSelection();
    expect(store().tapMap.map((e) => e.time)).toEqual([0, 4]);
    expect(store().rangeSelection).toBeNull();
    expect(store().dirty).toBe(true);
    store().undo();
    expect(store().tapMap).toEqual(MAP);
  });

  it('selecting one marker drops the range, and the other way round', () => {
    store().setRangeSelection({ start: 1, end: 3 });
    store().setSelectedIndex(4);
    expect(store().rangeSelection).toBeNull();
    store().setRangeSelection({ start: 1, end: 3 });
    expect(store().selectedIndex).toBeNull();
  });

  it('an empty range deletes nothing and leaves no undo step', () => {
    store().setRangeSelection({ start: 1.2, end: 1.8 });
    store().deleteRangeSelection();
    expect(store().tapMap).toEqual(MAP);
    expect(store().undoStack).toHaveLength(0);
  });
});

describe('score links', () => {
  beforeEach(() => store().open(MAP));

  it('links a measure tap to a score measure and undoes it', () => {
    store().setLinkingScore(true);
    store().setScoreMeasure(2, 7);
    expect(store().tapMap[2]).toEqual({ time: 2, type: 'measure', scoreMeasure: 7 });
    expect(store().linkingScore).toBe(false);
    expect(store().dirty).toBe(true);
    store().setScoreMeasure(2, undefined);
    expect(store().tapMap[2]).toEqual({ time: 2, type: 'measure' });
    store().undo();
    expect(store().tapMap[2].scoreMeasure).toBe(7);
  });

  it("doesn't link a beat, and turning a link into a beat drops it", () => {
    store().setScoreMeasure(1, 3);
    expect(store().tapMap[1]).toEqual({ time: 1, type: 'beat' });
    store().setScoreMeasure(2, 3);
    store().updateEntryType(2, 'section', 'X');
    expect(store().tapMap[2]).toEqual({ time: 2, type: 'section', label: 'X', scoreMeasure: 3 });
    store().updateEntryType(2, 'beat');
    expect(store().tapMap[2]).toEqual({ time: 2, type: 'beat' });
  });

  it('selecting another tap stops linking', () => {
    store().setLinkingScore(true);
    store().setSelectedIndex(4);
    expect(store().linkingScore).toBe(false);
  });
});

describe('the selected marker', () => {
  beforeEach(() => {
    store().open(MAP);
    store().setSelectedIndex(2);
  });
  const selected = () => (store().selectedIndex === null ? null : store().tapMap[store().selectedIndex!].time);

  it('stays selected when one is added, deleted or undone before it', () => {
    store().addEntry({ time: 0.5, type: 'beat' });
    expect(selected()).toBe(2);
    store().undo();
    expect(selected()).toBe(2);
    store().deleteEntry(1);
    expect(selected()).toBe(2);
  });

  it('is nothing once that marker is gone', () => {
    const added: TapMapEntry = { time: 5, type: 'measure' };
    store().addEntry(added);
    store().setSelectedIndex(store().tapMap.indexOf(added));
    store().undo();
    expect(store().selectedIndex).toBeNull();
    store().setSelectedIndex(2);
    store().importTapMap([{ time: 9, type: 'measure' }]);
    expect(store().selectedIndex).toBeNull();
  });
});
