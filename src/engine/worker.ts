/// <reference lib="webworker" />
/**
 * Worker del motor (ADR-002). Carga PDFium desde el `.wasm` servido por la propia app y atiende
 * las peticiones de una en una; las canceladas mientras esperan en la cola no se ejecutan.
 */
import { init } from '@embedpdf/pdfium';
import wasmUrl from '@embedpdf/pdfium/pdfium.wasm?url';
import { Core } from './core';
import {
  EngineError,
  type Operations,
  type SerializedError,
  type WorkerRequest,
  type WorkerResponse,
} from './protocol';

type OpRequest = Extract<WorkerRequest, { type: 'request' }>;

const scope = self as unknown as DedicatedWorkerGlobalScope;
const queue: OpRequest[] = [];
let core: Core | null = null;
let busy = false;

// Un turno por petición: entre una y otra llegan los mensajes de cancelación.
const tick = new MessageChannel();
tick.port1.onmessage = () => void serveOne();
const schedule = () => {
  if (core && !busy && queue.length > 0) {
    busy = true;
    tick.port2.postMessage(null);
  }
};

const post = (response: WorkerResponse, transfer: Transferable[] = []) =>
  scope.postMessage(response, transfer);

function serialize(error: unknown): SerializedError {
  if (error instanceof EngineError) return { code: error.code, message: error.message };
  return { code: 'unknown', message: error instanceof Error ? error.message : String(error) };
}

async function execute(c: Core, p: OpRequest): Promise<[unknown, Transferable[]]> {
  switch (p.op) {
    case 'open': {
      const a = p.args as Operations['open'][0];
      return [c.open(new Uint8Array(a.data), a.password), []];
    }
    case 'fileId':
      return [c.fileId((p.args as Operations['fileId'][0]).id), []];
    case 'pageSizes':
      return [c.pageSizes((p.args as Operations['pageSizes'][0]).id), []];
    case 'render': {
      const a = p.args as Operations['render'][0];
      // Bitmap en memoria normal. Probado en H0: uno nacido en la GPU (OffscreenCanvas y
      // transferToImageBitmap) dispara la memoria de WebView2 (pico de 1,5 GB) y no la suelta.
      // createImageBitmap copia los píxeles de un ImageData al llamarla (HTML, «createImageBitmap»),
      // antes de devolver la promesa: se le pasan directamente los de la memoria del motor.
      const bitmap = await c.renderInPlace(a.id, a.page, a.scale, (rgba) =>
        createImageBitmap(new ImageData(rgba.pixels, rgba.width, rgba.height)),
      );
      return [bitmap, [bitmap]];
    }
    case 'createHighlight': {
      const a = p.args as Operations['createHighlight'][0];
      return [c.createHighlight(a.id, a.page, a.rects, a.color), []];
    }
    case 'annotations': {
      const a = p.args as Operations['annotations'][0];
      return [c.annotations(a.id, a.page), []];
    }
    case 'save': {
      const a = p.args as Operations['save'][0];
      const bytes = c.save(a.id, a.incremental);
      return [bytes.buffer, [bytes.buffer]];
    }
    case 'close':
      return [c.close((p.args as Operations['close'][0]).id), []];
  }
}

async function serveOne(): Promise<void> {
  const p = queue.shift();
  try {
    if (!p || !core) return;
    try {
      const [result, transfer] = await execute(core, p);
      post({ type: 'ok', num: p.num, result }, transfer);
    } catch (error) {
      if (error instanceof WebAssembly.RuntimeError) {
        // PDFium abortó: su memoria ya no es fiable. Se avisa y el cliente arranca otro Worker.
        post({ type: 'crashed', error: { code: 'engine_crashed', message: error.message } });
        scope.close();
        return;
      }
      post({ type: 'error', num: p.num, error: serialize(error) });
    }
  } finally {
    busy = false;
    schedule();
  }
}

scope.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const p = event.data;
  if (p.type === 'cancel') {
    const i = queue.findIndex((q) => q.num === p.num);
    if (i >= 0) queue.splice(i, 1);
    return;
  }
  queue.push(p);
  schedule();
};

(async () => {
  const response = await fetch(wasmUrl);
  if (!response.ok) throw new Error(`No se pudo cargar el motor (${response.status}).`);
  core = new Core(await init({ wasmBinary: await response.arrayBuffer() }));
  post({ type: 'ready' });
  schedule();
})().catch((error: unknown) => {
  post({ type: 'crashed', error: { code: 'engine_crashed', message: serialize(error).message } });
  scope.close();
});
