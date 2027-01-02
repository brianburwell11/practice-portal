import { describe, expect, it } from 'vitest';
import { layoutSpread, rowScrollLeft, twoPageRoles } from './pageSpread';

describe('layoutSpread', () => {
  const page = { width: 400, height: 500 };

  it('stacks pages in one column, centered', () => {
    const { pages, height } = layoutSpread([page, page], 1, 1000, 12, 16);
    expect(pages.map((p) => [p.left, p.top, p.row])).toEqual([[300, 12, 0], [300, 528, 1]]);
    expect(height).toBe(12 + 2 * (500 + 16));
  });

  it('puts pages side by side, rows top-aligned and centered', () => {
    const { pages, height } = layoutSpread([page, page, page], 2, 1000, 12, 16);
    expect(pages.map((p) => [p.left, p.top, p.row])).toEqual([[92, 12, 0], [508, 12, 0], [300, 528, 1]]);
    expect(height).toBe(12 + 2 * (500 + 16));
  });

  it('widens the content when a row is wider than the view', () => {
    expect(layoutSpread([page], 1, 300, 12, 16).width).toBe(424);
  });
});

describe('rowScrollLeft', () => {
  // Four 400 px pages in a row: lefts 12, 428, 844, 1260. The view is 900 px.
  const { pages } = layoutSpread(Array(4).fill({ width: 400, height: 500 }), 4, 900, 12, 16);

  it('starts each page right-aligned and slides to the next one by its end', () => {
    expect(rowScrollLeft(pages, 1, 900, 12)).toBe(428 + 400 + 12 - 900);
    expect(rowScrollLeft(pages, 1.5, 900, 12)).toBe(-60 + 208);
    expect(rowScrollLeft(pages, 2, 900, 12)).toBe(844 + 400 + 12 - 900);
  });

  it('is continuous across a page break', () => {
    expect(rowScrollLeft(pages, 1.9999, 900, 12)).toBeCloseTo(rowScrollLeft(pages, 2, 900, 12), 1);
  });

  it('keeps the current page and the next one whole at the end of a page', () => {
    const left = rowScrollLeft(pages, 1.999, 900, 12);
    expect(left).toBeLessThanOrEqual(pages[1].left);
    expect(left + 900).toBeGreaterThanOrEqual(pages[2].left + pages[2].width);
  });

  it('stays put on the last page', () => {
    expect(rowScrollLeft(pages, 3.5, 900, 12)).toBe(rowScrollLeft(pages, 3, 900, 12));
  });
});

describe('twoPageRoles', () => {
  it('shows the first two pages to start', () => {
    expect(twoPageRoles(4, 0, false)).toEqual(['current', 'other', 'leaving', 'off']);
  });

  it('keeps the page before until turned, then shows the page after', () => {
    expect(twoPageRoles(4, 1, false)).toEqual(['other', 'current', 'leaving', 'leaving']);
    expect(twoPageRoles(4, 1, true)).toEqual(['leaving', 'current', 'other', 'leaving']);
  });

  it('keeps the page before on the last page', () => {
    expect(twoPageRoles(3, 2, true)).toEqual(['leaving', 'other', 'current']);
  });

  it('turns off pages far from the current one', () => {
    expect(twoPageRoles(8, 5, true)[1]).toBe('off');
    expect(twoPageRoles(8, 5, true)[3]).toBe('leaving');
  });
});
