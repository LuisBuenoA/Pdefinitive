import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { Motor } from '../../src/motor/motor';
import { ARNES, FIXTURES, RAIZ, abrePdf, esperaPintada, expect, test } from './base';

type Arnes = { __arnes: { motor: Motor; documento: () => number | null } };
const CUADRO = { izquierda: 72, abajo: 715, derecha: 330, arriba: 770 };

test('CA3: Highlight en la página 1, guardado incremental en una copia y reapertura', async ({
  page,
}, info) => {
  // Los tests nunca tocan fixtures/: trabajan sobre una copia en un temporal.
  const temporal = mkdtempSync(join(tmpdir(), 'pdefinitive-'));
  try {
    const original = join(temporal, 'varias-paginas.pdf');
    copyFileSync(join(FIXTURES, 'varias-paginas.pdf'), original);
    const bytesOriginales = readFileSync(original);

    await page.goto('/?arnes');
    await abrePdf(page, original);
    await esperaPintada(page, 1);

    // API del motor sobre la app que corre (todavía sin herramienta en la interfaz).
    const guardado = await page.evaluate(
      async ({ cuadro }) => {
        const { motor, documento } = (window as unknown as Arnes).__arnes;
        const id = documento()!;
        await motor.crearResaltado(id, 0, [cuadro], { r: 255, g: 220, b: 0, opacidad: 0.5 });
        return Array.from(await motor.guardar(id, { incremental: true }));
      },
      { cuadro: CUADRO },
    );
    const anotado = Buffer.from(guardado);

    // Incremental: el original, intacto, al principio; los cambios, detrás.
    expect(anotado.length).toBeGreaterThan(bytesOriginales.length);
    expect(anotado.subarray(0, bytesOriginales.length).equals(bytesOriginales)).toBe(true);

    const copia = join(temporal, 'varias-paginas-anotado.pdf');
    writeFileSync(copia, anotado);

    // Reabrir la copia en la app: la anotación existe.
    await abrePdf(page, copia);
    await expect(page.getByRole('banner')).toContainText('varias-paginas-anotado.pdf');
    await esperaPintada(page, 1);
    const anotaciones = await page.evaluate(async () => {
      const { motor, documento } = (window as unknown as Arnes).__arnes;
      return motor.anotaciones(documento()!, 0);
    });
    expect(anotaciones).toEqual([{ subtipo: 'Highlight' }]);

    // Lector independiente (pdf.js, solo desarrollo).
    const tarea = getDocument({
      data: new Uint8Array(readFileSync(copia)),
      standardFontDataUrl: join(RAIZ, 'node_modules', 'pdfjs-dist', 'standard_fonts') + '/',
    });
    const enPdfjs = await (await (await tarea.promise).getPage(1)).getAnnotations();
    await tarea.destroy();
    const resaltado = enPdfjs.find((a) => a.subtype === 'Highlight');
    expect(resaltado, 'pdf.js ve el Highlight').toBeDefined();
    expect(Array.from(resaltado!.color)).toEqual([255, 220, 0]);
    expect(resaltado!.quadPoints).toBeTruthy();

    // Copia para que el mantenedor la abra en Edge.
    mkdirSync(ARNES, { recursive: true });
    const destino =
      info.project.name === 'chromium' ? 'h0-anotado.pdf' : `h0-anotado-${info.project.name}.pdf`;
    copyFileSync(copia, join(ARNES, destino));
  } finally {
    rmSync(temporal, { recursive: true, force: true });
  }
});
