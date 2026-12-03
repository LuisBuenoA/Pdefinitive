// Pruebas sobre la app de escritorio que corre. Solo Windows (WebView2, por CDP).
//   node tools/measure-desktop.mjs [--mode release|dev] [--phase all|performance|write]
//                                  [--pdf RUTA] [--dump] [--output .arnes/h0-escritorio-<mode>.json]
// release: src-tauri/target/release/pdefinitive.exe (antes: `pnpm tauri build --no-bundle`).
// dev: `pnpm tauri dev` con el PDF como argumento de la app (solo la fase de rendimiento).
// Fase de rendimiento, «performance» (CA1, CA2; RNF-03): abre el PDF por argumento («Abrir con»),
//   mide la primera página y recorre el documento entero de ida (hacia abajo) y otra vez de vuelta
//   (hacia arriba), contando las páginas del DOM. Suma los Private Bytes del árbol de procesos (la
//   app y sus WebView2): abierto, cada 2 s durante los recorridos y en reposo a 20 s y 60 s del
//   último desplazamiento. RNF-03 falla si el reposo a 60 s llega a 400 MB, si algún pico llega a
//   700 MB o si el pico de la vuelta supera al de la ida en más de un 10 %. Sin corpus/ (y sin
//   --pdf) la fase se salta, como los tests del corpus.
//   Con --dump, además, qué asignadores de Chromium retienen la memoria.
// Fase de escritura, «write» (CA3, CA5): abre una copia del fixture en un temporal, la recorre, la
//   anota y la guarda por la ruta de la app (Platform → IPC → escritura atómica en Rust). Comprueba
//   en disco el prefijo incremental y el Highlight con pdf.js, la reabre en la app y registra toda
//   petición de red (Network.requestWillBeSent de la página y del Worker): falla ante un origen no
//   local. Comprueba también que WebView2 guarda sus datos en la carpeta del identifier de
//   tauri.conf.json.
// Al final de cada fase mata el árbol de procesos y comprueba que no queda nada.
import { execFileSync, spawn } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { killTree } from './with-timeout.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const option = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};
const mode = option('--mode', 'release');
const phase = option('--phase', 'all');
const pdf = resolve(option('--pdf', join(ROOT, 'corpus', 'derivado', 'pdf-cervantes-mil-paginas.pdf')));
const output = resolve(ROOT, option('--output', `.arnes/h0-escritorio-${mode}.json`));
const PORT = 9333;
const MAX_PAGES_IN_DOM = 10;
// RNF-03 (brief.md).
const REST_MAX_MB = 400;
const PEAK_MAX_MB = 700;
const MAX_SECOND_PASS_GROWTH = 0.1;
// Lo mismo que el CA3 de la web (tests/e2e/annotate.spec.ts): espacio de usuario PDF de la página 1.
const RECT = { left: 72, bottom: 715, right: 330, top: 770 };
const YELLOW = { r: 255, g: 220, b: 0, opacity: 0.5 };
// CA5: lo único que puede pedir la app. Tauri sirve la interfaz en tauri.localhost y el IPC va por
// ipc.localhost; data: y blob: no salen del proceso.
const LOCAL_ORIGIN = /^(data:|blob:|about:)|^https?:\/\/(tauri|ipc)\.localhost(\/|:|$)/;

function processTree(root) {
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

/**
 * Carpeta de datos de WebView2 que usa la app que corre (--user-data-dir de su proceso navegador)
 * frente a la esperada por el identifier de tauri.conf.json: %LOCALAPPDATA%\<identifier>\EBWebView.
 */
function dataFolder(root) {
  const { identifier } = JSON.parse(readFileSync(join(ROOT, 'src-tauri', 'tauri.conf.json'), 'utf8'));
  const expected = join(process.env.LOCALAPPDATA ?? '', identifier, 'EBWebView');
  const browserProcess = processTree(root).find(
    (p) => /msedgewebview2/i.test(p.Name) && !/--type=/.test(p.CommandLine ?? ''),
  );
  const used = /--user-data-dir="?([^"]+?)"?(?:\s+--|\s*$)/.exec(browserProcess?.CommandLine ?? '')?.[1];
  const ok = !!used && resolve(used).toLowerCase() === resolve(expected).toLowerCase();
  return { identifier, expected, used: used ?? null, exists: existsSync(expected), ok };
}

/** Private Bytes del árbol de la app (pdefinitive.exe y sus msedgewebview2.exe), en MB. */
function memory(root) {
  // La app y sus WebView2. En `dev` el árbol incluye además pnpm, node y cargo: no cuentan.
  const processes = processTree(root).filter((p) => /pdefinitive|msedgewebview2/i.test(p.Name));
  const mb = (bytes) => Math.round(bytes / 1048576);
  const breakdown = {};
  for (const p of processes) {
    const type = /pdefinitive/i.test(p.Name)
      ? 'app'
      : (/--type=([\w-]+)/.exec(p.CommandLine ?? '')?.[1] ?? 'browser');
    breakdown[type] = (breakdown[type] ?? 0) + mb(Number(p.PrivatePageCount));
  }
  const total = processes.reduce((s, p) => s + Number(p.PrivatePageCount), 0);
  return { mb: mb(total), processes: processes.length, breakdown };
}

/**
 * Volcado `memory-infra` de Chromium por CDP: por proceso (GPU, renderer…), los asignadores de
 * primer y segundo nivel que más ocupan, en MB. Sirve para saber qué retiene la memoria.
 */
async function memoryDump(browser) {
  const cdp = await browser.newBrowserCDPSession();
  const done = new Promise((r) => cdp.once('Tracing.tracingComplete', r));
  await cdp.send('Tracing.start', {
    transferMode: 'ReturnAsStream',
    traceConfig: {
      includedCategories: ['disabled-by-default-memory-infra'],
      excludedCategories: ['*'],
      memoryDumpConfig: { triggers: [] },
    },
  });
  const { success } = await cdp.send('Tracing.requestMemoryDump', {
    deterministic: true,
    levelOfDetail: 'detailed',
  });
  await cdp.send('Tracing.end');
  const { stream } = await done;
  let text = '';
  for (;;) {
    const chunk = await cdp.send('IO.read', { handle: stream, size: 4 * 1048576 });
    text += chunk.base64Encoded ? Buffer.from(chunk.data, 'base64').toString('utf8') : chunk.data;
    if (chunk.eof) break;
  }
  await cdp.send('IO.close', { handle: stream });
  await cdp.detach();
  const data = JSON.parse(text);
  const events = Array.isArray(data) ? data : data.traceEvents;
  const names = new Map();
  for (const e of events) {
    if (e.ph === 'M' && e.name === 'process_name') names.set(e.pid, e.args.name);
  }
  const mb = (hex) => Math.round(parseInt(hex, 16) / 1048576);
  const byProcess = {};
  for (const e of events) {
    const allocators = e.ph === 'v' ? e.args?.dumps?.allocators : null;
    if (!allocators) continue;
    const summary = {};
    for (const [path, a] of Object.entries(allocators)) {
      const parts = path.split('/');
      if (parts.length > 2 || /^global\//.test(path)) continue;
      const size = a.attrs?.size?.value;
      if (size && mb(size) > 0) summary[path] = mb(size);
    }
    const name = `${names.get(e.pid) ?? 'process'} (${e.pid})`;
    byProcess[name] = Object.fromEntries(
      Object.entries(summary)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 14),
    );
  }
  return { ok: success, by_process: byProcess };
}

/**
 * Cliente CDP mínimo (protocolo «flatten»): una conexión al navegador y mensajes por sesión. Hace
 * falta para vigilar la red del Worker desde que nace, cosa que Playwright no expone.
 */
class CdpClient {
  static async connect(port) {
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

async function waitForCdp(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/json/list`);
      const targets = await r.json();
      if (targets.some((o) => o.type === 'page' && /tauri\.localhost|localhost:1420/.test(o.url))) return;
    } catch {
      // aún no escucha
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`WebView2 no abrió el puerto CDP ${PORT} en ${timeoutMs / 1000} s`);
}

const environment = {
  ...process.env,
  WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${PORT}`,
};
const exe = join(ROOT, 'src-tauri', 'target', 'release', 'pdefinitive.exe');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Arranca la app con `file` como argumento, como «Abrir con». */
function launch(file) {
  return mode === 'release'
    ? spawn(exe, [file], { env: environment, stdio: 'ignore' })
    : spawn(`pnpm tauri dev -- -- "${file}"`, { env: environment, cwd: ROOT, shell: true, stdio: 'ignore' });
}

/** Mata el árbol de la app y devuelve lo que quede vivo (debe quedar nada). */
async function shutdown(app) {
  killTree(app.pid);
  await sleep(1000);
  return processTree(app.pid).map((p) => p.Name);
}

async function performancePhase() {
  if (!existsSync(pdf)) {
    if (args.includes('--pdf')) throw new Error(`No existe el PDF ${pdf}`);
    console.log(`Fase de rendimiento saltada: no existe ${pdf} (corpus/ no está en git).`);
    return { pdf, skipped: true };
  }
  const app = launch(pdf);
  const result = { pdf };
  let browser;
  try {
    await runPerformancePhase(app, result, (b) => (browser = b));
  } finally {
    await browser?.close().catch(() => {});
    result.leftover_processes = await shutdown(app);
  }
  return result;
}

async function runPerformancePhase(app, result, keepBrowser) {
  await waitForCdp(mode === 'release' ? 60_000 : 900_000);
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
  keepBrowser(browser);
  const page = browser
    .contexts()
    .flatMap((c) => c.pages())
    .find((p) => /tauri\.localhost|localhost:1420/.test(p.url()));
  if (!page) throw new Error('no se encontró la página de la app');
  await page.locator('[data-page="1"][data-state="painted"]').waitFor({ timeout: 60_000 });
  Object.assign(
    result,
    await page.evaluate(() => {
      const one = (n) => performance.getEntriesByName(n)[0];
      return {
        open_to_first_page_ms: Math.round(one('pdefinitive:open→first-page').duration),
        startup_to_engine_ready_ms: Math.round(one('pdefinitive:engine-ready')?.startTime ?? -1),
        startup_to_first_page_ms: Math.round(one('pdefinitive:first-page').startTime),
        pages_in_dom: document.querySelectorAll('[data-page]').length,
        dpr: devicePixelRatio,
        view: `${innerWidth}x${innerHeight}`,
      };
    }),
  );
  await sleep(1500);

  // Muestras de memoria, cada una con su tramo: open, down (ida), up (vuelta) o rest (reposo).
  let segment = 'open';
  const samples = [];
  const samplesStart = Date.now();
  const sample = () => {
    const s = { segment, s: Math.round((Date.now() - samplesStart) / 1000), ...memory(app.pid) };
    samples.push(s);
    return s;
  };
  result.memory_open = sample();
  const sampler = setInterval(sample, 2000);

  // Un recorrido del documento entero, hacia abajo (ida) o hacia arriba (vuelta), contando las
  // páginas del DOM. Termina cuando la página del extremo está pintada.
  const scrollThrough = async (direction) => {
    const t0 = Date.now();
    const pass = await page.evaluate(async (direction) => {
      let max = document.querySelectorAll('[data-page]').length;
      const observer = new MutationObserver(() => {
        max = Math.max(max, document.querySelectorAll('[data-page]').length);
      });
      observer.observe(document.body, { childList: true, subtree: true });
      const viewer = document.querySelector('.viewer');
      const frame = () => new Promise((r) => requestAnimationFrame(r));
      const remaining = () =>
        direction === 'down'
          ? viewer.scrollTop + viewer.clientHeight < viewer.scrollHeight - 1
          : viewer.scrollTop > 0;
      let steps = 0;
      while (remaining()) {
        viewer.scrollTop += (direction === 'down' ? 0.9 : -0.9) * viewer.clientHeight;
        await frame();
        await frame();
        steps++;
      }
      observer.disconnect();
      return { steps, max };
    }, direction);
    const end = Date.now();
    const pages = page.locator('[data-page]');
    const edge = await (direction === 'down' ? pages.last() : pages.first()).getAttribute('data-page');
    await page.locator(`[data-page="${edge}"][data-state="painted"]`).waitFor({ timeout: 30_000 });
    return { ...pass, edge_page: Number(edge), seconds: (end - t0) / 1000, end };
  };

  segment = 'down';
  const down = await scrollThrough('down');
  await sleep(1500);
  result.memory_after_down = sample();
  segment = 'up';
  const up = await scrollThrough('up');
  await sleep(1500);
  result.memory_after_up = sample();
  if (args.includes('--dump')) result.dump_after_up = await memoryDump(browser);

  // Reposo: medidas a 20 s y a 60 s del último desplazamiento, sin tocar nada.
  segment = 'rest';
  const waitUntil = (s) => sleep(Math.max(0, up.end + s * 1000 - Date.now()));
  await waitUntil(20);
  result.memory_rest_20s = sample();
  await waitUntil(60);
  result.memory_rest_60s = sample();
  clearInterval(sampler);
  if (args.includes('--dump')) result.dump_rest_60s = await memoryDump(browser);
  result.js_heap_mb = await page.evaluate(() =>
    Math.round((performance.memory?.usedJSHeapSize ?? 0) / 1048576),
  );

  const withoutEnd = ({ end: _end, ...rest }) => rest;
  result.scroll = { down: withoutEnd(down), up: withoutEnd(up) };
  const peak = (...segments) =>
    samples.filter((m) => segments.includes(m.segment)).reduce((a, b) => (b.mb > a.mb ? b : a));
  result.memory_peak_down = peak('down');
  result.memory_peak_up = peak('up');
  result.memory_peak = peak('open', 'down', 'up', 'rest');
  result.curve_s_segment_total_gpu = samples.map((m) => [
    m.s,
    m.segment,
    m.mb,
    m.breakdown['gpu-process'] ?? 0,
  ]);
  result.ca2_pages_ok = Math.max(down.max, up.max) <= MAX_PAGES_IN_DOM;
  const growth = result.memory_peak_up.mb / result.memory_peak_down.mb - 1;
  result.rnf03 = {
    rest_60s_mb: result.memory_rest_60s.mb,
    peak_mb: result.memory_peak.mb,
    peak_down_mb: result.memory_peak_down.mb,
    peak_up_mb: result.memory_peak_up.mb,
    second_pass_growth: Math.round(growth * 1000) / 1000,
    rest_ok: result.memory_rest_60s.mb < REST_MAX_MB,
    peak_ok: result.memory_peak.mb < PEAK_MAX_MB,
    second_pass_ok: growth <= MAX_SECOND_PASS_GROWTH,
  };
  result.rnf03_memory_ok = result.rnf03.rest_ok && result.rnf03.peak_ok && result.rnf03.second_pass_ok;
}

async function writePhase() {
  // Los tests nunca tocan fixtures/: copia en un temporal, con un nombre no ASCII (pasa por x-path).
  const tempDir = mkdtempSync(join(tmpdir(), 'pdefinitive-ca3-'));
  const copy = join(tempDir, 'copia á.pdf');
  copyFileSync(join(ROOT, 'fixtures', 'varias-paginas.pdf'), copy);
  const original = readFileSync(copy);
  const app = launch(copy);
  const result = { pdf: copy };
  let cdp;
  try {
    await waitForCdp(60_000);
    result.data_folder = dataFolder(app.pid);
    const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
    const target = targets.find((o) => o.type === 'page' && /tauri\.localhost/.test(o.url));
    cdp = await CdpClient.connect(PORT);
    const { sessionId: pageSession } = await cdp.send('Target.attachToTarget', {
      targetId: target.id,
      flatten: true,
    });

    // CA5: toda petición de la página y del Worker del motor, vigilado desde que nace.
    const requests = [];
    cdp.listen((method, p, session) => {
      if (method === 'Network.requestWillBeSent') {
        requests.push({ url: p.request.url, from: session === pageSession ? 'page' : 'worker' });
      } else if (method === 'Target.attachedToTarget' && session === pageSession) {
        cdp
          .send('Network.enable', {}, p.sessionId)
          .finally(() => cdp.send('Runtime.runIfWaitingForDebugger', {}, p.sessionId));
      }
    });
    await cdp.send('Network.enable', {}, pageSession);
    await cdp.send(
      'Target.setAutoAttach',
      { autoAttach: true, waitForDebuggerOnStart: true, flatten: true },
      pageSession,
    );
    const evaluate = async (expression) => {
      const r = await cdp.send(
        'Runtime.evaluate',
        { expression, awaitPromise: true, returnByValue: true },
        pageSession,
      );
      if (r.exceptionDetails) {
        throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
      }
      return r.result.value;
    };
    const waitFor = async (expression, timeoutMs = 30_000) => {
      const deadline = Date.now() + timeoutMs;
      for (;;) {
        const ready = await evaluate(expression).catch(() => false); // durante la recarga no hay contexto
        if (ready) return;
        if (Date.now() > deadline) throw new Error(`plazo agotado esperando: ${expression}`);
        await sleep(200);
      }
    };
    const firstPainted = `!!window.__harness && !!document.querySelector('[data-page="1"][data-state="painted"]')`;

    // Abrir: la app se recarga con el gancho de pruebas (?harness) y la red ya vigilada; vuelve a
    // abrir el fichero de arranque.
    await cdp.send('Page.navigate', { url: `${new URL(target.url).origin}/?harness` }, pageSession);
    await waitFor(firstPainted);

    // Recorrer el documento entero.
    const last = await evaluate(`(async () => {
      const viewer = document.querySelector('.viewer');
      const frame = () => new Promise((r) => requestAnimationFrame(r));
      while (viewer.scrollTop + viewer.clientHeight < viewer.scrollHeight - 1) {
        viewer.scrollTop += viewer.clientHeight * 0.9;
        await frame();
        await frame();
      }
      return Array.from(document.querySelectorAll('[data-page]')).pop()?.dataset.page;
    })()`);
    await waitFor(`!!document.querySelector('[data-page="${last}"][data-state="painted"]')`);
    result.scroll_last_page = Number(last);

    // Anotar y guardar por la ruta de la app: Platform.saveAs → IPC → escritura atómica.
    // Solo se sustituye la respuesta del diálogo nativo de «Guardar como» (la orden IPC
    // plugin:dialog|save, que es un POST a ipc.localhost): devuelve la ruta de la copia, con el
    // formato de respuesta del IPC de Tauri. La orden write_atomic pasa sin tocar.
    let dialogs = 0;
    cdp.listen((method, p, session) => {
      if (method !== 'Fetch.requestPaused' || session !== pageSession) return;
      if (p.request.method !== 'POST') {
        cdp.send('Fetch.continueRequest', { requestId: p.requestId }, pageSession);
        return;
      }
      dialogs++;
      cdp.send(
        'Fetch.fulfillRequest',
        {
          requestId: p.requestId,
          responseCode: 200,
          responseHeaders: [
            { name: 'Content-Type', value: 'application/json' },
            { name: 'Tauri-Response', value: 'ok' },
            { name: 'Access-Control-Allow-Origin', value: '*' },
            { name: 'Access-Control-Expose-Headers', value: 'Tauri-Response' },
          ],
          body: Buffer.from(JSON.stringify(copy)).toString('base64'),
        },
        pageSession,
      );
    });
    await cdp.send(
      'Fetch.enable',
      { patterns: [{ urlPattern: '*://ipc.localhost/plugin%3Adialog%7Csave*' }] },
      pageSession,
    );
    result.save = await evaluate(`(async () => {
      const { engine, platform, docId } = window.__harness;
      const id = docId();
      await engine.createHighlight(id, 0, [${JSON.stringify(RECT)}], ${JSON.stringify(YELLOW)});
      const bytes = await engine.save(id, { incremental: true });
      return { ok: await platform.saveAs(bytes, 'copia á.pdf'), bytes: bytes.length };
    })()`);
    await cdp.send('Fetch.disable', {}, pageSession);
    result.save.dialogs_replaced = dialogs;

    // En disco: incremental (el original, intacto, al principio), sin temporales, y pdf.js lo lee.
    const onDisk = readFileSync(copy);
    result.bytes = { original: original.length, saved: onDisk.length };
    result.original_prefix_intact =
      onDisk.length > original.length && onDisk.subarray(0, original.length).equals(original);
    result.files_in_folder = readdirSync(tempDir);
    const task = getDocument({
      data: new Uint8Array(onDisk),
      standardFontDataUrl: join(ROOT, 'node_modules', 'pdfjs-dist', 'standard_fonts') + '/',
    });
    const pdfjsAnnotations = await (await (await task.promise).getPage(1)).getAnnotations();
    await task.destroy();
    const highlight = pdfjsAnnotations.find((a) => a.subtype === 'Highlight');
    result.pdfjs = highlight
      ? { color: Array.from(highlight.color), rect: highlight.rect.map((v) => Math.round(v)) }
      : null;

    // Reabrir en la app (vuelve a leer el fichero de arranque, ya anotado): la anotación está.
    // La marca distingue el documento recargado del anterior, que también tenía la página pintada.
    await evaluate('window.__beforeReload = true');
    await cdp.send('Page.reload', {}, pageSession);
    await waitFor(`!window.__beforeReload && ${firstPainted}`);
    result.annotations_on_reopen = await evaluate(
      `window.__harness.engine.annotations(window.__harness.docId(), 0)`,
    );

    result.ca3_ok =
      result.save?.ok === true &&
      result.save.dialogs_replaced === 1 &&
      result.original_prefix_intact &&
      result.files_in_folder.length === 1 &&
      JSON.stringify(result.pdfjs) === JSON.stringify({ color: [255, 220, 0], rect: [72, 715, 330, 770] }) &&
      JSON.stringify(result.annotations_on_reopen) === JSON.stringify([{ subtype: 'Highlight' }]);

    // CA5: ningún origen que no sea local de Tauri. Que se vean el .wasm (Worker) y el IPC prueba
    // que la vigilancia cubre las dos cosas.
    const byOrigin = {};
    for (const p of requests) {
      const origin = /^(data|blob|about):/.test(p.url) ? p.url.split(':')[0] + ':' : new URL(p.url).origin;
      byOrigin[`${origin} (${p.from})`] = (byOrigin[`${origin} (${p.from})`] ?? 0) + 1;
    }
    const foreign = requests.filter((p) => !LOCAL_ORIGIN.test(p.url)).map((p) => p.url);
    result.network = {
      requests: requests.length,
      by_origin: byOrigin,
      foreign,
      wasm_seen: requests.some((p) => /\.wasm(\?|$)/.test(p.url)),
      ipc_seen: requests.some((p) => /^https?:\/\/ipc\.localhost/.test(p.url)),
    };
    result.ca5_ok = foreign.length === 0 && result.network.wasm_seen && result.network.ipc_seen;
  } finally {
    cdp?.close();
    result.leftover_processes = await shutdown(app);
    rmSync(tempDir, { recursive: true, force: true });
  }
  return result;
}

if (process.platform !== 'win32') throw new Error('measure-desktop solo funciona en Windows (WebView2)');
const result = { mode, phase, date: new Date().toISOString() };
try {
  if (phase !== 'write') result.performance = await performancePhase();
  if (phase !== 'performance') {
    if (mode !== 'release') throw new Error('la fase de escritura solo corre sobre el build de release');
    result.write = await writePhase();
  }
} finally {
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
}
const perf = result.performance?.skipped ? null : result.performance;
if (perf?.rnf03) {
  const r = perf.rnf03;
  console.log(
    `RNF-03 (MB): abierto ${perf.memory_open.mb} · pico ida ${r.peak_down_mb} · ` +
      `pico vuelta ${r.peak_up_mb} (${r.second_pass_growth >= 0 ? '+' : ''}` +
      `${Math.round(r.second_pass_growth * 100)} %) · pico ${r.peak_mb} · ` +
      `reposo 20 s ${perf.memory_rest_20s.mb} · reposo 60 s ${r.rest_60s_mb}`,
  );
}
const failures = [
  perf && !perf.ca2_pages_ok && 'CA2 (páginas en el DOM)',
  perf?.rnf03 && !perf.rnf03.rest_ok && `RNF-03 (reposo a 60 s ≥ ${REST_MAX_MB} MB)`,
  perf?.rnf03 && !perf.rnf03.peak_ok && `RNF-03 (pico ≥ ${PEAK_MAX_MB} MB)`,
  perf?.rnf03 &&
    !perf.rnf03.second_pass_ok &&
    `RNF-03 (pico de la vuelta > pico de la ida + ${MAX_SECOND_PASS_GROWTH * 100} %)`,
  result.write && !result.write.ca3_ok && 'CA3 (escritura)',
  result.write && !result.write.ca5_ok && 'CA5 (red)',
  result.write && !result.write.data_folder?.ok && 'carpeta de datos (identifier de tauri.conf.json)',
  ...[result.performance, result.write]
    .filter((r) => r?.leftover_processes?.length)
    .map(() => 'procesos sin terminar'),
].filter(Boolean);
if (failures.length) {
  console.error(`FALLO: ${failures.join(', ')}`);
  process.exitCode = 1;
}
