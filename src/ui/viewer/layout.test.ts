import { describe, expect, test } from 'vitest';
import { GAP, MARGIN, MAX_PAGES_IN_DOM, MAX_SCALE, computeLayout, mountedPages } from './layout';

const letter = { width: 612, height: 792 };
const thousand = Array.from({ length: 1005 }, () => letter);

describe('layout', () => {
  test('fits the width without exceeding the max scale and stacks pages with a gap', () => {
    const narrow = computeLayout([letter, letter], 400);
    expect(narrow.scale).toBeCloseTo((400 - 2 * MARGIN) / 612);
    expect(narrow.tops[1]).toBe(MARGIN + narrow.heights[0] + GAP);
    const wide = computeLayout([letter], 4000);
    expect(wide.scale).toBe(MAX_SCALE);
    expect(wide.totalHeight).toBe(MARGIN + Math.round(792 * MAX_SCALE) + MARGIN);
  });

  test('mounts nothing without a measured width', () => {
    expect(mountedPages(computeLayout(thousand, 0), 0, 800)).toBeNull();
    expect(mountedPages(computeLayout([], 800), 0, 800)).toBeNull();
  });

  test('at the start, the visible pages plus one reserve page below', () => {
    const l = computeLayout(thousand, 800); // páginas de ~991 px
    expect(mountedPages(l, 0, 800)).toEqual({ start: 0, end: 1 });
  });

  test('scrolling through the 1,005 pages never mounts more than 10 and reaches the last one', () => {
    for (const [width, height] of [
      [800, 800],
      [300, 2000], // páginas pequeñas en una vista alta
      [100, 4000],
    ]) {
      const l = computeLayout(thousand, width);
      let max = 0;
      let last = 0;
      for (let y = 0; y <= l.totalHeight; y += height / 3) {
        const r = mountedPages(l, y, height)!;
        max = Math.max(max, r.end - r.start + 1);
        last = Math.max(last, r.end);
        expect(r.start).toBeGreaterThanOrEqual(0);
        expect(r.end).toBeLessThan(1005);
      }
      expect(max).toBeLessThanOrEqual(MAX_PAGES_IN_DOM);
      expect(last).toBe(1004);
    }
  });

  test('a view in the middle mounts the page in sight', () => {
    const l = computeLayout(thousand, 800);
    const y = l.tops[500] + 10;
    const r = mountedPages(l, y, 800)!;
    expect(r.start).toBeLessThanOrEqual(500);
    expect(r.end).toBeGreaterThanOrEqual(500);
  });
});
