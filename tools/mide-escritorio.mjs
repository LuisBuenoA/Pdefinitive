// Pruebas sobre la app de escritorio que corre. Solo Windows (WebView2, por CDP).
//   node tools/mide-escritorio.mjs [--modo release|dev] [--fase todo|rendimiento|escritura]
//                                  [--pdf RUTA] [--volcado] [--salida .arnes/h0-escritorio-<modo>.json]
// release: src-tauri/target/release/pdefinitive.exe (antes: `pnpm tauri build --no-bundle`).
// dev: `pnpm tauri dev` con el PDF como argumento de la app (solo la fase de rendimiento).
// Fase «rendimiento» (CA1, CA2; RNF-03): abre el PDF por argumento («Abrir con»), mide la primera
//   página y recorre el documento entero de ida y otra vez de vuelta, contando las páginas del DOM.
//   Suma los Private Bytes del árbol de procesos (la app y sus WebView2): abierto, cada 2 s durante
//   los recorridos y en reposo a 20 s y 60 s del último desplazamiento. RNF-03 falla si el reposo a
//   60 s llega a 400 MB, si algún pico llega a 700 MB o si el pico de la vuelta supera al de la ida
//   en más de un 10 %. Sin corpus/ (y sin --pdf) la fase se salta, como los tests del corpus.
//   Con --volcado, además, qué asignadores de Chromium retienen la memoria.
// Fase «escritura» (CA3, CA5): abre una copia del fixture en un temporal, la recorre, la anota y la
//   guarda por la ruta de la app (Plataforma → IPC → escritura atómica en Rust). Comprueba en disco
//   el prefijo incremental y el Highlight con pdf.js, la reabre en la app y registra toda petición
//   de red (Network.requestWillBeSent de la página y del Worker): falla ante un origen no local.
//   Comprueba también que WebView2 guarda sus datos en la carpeta del identifier de tauri.conf.json.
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
import { mataArbol } from './con-plazo.mjs';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opcion = (nombre, porDefecto) => {
  const i = args.indexOf(nombre);
  return i >= 0 ? args[i + 1] : porDefecto;
};
const modo = opcion('--modo', 'release');
const fase = opcion('--fase', 'todo');
const pdf = resolve(opcion('--pdf', join(RAIZ, 'corpus', 'derivado', 'pdf-cervantes-mil-paginas.pdf')));
const salida = resolve(RAIZ, opcion('--salida', `.arnes/h0-escritorio-${modo}.json`));
const PUERTO = 9333;
const MAX_PAGINAS_DOM = 10;
// RNF-03 (brief.md).
const REPOSO_MAX_MB = 400;
const PICO_MAX_MB = 700;
const CRECIMIENTO_MAX_VUELTA = 0.1;
// Lo mismo que el CA3 de la web (tests/e2e/anotar.spec.ts): espacio de usuario PDF de la página 1.
const CUADRO = { izquierda: 72, abajo: 715, derecha: 330, arriba: 770 };
const AMARILLO = { r: 255, g: 220, b: 0, opacidad: 0.5 };
// CA5: lo único que puede pedir la app. Tauri sirve la interfaz en tauri.localhost y el IPC va por
// ipc.localhost; data: y blob: no salen del proceso.
const ORIGEN_LOCAL = /^(data:|blob:|about:)|^https?:\/\/(tauri|ipc)\.localhost(\/|:|$)/;

function arbol(raiz) {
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
  const todos = JSON.parse(json.replace(/[\u0000-\u001f]/g, ' '));
  const elegidos = todos.filter((p) => p.ProcessId === raiz);
  const pendientes = [raiz];
  while (pendientes.length) {
    const pid = pendientes.shift();
    for (const p of todos) {
      if (p.ParentProcessId === pid && !elegidos.some((e) => e.ProcessId === p.ProcessId)) {
        elegidos.push(p);
        pendientes.push(p.ProcessId);
      }
    }
  }
  return elegidos;
}

/**
 * Carpeta de datos de WebView2 que usa la app que corre (--user-data-dir de su proceso navegador)
 * frente a la esperada por el identifier de tauri.conf.json: %LOCALAPPDATA%\<identifier>\EBWebView.
 */
function carpetaDatos(raiz) {
  const { identifier } = JSON.parse(readFileSync(join(RAIZ, 'src-tauri', 'tauri.conf.json'), 'utf8'));
  const esperada = join(process.env.LOCALAPPDATA ?? '', identifier, 'EBWebView');
  const navegador = arbol(raiz).find(
    (p) => /msedgewebview2/i.test(p.Name) && !/--type=/.test(p.CommandLine ?? ''),
  );
  const usada = /--user-data-dir="?([^"]+?)"?(?:\s+--|\s*$)/.exec(navegador?.CommandLine ?? '')?.[1];
  const ok = !!usada && resolve(usada).toLowerCase() === resolve(esperada).toLowerCase();
  return { identifier, esperada, usada: usada ?? null, existe: existsSync(esperada), ok };
}

/** Private Bytes del árbol de la app (pdefinitive.exe y sus msedgewebview2.exe), en MB. */
function memoria(raiz) {
  // La app y sus WebView2. En `dev` el árbol incluye además pnpm, node y cargo: no cuentan.
  const procesos = arbol(raiz).filter((p) => /pdefinitive|msedgewebview2/i.test(p.Name));
  const mb = (bytes) => Math.round(bytes / 1048576);
  const desglose = {};
  for (const p of procesos) {
    const tipo = /pdefinitive/i.test(p.Name)
      ? 'app'
      : (/--type=([\w-]+)/.exec(p.CommandLine ?? '')?.[1] ?? 'navegador');
    desglose[tipo] = (desglose[tipo] ?? 0) + mb(Number(p.PrivatePageCount));
  }
  const total = procesos.reduce((s, p) => s + Number(p.PrivatePageCount), 0);
  return { mb: mb(total), procesos: procesos.length, desglose };
}

/**
 * Volcado `memory-infra` de Chromium por CDP: por proceso (GPU, renderer…), los asignadores de
 * primer y segundo nivel que más ocupan, en MB. Sirve para saber qué retiene la memoria.
 */
async function volcadoMemoria(navegador) {
  const cdp = await navegador.newBrowserCDPSession();
  const fin = new Promise((r) => cdp.once('Tracing.tracingComplete', r));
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
  const { stream } = await fin;
  let texto = '';
  for (;;) {
    const trozo = await cdp.send('IO.read', { handle: stream, size: 4 * 1048576 });
    texto += trozo.base64Encoded ? Buffer.from(trozo.data, 'base64').toString('utf8') : trozo.data;
    if (trozo.eof) break;
  }
  await cdp.send('IO.close', { handle: stream });
  await cdp.detach();
  const datos = JSON.parse(texto);
  const eventos = Array.isArray(datos) ? datos : datos.traceEvents;
  const nombres = new Map();
  for (const e of eventos) {
    if (e.ph === 'M' && e.name === 'process_name') nombres.set(e.pid, e.args.name);
  }
  const mb = (hex) => Math.round(parseInt(hex, 16) / 1048576);
  const porProceso = {};
  for (const e of eventos) {
    const asignadores = e.ph === 'v' ? e.args?.dumps?.allocators : null;
    if (!asignadores) continue;
    const resumen = {};
    for (const [ruta, a] of Object.entries(asignadores)) {
      const partes = ruta.split('/');
      if (partes.length > 2 || /^global\//.test(ruta)) continue;
      const tam = a.attrs?.size?.value;
      if (tam && mb(tam) > 0) resumen[ruta] = mb(tam);
    }
    const nombre = `${nombres.get(e.pid) ?? 'proceso'} (${e.pid})`;
    porProceso[nombre] = Object.fromEntries(
      Object.entries(resumen)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 14),
    );
  }
  return { ok: success, por_proceso: porProceso };
}

/**
 * Cliente CDP mínimo (protocolo «flatten»): una conexión al navegador y mensajes por sesión. Hace
 * falta para vigilar la red del Worker desde que nace, cosa que Playwright no expone.
 */
class ClienteCdp {
  static async conecta(puerto) {
    const version = await (await fetch(`http://127.0.0.1:${puerto}/json/version`)).json();
    const ws = new WebSocket(version.webSocketDebuggerUrl);
    await new Promise((ok, mal) => {
      ws.onopen = ok;
      ws.onerror = () => mal(new Error('CDP: no se pudo conectar'));
    });
    return new ClienteCdp(ws);
  }

  constructor(ws) {
    this.ws = ws;
    this.ultimo = 0;
    this.pendientes = new Map();
    this.oyentes = [];
    ws.onmessage = ({ data }) => {
      const m = JSON.parse(data);
      if (m.id === undefined) {
        for (const oyente of this.oyentes) oyente(m.method, m.params, m.sessionId);
        return;
      }
      const p = this.pendientes.get(m.id);
      this.pendientes.delete(m.id);
      if (m.error) p?.mal(new Error(`${p.metodo}: ${m.error.message}`));
      else p?.ok(m.result);
    };
  }

  envia(metodo, params = {}, sessionId = undefined) {
    const id = ++this.ultimo;
    this.ws.send(JSON.stringify({ id, method: metodo, params, sessionId }));
    return new Promise((ok, mal) => this.pendientes.set(id, { ok, mal, metodo }));
  }

  escucha(oyente) {
    this.oyentes.push(oyente);
  }

  cierra() {
    this.ws.close();
  }
}

async function esperaCdp(plazoMs) {
  const limite = Date.now() + plazoMs;
  while (Date.now() < limite) {
    try {
      const r = await fetch(`http://127.0.0.1:${PUERTO}/json/list`);
      const objetivos = await r.json();
      if (objetivos.some((o) => o.type === 'page' && /tauri\.localhost|localhost:1420/.test(o.url))) return;
    } catch {
      // aún no escucha
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`WebView2 no abrió el puerto CDP ${PUERTO} en ${plazoMs / 1000} s`);
}

const entorno = {
  ...process.env,
  WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${PUERTO}`,
};
const exe = join(RAIZ, 'src-tauri', 'target', 'release', 'pdefinitive.exe');
const pausa = (ms) => new Promise((r) => setTimeout(r, ms));

/** Arranca la app con `fichero` como argumento, como «Abrir con». */
function lanza(fichero) {
  return modo === 'release'
    ? spawn(exe, [fichero], { env: entorno, stdio: 'ignore' })
    : spawn(`pnpm tauri dev -- -- "${fichero}"`, { env: entorno, cwd: RAIZ, shell: true, stdio: 'ignore' });
}

/** Mata el árbol de la app y devuelve lo que quede vivo (debe quedar nada). */
async function cierra(app) {
  mataArbol(app.pid);
  await pausa(1000);
  return arbol(app.pid).map((p) => p.Name);
}

async function faseRendimiento() {
  if (!existsSync(pdf)) {
    if (args.includes('--pdf')) throw new Error(`No existe el PDF ${pdf}`);
    console.log(`Fase de rendimiento saltada: no existe ${pdf} (corpus/ no está en git).`);
    return { pdf, saltada: true };
  }
  const app = lanza(pdf);
  const resultado = { pdf };
  let navegador;
  try {
    await faseRendimientoEn(app, resultado, (n) => (navegador = n));
  } finally {
    await navegador?.close().catch(() => {});
    resultado.quedan_procesos = await cierra(app);
  }
  return resultado;
}

async function faseRendimientoEn(app, resultado, guardaNavegador) {
  await esperaCdp(modo === 'release' ? 60_000 : 900_000);
  const navegador = await chromium.connectOverCDP(`http://127.0.0.1:${PUERTO}`);
  guardaNavegador(navegador);
  const page = navegador
    .contexts()
    .flatMap((c) => c.pages())
    .find((p) => /tauri\.localhost|localhost:1420/.test(p.url()));
  if (!page) throw new Error('no se encontró la página de la app');
  await page.locator('[data-pagina="1"][data-estado="pintada"]').waitFor({ timeout: 60_000 });
  Object.assign(
    resultado,
    await page.evaluate(() => {
      const uno = (n) => performance.getEntriesByName(n)[0];
      return {
        abrir_a_primera_pagina_ms: Math.round(uno('pdefinitive:abrir→primera-pagina').duration),
        arranque_a_motor_listo_ms: Math.round(uno('pdefinitive:motor-listo')?.startTime ?? -1),
        arranque_a_primera_pagina_ms: Math.round(uno('pdefinitive:primera-pagina').startTime),
        paginas_en_dom: document.querySelectorAll('[data-pagina]').length,
        ppp: devicePixelRatio,
        vista: `${innerWidth}x${innerHeight}`,
      };
    }),
  );
  await pausa(1500);

  // Muestras de memoria, cada una con su tramo: abierto, ida, vuelta o reposo.
  let tramo = 'abierto';
  const muestras = [];
  const inicioMuestras = Date.now();
  const mide = () => {
    const muestra = { tramo, s: Math.round((Date.now() - inicioMuestras) / 1000), ...memoria(app.pid) };
    muestras.push(muestra);
    return muestra;
  };
  resultado.memoria_abierto = mide();
  const muestreo = setInterval(mide, 2000);

  // Un recorrido del documento entero, hacia abajo (ida) o hacia arriba (vuelta), contando las
  // páginas del DOM. Termina cuando la página del extremo está pintada.
  const recorre = async (sentido) => {
    const t0 = Date.now();
    const recorrido = await page.evaluate(async (sentido) => {
      let max = document.querySelectorAll('[data-pagina]').length;
      const observador = new MutationObserver(() => {
        max = Math.max(max, document.querySelectorAll('[data-pagina]').length);
      });
      observador.observe(document.body, { childList: true, subtree: true });
      const visor = document.querySelector('.visor');
      const cuadro = () => new Promise((r) => requestAnimationFrame(r));
      const falta = () =>
        sentido === 'ida'
          ? visor.scrollTop + visor.clientHeight < visor.scrollHeight - 1
          : visor.scrollTop > 0;
      let pasos = 0;
      while (falta()) {
        visor.scrollTop += (sentido === 'ida' ? 0.9 : -0.9) * visor.clientHeight;
        await cuadro();
        await cuadro();
        pasos++;
      }
      observador.disconnect();
      return { pasos, max };
    }, sentido);
    const fin = Date.now();
    const paginas = page.locator('[data-pagina]');
    const extremo = await (sentido === 'ida' ? paginas.last() : paginas.first()).getAttribute('data-pagina');
    await page.locator(`[data-pagina="${extremo}"][data-estado="pintada"]`).waitFor({ timeout: 30_000 });
    return { ...recorrido, pagina_extremo: Number(extremo), segundos: (fin - t0) / 1000, fin };
  };

  tramo = 'ida';
  const ida = await recorre('ida');
  await pausa(1500);
  resultado.memoria_tras_ida = mide();
  tramo = 'vuelta';
  const vuelta = await recorre('vuelta');
  await pausa(1500);
  resultado.memoria_tras_vuelta = mide();
  if (args.includes('--volcado')) resultado.volcado_tras_vuelta = await volcadoMemoria(navegador);

  // Reposo: medidas a 20 s y a 60 s del último desplazamiento, sin tocar nada.
  tramo = 'reposo';
  const esperaHasta = (s) => pausa(Math.max(0, vuelta.fin + s * 1000 - Date.now()));
  await esperaHasta(20);
  resultado.memoria_reposo_20s = mide();
  await esperaHasta(60);
  resultado.memoria_reposo_60s = mide();
  clearInterval(muestreo);
  if (args.includes('--volcado')) resultado.volcado_reposo_60s = await volcadoMemoria(navegador);
  resultado.heap_js_mb = await page.evaluate(() =>
    Math.round((performance.memory?.usedJSHeapSize ?? 0) / 1048576),
  );

  const sinFin = ({ fin: _fin, ...resto }) => resto;
  resultado.recorrido = { ida: sinFin(ida), vuelta: sinFin(vuelta) };
  const pico = (...tramos) =>
    muestras.filter((m) => tramos.includes(m.tramo)).reduce((a, b) => (b.mb > a.mb ? b : a));
  resultado.memoria_pico_ida = pico('ida');
  resultado.memoria_pico_vuelta = pico('vuelta');
  resultado.memoria_pico = pico('abierto', 'ida', 'vuelta', 'reposo');
  resultado.curva_s_tramo_total_gpu = muestras.map((m) => [
    m.s,
    m.tramo,
    m.mb,
    m.desglose['gpu-process'] ?? 0,
  ]);
  resultado.ca2_paginas_ok = Math.max(ida.max, vuelta.max) <= MAX_PAGINAS_DOM;
  const crecimiento = resultado.memoria_pico_vuelta.mb / resultado.memoria_pico_ida.mb - 1;
  resultado.rnf03 = {
    reposo_60s_mb: resultado.memoria_reposo_60s.mb,
    pico_mb: resultado.memoria_pico.mb,
    pico_ida_mb: resultado.memoria_pico_ida.mb,
    pico_vuelta_mb: resultado.memoria_pico_vuelta.mb,
    crecimiento_vuelta: Math.round(crecimiento * 1000) / 1000,
    reposo_ok: resultado.memoria_reposo_60s.mb < REPOSO_MAX_MB,
    pico_ok: resultado.memoria_pico.mb < PICO_MAX_MB,
    vuelta_ok: crecimiento <= CRECIMIENTO_MAX_VUELTA,
  };
  resultado.rnf03_memoria_ok =
    resultado.rnf03.reposo_ok && resultado.rnf03.pico_ok && resultado.rnf03.vuelta_ok;
}

async function faseEscritura() {
  // Los tests nunca tocan fixtures/: copia en un temporal, con un nombre no ASCII (pasa por x-ruta).
  const temporal = mkdtempSync(join(tmpdir(), 'pdefinitive-ca3-'));
  const copia = join(temporal, 'copia á.pdf');
  copyFileSync(join(RAIZ, 'fixtures', 'varias-paginas.pdf'), copia);
  const original = readFileSync(copia);
  const app = lanza(copia);
  const resultado = { pdf: copia };
  let cdp;
  try {
    await esperaCdp(60_000);
    resultado.carpeta_datos = carpetaDatos(app.pid);
    const objetivos = await (await fetch(`http://127.0.0.1:${PUERTO}/json/list`)).json();
    const objetivo = objetivos.find((o) => o.type === 'page' && /tauri\.localhost/.test(o.url));
    cdp = await ClienteCdp.conecta(PUERTO);
    const { sessionId: pagina } = await cdp.envia('Target.attachToTarget', {
      targetId: objetivo.id,
      flatten: true,
    });

    // CA5: toda petición de la página y del Worker del motor, vigilado desde que nace.
    const peticiones = [];
    cdp.escucha((metodo, p, sesion) => {
      if (metodo === 'Network.requestWillBeSent') {
        peticiones.push({ url: p.request.url, de: sesion === pagina ? 'pagina' : 'worker' });
      } else if (metodo === 'Target.attachedToTarget' && sesion === pagina) {
        cdp
          .envia('Network.enable', {}, p.sessionId)
          .finally(() => cdp.envia('Runtime.runIfWaitingForDebugger', {}, p.sessionId));
      }
    });
    await cdp.envia('Network.enable', {}, pagina);
    await cdp.envia(
      'Target.setAutoAttach',
      { autoAttach: true, waitForDebuggerOnStart: true, flatten: true },
      pagina,
    );
    const evalua = async (expresion) => {
      const r = await cdp.envia(
        'Runtime.evaluate',
        { expression: expresion, awaitPromise: true, returnByValue: true },
        pagina,
      );
      if (r.exceptionDetails) {
        throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
      }
      return r.result.value;
    };
    const espera = async (expresion, plazoMs = 30_000) => {
      const limite = Date.now() + plazoMs;
      for (;;) {
        const listo = await evalua(expresion).catch(() => false); // durante la recarga no hay contexto
        if (listo) return;
        if (Date.now() > limite) throw new Error(`plazo agotado esperando: ${expresion}`);
        await pausa(200);
      }
    };
    const primeraPintada = `!!window.__arnes && !!document.querySelector('[data-pagina="1"][data-estado="pintada"]')`;

    // Abrir: la app se recarga con el gancho de pruebas (?arnes) y la red ya vigilada; vuelve a
    // abrir el fichero de arranque.
    await cdp.envia('Page.navigate', { url: `${new URL(objetivo.url).origin}/?arnes` }, pagina);
    await espera(primeraPintada);

    // Recorrer el documento entero.
    const ultima = await evalua(`(async () => {
      const visor = document.querySelector('.visor');
      const cuadro = () => new Promise((r) => requestAnimationFrame(r));
      while (visor.scrollTop + visor.clientHeight < visor.scrollHeight - 1) {
        visor.scrollTop += visor.clientHeight * 0.9;
        await cuadro();
        await cuadro();
      }
      return Array.from(document.querySelectorAll('[data-pagina]')).pop()?.dataset.pagina;
    })()`);
    await espera(`!!document.querySelector('[data-pagina="${ultima}"][data-estado="pintada"]')`);
    resultado.recorrido_ultima_pagina = Number(ultima);

    // Anotar y guardar por la ruta de la app: Plataforma.guardarComo → IPC → escritura atómica.
    // Solo se sustituye la respuesta del diálogo nativo de «Guardar como» (la orden IPC
    // plugin:dialog|save, que es un POST a ipc.localhost): devuelve la ruta de la copia, con el
    // formato de respuesta del IPC de Tauri. La orden escribir_atomico pasa sin tocar.
    let dialogos = 0;
    cdp.escucha((metodo, p, sesion) => {
      if (metodo !== 'Fetch.requestPaused' || sesion !== pagina) return;
      if (p.request.method !== 'POST') {
        cdp.envia('Fetch.continueRequest', { requestId: p.requestId }, pagina);
        return;
      }
      dialogos++;
      cdp.envia(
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
          body: Buffer.from(JSON.stringify(copia)).toString('base64'),
        },
        pagina,
      );
    });
    await cdp.envia(
      'Fetch.enable',
      { patterns: [{ urlPattern: '*://ipc.localhost/plugin%3Adialog%7Csave*' }] },
      pagina,
    );
    resultado.guardado = await evalua(`(async () => {
      const { motor, plataforma, documento } = window.__arnes;
      const id = documento();
      await motor.crearResaltado(id, 0, [${JSON.stringify(CUADRO)}], ${JSON.stringify(AMARILLO)});
      const bytes = await motor.guardar(id, { incremental: true });
      return { ok: await plataforma.guardarComo(bytes, 'copia á.pdf'), bytes: bytes.length };
    })()`);
    await cdp.envia('Fetch.disable', {}, pagina);
    resultado.guardado.dialogos_sustituidos = dialogos;

    // En disco: incremental (el original, intacto, al principio), sin temporales, y pdf.js lo lee.
    const enDisco = readFileSync(copia);
    resultado.bytes = { original: original.length, guardado: enDisco.length };
    resultado.prefijo_original_intacto =
      enDisco.length > original.length && enDisco.subarray(0, original.length).equals(original);
    resultado.ficheros_en_la_carpeta = readdirSync(temporal);
    const tarea = getDocument({
      data: new Uint8Array(enDisco),
      standardFontDataUrl: join(RAIZ, 'node_modules', 'pdfjs-dist', 'standard_fonts') + '/',
    });
    const anotacionesPdfjs = await (await (await tarea.promise).getPage(1)).getAnnotations();
    await tarea.destroy();
    const resaltado = anotacionesPdfjs.find((a) => a.subtype === 'Highlight');
    resultado.pdfjs = resaltado
      ? { color: Array.from(resaltado.color), rect: resaltado.rect.map((v) => Math.round(v)) }
      : null;

    // Reabrir en la app (vuelve a leer el fichero de arranque, ya anotado): la anotación está.
    // La marca distingue el documento recargado del anterior, que también tenía la página pintada.
    await evalua('window.__antesDeRecargar = true');
    await cdp.envia('Page.reload', {}, pagina);
    await espera(`!window.__antesDeRecargar && ${primeraPintada}`);
    resultado.anotaciones_al_reabrir = await evalua(
      `window.__arnes.motor.anotaciones(window.__arnes.documento(), 0)`,
    );

    resultado.ca3_ok =
      resultado.guardado?.ok === true &&
      resultado.guardado.dialogos_sustituidos === 1 &&
      resultado.prefijo_original_intacto &&
      resultado.ficheros_en_la_carpeta.length === 1 &&
      JSON.stringify(resultado.pdfjs) ===
        JSON.stringify({ color: [255, 220, 0], rect: [72, 715, 330, 770] }) &&
      JSON.stringify(resultado.anotaciones_al_reabrir) === JSON.stringify([{ subtipo: 'Highlight' }]);

    // CA5: ningún origen que no sea local de Tauri. Que se vean el .wasm (Worker) y el IPC prueba
    // que la vigilancia cubre las dos cosas.
    const porOrigen = {};
    for (const p of peticiones) {
      const origen = /^(data|blob|about):/.test(p.url) ? p.url.split(':')[0] + ':' : new URL(p.url).origin;
      porOrigen[`${origen} (${p.de})`] = (porOrigen[`${origen} (${p.de})`] ?? 0) + 1;
    }
    const ajenas = peticiones.filter((p) => !ORIGEN_LOCAL.test(p.url)).map((p) => p.url);
    resultado.red = {
      peticiones: peticiones.length,
      por_origen: porOrigen,
      ajenas,
      wasm_visto: peticiones.some((p) => /\.wasm(\?|$)/.test(p.url)),
      ipc_visto: peticiones.some((p) => /^https?:\/\/ipc\.localhost/.test(p.url)),
    };
    resultado.ca5_ok = ajenas.length === 0 && resultado.red.wasm_visto && resultado.red.ipc_visto;
  } finally {
    cdp?.cierra();
    resultado.quedan_procesos = await cierra(app);
    rmSync(temporal, { recursive: true, force: true });
  }
  return resultado;
}

if (process.platform !== 'win32') throw new Error('mide-escritorio solo funciona en Windows (WebView2)');
const resultado = { modo, fase, fecha: new Date().toISOString() };
try {
  if (fase !== 'escritura') resultado.rendimiento = await faseRendimiento();
  if (fase !== 'rendimiento') {
    if (modo !== 'release') throw new Error('la fase de escritura solo corre sobre el build de release');
    resultado.escritura = await faseEscritura();
  }
} finally {
  mkdirSync(dirname(salida), { recursive: true });
  writeFileSync(salida, JSON.stringify(resultado, null, 2));
  console.log(JSON.stringify(resultado, null, 2));
}
const rendimiento = resultado.rendimiento?.saltada ? null : resultado.rendimiento;
if (rendimiento?.rnf03) {
  const r = rendimiento.rnf03;
  console.log(
    `RNF-03 (MB): abierto ${rendimiento.memoria_abierto.mb} · pico ida ${r.pico_ida_mb} · ` +
      `pico vuelta ${r.pico_vuelta_mb} (${r.crecimiento_vuelta >= 0 ? '+' : ''}` +
      `${Math.round(r.crecimiento_vuelta * 100)} %) · pico ${r.pico_mb} · ` +
      `reposo 20 s ${rendimiento.memoria_reposo_20s.mb} · reposo 60 s ${r.reposo_60s_mb}`,
  );
}
const fallos = [
  rendimiento && !rendimiento.ca2_paginas_ok && 'CA2 (páginas en el DOM)',
  rendimiento?.rnf03 && !rendimiento.rnf03.reposo_ok && `RNF-03 (reposo a 60 s ≥ ${REPOSO_MAX_MB} MB)`,
  rendimiento?.rnf03 && !rendimiento.rnf03.pico_ok && `RNF-03 (pico ≥ ${PICO_MAX_MB} MB)`,
  rendimiento?.rnf03 &&
    !rendimiento.rnf03.vuelta_ok &&
    `RNF-03 (pico de la vuelta > pico de la ida + ${CRECIMIENTO_MAX_VUELTA * 100} %)`,
  resultado.escritura && !resultado.escritura.ca3_ok && 'CA3 (escritura)',
  resultado.escritura && !resultado.escritura.ca5_ok && 'CA5 (red)',
  resultado.escritura &&
    !resultado.escritura.carpeta_datos?.ok &&
    'carpeta de datos (identifier de tauri.conf.json)',
  ...[resultado.rendimiento, resultado.escritura]
    .filter((r) => r?.quedan_procesos?.length)
    .map(() => 'procesos sin terminar'),
].filter(Boolean);
if (fallos.length) {
  console.error(`FALLO: ${fallos.join(', ')}`);
  process.exitCode = 1;
}
