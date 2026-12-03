// Ejecuta una orden con plazo y, si lo agota, mata su árbol de procesos entero.
//   node tools/con-plazo.mjs SEGUNDOS [--salida RUTA] -- ORDEN [ARGUMENTOS...]
// Devuelve el código de la orden, o 124 si agotó el plazo (como `timeout`).
//
// Adaptado de Códex (tools/con_plazo.py). Matar solo el hijo directo no basta: con un shell o pnpm
// por medio, los nietos (vitest, cargo, la app, WebView2) quedan huérfanos y vivos. En Windows se
// toma una foto de todos los descendientes ANTES de matar, para alcanzar también a los que ya
// hayan perdido a su padre; en POSIX, el hijo encabeza su propio grupo de procesos.
import { execFileSync, spawn } from 'node:child_process';
import { closeSync, mkdirSync, openSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const CODIGO_PLAZO_AGOTADO = 124;
const WINDOWS = process.platform === 'win32';

/** PID de todos los descendientes de `raiz` (Windows), hijos antes que nietos. */
export function descendientesWindows(raiz) {
  let procesos;
  try {
    const json = execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId | ConvertTo-Json -Compress',
      ],
      { encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 * 1024 },
    );
    procesos = JSON.parse(json);
  } catch {
    return [];
  }
  const hijos = new Map();
  for (const { ProcessId: pid, ParentProcessId: padre } of procesos) {
    if (!hijos.has(padre)) hijos.set(padre, []);
    hijos.get(padre).push(pid);
  }
  const resultado = [];
  const pendientes = [raiz];
  while (pendientes.length > 0) {
    for (const hijo of hijos.get(pendientes.shift()) ?? []) {
      if (hijo !== raiz && !resultado.includes(hijo)) {
        resultado.push(hijo);
        pendientes.push(hijo);
      }
    }
  }
  return resultado;
}

/** Mata `pid` y toda su descendencia. */
export function mataArbol(pid) {
  if (WINDOWS) {
    const descendientes = descendientesWindows(pid);
    for (const objetivo of [pid, ...descendientes.reverse()]) {
      try {
        execFileSync('taskkill', ['/F', '/T', '/PID', String(objetivo)], {
          stdio: 'ignore',
          windowsHide: true,
        });
      } catch {
        // ya había terminado
      }
    }
    return;
  }
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // ya había terminado
    }
  }
}

const cita = (arg) => (/[\s"&|<>^]/.test(arg) ? `"${arg.replace(/"/g, '\\"')}"` : arg);

/**
 * Lanza `orden` con plazo. Resuelve `{ codigo, agotado }`; con `agotado`, el código es 124.
 * Con `salida`, la salida estándar y la de errores van enteras a ese fichero.
 */
export function correConPlazo({ segundos, orden, salida, cwd = process.cwd(), env = process.env }) {
  return new Promise((resolver) => {
    let fd = null;
    if (salida) {
      mkdirSync(dirname(resolve(cwd, salida)), { recursive: true });
      fd = openSync(resolve(cwd, salida), 'w');
    }
    // En Windows, pnpm y los demás `.cmd` solo arrancan a través del shell.
    const hijo = WINDOWS
      ? spawn(orden.map(cita).join(' '), {
          cwd,
          env,
          shell: true,
          windowsHide: true,
          stdio: fd === null ? 'inherit' : ['ignore', fd, fd],
        })
      : spawn(orden[0], orden.slice(1), {
          cwd,
          env,
          detached: true,
          stdio: fd === null ? 'inherit' : ['ignore', fd, fd],
        });
    let agotado = false;
    const reloj = setTimeout(() => {
      agotado = true;
      mataArbol(hijo.pid);
    }, segundos * 1000);
    const alInterrumpir = () => {
      mataArbol(hijo.pid);
      process.exit(130);
    };
    process.once('SIGINT', alInterrumpir);
    const termina = (codigo) => {
      clearTimeout(reloj);
      process.removeListener('SIGINT', alInterrumpir);
      if (fd !== null) closeSync(fd);
      resolver({ codigo: agotado ? CODIGO_PLAZO_AGOTADO : (codigo ?? 1), agotado });
    };
    hijo.on('error', () => termina(127));
    hijo.on('exit', (codigo) => termina(codigo));
  });
}

function uso() {
  console.error('Uso: node tools/con-plazo.mjs SEGUNDOS [--salida RUTA] -- ORDEN [ARGUMENTOS...]');
  return 2;
}

async function main(argv) {
  const corte = argv.indexOf('--');
  if (corte < 0 || corte === argv.length - 1) return uso();
  const opciones = argv.slice(0, corte);
  const orden = argv.slice(corte + 1);
  let salida;
  const i = opciones.indexOf('--salida');
  if (i >= 0) {
    salida = opciones[i + 1];
    opciones.splice(i, 2);
  }
  const segundos = Number(opciones[0]);
  if (opciones.length !== 1 || !(segundos > 0)) return uso();
  const { codigo, agotado } = await correConPlazo({ segundos, orden, salida });
  if (agotado)
    console.error(`con-plazo: «${orden.join(' ')}» agotó ${segundos} s; árbol de procesos terminado.`);
  return codigo;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
