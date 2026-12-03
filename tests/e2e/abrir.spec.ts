import { join } from 'node:path';
import {
  FIXTURES,
  HAY_CORPUS,
  MIL_PAGINAS,
  abrePdf,
  anotaCifra,
  esperaMotor,
  esperaPintada,
  expect,
  msPrimeraPagina,
  pagina,
  test,
} from './base';

const UMBRAL_HUMO_MS = 2000; // constitución §5: humo holgado; la medida fina, antes de una release
const MAX_PAGINAS_DOM = 10;

test('CA1: abre el fixture de varias páginas y pinta la primera', async ({ page }, info) => {
  await page.goto('/');
  await expect(page.getByText('Abre un PDF para empezar.')).toBeVisible();
  const motorListo = await esperaMotor(page);
  await abrePdf(page, join(FIXTURES, 'varias-paginas.pdf'));
  await esperaPintada(page, 1);
  const ms = await msPrimeraPagina(page);
  anotaCifra(info.project.name, 'fixture_primera_pagina_ms', Math.round(ms));
  anotaCifra(info.project.name, 'arranque_motor_listo_ms', Math.round(motorListo));
  expect(ms).toBeLessThan(UMBRAL_HUMO_MS);
  await expect(page.getByRole('banner')).toContainText('varias-paginas.pdf');
  await expect(pagina(page, 1)).toHaveAttribute('aria-label', 'Página 1');
});

test.describe('PDF de 1.000 páginas del corpus', () => {
  test.skip(!HAY_CORPUS, 'sin corpus/: se salta');

  test('CA1: primera página en menos de 2 s', async ({ page }, info) => {
    await page.goto('/');
    await esperaMotor(page);
    await abrePdf(page, MIL_PAGINAS);
    await esperaPintada(page, 1);
    const ms = await msPrimeraPagina(page);
    anotaCifra(info.project.name, 'mil_paginas_primera_pagina_ms', Math.round(ms));
    expect(ms).toBeLessThan(UMBRAL_HUMO_MS);
  });

  test('CA1: abrirlo nada más arrancar (motor aún cargando) también cumple', async ({ page }, info) => {
    await page.goto('/');
    await abrePdf(page, MIL_PAGINAS);
    await esperaPintada(page, 1);
    const ms = await msPrimeraPagina(page);
    anotaCifra(info.project.name, 'mil_paginas_primera_pagina_en_frio_ms', Math.round(ms));
    expect(ms).toBeLessThan(UMBRAL_HUMO_MS);
  });

  test('CA2: recorrerlo de principio a fin nunca monta más de 10 páginas', async ({ page }, info) => {
    // El WebKit de Playwright en Windows pinta por software: el recorrido tarda 1–3 min.
    test.setTimeout(300_000);
    await page.goto('/');
    await abrePdf(page, MIL_PAGINAS);
    await esperaPintada(page, 1);
    type Cuenta = { maxPaginas: number; montadas: Set<string> };
    const total = await page.evaluate(() => {
      // Tras cada cambio del DOM: cuántas páginas hay montadas y cuáles han pasado por él.
      const w = window as unknown as Cuenta;
      const cuenta = () => {
        const paginas = document.querySelectorAll('[data-pagina]');
        w.maxPaginas = Math.max(w.maxPaginas, paginas.length);
        for (const p of paginas) w.montadas.add(p.getAttribute('data-pagina')!);
      };
      w.maxPaginas = 0;
      w.montadas = new Set();
      cuenta();
      new MutationObserver(cuenta).observe(document.body, { childList: true, subtree: true });
      return w.maxPaginas;
    });
    expect(total).toBeLessThanOrEqual(MAX_PAGINAS_DOM);

    const t0 = Date.now();
    const pasos = await page.evaluate(async () => {
      const visor = document.querySelector<HTMLElement>('.visor')!;
      const cuadro = () => new Promise((r) => requestAnimationFrame(() => r(null)));
      let n = 0;
      while (visor.scrollTop + visor.clientHeight < visor.scrollHeight - 1) {
        visor.scrollTop += visor.clientHeight * 0.9;
        await cuadro();
        n++;
      }
      return n;
    });
    await esperaPintada(page, 1005);
    const { maximo, montadas } = await page.evaluate(() => {
      const w = window as unknown as Cuenta;
      return { maximo: w.maxPaginas, montadas: w.montadas.size };
    });
    anotaCifra(info.project.name, 'mil_paginas_recorrido', {
      pasos,
      segundos: (Date.now() - t0) / 1000,
      max_paginas_en_dom: maximo,
      paginas_montadas_alguna_vez: montadas,
    });
    expect(montadas, 'todas las páginas han pasado por el DOM').toBe(1005);
    expect(maximo).toBeLessThanOrEqual(MAX_PAGINAS_DOM);
    expect(await page.locator('[data-pagina]').count()).toBeLessThanOrEqual(MAX_PAGINAS_DOM);
  });
});
