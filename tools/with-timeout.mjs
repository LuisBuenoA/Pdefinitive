// Ejecuta una orden con plazo y, si lo agota, mata su árbol de procesos entero.
//   node tools/with-timeout.mjs SEGUNDOS [--output RUTA] -- ORDEN [ARGUMENTOS...]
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

export const TIMEOUT_EXIT_CODE = 124;
const WINDOWS = process.platform === 'win32';

/** PID de todos los descendientes de `root` (Windows), hijos antes que nietos. */
export function windowsDescendants(root) {
  let processes;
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
    processes = JSON.parse(json);
  } catch {
    return [];
  }
  const children = new Map();
  for (const { ProcessId: pid, ParentProcessId: parent } of processes) {
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push(pid);
  }
  const result = [];
  const pending = [root];
  while (pending.length > 0) {
    for (const child of children.get(pending.shift()) ?? []) {
      if (child !== root && !result.includes(child)) {
        result.push(child);
        pending.push(child);
      }
    }
  }
  return result;
}

/** Mata `pid` y toda su descendencia. */
export function killTree(pid) {
  if (WINDOWS) {
    const descendants = windowsDescendants(pid);
    for (const target of [pid, ...descendants.reverse()]) {
      try {
        execFileSync('taskkill', ['/F', '/T', '/PID', String(target)], {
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

const quote = (arg) => (/[\s"&|<>^]/.test(arg) ? `"${arg.replace(/"/g, '\\"')}"` : arg);

/**
 * Lanza `command` con plazo. Resuelve `{ code, timedOut }`; con `timedOut`, el código es 124.
 * Con `output`, la salida estándar y la de errores van enteras a ese fichero.
 */
export function runWithTimeout({ seconds, command, output, cwd = process.cwd(), env = process.env }) {
  return new Promise((resolvePromise) => {
    let fd = null;
    if (output) {
      mkdirSync(dirname(resolve(cwd, output)), { recursive: true });
      fd = openSync(resolve(cwd, output), 'w');
    }
    // En Windows, pnpm y los demás `.cmd` solo arrancan a través del shell.
    const child = WINDOWS
      ? spawn(command.map(quote).join(' '), {
          cwd,
          env,
          shell: true,
          windowsHide: true,
          stdio: fd === null ? 'inherit' : ['ignore', fd, fd],
        })
      : spawn(command[0], command.slice(1), {
          cwd,
          env,
          detached: true,
          stdio: fd === null ? 'inherit' : ['ignore', fd, fd],
        });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child.pid);
    }, seconds * 1000);
    const onInterrupt = () => {
      killTree(child.pid);
      process.exit(130);
    };
    process.once('SIGINT', onInterrupt);
    const finish = (code) => {
      clearTimeout(timer);
      process.removeListener('SIGINT', onInterrupt);
      if (fd !== null) closeSync(fd);
      resolvePromise({ code: timedOut ? TIMEOUT_EXIT_CODE : (code ?? 1), timedOut });
    };
    child.on('error', () => finish(127));
    child.on('exit', (code) => finish(code));
  });
}

function usage() {
  console.error('Uso: node tools/with-timeout.mjs SEGUNDOS [--output RUTA] -- ORDEN [ARGUMENTOS...]');
  return 2;
}

async function main(argv) {
  const cut = argv.indexOf('--');
  if (cut < 0 || cut === argv.length - 1) return usage();
  const options = argv.slice(0, cut);
  const command = argv.slice(cut + 1);
  let output;
  const i = options.indexOf('--output');
  if (i >= 0) {
    output = options[i + 1];
    options.splice(i, 2);
  }
  const seconds = Number(options[0]);
  if (options.length !== 1 || !(seconds > 0)) return usage();
  const { code, timedOut } = await runWithTimeout({ seconds, command, output });
  if (timedOut)
    console.error(`with-timeout: «${command.join(' ')}» agotó ${seconds} s; árbol de procesos terminado.`);
  return code;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
