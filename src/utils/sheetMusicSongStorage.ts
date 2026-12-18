export interface SavedSheetMusicSongState {
  hiddenPartIds: string[];
  /** The parts the score file itself hid at the time (absent in older saves). */
  sourceHiddenPartIds?: string[];
}

/**
 * The parts to hide when a score opens: the saved selection, or what the
 * score file hides when there's none. A part whose visibility in the file has
 * changed since the save (or that an older save didn't know was hidden)
 * follows the file.
 */
export function initialHiddenPartIds(
  parts: readonly { id: string; hiddenInSource: boolean }[],
  saved: SavedSheetMusicSongState | null,
): Set<string> {
  const savedHidden = new Set(saved?.hiddenPartIds);
  const savedSource = new Set(saved?.sourceHiddenPartIds);
  const hidden = parts.filter((p) => (
    savedSource.has(p.id) === p.hiddenInSource ? savedHidden.has(p.id) : p.hiddenInSource
  ));
  // At least one part stays visible.
  return new Set(hidden.length < parts.length ? hidden.map((p) => p.id) : []);
}

function storageKey(songId: string): string {
  return `sheetMusic:${songId}`;
}

export function saveSheetMusicSongState(
  songId: string,
  state: SavedSheetMusicSongState,
): void {
  try {
    localStorage.setItem(storageKey(songId), JSON.stringify(state));
  } catch {
    // Quota exceeded or unavailable — silently ignore
  }
}

export function loadSheetMusicSongState(
  songId: string,
): SavedSheetMusicSongState | null {
  try {
    const raw = localStorage.getItem(storageKey(songId));
    if (!raw) return null;
    return JSON.parse(raw) as SavedSheetMusicSongState;
  } catch {
    return null;
  }
}
