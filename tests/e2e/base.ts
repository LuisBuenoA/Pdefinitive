import { appendFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { test as base, expect, type Page } from '@playwright/test';

export const ROOT = join(import.meta.dirname, '..', '..');
export const FIXTURES = join(ROOT, 'fixtures');
export const OUT_DIR = join(ROOT, '.arnes');
export const THOUSAND_PAGES = join(ROOT, 'corpus', 'derivado', 'pdf-cervantes-mil-paginas.pdf');
export const HAS_CORPUS = existsSync(THOUSAND_PAGES);
export const MEASURE_FIRST_PAGE = 'pdefinitive:open→first-page';
export const MARK_ENGINE_READY = 'pdefinitive:engine-ready';

/**
 * CA5, en todos los tests: toda petición del navegador (páginas y Workers) es del propio origen.
 * Se escucha en el contexto para no perder las del Worker del motor.
 */
export const test = base.extend<{ requests: string[] }>({
  requests: [
    async ({ context, baseURL }, use) => {
      const urls: string[] = [];
      context.on('request', (request) => urls.push(request.url()));
      await use(urls);
      const origin = new URL(baseURL!).origin;
      const foreign = urls.filter((u) => !/^(blob|data):/.test(u) && new URL(u).origin !== origin);
      expect(foreign, 'peticiones fuera del propio origen').toEqual([]);
    },
    { auto: true },
  ],
});
export { expect };

export async function openPdf(page: Page, path: string): Promise<void> {
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button', { name: 'Abrir', exact: true }).click(),
  ]);
  await chooser.setFiles(path);
}

export function pdfPage(page: Page, number: number) {
  return page.locator(`[data-page="${number}"]`);
}

export async function waitPainted(page: Page, number: number): Promise<void> {
  await expect(pdfPage(page, number)).toHaveAttribute('data-state', 'painted');
}

export async function waitEngine(page: Page): Promise<number> {
  await page.waitForFunction((m) => performance.getEntriesByName(m).length > 0, MARK_ENGINE_READY);
  return page.evaluate((m) => performance.getEntriesByName(m)[0].startTime, MARK_ENGINE_READY);
}

export async function firstPageMs(page: Page): Promise<number> {
  await page.waitForFunction((m) => performance.getEntriesByName(m).length > 0, MEASURE_FIRST_PAGE);
  return page.evaluate((m) => performance.getEntriesByName(m)[0].duration, MEASURE_FIRST_PAGE);
}

/** Añade una cifra para el reporte a `.arnes/h0-figures.jsonl` (una línea por medida). */
export function recordFigure(browser: string, key: string, value: unknown): void {
  mkdirSync(OUT_DIR, { recursive: true });
  const line = { date: new Date().toISOString(), browser, key, value };
  appendFileSync(join(OUT_DIR, 'h0-figures.jsonl'), JSON.stringify(line) + '\n');
}
