import { join } from 'node:path';
import { FIXTURES, abrePdf, esperaPintada, expect, test } from './base';

test('CA4: un PDF corrupto muestra un error y después se abre otro', async ({ page }) => {
  await page.goto('/');
  await abrePdf(page, join(FIXTURES, 'corrupto.pdf'));
  const aviso = page.getByRole('alert');
  await expect(aviso).toContainText('No se pudo abrir «corrupto.pdf»');
  await expect(page.locator('[data-pagina]')).toHaveCount(0);

  await abrePdf(page, join(FIXTURES, 'varias-paginas.pdf'));
  await esperaPintada(page, 1);
  await expect(aviso).toHaveCount(0);
});

test('CA4: el aviso está traducido (en)', async ({ browser }) => {
  const contexto = await browser.newContext({ locale: 'en-US' });
  const page = await contexto.newPage();
  await page.goto('/');
  const [selector] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button', { name: 'Open', exact: true }).click(),
  ]);
  await selector.setFiles(join(FIXTURES, 'corrupto.pdf'));
  await expect(page.getByRole('alert')).toContainText('Could not open “corrupto.pdf”');
  await contexto.close();
});
