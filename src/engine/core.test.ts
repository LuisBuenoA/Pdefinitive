import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { beforeAll, describe, expect, test } from 'vitest';
import { init } from '@embedpdf/pdfium';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { FIXED_IDS, FIXTURE_PASSWORD } from '../../tools/generate-fixtures.mjs';
import { Core, subtypeName } from './core';
import { EngineError } from './protocol';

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
