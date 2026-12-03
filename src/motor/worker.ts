/// <reference lib="webworker" />
/**
 * Worker del motor (ADR-002). Carga PDFium desde el `.wasm` servido por la propia app y atiende
 * las peticiones de una en una; las canceladas mientras esperan en la cola no se ejecutan.
 */
import { init } from '@embedpdf/pdfium';
import urlWasm from '@embedpdf/pdfium/pdfium.wasm?url';
import { Nucleo } from './nucleo';
import {
  ErrorMotor,
  type ErrorSerializado,
  type Operaciones,
  type Peticion,
  type Respuesta,
} from './protocolo';

type PeticionOp = Extract<Peticion, { tipo: 'peticion' }>;

const ambito = self as unknown as DedicatedWorkerGlobalScope;
const cola: PeticionOp[] = [];
let nucleo: Nucleo | null = null;
let ocupado = false;

// Un turno por petición: entre una y otra llegan los mensajes de cancelación.
const turno = new MessageChannel();
turno.port1.onmessage = () => void atiendeUna();
const programa = () => {
  if (nucleo && !ocupado && cola.length > 0) {
    ocupado = true;
    turno.port2.postMessage(null);
  }
};

const envia = (respuesta: Respuesta, transferir: Transferable[] = []) =>
  ambito.postMessage(respuesta, transferir);

function serializa(error: unknown): ErrorSerializado {
  if (error instanceof ErrorMotor) return { codigo: error.codigo, mensaje: error.message };
  return { codigo: 'desconocido', mensaje: error instanceof Error ? error.message : String(error) };
}

async function ejecuta(n: Nucleo, p: PeticionOp): Promise<[unknown, Transferable[]]> {
  switch (p.op) {
    case 'abrir': {
      const a = p.args as Operaciones['abrir'][0];
      return [n.abrir(new Uint8Array(a.datos), a.contrasena), []];
    }
    case 'tamanos':
      return [n.tamanos((p.args as Operaciones['tamanos'][0]).id), []];
    case 'pintar': {
      const a = p.args as Operaciones['pintar'][0];
      const mapa = n.pintar(a.id, a.pagina, a.escala);
      // Bitmap en memoria normal. Probado en H0: uno nacido en la GPU (OffscreenCanvas y
      // transferToImageBitmap) dispara la memoria de WebView2 (pico de 1,5 GB) y no la suelta.
      const bitmap = await createImageBitmap(new ImageData(mapa.pixeles, mapa.ancho, mapa.alto));
      return [bitmap, [bitmap]];
    }
    case 'crearResaltado': {
      const a = p.args as Operaciones['crearResaltado'][0];
      return [n.crearResaltado(a.id, a.pagina, a.cuadros, a.color), []];
    }
    case 'anotaciones': {
      const a = p.args as Operaciones['anotaciones'][0];
      return [n.anotaciones(a.id, a.pagina), []];
    }
    case 'guardar': {
      const a = p.args as Operaciones['guardar'][0];
      const bytes = n.guardar(a.id, a.incremental);
      return [bytes.buffer, [bytes.buffer]];
    }
    case 'cerrar':
      return [n.cerrar((p.args as Operaciones['cerrar'][0]).id), []];
  }
}

async function atiendeUna(): Promise<void> {
  const p = cola.shift();
  try {
    if (!p || !nucleo) return;
    try {
      const [resultado, transferir] = await ejecuta(nucleo, p);
      envia({ tipo: 'ok', num: p.num, resultado }, transferir);
    } catch (error) {
      if (error instanceof WebAssembly.RuntimeError) {
        // PDFium abortó: su memoria ya no es fiable. Se avisa y el cliente arranca otro Worker.
        envia({ tipo: 'caido', error: { codigo: 'motor_caido', mensaje: error.message } });
        ambito.close();
        return;
      }
      envia({ tipo: 'error', num: p.num, error: serializa(error) });
    }
  } finally {
    ocupado = false;
    programa();
  }
}

ambito.onmessage = (evento: MessageEvent<Peticion>) => {
  const p = evento.data;
  if (p.tipo === 'cancelar') {
    const i = cola.findIndex((q) => q.num === p.num);
    if (i >= 0) cola.splice(i, 1);
    return;
  }
  cola.push(p);
  programa();
};

(async () => {
  const respuesta = await fetch(urlWasm);
  if (!respuesta.ok) throw new Error(`No se pudo cargar el motor (${respuesta.status}).`);
  nucleo = new Nucleo(await init({ wasmBinary: await respuesta.arrayBuffer() }));
  envia({ tipo: 'listo' });
  programa();
})().catch((error: unknown) => {
  envia({ tipo: 'caido', error: { codigo: 'motor_caido', mensaje: serializa(error).mensaje } });
  ambito.close();
});
