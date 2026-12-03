import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { CSP_WEB } from './csp';

// CA5 / RNF-04: ninguna CSP admite orígenes remotos. Solo el propio origen, esquemas locales y el
// canal IPC de Tauri (que la WebView atiende dentro del proceso; en Windows se ve como
// http://ipc.localhost). `ws://localhost:1420` es el servidor de desarrollo, solo en devCsp.
const FUENTES_LOCALES = new Set([
  "'self'",
  "'none'",
  "'unsafe-inline'",
  "'wasm-unsafe-eval'",
  'data:',
  'blob:',
  'ipc:',
  'http://ipc.localhost',
]);
const SOLO_DESARROLLO = new Set(['ws://localhost:1420']);

const config = JSON.parse(
  readFileSync(join(import.meta.dirname, '..', '..', 'src-tauri', 'tauri.conf.json'), 'utf8'),
);

function directivas(csp: string): Map<string, string[]> {
  return new Map(
    csp
      .split(';')
      .map((d) => d.trim().split(/\s+/))
      .filter((d) => d[0])
      .map(([nombre, ...fuentes]) => [nombre, fuentes]),
  );
}

function compruebaLocal(csp: string, extra: Set<string> = new Set()) {
  const d = directivas(csp);
  expect(d.get('default-src')).toEqual(["'self'"]);
  expect(d.get('object-src')).toEqual(["'none'"]);
  expect(d.get('script-src')).not.toContain("'unsafe-inline'");
  expect(d.get('script-src')).not.toContain("'unsafe-eval'");
  for (const [nombre, fuentes] of d) {
    for (const fuente of fuentes) {
      expect(FUENTES_LOCALES.has(fuente) || extra.has(fuente), `${nombre} ${fuente}`).toBe(true);
    }
  }
}

describe('CSP', () => {
  test('web: solo el propio origen', () => {
    compruebaLocal(CSP_WEB);
    expect(directivas(CSP_WEB).get('connect-src')).toEqual(["'self'"]);
  });

  test('Tauri (release): sin orígenes remotos', () => {
    compruebaLocal(config.app.security.csp);
  });

  test('Tauri (desarrollo): sin orígenes remotos, más el servidor local de Vite', () => {
    compruebaLocal(config.app.security.devCsp, SOLO_DESARROLLO);
  });
});
