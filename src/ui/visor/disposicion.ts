/**
 * Disposición del desplazamiento continuo (F-02, CA2): dónde va cada página y cuáles se montan.
 * Sin DOM. Solo las páginas visibles, más una por arriba y otra por abajo, y nunca más de
 * `MAX_PAGINAS_DOM`.
 */
import type { Tamano } from '../../motor/motor';

export const MARGEN = 16; // px alrededor del documento
export const SEPARACION = 12; // px entre páginas
export const ESCALA_MAXIMA = 1.5; // px CSS por punto PDF (sin zum todavía: llega con F-02)
export const MAX_PAGINAS_DOM = 10;
export const PAGINAS_DE_RESERVA = 1; // por cada lado de las visibles

export interface Disposicion {
  escala: number; // px CSS por punto
  arriba: Float64Array; // posición vertical de cada página
  anchos: Float64Array;
  altos: Float64Array;
  altoTotal: number;
}

export function calculaDisposicion(tamanos: readonly Tamano[], anchoDisponible: number): Disposicion {
  const n = tamanos.length;
  const anchoMaximo = tamanos.reduce((m, t) => Math.max(m, t.ancho), 0);
  const util = Math.max(0, anchoDisponible - 2 * MARGEN);
  const escala = anchoMaximo > 0 && util > 0 ? Math.min(ESCALA_MAXIMA, util / anchoMaximo) : 0;
  const arriba = new Float64Array(n);
  const anchos = new Float64Array(n);
  const altos = new Float64Array(n);
  let y = MARGEN;
  for (let i = 0; i < n; i++) {
    arriba[i] = y;
    anchos[i] = Math.round(tamanos[i].ancho * escala);
    altos[i] = Math.round(tamanos[i].alto * escala);
    y += altos[i] + SEPARACION;
  }
  const altoTotal = n > 0 ? y - SEPARACION + MARGEN : 0;
  return { escala, arriba, anchos, altos, altoTotal };
}

/** Primer índice cuya parte inferior queda por debajo de `y` (búsqueda binaria). */
function primeraQueAcabaTras(d: Disposicion, y: number): number {
  let bajo = 0;
  let alto = d.arriba.length - 1;
  while (bajo < alto) {
    const medio = (bajo + alto) >> 1;
    if (d.arriba[medio] + d.altos[medio] > y) alto = medio;
    else bajo = medio + 1;
  }
  return bajo;
}

/** Último índice que empieza por encima de `y`. */
function ultimaQueEmpiezaAntes(d: Disposicion, y: number): number {
  let bajo = 0;
  let alto = d.arriba.length - 1;
  while (bajo < alto) {
    const medio = (bajo + alto + 1) >> 1;
    if (d.arriba[medio] < y) bajo = medio;
    else alto = medio - 1;
  }
  return bajo;
}

/** Índices (desde 0, inclusivos) de las páginas que se montan en el DOM. */
export function paginasMontadas(
  d: Disposicion,
  desplazamiento: number,
  altoVista: number,
): { inicio: number; fin: number } | null {
  const n = d.arriba.length;
  if (n === 0 || d.escala <= 0 || altoVista <= 0) return null;
  const primera = primeraQueAcabaTras(d, desplazamiento);
  const ultima = Math.max(primera, ultimaQueEmpiezaAntes(d, desplazamiento + altoVista));
  if (ultima - primera + 1 >= MAX_PAGINAS_DOM) return { inicio: primera, fin: primera + MAX_PAGINAS_DOM - 1 };
  const inicio = Math.max(0, primera - PAGINAS_DE_RESERVA);
  const fin = Math.min(n - 1, ultima + PAGINAS_DE_RESERVA, inicio + MAX_PAGINAS_DOM - 1);
  return { inicio, fin };
}
