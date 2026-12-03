/**
 * Disposición del desplazamiento continuo (F-02, CA2): dónde va cada página y cuáles se montan.
 * Sin DOM. Solo las páginas visibles, más una por arriba y otra por abajo, y nunca más de
 * `MAX_PAGES_IN_DOM`.
 */
import type { Size } from '../../engine/engine';

export const MARGIN = 16; // px alrededor del documento
export const GAP = 12; // px entre páginas
export const MAX_SCALE = 1.5; // px CSS por punto PDF (sin zum todavía: llega con F-02)
export const MAX_PAGES_IN_DOM = 10;
export const RESERVE_PAGES = 1; // por cada lado de las visibles

export interface Layout {
  scale: number; // px CSS por punto
  tops: Float64Array; // posición vertical de cada página
  widths: Float64Array;
  heights: Float64Array;
  totalHeight: number;
}

export function computeLayout(sizes: readonly Size[], availableWidth: number): Layout {
  const n = sizes.length;
  const maxWidth = sizes.reduce((m, s) => Math.max(m, s.width), 0);
  const usable = Math.max(0, availableWidth - 2 * MARGIN);
  const scale = maxWidth > 0 && usable > 0 ? Math.min(MAX_SCALE, usable / maxWidth) : 0;
  const tops = new Float64Array(n);
  const widths = new Float64Array(n);
  const heights = new Float64Array(n);
  let y = MARGIN;
  for (let i = 0; i < n; i++) {
    tops[i] = y;
    widths[i] = Math.round(sizes[i].width * scale);
    heights[i] = Math.round(sizes[i].height * scale);
    y += heights[i] + GAP;
  }
  const totalHeight = n > 0 ? y - GAP + MARGIN : 0;
  return { scale, tops, widths, heights, totalHeight };
}

/** Primer índice cuya parte inferior queda por debajo de `y` (búsqueda binaria). */
function firstEndingAfter(l: Layout, y: number): number {
  let low = 0;
  let high = l.tops.length - 1;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (l.tops[mid] + l.heights[mid] > y) high = mid;
    else low = mid + 1;
  }
  return low;
}

/** Último índice que empieza por encima de `y`. */
function lastStartingBefore(l: Layout, y: number): number {
  let low = 0;
  let high = l.tops.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (l.tops[mid] < y) low = mid;
    else high = mid - 1;
  }
  return low;
}

/** Posición en el documento para un desplazamiento: la página que ocupa el borde superior de la vista
 *  y qué parte de ella queda por encima, en fracción de su alto (F-07). No depende del zum. */
export function positionAt(l: Layout, scrollTop: number): { page: number; offset: number } {
  if (l.tops.length === 0) return { page: 0, offset: 0 };
  const page = firstEndingAfter(l, scrollTop);
  const height = l.heights[page];
  return { page, offset: height > 0 ? (scrollTop - l.tops[page]) / height : 0 };
}

/** Desplazamiento que deja la vista en una posición guardada. */
export function scrollTopFor(l: Layout, position: { page: number; offset: number }): number {
  const n = l.tops.length;
  if (n === 0) return 0;
  const page = Math.min(n - 1, Math.max(0, Math.floor(position.page)));
  return l.tops[page] + position.offset * l.heights[page];
}

/** Índices (desde 0, inclusivos) de las páginas que se montan en el DOM. */
export function mountedPages(
  l: Layout,
  scrollTop: number,
  viewHeight: number,
): { start: number; end: number } | null {
  const n = l.tops.length;
  if (n === 0 || l.scale <= 0 || viewHeight <= 0) return null;
  const first = firstEndingAfter(l, scrollTop);
  const last = Math.max(first, lastStartingBefore(l, scrollTop + viewHeight));
  if (last - first + 1 >= MAX_PAGES_IN_DOM) return { start: first, end: first + MAX_PAGES_IN_DOM - 1 };
  const start = Math.max(0, first - RESERVE_PAGES);
  const end = Math.min(n - 1, last + RESERVE_PAGES, start + MAX_PAGES_IN_DOM - 1);
  return { start, end };
}
