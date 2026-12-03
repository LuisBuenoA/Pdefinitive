import { describe, expect, test } from 'vitest';
import {
  ESCALA_MAXIMA,
  MARGEN,
  MAX_PAGINAS_DOM,
  SEPARACION,
  calculaDisposicion,
  paginasMontadas,
} from './disposicion';

const carta = { ancho: 612, alto: 792 };
const mil = Array.from({ length: 1005 }, () => carta);

describe('disposición', () => {
  test('ajusta al ancho sin pasar de la escala máxima y apila con separación', () => {
    const estrecha = calculaDisposicion([carta, carta], 400);
    expect(estrecha.escala).toBeCloseTo((400 - 2 * MARGEN) / 612);
    expect(estrecha.arriba[1]).toBe(MARGEN + estrecha.altos[0] + SEPARACION);
    const ancha = calculaDisposicion([carta], 4000);
    expect(ancha.escala).toBe(ESCALA_MAXIMA);
    expect(ancha.altoTotal).toBe(MARGEN + Math.round(792 * ESCALA_MAXIMA) + MARGEN);
  });

  test('sin ancho medido no monta nada', () => {
    expect(paginasMontadas(calculaDisposicion(mil, 0), 0, 800)).toBeNull();
    expect(paginasMontadas(calculaDisposicion([], 800), 0, 800)).toBeNull();
  });

  test('al principio, las visibles y una de reserva debajo', () => {
    const d = calculaDisposicion(mil, 800); // páginas de ~991 px
    expect(paginasMontadas(d, 0, 800)).toEqual({ inicio: 0, fin: 1 });
  });

  test('recorrer las 1.005 páginas nunca monta más de 10 y llega a la última', () => {
    for (const [ancho, alto] of [
      [800, 800],
      [300, 2000], // páginas pequeñas en una vista alta
      [100, 4000],
    ]) {
      const d = calculaDisposicion(mil, ancho);
      let maximo = 0;
      let ultima = 0;
      for (let y = 0; y <= d.altoTotal; y += alto / 3) {
        const r = paginasMontadas(d, y, alto)!;
        maximo = Math.max(maximo, r.fin - r.inicio + 1);
        ultima = Math.max(ultima, r.fin);
        expect(r.inicio).toBeGreaterThanOrEqual(0);
        expect(r.fin).toBeLessThan(1005);
      }
      expect(maximo).toBeLessThanOrEqual(MAX_PAGINAS_DOM);
      expect(ultima).toBe(1004);
    }
  });

  test('una vista en medio monta la página que se ve', () => {
    const d = calculaDisposicion(mil, 800);
    const y = d.arriba[500] + 10;
    const r = paginasMontadas(d, y, 800)!;
    expect(r.inicio).toBeLessThanOrEqual(500);
    expect(r.fin).toBeGreaterThanOrEqual(500);
  });
});
