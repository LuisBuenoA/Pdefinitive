import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { FIXED_IDS, buildFixtures } from './generate-fixtures.mjs';

const FIXTURES = join(import.meta.dirname, '..', 'fixtures');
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
});
