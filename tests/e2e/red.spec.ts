import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { FIXTURES, RAIZ, abrePdf, esperaPintada, expect, test } from './base';

// El resto de CA5 lo comprueba la fixture automática de base.ts en todos los tests.

test('CA5: el .wasm de PDFium se sirve desde el propio origen', async ({ page, peticiones, baseURL }) => {
  await page.goto('/');
  await abrePdf(page, join(FIXTURES, 'varias-paginas.pdf'));
  await esperaPintada(page, 1);
  const wasm = peticiones.filter((u) => u.endsWith('.wasm'));
  expect(wasm).toHaveLength(1);
  expect(new URL(wasm[0]).origin).toBe(new URL(baseURL!).origin);
});

test('CA5: la CSP del build web no admite orígenes remotos', async ({ page }) => {
  await page.goto('/');
  const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
  expect(csp).toContain("default-src 'self'");
  expect(csp).not.toMatch(/https?:|\*|wss?:/);
});

test('CA5: el build no contiene la URL del CDN que trae el paquete de PDFium', () => {
  const activos = join(RAIZ, 'dist', 'assets');
  for (const fichero of readdirSync(activos).filter((f) => f.endsWith('.js'))) {
    expect(readFileSync(join(activos, fichero), 'utf8'), fichero).not.toContain('cdn.jsdelivr.net');
  }
});
