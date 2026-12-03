// Arranque de la app de escritorio y acceso por CDP a su WebView2 (solo Windows). Lo comparten la
// medida (`measure-desktop.mjs`) y las comprobaciones de escritorio (`desktop-checks.mjs`).
import { execFileSync, spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { killTree } from './with-timeout.mjs';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const PORT = 9333;
export const EXE = join(ROOT, 'src-tauri', 'target', 'release', 'pdefinitive.exe');
/** La página de la app: tauri.localhost en el build de release, localhost:1420 con `tauri dev`. */
export const APP_URL = /tauri\.localhost|localhost:1420/;

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Procesos del sistema (o el árbol de `root`, si se da), con su memoria privada. */
export function processTree(root) {
  const json = execFileSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      // La línea de órdenes solo hace falta en WebView2 (su --type): la de otros procesos del sistema
      // puede traer caracteres que rompen el JSON.
      "Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,PrivatePageCount,@{n='CommandLine';e={if ($_.Name -eq 'msedgewebview2.exe') { $_.CommandLine } else { $null }}} | ConvertTo-Json -Compress",
    ],
    { encoding: 'utf8', windowsHide: true, maxBuffer: 32 * 1024 * 1024 },
  );
  // eslint-disable-next-line no-control-regex
  const all = JSON.parse(json.replace(/[\u0000-\u001f]/g, ' '));
  if (root === undefined) return all;
  const chosen = all.filter((p) => p.ProcessId === root);
  const pending = [root];
  while (pending.length) {
    const pid = pending.shift();
    for (const p of all) {
      if (p.ParentProcessId === pid && !chosen.some((e) => e.ProcessId === p.ProcessId)) {
        chosen.push(p);
        pending.push(p.ProcessId);
      }
    }
  }
  return chosen;
}

/** Procesos `pdefinitive.exe` vivos en el sistema. */
export function appProcesses() {
  return processTree().filter((p) => /^pdefinitive\.exe$/i.test(p.Name));
}

/**
 * Cliente CDP mínimo (protocolo «flatten»): una conexión al navegador y mensajes por sesión. Hace
 * falta para vigilar la red del Worker desde que nace, cosa que Playwright no expone.
 */
export class CdpClient {
  static async connect(port = PORT) {
    const version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
    const ws = new WebSocket(version.webSocketDebuggerUrl);
    await new Promise((ok, fail) => {
      ws.onopen = ok;
      ws.onerror = () => fail(new Error('CDP: no se pudo conectar'));
    });
    return new CdpClient(ws);
  }

  constructor(ws) {
    this.ws = ws;
    this.lastId = 0;
    this.pending = new Map();
    this.listeners = [];
    ws.onmessage = ({ data }) => {
      const m = JSON.parse(data);
      if (m.id === undefined) {
        for (const listener of this.listeners) listener(m.method, m.params, m.sessionId);
        return;
      }
      const p = this.pending.get(m.id);
      this.pending.delete(m.id);
      if (m.error) p?.fail(new Error(`${p.method}: ${m.error.message}`));
      else p?.ok(m.result);
    };
  }

  send(method, params = {}, sessionId = undefined) {
    const id = ++this.lastId;
    this.ws.send(JSON.stringify({ id, method, params, sessionId }));
    return new Promise((ok, fail) => this.pending.set(id, { ok, fail, method }));
  }

  listen(listener) {
    this.listeners.push(listener);
  }

  close() {
    this.ws.close();
  }
}

/** Espera a que WebView2 abra el puerto CDP con la página de la app. */
export async function waitForCdp(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/json/list`);
      const targets = await r.json();
      if (targets.some((o) => o.type === 'page' && APP_URL.test(o.url))) return;
    } catch {
      // aún no escucha
    }
    await sleep(500);
  }
  throw new Error(`WebView2 no abrió el puerto CDP ${PORT} en ${timeoutMs / 1000} s`);
}

/**
 * Arranca la app con `args` (el PDF, como «Abrir con»). `dataDir` es su carpeta de datos
 * (`PDEFINITIVE_DATA_DIR`): una temporal, para no tocar los recientes ni los ajustes del usuario.
 * `mode` dev usa `pnpm tauri dev`.
 */
export function launch({ args = [], dataDir, mode = 'release', cdp = true }) {
  const env = { ...process.env, PDEFINITIVE_DATA_DIR: dataDir };
  if (cdp) env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = `--remote-debugging-port=${PORT}`;
  if (mode === 'release') return spawn(EXE, args, { env, stdio: 'ignore' });
  const quoted = args.map((a) => `"${a}"`).join(' ');
  return spawn(`pnpm tauri dev -- -- ${quoted}`, { env, cwd: ROOT, shell: true, stdio: 'ignore' });
}

/** Conecta Playwright a la WebView2 de la app y devuelve su página. */
export async function connect(timeoutMs = 60_000) {
  await waitForCdp(timeoutMs);
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
  const page = browser
    .contexts()
    .flatMap((c) => c.pages())
    .find((p) => APP_URL.test(p.url()));
  if (!page) throw new Error('no se encontró la página de la app');
  return { browser, page };
}

/** Mata el árbol de la app y devuelve lo que quede vivo (debe quedar nada). */
export async function shutdown(app) {
  killTree(app.pid);
  await sleep(1000);
  return processTree(app.pid).map((p) => p.Name);
}
