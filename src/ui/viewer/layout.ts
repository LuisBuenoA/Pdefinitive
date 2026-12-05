/**
 * Disposición del desplazamiento continuo (F-02, CA2): dónde va cada página y cuáles se montan.
 * Sin DOM. Solo las páginas visibles, más una por arriba y otra por abajo, y nunca más de
 * `MAX_PAGES_IN_DOM`.
 *
 * Nitidez (CA4): todo se cuenta en píxeles de dispositivo enteros y se pasa a px CSS dividiendo por
 * `devicePixelRatio`. Así cada página cae en píxel de dispositivo entero y su caja mide exactamente
 * lo que el mapa de bits del motor (`bitmapSize`), y el navegador lo pinta 1:1, sin reescalar.
 */
import { bitmapSize, type Size } from '../../engine/engine';

export const MARGIN = 16; // px alrededor del documento
export const GAP = 12; // px entre páginas
export const MAX_SCALE = 1.5; // px CSS por punto PDF (sin zum todavía: llega con F-02)
export const MAX_PAGES_IN_DOM = 10;
export const RESERVE_PAGES = 1; // por cada lado de las visibles
// Tope del mapa de bits de cada página (tasks.md, «Pintado a zum alto»). Ajustar al ancho (hasta
// 150 %) no lo alcanza con devicePixelRatio de hasta 2 en A4 ni en Carta (4,5 MP como mucho). Por
// encima, la página se ve ampliada; las teselas nítidas llegan con T-20.
export const MAX_BASE_PIXELS = 8_000_000;
export const MAX_BASE_SIDE = 4096;

export interface Layout {
  scale: number; // px CSS por punto (el zum)
  dpr: number; // devicePixelRatio con que se calculó
  // En px CSS, múltiplos de 1/dpr: caen en píxel de dispositivo entero.
  tops: Float64Array;
  lefts: Float64Array;
  widths: Float64Array;
  heights: Float64Array;
  /** Píxeles de dispositivo por punto con que se pinta cada página: zum × dpr, con el tope. */
  renderScales: Float64Array;
  totalHeight: number;
}

/** Escala de pintado que no pasa del tope de la base, contada con el redondeo del motor. */
export function cappedScale(size: Size, scale: number): number {
  let s = Math.min(
    scale,
    MAX_BASE_SIDE / Math.max(size.width, size.height),
    Math.sqrt(MAX_BASE_PIXELS / (size.width * size.height)),
  );
  const over = (b: Size) =>
    b.width * b.height > MAX_BASE_PIXELS || Math.max(b.width, b.height) > MAX_BASE_SIDE;
  while (s > 0 && over(bitmapSize(size, s))) s *= 0.999;
  return s;
}

export function computeLayout(sizes: readonly Size[], availableWidth: number, dpr = 1): Layout {
  const ratio = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
  const n = sizes.length;
  const maxWidth = sizes.reduce((m, s) => Math.max(m, s.width), 0);
  const usable = Math.max(0, availableWidth - 2 * MARGIN);
  const scale = maxWidth > 0 && usable > 0 ? Math.min(MAX_SCALE, usable / maxWidth) : 0;
  const device = scale * ratio;
  const view = Math.round(availableWidth * ratio);
  const margin = Math.round(MARGIN * ratio);
  const gap = Math.round(GAP * ratio);
  const tops = new Float64Array(n);
  const lefts = new Float64Array(n);
  const widths = new Float64Array(n);
  const heights = new Float64Array(n);
  const renderScales = new Float64Array(n);
  let y = margin; // en píxeles de dispositivo
  for (let i = 0; i < n; i++) {
    const box = device > 0 ? bitmapSize(sizes[i], device) : { width: 0, height: 0 };
    tops[i] = y / ratio;
    lefts[i] = Math.max(0, Math.round((view - box.width) / 2)) / ratio;
    widths[i] = box.width / ratio;
    heights[i] = box.height / ratio;
    renderScales[i] = device > 0 ? cappedScale(sizes[i], device) : 0;
    y += box.height + gap;
  }
  const totalHeight = n > 0 ? (y - gap + margin) / ratio : 0;
  return { scale, dpr: ratio, tops, lefts, widths, heights, renderScales, totalHeight };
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
