import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { TIMEOUT_EXIT_CODE, runWithTimeout } from './with-timeout.mjs';

const tempDir = mkdtempSync(join(tmpdir(), 'with-timeout-'));
afterAll(() => rmSync(tempDir, { recursive: true, force: true }));

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe('with-timeout', () => {
  test('returns the command exit code if it finishes in time', async () => {
    const r = await runWithTimeout({ seconds: 30, command: ['node', '-e', 'process.exit(3)'] });
    expect(r).toEqual({ code: 3, timedOut: false });
  });

  test('on timeout it also kills the grandchild and returns 124', async () => {
    const file = join(tempDir, 'grandchild.pid');
    // El hijo lanza un nieto que no termina nunca, apunta su PID y se queda esperando.
    const script = [
      "const { spawn } = require('node:child_process');",
      "const n = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });",
      `require('node:fs').writeFileSync(${JSON.stringify(file)}, String(n.pid));`,
      'setInterval(() => {}, 1000);',
    ].join(' ');
    const output = join(tempDir, 'output.log');
    const r = await runWithTimeout({ seconds: 3, command: ['node', '-e', script], output });
    expect(r).toEqual({ code: TIMEOUT_EXIT_CODE, timedOut: true });
    const grandchild = Number(readFileSync(file, 'utf8'));
    expect(grandchild).toBeGreaterThan(0);
    await new Promise((r) => setTimeout(r, 500));
    expect(alive(grandchild)).toBe(false);
    // Antes de matar, la salida lista los procesos vivos del árbol, el nieto incluido.
    const log = readFileSync(output, 'utf8');
    expect(log).toContain('plazo de 3 s agotado');
    expect(log).toMatch(new RegExp(`^\\s+${grandchild} \\(padre \\d+\\) .*setInterval`, 'm'));
  });
});
