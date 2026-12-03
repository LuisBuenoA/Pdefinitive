/**
 * API tipada del motor para el hilo de la interfaz (ADR-002). Habla con el Worker por mensajes;
 * si el Worker muere, rechaza lo pendiente con `motor_caido` y arranca otro.
 */
import {
  ErrorMotor,
  type Anotacion,
  type Color,
  type Cuadro,
  type DocumentoAbierto,
  type ErrorSerializado,
  type IdDocumento,
  type NombreOperacion,
  type Operaciones,
  type Peticion,
  type Respuesta,
  type Tamano,
} from './protocolo';

export * from './protocolo';

/** Lo mínimo que el cliente usa de un Worker (los tests lo sustituyen por uno falso). */
export interface CanalWorker {
  postMessage(mensaje: Peticion, transferir?: Transferable[]): void;
  terminate(): void;
  onmessage: ((evento: MessageEvent<Respuesta>) => void) | null;
  onerror: ((evento: ErrorEvent) => void) | null;
}

/** Reinicios seguidos sin llegar a `listo` antes de rendirse (p. ej. el `.wasm` no carga). */
const MAX_REINICIOS = 3;

const workerReal = (): CanalWorker =>
  new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }) as unknown as CanalWorker;

interface Pendiente {
  resolver: (valor: unknown) => void;
  rechazar: (error: ErrorMotor) => void;
}

export class Motor {
  private worker!: CanalWorker;
  private listo!: Promise<void>;
  private readonly pendientes = new Map<number, Pendiente>();
  private siguiente = 1;
  private reiniciosSeguidos = 0;
  /** Aviso a la interfaz: los documentos abiertos se han perdido. */
  onCaida: ((error: ErrorMotor) => void) | null = null;

  constructor(private readonly fabrica: () => CanalWorker = workerReal) {
    this.arranca();
  }

  /** Resuelve cuando PDFium está cargado. */
  get preparado(): Promise<void> {
    return this.listo;
  }

  private arranca(): void {
    const worker = this.fabrica();
    this.worker = worker;
    let marcarListo!: () => void;
    let fallarArranque!: (e: ErrorMotor) => void;
    this.listo = new Promise<void>((resolver, rechazar) => {
      marcarListo = resolver;
      fallarArranque = rechazar;
    });
    this.listo.catch(() => {}); // el rechazo se entrega a cada llamada, no queda suelto

    worker.onmessage = ({ data }) => {
      if (worker !== this.worker) return;
      switch (data.tipo) {
        case 'listo':
          this.reiniciosSeguidos = 0;
          marcarListo();
          break;
        case 'ok':
          this.entrega(data.num, (p) => p.resolver(data.resultado), data.resultado);
          break;
        case 'error':
          this.entrega(data.num, (p) => p.rechazar(new ErrorMotor(data.error.codigo, data.error.mensaje)));
          break;
        case 'caido':
          fallarArranque(new ErrorMotor('motor_caido', data.error.mensaje));
          this.caida(data.error);
          break;
      }
    };
    worker.onerror = (evento) => {
      evento.preventDefault?.();
      if (worker !== this.worker) return;
      const error = {
        codigo: 'motor_caido' as const,
        mensaje: evento.message || 'El motor dejó de responder.',
      };
      fallarArranque(new ErrorMotor(error.codigo, error.mensaje));
      this.caida(error);
    };
  }

  private entrega(num: number, accion: (p: Pendiente) => void, resultado?: unknown): void {
    const pendiente = this.pendientes.get(num);
    if (!pendiente) {
      // Respuesta a una petición cancelada que ya estaba en marcha: se libera lo que traiga.
      if (typeof ImageBitmap !== 'undefined' && resultado instanceof ImageBitmap) resultado.close();
      return;
    }
    this.pendientes.delete(num);
    accion(pendiente);
  }

  private caida(error: ErrorSerializado): void {
    const motivo = new ErrorMotor('motor_caido', error.mensaje);
    this.worker.terminate();
    for (const p of this.pendientes.values()) p.rechazar(motivo);
    this.pendientes.clear();
    this.onCaida?.(motivo);
    if (++this.reiniciosSeguidos <= MAX_REINICIOS) this.arranca();
  }

  private async llama<K extends NombreOperacion>(
    op: K,
    args: Operaciones[K][0],
    { senal, transferir = [] }: { senal?: AbortSignal; transferir?: Transferable[] } = {},
  ): Promise<Operaciones[K][1]> {
    if (senal?.aborted) throw new ErrorMotor('cancelado', 'Petición cancelada.');
    await this.listo;
    if (senal?.aborted) throw new ErrorMotor('cancelado', 'Petición cancelada.');
    const num = this.siguiente++;
    return new Promise<Operaciones[K][1]>((resolver, rechazar) => {
      const alCancelar = () => {
        if (!this.pendientes.delete(num)) return;
        this.worker.postMessage({ tipo: 'cancelar', num });
        rechazar(new ErrorMotor('cancelado', 'Petición cancelada.'));
      };
      this.pendientes.set(num, {
        resolver: (valor) => {
          senal?.removeEventListener('abort', alCancelar);
          resolver(valor as Operaciones[K][1]);
        },
        rechazar: (error) => {
          senal?.removeEventListener('abort', alCancelar);
          rechazar(error);
        },
      });
      senal?.addEventListener('abort', alCancelar, { once: true });
      this.worker.postMessage({ tipo: 'peticion', num, op, args }, transferir);
    });
  }

  /** Abre un PDF desde sus bytes. Los bytes pasan al Worker sin copia: no se reutilizan aquí. */
  abrir(datos: Uint8Array, contrasena?: string): Promise<DocumentoAbierto> {
    const buffer =
      datos.byteOffset === 0 &&
      datos.byteLength === datos.buffer.byteLength &&
      datos.buffer instanceof ArrayBuffer
        ? datos.buffer
        : datos.slice().buffer;
    return this.llama('abrir', { datos: buffer, contrasena }, { transferir: [buffer] });
  }

  /** Tamaño de cada página, en puntos, en orden. */
  tamanos(id: IdDocumento): Promise<Tamano[]> {
    return this.llama('tamanos', { id });
  }

  /** Pinta una página (índice desde 0) a `escala` píxeles por punto. Abortar `senal` la descarta. */
  pintar(id: IdDocumento, pagina: number, escala: number, senal?: AbortSignal): Promise<ImageBitmap> {
    return this.llama('pintar', { id, pagina, escala }, { senal });
  }

  crearResaltado(id: IdDocumento, pagina: number, cuadros: Cuadro[], color: Color): Promise<void> {
    return this.llama('crearResaltado', { id, pagina, cuadros, color });
  }

  anotaciones(id: IdDocumento, pagina: number): Promise<Anotacion[]> {
    return this.llama('anotaciones', { id, pagina });
  }

  async guardar(
    id: IdDocumento,
    { incremental }: { incremental: boolean },
  ): Promise<Uint8Array<ArrayBuffer>> {
    return new Uint8Array(await this.llama('guardar', { id, incremental }));
  }

  cerrar(id: IdDocumento): Promise<void> {
    return this.llama('cerrar', { id });
  }
}
