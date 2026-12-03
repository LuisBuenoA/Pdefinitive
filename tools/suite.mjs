// Suite completa (`pnpm test`, AGENTS.md): cada paso con plazo; su salida, entera, en .arnes/.
// Corre todos los pasos aunque alguno falle y termina con un resumen. Objetivo: < 10 min.
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { correConPlazo } from './con-plazo.mjs';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const PASOS = [
  { nombre: 'rapida', segundos: 180, orden: ['pnpm', 'test:rapido'] },
  { nombre: 'build-web', segundos: 180, orden: ['pnpm', 'build'] },
  { nombre: 'playwright', segundos: 480, orden: ['pnpm', 'exec', 'playwright', 'test'] },
  { nombre: 'licencias', segundos: 240, orden: ['node', 'tools/licencias.mjs'] },
  { nombre: 'tauri-build', segundos: 900, orden: ['pnpm', 'tauri', 'build', '--no-bundle'] },
  // CA1–CA3, CA5 y RNF-03 sobre la app de escritorio recién compilada (WebView2, por CDP).
  {
    nombre: 'escritorio',
    segundos: 420,
    orden: ['node', 'tools/mide-escritorio.mjs'],
    requiere: 'tauri-build',
    saltaSi: () =>
      process.platform !== 'win32'
        ? 'solo Windows (WebView2)'
        : process.env.CI
          ? 'en la CI no se mide el escritorio'
          : null,
  },
];

mkdirSync(join(RAIZ, '.arnes'), { recursive: true });
const inicio = Date.now();
const resultados = [];
for (const paso of PASOS) {
  const salida = join('.arnes', `suite-${paso.nombre}.log`);
  const previo = paso.requiere && resultados.find((r) => r.nombre === paso.requiere);
  const motivo = paso.saltaSi?.() ?? (previo && previo.codigo !== 0 ? `falló ${paso.requiere}` : null);
  if (motivo) {
    console.log(`▶ ${paso.nombre}: SALTADO (${motivo})`);
    resultados.push({ ...paso, saltado: motivo, s: 0, salida: '' });
    continue;
  }
  const t0 = Date.now();
  console.log(`▶ ${paso.nombre} (plazo ${paso.segundos} s) → ${salida}`);
  const { codigo, agotado } = await correConPlazo({
    segundos: paso.segundos,
    orden: paso.orden,
    salida,
    cwd: RAIZ,
  });
  const s = Math.round((Date.now() - t0) / 1000);
  resultados.push({ ...paso, codigo, agotado, s, salida });
  console.log(`  ${codigo === 0 ? 'OK' : agotado ? 'PLAZO AGOTADO' : `FALLO (${codigo})`} en ${s} s`);
}
const total = Math.round((Date.now() - inicio) / 1000);
console.log(`\nResumen (${total} s):`);
for (const r of resultados) {
  const estado = r.saltado ? 'SALTO' : r.codigo === 0 ? 'OK   ' : 'FALLO';
  console.log(`  ${estado} ${r.nombre.padEnd(12)} ${r.s} s  ${r.saltado ?? r.salida}`);
}
// Un paso saltado por plataforma o por la CI no es un fallo; uno saltado porque falló el anterior,
// ya cuenta como fallo en ese anterior.
process.exitCode = resultados.every((r) => r.saltado || r.codigo === 0) ? 0 : 1;
