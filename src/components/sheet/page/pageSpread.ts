/** A page placed in the view, in content px, and the row of pages it sits in. */
export interface SpreadPage {
  top: number;
  left: number;
  width: number;
  height: number;
  row: number;
}

/**
 * Lays pages out `columns` to a row, each row centered in `viewWidth` and its
 * pages top-aligned. One column is the plain stack of pages.
 */
export function layoutSpread(
  sizes: { width: number; height: number }[],
  columns: number,
  viewWidth: number,
  gutter: number,
  gap: number,
): { pages: SpreadPage[]; width: number; height: number } {
  const cols = Math.max(1, columns);
  const pages: SpreadPage[] = [];
  let y = gutter;
  let width = viewWidth;
  for (let first = 0, row = 0; first < sizes.length; first += cols, row++) {
    const inRow = sizes.slice(first, first + cols);
    const rowWidth = inRow.reduce((sum, s) => sum + s.width, 0) + gap * (inRow.length - 1);
    let x = Math.max(gutter, Math.round((viewWidth - rowWidth) / 2));
    let rowHeight = 0;
    for (const s of inRow) {
      pages.push({ top: y, left: x, width: s.width, height: s.height, row });
      x += s.width + gap;
      rowHeight = Math.max(rowHeight, s.height);
    }
    width = Math.max(width, rowWidth + 2 * gutter);
    y += rowHeight + gap;
  }
  return { pages, width, height: y };
}

/**
 * What each page is doing with two pages on screen: two slots, even pages on
 * the left and odd on the right. The current page fills its slot. The other
 * slot keeps the page before it (`other`) until `turned` (a few bars into the
 * current page), then shows the page after it instead, so that page is up
 * well before it's played. Pages near the current one that aren't shown are
 * `leaving` (kept, faded out); the rest are `off`.
 */
export type TurnRole = 'current' | 'other' | 'leaving' | 'off';

export function twoPageRoles(count: number, current: number, turned: boolean): TurnRole[] {
  const c = Math.max(0, Math.min(count - 1, current));
  const roles: TurnRole[] = Array.from({ length: count }, (_, p) => (Math.abs(p - c) <= 2 ? 'leaving' : 'off'));
  if (count === 0) return roles;
  roles[c] = 'current';
  const before = c - 1 >= 0;
  const after = c + 1 < count;
  if (after && (turned || !before)) roles[c + 1] = 'other';
  else if (before) roles[c - 1] = 'other';
  return roles;
}

/**
 * Where a row of pages scrolls to (scrollLeft) `progress` pages in: the page
 * number plus how far through it playback is (0 to 1). Each page starts with
 * its right edge at the view's right edge and slides left until, at its end,
 * the next page's right edge is there instead. So the view moves steadily,
 * never jumps at a page break, and when the view holds two pages the next page
 * is always in view by the time it's needed. Not clamped to the scroll range.
 */
export function rowScrollLeft(pages: SpreadPage[], progress: number, viewWidth: number, gutter: number): number {
  if (pages.length === 0) return 0;
  const p = Math.max(0, Math.min(pages.length - 1, Math.floor(progress)));
  const t = Math.max(0, Math.min(1, progress - p));
  const at = (i: number) => pages[i].left + pages[i].width + gutter - viewWidth;
  const next = pages[p + 1]?.row === pages[p].row ? at(p + 1) : at(p);
  return at(p) + (next - at(p)) * t;
}
