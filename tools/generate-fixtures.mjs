// Genera los PDF de prueba de fixtures/ (deterministas: misma salida en cada ejecución).
//   node tools/generate-fixtures.mjs
// - varias-paginas.pdf: 12 páginas A4 con texto; la 7 apaisada (tamaños mezclados).
// - corrupto.pdf: cabecera PDF seguida de bytes sin estructura; ningún lector puede abrirlo.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TARGET = join(ROOT, 'fixtures');
const A4 = [595.28, 841.89];
const FIXED_DATE = new Date('2026-01-01T00:00:00Z');

async function multiPage() {
  const pdf = await PDFDocument.create({ updateMetadata: false });
  pdf.setTitle('Pdefinitive: fixture de varias páginas');
  pdf.setCreationDate(FIXED_DATE);
  pdf.setModificationDate(FIXED_DATE);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= 12; i++) {
    const [width, height] = i === 7 ? [A4[1], A4[0]] : A4;
    const page = pdf.addPage([width, height]);
    page.drawText(`Página ${i}`, {
      x: 72,
      y: height - 120,
      size: 48,
      font,
      color: rgb(0.1, 0.1, 0.1),
    });
    for (let line = 0; line < 20; line++) {
      page.drawText(`Línea ${line + 1} de la página ${i}: texto de prueba para pintar y buscar.`, {
        x: 72,
        y: height - 180 - line * 20,
        size: 12,
        font,
      });
    }
    page.drawRectangle({
      x: 36,
      y: 36,
      width: width - 72,
      height: height - 72,
      borderColor: rgb(0.2, 0.4, 0.8),
      borderWidth: 2,
    });
  }
  return pdf.save({ useObjectStreams: false });
}

function corrupt() {
  // Generador congruencial fijo: bytes «aleatorios» pero idénticos en cada ejecución.
  let seed = 20261202;
  const garbage = new Uint8Array(4096);
  for (let i = 0; i < garbage.length; i++) {
    seed = (seed * 1103515245 + 12345) >>> 0;
    garbage[i] = seed >>> 24;
  }
  const header = new TextEncoder().encode('%PDF-1.7\n');
  const trailer = new TextEncoder().encode('\n%%EOF\n');
  const out = new Uint8Array(header.length + garbage.length + trailer.length);
  out.set(header, 0);
  out.set(garbage, header.length);
  out.set(trailer, header.length + garbage.length);
  return out;
}

mkdirSync(TARGET, { recursive: true });
writeFileSync(join(TARGET, 'varias-paginas.pdf'), await multiPage());
writeFileSync(join(TARGET, 'corrupto.pdf'), corrupt());
console.log('fixtures/varias-paginas.pdf y fixtures/corrupto.pdf generados');
