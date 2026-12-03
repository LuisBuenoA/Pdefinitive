import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { CODIGO_PLAZO_AGOTADO, correConPlazo } from './con-plazo.mjs';

const temporal = mkdtempSync(join(tmpdir(), 'con-plazo-'));
afterAll(() => rmSync(temporal, { recursive: true, force: true }));

const vivo = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe('con-plazo', () => {
  test('devuelve el código de la orden si termina a tiempo', async () => {
    const r = await correConPlazo({ segundos: 30, orden: ['node', '-e', 'process.exit(3)'] });
    expect(r).toEqual({ codigo: 3, agotado: false });
  });

  test('al agotar el plazo mata también al nieto y devuelve 124', async () => {
    const fichero = join(temporal, 'nieto.pid');
    // El hijo lanza un nieto que no termina nunca, apunta su PID y se queda esperando.
    const guion = [
      "const { spawn } = require('node:child_process');",
      "const n = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });",
      `require('node:fs').writeFileSync(${JSON.stringify(fichero)}, String(n.pid));`,
      'setInterval(() => {}, 1000);',
    ].join(' ');
    const r = await correConPlazo({ segundos: 3, orden: ['node', '-e', guion] });
    expect(r).toEqual({ codigo: CODIGO_PLAZO_AGOTADO, agotado: true });
    const nieto = Number(readFileSync(fichero, 'utf8'));
    expect(nieto).toBeGreaterThan(0);
    await new Promise((r) => setTimeout(r, 500));
    expect(vivo(nieto)).toBe(false);
  });
});
