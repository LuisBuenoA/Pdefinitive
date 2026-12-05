import { describe, expect, test } from 'vitest';
import { bitmapSize } from '../../engine/engine';
import {
  GAP,
  MARGIN,
  MAX_BASE_PIXELS,
  MAX_BASE_SIDE,
  MAX_PAGES_IN_DOM,
  MAX_SCALE,
  computeLayout,
  mountedPages,
  positionAt,
  scrollTopFor,
} from './layout';

const letter = { width: 612, height: 792 };
const a4 = { width: 595.276, height: 841.89 };
const thousand = Array.from({ length: 1005 }, () => letter);

describe('device pixels (CA4)', () => {
  const onGrid = (css: number, dpr: number) => Math.abs(css * dpr - Math.round(css * dpr)) < 1e-6;
  const mixed = [letter, a4, { width: 300, height: 420.5 }, letter];

  test.each([1, 1.25, 1.5, 1.75, 2, 2.5])(
    'at devicePixelRatio %s every page box falls on whole device pixels, centred',
    (dpr) => {
      const l = computeLayout(mixed, 1085, dpr);
      for (let i = 0; i < mixed.length; i++) {
        for (const v of [l.tops[i], l.lefts[i], l.widths[i], l.heights[i]]) {
          expect(onGrid(v, dpr), `página ${i}: ${v}`).toBe(true);
        }
        expect(Math.abs(l.lefts[i] + l.widths[i] / 2 - 1085 / 2)).toBeLessThanOrEqual(1 / dpr);
      }
      expect(onGrid(l.totalHeight, dpr)).toBe(true);
    },
  );

  test('below the cap, the bitmap is exactly the box in device pixels (CSS × devicePixelRatio)', () => {
    for (const dpr of [1, 1.25, 1.5, 1.75]) {
      const l = computeLayout([letter, a4], 1085, dpr);
      [letter, a4].forEach((size, i) => {
        expect(l.renderScales[i]).toBe(l.scale * dpr);
        expect(bitmapSize(size, l.renderScales[i])).toEqual({
          width: Math.round(l.widths[i] * dpr),
          height: Math.round(l.heights[i] * dpr),
        });
      });
    }
  });

  test('fit to width (up to 150 %) never reaches the cap with devicePixelRatio up to 2, in A4 and Letter', () => {
    const landscape = { width: a4.height, height: a4.width };
    for (const dpr of [1, 1.25, 1.5, 2]) {
      for (const size of [letter, a4, landscape]) {
        const l = computeLayout([size], 4000, dpr); // ancho de sobra: ajustar al ancho da 150 %
        expect(l.scale).toBe(MAX_SCALE);
        expect(l.renderScales[0]).toBe(MAX_SCALE * dpr);
      }
    }
    // Lo más grande: A4 a 150 % con devicePixelRatio 2, 1.786 × 2.526 px (4,5 MP).
    const b = bitmapSize(a4, computeLayout([a4], 4000, 2).renderScales[0]);
    expect(b).toEqual({ width: 1786, height: 2526 });
  });

  test('the base bitmap is capped at 8 MP and 4,096 px per side (T-20); the box still follows the zoom', () => {
    // Carta a 150 % con devicePixelRatio 4: 3.672 × 4.752 px (17,4 MP) sin tope.
    const l = computeLayout([letter], 4000, 4);
    expect(l.scale).toBe(MAX_SCALE);
    expect(Math.round(l.widths[0] * 4)).toBe(3672);
    const b = bitmapSize(letter, l.renderScales[0]);
    expect(b.width * b.height).toBeLessThanOrEqual(MAX_BASE_PIXELS);
    expect(Math.max(b.width, b.height)).toBeLessThanOrEqual(MAX_BASE_SIDE);
    expect(l.renderScales[0]).toBeGreaterThan(4); // justo en el tope: √(8 MP / (612 × 792)) ≈ 4,06
    // Una tira muy alta: manda el lado.
    const strip = { width: 200, height: 5000 };
    const s = computeLayout([strip], 4000, 1).renderScales[0];
    const side = bitmapSize(strip, s);
    expect(Math.max(side.width, side.height)).toBeLessThanOrEqual(MAX_BASE_SIDE);
    expect(side.height).toBeGreaterThan(MAX_BASE_SIDE - 2);
  });
});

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

  test('position (page and offset) round-trips to the same scroll offset', () => {
    const l = computeLayout(thousand, 800);
    for (const y of [0, 5, l.tops[2], l.tops[2] + 300, l.tops[3] - GAP / 2, l.tops[700] + 1]) {
      const p = positionAt(l, y);
      expect(Math.abs(scrollTopFor(l, p) - y), `y=${y}`).toBeLessThan(0.5);
    }
    expect(positionAt(l, l.tops[2])).toEqual({ page: 2, offset: 0 });
    expect(positionAt(l, l.tops[2] + l.heights[2] / 2)).toEqual({ page: 2, offset: 0.5 });
  });

  test('the same position keeps the same page at the top with another width', () => {
    const p = positionAt(computeLayout(thousand, 800), computeLayout(thousand, 800).tops[40] + 100);
    const narrow = computeLayout(thousand, 500);
    const y = scrollTopFor(narrow, p);
    expect(positionAt(narrow, y).page).toBe(40);
    expect(scrollTopFor(narrow, { page: 5000, offset: 0 })).toBe(narrow.tops[1004]); // fuera de rango
  });

  test('a view in the middle mounts the page in sight', () => {
    const l = computeLayout(thousand, 800);
    const y = l.tops[500] + 10;
    const r = mountedPages(l, y, 800)!;
    expect(r.start).toBeLessThanOrEqual(500);
    expect(r.end).toBeGreaterThanOrEqual(500);
  });
});
