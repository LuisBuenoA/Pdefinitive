// Genera los PDF de prueba de fixtures/ (deterministas: misma salida en cada ejecución).
//   node tools/genera-fixtures.mjs
// - varias-paginas.pdf: 12 páginas A4 con texto; la 7 apaisada (tamaños mezclados).
// - corrupto.pdf: cabecera PDF seguida de bytes sin estructura; ningún lector puede abrirlo.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const DESTINO = join(RAIZ, 'fixtures');
const A4 = [595.28, 841.89];
const FECHA_FIJA = new Date('2026-01-01T00:00:00Z');

async function variasPaginas() {
  const pdf = await PDFDocument.create({ updateMetadata: false });
  pdf.setTitle('Pdefinitive: fixture de varias páginas');
  pdf.setCreationDate(FECHA_FIJA);
  pdf.setModificationDate(FECHA_FIJA);
  const fuente = await pdf.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= 12; i++) {
    const [ancho, alto] = i === 7 ? [A4[1], A4[0]] : A4;
    const pagina = pdf.addPage([ancho, alto]);
    pagina.drawText(`Página ${i}`, {
      x: 72,
      y: alto - 120,
      size: 48,
      font: fuente,
      color: rgb(0.1, 0.1, 0.1),
    });
    for (let linea = 0; linea < 20; linea++) {
      pagina.drawText(`Línea ${linea + 1} de la página ${i}: texto de prueba para pintar y buscar.`, {
        x: 72,
        y: alto - 180 - linea * 20,
        size: 12,
        font: fuente,
      });
    }
    pagina.drawRectangle({
      x: 36,
      y: 36,
      width: ancho - 72,
      height: alto - 72,
      borderColor: rgb(0.2, 0.4, 0.8),
      borderWidth: 2,
    });
  }
  return pdf.save({ useObjectStreams: false });
}

function corrupto() {
  // Generador congruencial fijo: bytes «aleatorios» pero idénticos en cada ejecución.
  let semilla = 20261202;
  const basura = new Uint8Array(4096);
  for (let i = 0; i < basura.length; i++) {
    semilla = (semilla * 1103515245 + 12345) >>> 0;
    basura[i] = semilla >>> 24;
  }
  const cabecera = new TextEncoder().encode('%PDF-1.7\n');
  const cola = new TextEncoder().encode('\n%%EOF\n');
  const salida = new Uint8Array(cabecera.length + basura.length + cola.length);
  salida.set(cabecera, 0);
  salida.set(basura, cabecera.length);
  salida.set(cola, cabecera.length + basura.length);
  return salida;
}

mkdirSync(DESTINO, { recursive: true });
writeFileSync(join(DESTINO, 'varias-paginas.pdf'), await variasPaginas());
writeFileSync(join(DESTINO, 'corrupto.pdf'), corrupto());
console.log('fixtures/varias-paginas.pdf y fixtures/corrupto.pdf generados');
