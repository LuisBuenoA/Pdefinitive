import { appendFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { test as base, expect, type Page } from '@playwright/test';

export const RAIZ = join(import.meta.dirname, '..', '..');
export const FIXTURES = join(RAIZ, 'fixtures');
export const ARNES = join(RAIZ, '.arnes');
export const MIL_PAGINAS = join(RAIZ, 'corpus', 'derivado', 'pdf-cervantes-mil-paginas.pdf');
export const HAY_CORPUS = existsSync(MIL_PAGINAS);
export const MEDIDA_PRIMERA_PAGINA = 'pdefinitive:abrir→primera-pagina';
export const MARCA_MOTOR_LISTO = 'pdefinitive:motor-listo';

/**
 * CA5, en todos los tests: toda petición del navegador (páginas y Workers) es del propio origen.
 * Se escucha en el contexto para no perder las del Worker del motor.
 */
export const test = base.extend<{ peticiones: string[] }>({
  peticiones: [
    async ({ context, baseURL }, use) => {
      const urls: string[] = [];
      context.on('request', (peticion) => urls.push(peticion.url()));
      await use(urls);
      const origen = new URL(baseURL!).origin;
      const ajenas = urls.filter((u) => !/^(blob|data):/.test(u) && new URL(u).origin !== origen);
      expect(ajenas, 'peticiones fuera del propio origen').toEqual([]);
    },
    { auto: true },
  ],
});
export { expect };

export async function abrePdf(page: Page, ruta: string): Promise<void> {
  const [selector] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button', { name: 'Abrir', exact: true }).click(),
  ]);
  await selector.setFiles(ruta);
}

export function pagina(page: Page, numero: number) {
  return page.locator(`[data-pagina="${numero}"]`);
}

export async function esperaPintada(page: Page, numero: number): Promise<void> {
  await expect(pagina(page, numero)).toHaveAttribute('data-estado', 'pintada');
}

export async function esperaMotor(page: Page): Promise<number> {
  await page.waitForFunction((m) => performance.getEntriesByName(m).length > 0, MARCA_MOTOR_LISTO);
  return page.evaluate((m) => performance.getEntriesByName(m)[0].startTime, MARCA_MOTOR_LISTO);
}

export async function msPrimeraPagina(page: Page): Promise<number> {
  await page.waitForFunction((m) => performance.getEntriesByName(m).length > 0, MEDIDA_PRIMERA_PAGINA);
  return page.evaluate((m) => performance.getEntriesByName(m)[0].duration, MEDIDA_PRIMERA_PAGINA);
}

/** Añade una cifra para el reporte a `.arnes/h0-cifras.jsonl` (una línea por medida). */
export function anotaCifra(navegador: string, clave: string, valor: unknown): void {
  mkdirSync(ARNES, { recursive: true });
  const linea = { fecha: new Date().toISOString(), navegador, clave, valor };
  appendFileSync(join(ARNES, 'h0-cifras.jsonl'), JSON.stringify(linea) + '\n');
}
