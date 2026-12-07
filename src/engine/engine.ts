/**
 * API tipada del motor para el hilo de la interfaz (ADR-002). Habla con el Worker por mensajes;
 * si el Worker muere, rechaza lo pendiente con `engine_crashed` y arranca otro.
 */
import {
  EngineError,
  type Annotation,
  type Clip,
  type Color,
  type Destination,
  type DocumentId,
  type OpenDocument,
  type OperationName,
  type Operations,
  type OutlineItem,
  type PageLink,
  type Place,
  type Rect,
  type RenderedPage,
  type Rotation,
  type SerializedError,
  type Size,
  type WorkerRequest,
  type WorkerResponse,
} from './protocol';

export * from './protocol';

export interface RenderOptions {
  signal?: AbortSignal;
  priority?: 'high' | 'low';
  rotation?: Rotation;
  clip?: Clip;
}

/** Lo mínimo que el cliente usa de un Worker (los tests lo sustituyen por uno falso). */
export interface WorkerChannel {
  postMessage(message: WorkerRequest, transfer?: Transferable[]): void;
  terminate(): void;
  onmessage: ((event: MessageEvent<WorkerResponse>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
}

/** Reinicios seguidos sin llegar a `ready` antes de rendirse (p. ej. el `.wasm` no carga). */
const MAX_RESTARTS = 3;

const realWorker = (): WorkerChannel =>
  new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }) as unknown as WorkerChannel;

interface Pending {
  resolve: (value: unknown) => void;
  reject: (error: EngineError) => void;
}

export class Engine {
  private worker!: WorkerChannel;
  private readyPromise!: Promise<void>;
  private readonly pending = new Map<number, Pending>();
  private nextNum = 1;
  private consecutiveRestarts = 0;
  /** Aviso a la interfaz: los documentos abiertos se han perdido. */
  onCrash: ((error: EngineError) => void) | null = null;

  constructor(private readonly factory: () => WorkerChannel = realWorker) {
    this.start();
  }

  /** Resuelve cuando PDFium está cargado. */
  get ready(): Promise<void> {
    return this.readyPromise;
  }

  private start(): void {
    const worker = this.factory();
    this.worker = worker;
    let markReady!: () => void;
    let failStart!: (e: EngineError) => void;
    this.readyPromise = new Promise<void>((resolve, reject) => {
      markReady = resolve;
      failStart = reject;
    });
    this.readyPromise.catch(() => {}); // el rechazo se entrega a cada llamada, no queda suelto

    worker.onmessage = ({ data }) => {
      if (worker !== this.worker) return;
      switch (data.type) {
        case 'ready':
          this.consecutiveRestarts = 0;
          markReady();
          break;
        case 'ok':
          this.deliver(data.num, (p) => p.resolve(data.result), data.result);
          break;
        case 'error':
          this.deliver(data.num, (p) => p.reject(new EngineError(data.error.code, data.error.message)));
          break;
        case 'crashed':
          failStart(new EngineError('engine_crashed', data.error.message));
          this.handleCrash(data.error);
          break;
      }
    };
    worker.onerror = (event) => {
      event.preventDefault?.();
      if (worker !== this.worker) return;
      const error = {
        code: 'engine_crashed' as const,
        message: event.message || 'El motor dejó de responder.',
      };
      failStart(new EngineError(error.code, error.message));
      this.handleCrash(error);
    };
  }

  private deliver(num: number, action: (p: Pending) => void, result?: unknown): void {
    const pending = this.pending.get(num);
    if (!pending) {
      // Respuesta a una petición cancelada que ya estaba en marcha: si trae píxeles, vuelven al Worker.
      const pixels = (result as Partial<RenderedPage> | undefined)?.pixels;
      if (pixels instanceof ArrayBuffer) this.recycle(pixels);
      return;
    }
    this.pending.delete(num);
    action(pending);
  }

  private handleCrash(error: SerializedError): void {
    const reason = new EngineError('engine_crashed', error.message);
    this.worker.terminate();
    for (const p of this.pending.values()) p.reject(reason);
    this.pending.clear();
    this.onCrash?.(reason);
    if (++this.consecutiveRestarts <= MAX_RESTARTS) this.start();
  }

  private async call<K extends OperationName>(
    op: K,
    args: Operations[K][0],
    { signal, transfer = [] }: { signal?: AbortSignal; transfer?: Transferable[] } = {},
  ): Promise<Operations[K][1]> {
    if (signal?.aborted) throw new EngineError('cancelled', 'Petición cancelada.');
    await this.readyPromise;
    if (signal?.aborted) throw new EngineError('cancelled', 'Petición cancelada.');
    const num = this.nextNum++;
    return new Promise<Operations[K][1]>((resolve, reject) => {
      const onAbort = () => {
        if (!this.pending.delete(num)) return;
        this.worker.postMessage({ type: 'cancel', num });
        reject(new EngineError('cancelled', 'Petición cancelada.'));
      };
      this.pending.set(num, {
        resolve: (value) => {
          signal?.removeEventListener('abort', onAbort);
          resolve(value as Operations[K][1]);
        },
        reject: (error) => {
          signal?.removeEventListener('abort', onAbort);
          reject(error);
        },
      });
      signal?.addEventListener('abort', onAbort, { once: true });
      this.worker.postMessage({ type: 'request', num, op, args }, transfer);
    });
  }

  /** Abre un PDF desde sus bytes. Los bytes pasan al Worker sin copia: no se reutilizan aquí. */
  open(data: Uint8Array, password?: string): Promise<OpenDocument> {
    const buffer =
      data.byteOffset === 0 &&
      data.byteLength === data.buffer.byteLength &&
      data.buffer instanceof ArrayBuffer
        ? data.buffer
        : data.slice().buffer;
    return this.call('open', { data: buffer, password }, { transfer: [buffer] });
  }

  /** Primer elemento del /ID en hexadecimal, o `null` si el documento no lo tiene. */
  fileId(id: DocumentId): Promise<string | null> {
    return this.call('fileId', { id });
  }

  /** Tamaño de cada página, en puntos, en orden. */
  pageSizes(id: DocumentId): Promise<Size[]> {
    return this.call('pageSizes', { id });
  }

  /**
   * Pinta una página (índice desde 0) a `scale` píxeles por punto. Abortar `signal` la descarta.
   * Con prioridad baja, el Worker la atiende cuando no le queda otra petición. Con `rotation`, girada
   * a la derecha; con `clip`, solo esa región (una tesela). Una vez copiados al lienzo, los píxeles
   * se devuelven con `recycle`.
   */
  render(
    id: DocumentId,
    page: number,
    scale: number,
    { signal, priority = 'high', rotation = 0, clip }: RenderOptions = {},
  ): Promise<RenderedPage> {
    const args: Operations['render'][0] = { id, page, scale };
    if (priority === 'low') args.priority = 'low';
    if (rotation !== 0) args.rotation = rotation;
    if (clip) args.clip = clip;
    return this.call('render', args, { signal });
  }

  /** Árbol de marcadores del documento. */
  outline(id: DocumentId): Promise<OutlineItem[]> {
    return this.call('outline', { id });
  }

  /** Enlaces de una página, con su rectángulo en puntos y lo que hacen. */
  links(id: DocumentId, page: number, signal?: AbortSignal): Promise<PageLink[]> {
    return this.call('links', { id, page }, { signal });
  }

  /** Lleva un destino a la página mostrada: fracciones desde arriba a la izquierda. */
  locate(id: DocumentId, dest: Destination): Promise<Place> {
    return this.call('locate', { id, dest });
  }

  /**
   * Devuelve al Worker, sin copia, los píxeles de una página ya pintada para que los reutilice
   * (ADR-007). El búfer queda separado: no se puede volver a leer.
   */
  recycle(pixels: ArrayBuffer): void {
    if (pixels.byteLength > 0) this.worker.postMessage({ type: 'recycle', buffer: pixels }, [pixels]);
  }

  createHighlight(id: DocumentId, page: number, rects: Rect[], color: Color): Promise<void> {
    return this.call('createHighlight', { id, page, rects, color });
  }

  annotations(id: DocumentId, page: number): Promise<Annotation[]> {
    return this.call('annotations', { id, page });
  }

  async save(id: DocumentId, { incremental }: { incremental: boolean }): Promise<Uint8Array<ArrayBuffer>> {
    return new Uint8Array(await this.call('save', { id, incremental }));
  }

  close(id: DocumentId): Promise<void> {
    return this.call('close', { id });
  }
}
