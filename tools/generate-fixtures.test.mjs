import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { FIXED_IDS, INDEX_XYZ_TOP, buildFixtures, linkRect } from './generate-fixtures.mjs';

const LINKS_RECTS = Array.from({ length: 8 }, (_, k) => linkRect(k));

const FIXTURES = join(import.meta.dirname, '..', 'fixtures');
const PDFJS_FONTS = join(import.meta.dirname, '..', 'node_modules', 'pdfjs-dist', 'standard_fonts') + '/';
const latin1 = (bytes) => Buffer.from(bytes).toString('latin1');

describe('fixture generator', () => {
  test('is deterministic, and fixtures/ holds exactly what it generates', async () => {
    const first = await buildFixtures();
    const second = await buildFixtures();
    for (const [name, bytes] of Object.entries(first)) {
      expect(Buffer.from(second[name]).equals(Buffer.from(bytes)), `${name}: dos ejecuciones`).toBe(true);
      const committed = readFileSync(join(FIXTURES, name));
      expect(committed.equals(Buffer.from(bytes)), `${name}: fixtures/ al día`).toBe(true);
    }
  });

  test('varias-paginas.pdf has no /ID (fallback identity path)', async () => {
    const { 'varias-paginas.pdf': bytes } = await buildFixtures();
    expect(latin1(bytes)).not.toMatch(/\/ID\s*\[/);
  });

  test('contrasena.pdf is encrypted (AESV2, R4) and carries its fixed /ID', async () => {
    const { 'contrasena.pdf': bytes } = await buildFixtures();
    const text = latin1(bytes);
    expect(text).toMatch(/\/Encrypt\s+\d+ 0 R/);
    expect(text).toContain('/AESV2');
    expect(text).toMatch(/\/R 4/);
    const id = FIXED_IDS['contrasena.pdf'].toUpperCase();
    expect(text.toUpperCase()).toContain(`/ID [ <${id}> <${id}> ]`);
    // Que PDFium y pdf.js lo abren solo con la contraseña lo comprueba src/engine/core.test.ts.
  });

  // Lector independiente (pdf.js): la estructura está en el fichero, no solo en lo que lee PDFium
  // (eso lo comprueba src/engine/core.test.ts).
  test('indice.pdf: nested outline, a bookmark without destination, and its fixed /ID', async () => {
    const { 'indice.pdf': bytes } = await buildFixtures();
    expect(latin1(bytes).toUpperCase()).toContain(`<${FIXED_IDS['indice.pdf'].toUpperCase()}>`);
    const task = getDocument({ data: new Uint8Array(bytes), standardFontDataUrl: PDFJS_FONTS });
    const pdf = await task.promise;
    expect(pdf.numPages).toBe(12);
    const outline = await pdf.getOutline();
    const titles = (items) => items.map((i) => [i.title, titles(i.items)]);
    expect(titles(outline)).toEqual([
      [
        'Capítulo 1',
        [
          ['1.1', [['1.1.1', []]]],
          ['1.2', []],
        ],
      ],
      ['Capítulo 2', [['2.1', []]]],
      ['Marcador sin destino', []],
      ['Capítulo 3', []],
    ]);
    expect(outline[2].dest).toBeNull();
    expect(outline[1].items[0].dest).toEqual([expect.anything(), { name: 'XYZ' }, 0, INDEX_XYZ_TOP, null]);
    await task.destroy();
  });

  test('enlaces.pdf: page 1 holds the eight links, of every kind', async () => {
    const { 'enlaces.pdf': bytes } = await buildFixtures();
    const text = latin1(bytes);
    expect(text).toContain('/S /Launch');
    expect(text).toContain('/S /JavaScript');
    const task = getDocument({ data: new Uint8Array(bytes), standardFontDataUrl: PDFJS_FONTS });
    const pdf = await task.promise;
    expect(pdf.numPages).toBe(4);
    const links = (await (await pdf.getPage(1)).getAnnotations()).filter((a) => a.subtype === 'Link');
    expect(links).toHaveLength(8);
    expect(links.slice(2, 6).map((l) => l.unsafeUrl)).toEqual([
      'https://example.org/ruta?x=1',
      'mailto:alguien@example.org',
      'file:///C:/Windows/win.ini',
      'pdefinitive-prueba:abc',
    ]);
    expect(links[0].dest).toEqual([expect.anything(), { name: 'Fit' }]);
    expect(links[1].dest).toBe('capitulo-4');
    expect(links.map((l) => l.rect.map(Math.round))).toEqual(LINKS_RECTS);
    await task.destroy();
  });
});
