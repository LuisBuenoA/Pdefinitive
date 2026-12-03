import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { beforeAll, describe, expect, test } from 'vitest';
import { init } from '@embedpdf/pdfium';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { Nucleo } from './nucleo';
import { ErrorMotor } from './protocolo';

const RAIZ = join(import.meta.dirname, '..', '..');
const leeFixture = (nombre: string) => new Uint8Array(readFileSync(join(RAIZ, 'fixtures', nombre)));
const MIL_PAGINAS = join(RAIZ, 'corpus', 'derivado', 'pdf-cervantes-mil-paginas.pdf');
const FUENTES_PDFJS = join(RAIZ, 'node_modules', 'pdfjs-dist', 'standard_fonts') + '/';

let nucleo: Nucleo;

beforeAll(async () => {
  const ruta = createRequire(import.meta.url).resolve('@embedpdf/pdfium/pdfium.wasm');
  const wasmBinary = readFileSync(ruta).buffer as ArrayBuffer;
  nucleo = new Nucleo(await init({ wasmBinary }));
});

function codigoDe(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    if (error instanceof ErrorMotor) return error.codigo;
    throw error;
  }
  throw new Error('no lanzó');
}

describe('núcleo del motor', () => {
  test('abre el fixture de varias páginas y da sus tamaños', () => {
    const { id, paginas } = nucleo.abrir(leeFixture('varias-paginas.pdf'));
    expect(paginas).toBe(12);
    const tamanos = nucleo.tamanos(id);
    expect(tamanos).toHaveLength(12);
    expect(tamanos[0].ancho).toBeCloseTo(595.28, 1);
    expect(tamanos[0].alto).toBeCloseTo(841.89, 1);
    expect(tamanos[6].ancho).toBeGreaterThan(tamanos[6].alto); // la 7 es apaisada
    nucleo.cerrar(id);
  });

  test('pinta una página a escala en RGBA opaco y con contenido', () => {
    const { id } = nucleo.abrir(leeFixture('varias-paginas.pdf'));
    const mapa = nucleo.pintar(id, 0, 0.5);
    expect(mapa.ancho).toBe(298);
    expect(mapa.alto).toBe(421);
    expect(mapa.pixeles.length).toBe(298 * 421 * 4);
    let oscuros = 0;
    for (let i = 0; i < mapa.pixeles.length; i += 4) {
      expect(mapa.pixeles[i + 3]).toBe(255);
      if (mapa.pixeles[i] < 128) oscuros++;
    }
    expect(oscuros).toBeGreaterThan(500); // hay texto y marco pintados
    nucleo.cerrar(id);
  });

  test('un PDF corrupto da error de formato y el motor sigue funcionando', () => {
    expect(codigoDe(() => nucleo.abrir(leeFixture('corrupto.pdf')))).toBe('formato');
    expect(codigoDe(() => nucleo.abrir(new Uint8Array()))).toBe('formato');
    const { id, paginas } = nucleo.abrir(leeFixture('varias-paginas.pdf'));
    expect(paginas).toBe(12);
    nucleo.cerrar(id);
  });

  test('errores de página y de documento', () => {
    const { id } = nucleo.abrir(leeFixture('varias-paginas.pdf'));
    expect(codigoDe(() => nucleo.pintar(id, 12, 1))).toBe('pagina');
    expect(codigoDe(() => nucleo.pintar(id, 0, 0))).toBe('operacion');
    nucleo.cerrar(id);
    expect(codigoDe(() => nucleo.tamanos(id))).toBe('documento');
  });

  test('Highlight + guardado incremental: original intacto y anotación legible por PDFium y pdf.js', async () => {
    const original = leeFixture('varias-paginas.pdf');
    const { id } = nucleo.abrir(original);
    const cuadro = { izquierda: 72, abajo: 715, derecha: 330, arriba: 770 };
    nucleo.crearResaltado(id, 0, [cuadro], { r: 255, g: 220, b: 0, opacidad: 0.5 });
    const guardado = nucleo.guardar(id, true);
    nucleo.cerrar(id);

    // Incremental: los bytes originales, intactos, al principio.
    expect(guardado.length).toBeGreaterThan(original.length);
    expect(Buffer.from(guardado.subarray(0, original.length)).equals(Buffer.from(original))).toBe(true);
    const anadido = new TextDecoder('latin1').decode(guardado.subarray(original.length));
    expect(anadido).toContain('/Highlight');
    expect(anadido).toContain('/QuadPoints');
    expect(anadido).toContain('/AP');

    const reabierto = nucleo.abrir(guardado);
    expect(nucleo.anotaciones(reabierto.id, 0)).toEqual([{ subtipo: 'Highlight' }]);
    expect(nucleo.anotaciones(reabierto.id, 1)).toEqual([]);
    // La apariencia generada se pinta: un punto del cuadro sin texto sale amarillo; uno fuera, blanco.
    const mapa = nucleo.pintar(reabierto.id, 0, 1);
    const pixel = (x: number, yPdf: number) => {
      const i = (Math.round(mapa.alto - yPdf) * mapa.ancho + x) * 4;
      return Array.from(mapa.pixeles.subarray(i, i + 3));
    };
    const [r, g, b] = pixel(310, 765);
    expect(r).toBeGreaterThan(240);
    expect(g).toBeGreaterThan(200);
    expect(b).toBeLessThan(200);
    expect(pixel(450, 765)).toEqual([255, 255, 255]);
    nucleo.cerrar(reabierto.id);

    // Lector independiente.
    const tarea = getDocument({
      data: guardado.slice(),

      standardFontDataUrl: FUENTES_PDFJS,
    });
    const anotaciones = await (await (await tarea.promise).getPage(1)).getAnnotations();
    const resaltado = anotaciones.find((a) => a.subtype === 'Highlight');
    expect(resaltado).toBeDefined();
    expect(Array.from(resaltado!.color)).toEqual([255, 220, 0]);
    expect(resaltado!.rect.map(Math.round)).toEqual([72, 715, 330, 770]);
    await tarea.destroy();
  });

  test.skipIf(!existsSync(MIL_PAGINAS))('abre el PDF de 1.000 páginas del corpus', () => {
    const t0 = performance.now();
    const { id, paginas } = nucleo.abrir(new Uint8Array(readFileSync(MIL_PAGINAS)));
    const tamanos = nucleo.tamanos(id);
    nucleo.pintar(id, 0, 1.5);
    const ms = performance.now() - t0;
    expect(paginas).toBeGreaterThanOrEqual(1000);
    expect(tamanos).toHaveLength(paginas);
    expect(ms).toBeLessThan(2000);
    nucleo.cerrar(id);
  });
});
