/**
 * Contrato del motor (ADR-002): tipos compartidos entre el hilo de la interfaz y el Worker.
 * Todo es asíncrono y por identificador de documento.
 */

export type DocumentId = number;

/** Tamaño de una página en puntos PDF (1/72 de pulgada), ya girada según su /Rotate. */
export interface Size {
  width: number;
  height: number;
}

/**
 * Tamaño en píxeles del mapa de bits de `render` para una página de `size` puntos a `scale` píxeles
 * por punto. Es la cuenta del motor: la interfaz la usa para que el lienzo mida exactamente eso.
 */
export function bitmapSize(size: Size, scale: number): Size {
  return {
    width: Math.max(1, Math.round(size.width * scale)),
    height: Math.max(1, Math.round(size.height * scale)),
  };
}

/**
 * Página pintada (ADR-007): RGBA, `width * height * 4` bytes, en un ArrayBuffer que el Worker
 * transfiere sin copia. Una vez pintado, la interfaz lo devuelve con `Engine.recycle`.
 */
export interface RenderedPage {
  width: number;
  height: number;
  pixels: ArrayBuffer;
}

/** Rectángulo en el espacio de usuario PDF de la página: puntos, origen abajo a la izquierda. */
export interface Rect {
  left: number;
  bottom: number;
  right: number;
  top: number;
}

/** Color RGB 0–255 y opacidad 0–1. */
export interface Color {
  r: number;
  g: number;
  b: number;
  opacity: number;
}

export interface OpenDocument {
  id: DocumentId;
  pageCount: number;
}

export interface Annotation {
  subtype: string;
}

export type ErrorCode =
  | 'format' // el fichero no es un PDF legible
  | 'password' // falta la contraseña o no es correcta
  | 'security' // esquema de seguridad no admitido
  | 'document' // identificador desconocido o ya cerrado
  | 'page' // número de página fuera de rango o página ilegible
  | 'operation' // PDFium rechazó la operación
  | 'cancelled' // la petición quedó obsoleta
  | 'engine_crashed' // el Worker murió; se reinicia solo
  | 'unknown';

export interface SerializedError {
  code: ErrorCode;
  message: string;
}

export class EngineError extends Error {
  readonly code: ErrorCode;
  constructor(code: ErrorCode, message: string) {
    super(message);
    this.name = 'EngineError';
    this.code = code;
  }
}

/** Operaciones del Worker: nombre → [argumentos, resultado]. */
export interface Operations {
  open: [{ data: ArrayBuffer; password?: string }, OpenDocument];
  fileId: [{ id: DocumentId }, string | null];
  pageSizes: [{ id: DocumentId }, Size[]];
  // `priority: 'low'`: se atiende cuando no queda ninguna otra petición en la cola (la baja
  // resolución de las páginas que dejan de verse, tasks.md «Pintado a zum alto»).
  render: [{ id: DocumentId; page: number; scale: number; priority?: 'low' }, RenderedPage];
  createHighlight: [{ id: DocumentId; page: number; rects: Rect[]; color: Color }, void];
  annotations: [{ id: DocumentId; page: number }, Annotation[]];
  save: [{ id: DocumentId; incremental: boolean }, ArrayBuffer];
  close: [{ id: DocumentId }, void];
}

export type OperationName = keyof Operations;

export type WorkerRequest =
  | { type: 'request'; num: number; op: OperationName; args: Operations[OperationName][0] }
  | { type: 'cancel'; num: number }
  // Píxeles de una página ya pintada, de vuelta al Worker para reutilizarlos (ADR-007).
  | { type: 'recycle'; buffer: ArrayBuffer };

/** Posición en la cola del Worker de la petición que se atiende ahora: la primera sin prioridad baja. */
export function nextInQueue(queue: readonly { args: unknown }[]): number {
  const i = queue.findIndex((q) => (q.args as { priority?: string } | undefined)?.priority !== 'low');
  return i >= 0 ? i : 0;
}

export type WorkerResponse =
  | { type: 'ready' }
  | { type: 'ok'; num: number; result: unknown }
  | { type: 'error'; num: number; error: SerializedError }
  | { type: 'crashed'; error: SerializedError };
