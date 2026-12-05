// Suite completa (`pnpm test`, AGENTS.md): cada paso con plazo; su salida, entera, en .arnes/.
// Corre todos los pasos aunque alguno falle y termina con un resumen. Objetivo: ≤ 8 min en el PC del
// mantenedor (CA20 pide < 10). La medida de memoria del escritorio va aparte: `pnpm test:memoria`.
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runWithTimeout } from './with-timeout.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const STEPS = [
  { name: 'rapida', seconds: 180, command: ['pnpm', 'test:rapido'] },
  { name: 'build-web', seconds: 180, command: ['pnpm', 'build'] },
  { name: 'playwright', seconds: 480, command: ['pnpm', 'exec', 'playwright', 'test'] },
  { name: 'licencias', seconds: 240, command: ['node', 'tools/licenses.mjs'] },
  { name: 'tauri-build', seconds: 900, command: ['pnpm', 'tauri', 'build', '--no-bundle'] },
  // Sobre la app de escritorio recién compilada (WebView2, por CDP): la fase de escritura de H0
  // (CA3, CA5) y, detrás, las comprobaciones de la spec 001 (CA2, CA4, CA12, CA14, CA17, CA22).
  {
    name: 'escritorio',
    seconds: 240,
    command: ['node', 'tools/desktop-checks.mjs', '--write'],
    requires: 'tauri-build',
    skipIf: () =>
      process.platform !== 'win32'
        ? 'solo Windows (WebView2)'
        : process.env.CI
          ? 'en la CI no se mide el escritorio'
          : null,
  },
];

mkdirSync(join(ROOT, '.arnes'), { recursive: true });
const start = Date.now();
const results = [];
for (const step of STEPS) {
  const output = join('.arnes', `suite-${step.name}.log`);
  const previous = step.requires && results.find((r) => r.name === step.requires);
  const reason = step.skipIf?.() ?? (previous && previous.code !== 0 ? `falló ${step.requires}` : null);
  if (reason) {
    console.log(`▶ ${step.name}: SALTADO (${reason})`);
    results.push({ ...step, skipped: reason, s: 0, output: '' });
    continue;
  }
  const t0 = Date.now();
  console.log(`▶ ${step.name} (plazo ${step.seconds} s) → ${output}`);
  const { code, timedOut } = await runWithTimeout({
    seconds: step.seconds,
    command: step.command,
    output,
    cwd: ROOT,
  });
  const s = Math.round((Date.now() - t0) / 1000);
  results.push({ ...step, code, timedOut, s, output });
  console.log(`  ${code === 0 ? 'OK' : timedOut ? 'PLAZO AGOTADO' : `FALLO (${code})`} en ${s} s`);
}
const total = Math.round((Date.now() - start) / 1000);
console.log(`\nResumen (${total} s):`);
for (const r of results) {
  const status = r.skipped ? 'SALTO' : r.code === 0 ? 'OK   ' : 'FALLO';
  console.log(`  ${status} ${r.name.padEnd(12)} ${r.s} s  ${r.skipped ?? r.output}`);
}
// Un paso saltado por plataforma o por la CI no es un fallo; uno saltado porque falló el anterior,
// ya cuenta como fallo en ese anterior.
process.exitCode = results.every((r) => r.skipped || r.code === 0) ? 0 : 1;
