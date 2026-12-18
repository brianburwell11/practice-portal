import { describe, expect, it } from 'vitest';
import { initialHiddenPartIds } from './sheetMusicSongStorage';

const part = (id: string, hiddenInSource = false) => ({ id, hiddenInSource });
const ids = (s: Set<string>) => [...s];

describe('initialHiddenPartIds', () => {
  const parts = [part('P1'), part('P2', true), part('P3')];

  it('follows the score file when nothing is saved', () => {
    expect(ids(initialHiddenPartIds(parts, null))).toEqual(['P2']);
  });

  it('adds the file\'s hidden parts to a save from before they were tracked', () => {
    expect(ids(initialHiddenPartIds(parts, { hiddenPartIds: ['P3'] }))).toEqual(['P2', 'P3']);
  });

  it('keeps a part shown that the file hides', () => {
    expect(ids(initialHiddenPartIds(parts, { hiddenPartIds: [], sourceHiddenPartIds: ['P2'] }))).toEqual([]);
  });

  it('shows a part again once the file stops hiding it', () => {
    const now = [part('P1'), part('P2'), part('P3')];
    expect(ids(initialHiddenPartIds(now, { hiddenPartIds: ['P2', 'P3'], sourceHiddenPartIds: ['P2'] }))).toEqual(['P3']);
  });

  it('never hides every part, and ignores parts that are gone', () => {
    expect(ids(initialHiddenPartIds([part('P1')], { hiddenPartIds: ['P1'] }))).toEqual([]);
    expect(ids(initialHiddenPartIds([part('P1'), part('P2')], { hiddenPartIds: ['P9'] }))).toEqual([]);
  });
});
