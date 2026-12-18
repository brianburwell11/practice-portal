/**
 * Collections are a band's song tags, offered in the player's dropdown and
 * opened with `?tag=`. Shared by the player and the server's link previews.
 */

/** Tags are lowercase, so "BBCF", "Bbcf" and "bbcf" are one collection. */
export function normalizeTag(tag: string): string {
  return tag.trim().toLowerCase();
}

/** Each tag lowercased, blanks and repeats dropped, in their first order. */
export function normalizeTags(tags: string[]): string[] {
  return [...new Set(tags.map(normalizeTag).filter(Boolean))];
}

/** A collection shows as its tag, lowercase like it is stored: "horn features". */
export function collectionLabel(tag: string): string {
  return tag;
}
