import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { beforeAll, describe, expect, test } from 'vitest';
import { init } from '@embedpdf/pdfium';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { FIXED_IDS, FIXTURE_PASSWORD, INDEX_XYZ_TOP, linkRect } from '../../tools/generate-fixtures.mjs';
import { Core, subtypeName, type RgbaBitmap } from './core';
import { EngineError, type OutlineItem } from './protocol';

const ROOT = join(import.meta.dirname, '..', '..');
const readFixture = (name: string) => new Uint8Array(readFileSync(join(ROOT, 'fixtures', name)));
const THOUSAND_PAGES = join(ROOT, 'corpus', 'derivado', 'pdf-cervantes-mil-paginas.pdf');
const PDFJS_FONTS = join(ROOT, 'node_modules', 'pdfjs-dist', 'standard_fonts') + '/';

let core: Core;

beforeAll(async () => {
  const path = createRequire(import.meta.url).resolve('@embedpdf/pdfium/pdfium.wasm');
  const wasmBinary = readFileSync(path).buffer as ArrayBuffer;
  core = new Core(await init({ wasmBinary }));
});

function codeOf(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    if (error instanceof EngineError) return error.code;
    throw error;
  }
  throw new Error('no lanzó');
}

describe('engine core', () => {
  test('opens the multi-page fixture and returns its page sizes', () => {
    const { id, pageCount } = core.open(readFixture('varias-paginas.pdf'));
    expect(pageCount).toBe(12);
    const sizes = core.pageSizes(id);
    expect(sizes).toHaveLength(12);
    expect(sizes[0].width).toBeCloseTo(595.28, 1);
    expect(sizes[0].height).toBeCloseTo(841.89, 1);
    expect(sizes[6].width).toBeGreaterThan(sizes[6].height); // la 7 es apaisada
    core.close(id);
  });

  test('renders a page to scale as opaque RGBA with content', () => {
    const { id } = core.open(readFixture('varias-paginas.pdf'));
    const bitmap = core.render(id, 0, 0.5);
    expect(bitmap.width).toBe(298);
    expect(bitmap.height).toBe(421);
    expect(bitmap.pixels.length).toBe(298 * 421 * 4);
    let dark = 0;
    for (let i = 0; i < bitmap.pixels.length; i += 4) {
      expect(bitmap.pixels[i + 3]).toBe(255);
      if (bitmap.pixels[i] < 128) dark++;
    }
    expect(dark).toBeGreaterThan(500); // hay texto y marco pintados
    core.close(id);
  });

  test('the pixels own their whole ArrayBuffer, outside engine memory (the Worker transfers it, ADR-007)', () => {
    const { id } = core.open(readFixture('varias-paginas.pdf'));
    const { pixels } = core.render(id, 1, 0.5);
    expect(pixels.byteOffset).toBe(0);
    expect(pixels.buffer.byteLength).toBe(pixels.length);
    // Con un búfer dado (uno que la interfaz devolvió), lo rellena en lugar de crear otro.
    const reused = new Uint8ClampedArray(pixels.length).fill(7);
    const again = core.render(id, 1, 0.5, (bytes) => {
      expect(bytes).toBe(reused.length);
      return reused;
    });
    expect(again.pixels).toBe(reused);
    expect(again.pixels).toEqual(pixels);
    core.close(id);
  });

  test('a corrupt PDF gives a format error and the engine keeps working', () => {
    expect(codeOf(() => core.open(readFixture('corrupto.pdf')))).toBe('format');
    expect(codeOf(() => core.open(new Uint8Array()))).toBe('format');
    const { id, pageCount } = core.open(readFixture('varias-paginas.pdf'));
    expect(pageCount).toBe(12);
    core.close(id);
  });

  test('password: without it or wrong gives "password"; with it, it opens', () => {
    const bytes = readFixture('contrasena.pdf');
    expect(codeOf(() => core.open(bytes))).toBe('password');
    expect(codeOf(() => core.open(bytes, 'incorrecta'))).toBe('password');
    const { id, pageCount } = core.open(bytes, FIXTURE_PASSWORD);
    expect(pageCount).toBe(2);
    expect(core.render(id, 0, 0.25).width).toBeGreaterThan(0);
    core.close(id);
  });

  test('contrasena.pdf is standard encryption: pdf.js opens it only with the password', async () => {
    const data = () => readFixture('contrasena.pdf');
    await expect(getDocument({ data: data(), standardFontDataUrl: PDFJS_FONTS }).promise).rejects.toThrow();
    const task = getDocument({ data: data(), password: FIXTURE_PASSWORD, standardFontDataUrl: PDFJS_FONTS });
    const pdf = await task.promise;
    expect(pdf.numPages).toBe(2);
    const content = await (await pdf.getPage(1)).getTextContent();
    expect(content.items.map((i) => ('str' in i ? i.str : '')).join(' ')).toContain('protegido');
    await task.destroy();
  });

  test('fileId: first element of /ID, or null without /ID', () => {
    const opened = core.open(readFixture('contrasena.pdf'), FIXTURE_PASSWORD);
    expect(core.fileId(opened.id)).toBe(FIXED_IDS['contrasena.pdf']);
    core.close(opened.id);
    const plain = core.open(readFixture('varias-paginas.pdf'));
    expect(core.fileId(plain.id)).toBeNull();
    core.close(plain.id);
  });

  test('annotation subtypes: PDFium names, and Unknown(n) outside its table', () => {
    expect(subtypeName(9)).toBe('Highlight');
    expect(subtypeName(0)).toBe('Unknown');
    expect(subtypeName(99)).toBe('Unknown(99)');
  });

  test('page and document errors', () => {
    const { id } = core.open(readFixture('varias-paginas.pdf'));
    expect(codeOf(() => core.render(id, 12, 1))).toBe('page');
    expect(codeOf(() => core.render(id, 0, 0))).toBe('operation');
    core.close(id);
    expect(codeOf(() => core.pageSizes(id))).toBe('document');
  });

  test('Highlight + incremental save: original intact and annotation readable by PDFium and pdf.js', async () => {
    const original = readFixture('varias-paginas.pdf');
    const { id } = core.open(original);
    const rect = { left: 72, bottom: 715, right: 330, top: 770 };
    core.createHighlight(id, 0, [rect], { r: 255, g: 220, b: 0, opacity: 0.5 });
    const saved = core.save(id, true);
    core.close(id);

    // Incremental: los bytes originales, intactos, al principio.
    expect(saved.length).toBeGreaterThan(original.length);
    expect(Buffer.from(saved.subarray(0, original.length)).equals(Buffer.from(original))).toBe(true);
    const appended = new TextDecoder('latin1').decode(saved.subarray(original.length));
    expect(appended).toContain('/Highlight');
    expect(appended).toContain('/QuadPoints');
    expect(appended).toContain('/AP');

    const reopened = core.open(saved);
    expect(core.annotations(reopened.id, 0)).toEqual([{ subtype: 'Highlight' }]);
    expect(core.annotations(reopened.id, 1)).toEqual([]);
    // La apariencia generada se pinta: un punto del cuadro sin texto sale amarillo; uno fuera, blanco.
    const bitmap = core.render(reopened.id, 0, 1);
    const pixel = (x: number, yPdf: number) => {
      const i = (Math.round(bitmap.height - yPdf) * bitmap.width + x) * 4;
      return Array.from(bitmap.pixels.subarray(i, i + 3));
    };
    const [r, g, b] = pixel(310, 765);
    expect(r).toBeGreaterThan(240);
    expect(g).toBeGreaterThan(200);
    expect(b).toBeLessThan(200);
    expect(pixel(450, 765)).toEqual([255, 255, 255]);
    core.close(reopened.id);

    // Lector independiente.
    const task = getDocument({
      data: saved.slice(),

      standardFontDataUrl: PDFJS_FONTS,
    });
    const annotations = await (await (await task.promise).getPage(1)).getAnnotations();
    const highlight = annotations.find((a) => a.subtype === 'Highlight');
    expect(highlight).toBeDefined();
    expect(Array.from(highlight!.color)).toEqual([255, 220, 0]);
    expect(highlight!.rect.map(Math.round)).toEqual([72, 715, 330, 770]);
    await task.destroy();
  });

  // --- T-17: giro y regiones ---

  /** Diferencias entre una región de `full` y `part`, que mide lo que la región: píxeles distintos y
   *  la mayor diferencia de un canal. */
  function compare(full: RgbaBitmap, part: RgbaBitmap, x0: number, y0: number) {
    let pixels = 0;
    let max = 0;
    for (let y = 0; y < part.height; y++) {
      for (let x = 0; x < part.width; x++) {
        const a = ((y0 + y) * full.width + x0 + x) * 4;
        const b = (y * part.width + x) * 4;
        let d = 0;
        for (let c = 0; c < 4; c++) d = Math.max(d, Math.abs(full.pixels[a + c] - part.pixels[b + c]));
        if (d > 0) pixels++;
        max = Math.max(max, d);
      }
    }
    return { pixels, max };
  }

  // PDFium no es invariante al mover el origen del mapa de bits: el suavizado de los trazos varía en
  // ±1–2 niveles (core.ts, TILE_MARGIN). La tesela de origen (0, 0) sí es idéntica.
  test('a tile matches its crop of the whole page: same size, AA within 2 levels, also rotated (T-17)', () => {
    const { id } = core.open(readFixture('varias-paginas.pdf'));
    for (const scale of [1.7, 4]) {
      for (const rotation of [0, 90, 180, 270] as const) {
        const full = core.render(id, 0, scale, undefined, { rotation });
        for (let y0 = 0; y0 < full.height; y0 += 1024) {
          for (let x0 = 0; x0 < full.width; x0 += 1024) {
            const clip = {
              x: x0,
              y: y0,
              width: Math.min(1024, full.width - x0),
              height: Math.min(1024, full.height - y0),
            };
            const tile = core.render(id, 0, scale, undefined, { rotation, clip });
            expect([tile.width, tile.height]).toEqual([clip.width, clip.height]);
            const { pixels, max } = compare(full, tile, x0, y0);
            const label = `${scale} ${rotation}° ${x0},${y0}: ${pixels} px, ${max} niveles`;
            expect(max, label).toBeLessThanOrEqual(2);
            expect(pixels / (clip.width * clip.height), label).toBeLessThan(0.005);
            if (x0 === 0 && y0 === 0) expect(pixels, label).toBe(0);
          }
        }
      }
    }
    core.close(id);
  });

  test('rotated 90°, width and height swap and the top-left corner goes to the top right (T-17)', () => {
    const { id } = core.open(readFixture('varias-paginas.pdf'));
    const upright = core.render(id, 0, 0.5);
    const turned = core.render(id, 0, 0.5, undefined, { rotation: 90 });
    expect([turned.width, turned.height]).toEqual([upright.height, upright.width]);
    // «Página 1» va arriba a la izquierda: girada 90° a la derecha, queda arriba a la derecha.
    const darkIn = (b: RgbaBitmap, x0: number, y0: number, w: number, h: number) => {
      let dark = 0;
      for (let y = y0; y < y0 + h; y++)
        for (let x = x0; x < x0 + w; x++) if (b.pixels[(y * b.width + x) * 4] < 128) dark++;
      return dark;
    };
    expect(darkIn(upright, 30, 30, 120, 40)).toBeGreaterThan(100);
    expect(darkIn(turned, turned.width - 70, 30, 40, 120)).toBeGreaterThan(100);
    expect(darkIn(turned, 30, 30, 40, 120)).toBeLessThan(20);
    core.close(id);
  });

  test('a region outside the page or a bad rotation is an operation error (T-17)', () => {
    const { id } = core.open(readFixture('varias-paginas.pdf'));
    const width = core.render(id, 0, 0.5).width;
    expect(
      codeOf(() =>
        core.render(id, 0, 0.5, undefined, { clip: { x: width - 10, y: 0, width: 20, height: 5 } }),
      ),
    ).toBe('operation');
    expect(
      codeOf(() => core.render(id, 0, 0.5, undefined, { clip: { x: 0, y: 0, width: 0, height: 5 } })),
    ).toBe('operation');
    expect(codeOf(() => core.render(id, 0, 0.5, undefined, { rotation: 45 as never }))).toBe('operation');
    core.close(id);
  });

  // --- T-18: índice y enlaces (con los fixtures de T-16) ---

  test('outline: nested tree, destinations with page and position, a bookmark without one (T-18)', () => {
    const { id } = core.open(readFixture('indice.pdf'));
    expect(core.fileId(id)).toBe(FIXED_IDS['indice.pdf']);
    const outline = core.outline(id);
    const shape = (items: OutlineItem[]): unknown[] =>
      items.map((i) => [i.title, i.dest?.page ?? null, shape(i.children)]);
    expect(shape(outline)).toEqual([
      [
        'Capítulo 1',
        0,
        [
          ['1.1', 1, [['1.1.1', 2, []]]],
          ['1.2', 3, []],
        ],
      ],
      ['Capítulo 2', 4, [['2.1', 6, []]]],
      ['Marcador sin destino', null, []],
      ['Capítulo 3', 9, []],
    ]);
    expect(outline[0].dest).toEqual({ page: 0, x: null, y: null }); // /Fit: solo la página
    const xyz = outline[1].children[0].dest!;
    expect(xyz).toEqual({ page: 6, x: 0, y: INDEX_XYZ_TOP });
    // En la página mostrada: arriba a la izquierda es (0, 0) y abajo a la derecha, (1, 1).
    const place = core.locate(id, xyz);
    expect(place.page).toBe(6);
    expect(place.left).toBeCloseTo(0, 3);
    expect(place.top).toBeCloseTo((841.89 - INDEX_XYZ_TOP) / 841.89, 3);
    expect(core.locate(id, outline[0].dest!)).toEqual({ page: 0, left: null, top: null });
    core.close(id);
    const plain = core.open(readFixture('varias-paginas.pdf'));
    expect(core.outline(plain.id)).toEqual([]);
    core.close(plain.id);
  });

  test('links: internal destinations, URIs, and only the type of any other action (T-18)', () => {
    const { id } = core.open(readFixture('enlaces.pdf'));
    const links = core.links(id, 0);
    expect(links.map((l) => l.target)).toEqual([
      { kind: 'internal', dest: { page: 2, x: null, y: null } },
      { kind: 'internal', dest: { page: 3, x: null, y: null } },
      { kind: 'uri', uri: 'https://example.org/ruta?x=1' },
      { kind: 'uri', uri: 'mailto:alguien@example.org' },
      { kind: 'uri', uri: 'file:///C:/Windows/win.ini' },
      { kind: 'uri', uri: 'pdefinitive-prueba:abc' },
      { kind: 'other', action: 'launch' },
      { kind: 'other', action: 'unsupported' },
    ]);
    links.forEach((l, k) => {
      const [left, bottom, right, top] = linkRect(k);
      // En la página mostrada: fracciones desde arriba a la izquierda.
      expect(l.area.left).toBeCloseTo(left / 595.28, 3);
      expect(l.area.right).toBeCloseTo(right / 595.28, 3);
      expect(l.area.top).toBeCloseTo((841.89 - top) / 841.89, 3);
      expect(l.area.bottom).toBeCloseTo((841.89 - bottom) / 841.89, 3);
      expect([l.rect.left, l.rect.bottom, l.rect.right, l.rect.top].map(Math.round)).toEqual([
        left,
        bottom,
        right,
        top,
      ]);
    });
    expect(core.links(id, 1)).toEqual([]);
    core.close(id);
  });

  test.skipIf(!existsSync(THOUSAND_PAGES))('opens the 1,000-page PDF from the corpus', () => {
    const t0 = performance.now();
    const { id, pageCount } = core.open(new Uint8Array(readFileSync(THOUSAND_PAGES)));
    const sizes = core.pageSizes(id);
    core.render(id, 0, 1.5);
    const ms = performance.now() - t0;
    expect(pageCount).toBeGreaterThanOrEqual(1000);
    expect(sizes).toHaveLength(pageCount);
    expect(ms).toBeLessThan(2000);
    core.close(id);
  });
});
