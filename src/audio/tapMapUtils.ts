import type { TapMapEntry } from './types';

/** Get only section entries from a tapMap. */
export function getSections(tapMap: TapMapEntry[]): TapMapEntry[] {
  return tapMap.filter(e => e.type === 'section');
}

/** Get measure-level entries (sections + measures) from a tapMap. */
export function getMeasureStarts(tapMap: TapMapEntry[]): TapMapEntry[] {
  return tapMap.filter(e => e.type === 'section' || e.type === 'measure');
}

/** Binary search for the nearest entry to a given time. Returns the index. */
export function findNearestEntry(tapMap: TapMapEntry[], time: number): number {
  if (tapMap.length === 0) return -1;

  let lo = 0;
  let hi = tapMap.length - 1;

  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (tapMap[mid].time < time) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }

  // lo is the first entry >= time. Check if lo-1 is closer.
  if (lo > 0 && Math.abs(tapMap[lo - 1].time - time) < Math.abs(tapMap[lo].time - time)) {
    return lo - 1;
  }
  return lo;
}

/** Get the next auto-label letter for a new section (A, B, C, ..., Z, AA, AB, ...). */
export function autoLabelSection(tapMap: TapMapEntry[]): string {
  const sections = getSections(tapMap);
  const index = sections.length;
  // Simple: A-Z, then AA, AB, etc.
  if (index < 26) {
    return String.fromCharCode(65 + index);
  }
  return String.fromCharCode(65 + Math.floor(index / 26) - 1) + String.fromCharCode(65 + (index % 26));
}

/** Sort tapMap entries by time. Returns a new sorted array. */
export function sortTapMap(entries: TapMapEntry[]): TapMapEntry[] {
  return [...entries].sort((a, b) => a.time - b.time);
}

/**
 * Time range of the section at `sectionIndex` (an index into the full
 * tapMap, which must point at a `type === 'section'` entry). Upper
 * bound is exclusive; the last section runs to +Infinity.
 */
export function getSectionRange(
  tapMap: TapMapEntry[],
  sectionIndex: number,
): { start: number; end: number } {
  const start = tapMap[sectionIndex].time;
  for (let i = sectionIndex + 1; i < tapMap.length; i++) {
    if (tapMap[i].type === 'section') {
      return { start, end: tapMap[i].time };
    }
  }
  return { start, end: Number.POSITIVE_INFINITY };
}

/**
 * Walk backward from `entryIndex` to find the section that contains it.
 * Returns the tapMap index of that section, or `null` if no section
 * precedes the entry.
 */
export function findEnclosingSectionIndex(
  tapMap: TapMapEntry[],
  entryIndex: number,
): number | null {
  for (let i = entryIndex; i >= 0; i--) {
    if (tapMap[i].type === 'section') return i;
  }
  return null;
}

export interface SectionRow {
  /** Its place in the full tapMap. */
  index: number;
  entry: TapMapEntry;
  /** Measures in it. The section's own marker starts the first. */
  measures: number;
  /** Beat markers in it. */
  beats: number;
  /** Score measures (1-based) its taps are linked to, in order. */
  links: number[];
}

/** The tapMap's sections, with what's in each. */
export function sectionRows(tapMap: TapMapEntry[]): SectionRow[] {
  const rows: SectionRow[] = [];
  tapMap.forEach((entry, index) => {
    if (entry.type === 'section') rows.push({ index, entry, measures: 0, beats: 0, links: [] });
    const row = rows.at(-1);
    if (!row) return;
    if (entry.type === 'beat') {
      row.beats++;
      return;
    }
    row.measures++;
    if (entry.scoreMeasure !== undefined) row.links.push(entry.scoreMeasure + 1);
  });
  return rows;
}

/** Picks out the markers of these kinds inside the section at `sectionIndex`, never the section itself. */
export function inSection(tapMap: TapMapEntry[], sectionIndex: number, kinds: ('beat' | 'measure')[]): (entry: TapMapEntry) => boolean {
  const { start, end } = getSectionRange(tapMap, sectionIndex);
  return (e) => e.type !== 'section' && kinds.includes(e.type) && e.time >= start && e.time < end;
}
