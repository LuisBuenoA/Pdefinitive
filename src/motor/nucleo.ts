/**
 * Operaciones síncronas sobre PDFium (ADR-002). Sin DOM ni mensajes: el Worker las envuelve y los
 * tests las ejercen en Node con el mismo `.wasm`.
 */
import type { WrappedPdfiumModule } from '@embedpdf/pdfium';
import {
  ErrorMotor,
  type Anotacion,
  type Color,
  type Cuadro,
  type DocumentoAbierto,
  type IdDocumento,
  type Tamano,
} from './protocolo';

// Constantes de la API pública de PDFium (fpdfview.h, fpdf_annot.h, fpdf_save.h).
const FPDF_ANNOT = 0x01;
const FPDF_REVERSE_BYTE_ORDER = 0x10; // pinta en RGBA en vez de BGRA
const FPDF_INCREMENTAL = 1;
const FPDF_NO_INCREMENTAL = 2;
const FPDF_ANNOT_HIGHLIGHT = 9;
const FPDFANNOT_COLORTYPE_COLOR = 0;
const FPDF_ANNOT_FLAG_PRINT = 1 << 2;
const BLANCO_OPACO = 0xffffffff;

const SUBTIPOS = [
  'Unknown', 'Text', 'Link', 'FreeText', 'Line', 'Square', 'Circle', 'Polygon', 'PolyLine',
  'Highlight', 'Underline', 'Squiggly', 'StrikeOut', 'Stamp', 'Caret', 'Ink', 'Popup',
  'FileAttachment', 'Sound', 'Movie', 'Widget', 'Screen', 'PrinterMark', 'TrapNet', 'Watermark',
  'ThreeD', 'RichMedia', 'XFAWidget', 'Redact',
] as const; // prettier-ignore

/** Límite de píxeles de un mapa de bits pintado (≈ 8.000 × 8.000): evita agotar la memoria del WASM. */
export const MAX_PIXELES = 64_000_000;

export interface MapaDeBits {
  ancho: number;
  alto: number;
  /** RGBA, `ancho * alto * 4` bytes. */
  pixeles: Uint8ClampedArray<ArrayBuffer>;
}

interface Abierto {
  doc: number;
  datos: number; // memoria del WASM con el fichero: PDFium la lee mientras el documento vive
}

function errorDeApertura(codigo: number): ErrorMotor {
  switch (codigo) {
    case 4:
      return new ErrorMotor('contrasena', 'El documento necesita contraseña.');
    case 5:
      return new ErrorMotor('seguridad', 'El esquema de seguridad del documento no está admitido.');
    case 2:
    case 3:
      return new ErrorMotor('formato', 'El fichero no es un PDF legible.');
    default:
      return new ErrorMotor('desconocido', `PDFium no pudo abrir el documento (error ${codigo}).`);
  }
}

export class Nucleo {
  private readonly abiertos = new Map<IdDocumento, Abierto>();
  private siguienteId = 1;

  constructor(private readonly m: WrappedPdfiumModule) {
    m.PDFiumExt_Init();
  }

  private heap(): Uint8Array {
    // La vista se renueva cuando el WASM crece: se pide siempre al módulo, nunca se guarda.
    return (this.m.pdfium as unknown as { HEAPU8: Uint8Array }).HEAPU8;
  }

  private reserva(bytes: number): number {
    const ptr = this.m.pdfium.wasmExports.malloc(bytes);
    if (!ptr) throw new ErrorMotor('operacion', 'Sin memoria en el motor.');
    return ptr;
  }

  private libera(ptr: number): void {
    this.m.pdfium.wasmExports.free(ptr);
  }

  private documento(id: IdDocumento): Abierto {
    const abierto = this.abiertos.get(id);
    if (!abierto) throw new ErrorMotor('documento', `No hay ningún documento abierto con id ${id}.`);
    return abierto;
  }

  private conPagina<T>(id: IdDocumento, pagina: number, fn: (pag: number) => T): T {
    const { doc } = this.documento(id);
    const total = this.m.FPDF_GetPageCount(doc);
    if (!Number.isInteger(pagina) || pagina < 0 || pagina >= total) {
      throw new ErrorMotor('pagina', `Página ${pagina} fuera de rango (0–${total - 1}).`);
    }
    const pag = this.m.FPDF_LoadPage(doc, pagina);
    if (!pag) throw new ErrorMotor('pagina', `PDFium no pudo cargar la página ${pagina}.`);
    try {
      return fn(pag);
    } finally {
      this.m.FPDF_ClosePage(pag);
    }
  }

  abrir(bytes: Uint8Array, contrasena = ''): DocumentoAbierto {
    if (bytes.length === 0) throw new ErrorMotor('formato', 'El fichero está vacío.');
    const datos = this.reserva(bytes.length);
    this.heap().set(bytes, datos);
    const doc = this.m.FPDF_LoadMemDocument(datos, bytes.length, contrasena);
    if (!doc) {
      const codigo = this.m.FPDF_GetLastError();
      this.libera(datos);
      throw errorDeApertura(codigo);
    }
    const paginas = this.m.FPDF_GetPageCount(doc);
    if (paginas <= 0) {
      this.m.FPDF_CloseDocument(doc);
      this.libera(datos);
      throw new ErrorMotor('formato', 'El documento no tiene páginas.');
    }
    const id = this.siguienteId++;
    this.abiertos.set(id, { doc, datos });
    return { id, paginas };
  }

  tamanos(id: IdDocumento): Tamano[] {
    const { doc } = this.documento(id);
    const total = this.m.FPDF_GetPageCount(doc);
    const ptr = this.reserva(8); // FS_SIZEF: dos float
    try {
      const resultado: Tamano[] = new Array(total);
      for (let i = 0; i < total; i++) {
        if (!this.m.FPDF_GetPageSizeByIndexF(doc, i, ptr)) {
          throw new ErrorMotor('pagina', `PDFium no pudo leer el tamaño de la página ${i}.`);
        }
        const f = new Float32Array(this.heap().buffer, ptr, 2);
        resultado[i] = { ancho: f[0], alto: f[1] };
      }
      return resultado;
    } finally {
      this.libera(ptr);
    }
  }

  pintar(id: IdDocumento, pagina: number, escala: number): MapaDeBits {
    if (!(escala > 0) || !Number.isFinite(escala)) {
      throw new ErrorMotor('operacion', `Escala no válida: ${escala}.`);
    }
    return this.conPagina(id, pagina, (pag) => {
      const ancho = Math.max(1, Math.round(this.m.FPDF_GetPageWidthF(pag) * escala));
      const alto = Math.max(1, Math.round(this.m.FPDF_GetPageHeightF(pag) * escala));
      if (ancho * alto > MAX_PIXELES) {
        throw new ErrorMotor('operacion', `Mapa de bits demasiado grande (${ancho} × ${alto}).`);
      }
      const bmp = this.m.FPDFBitmap_Create(ancho, alto, 1);
      if (!bmp) throw new ErrorMotor('operacion', 'Sin memoria para el mapa de bits.');
      try {
        this.m.FPDFBitmap_FillRect(bmp, 0, 0, ancho, alto, BLANCO_OPACO);
        this.m.FPDF_RenderPageBitmap(bmp, pag, 0, 0, ancho, alto, 0, FPDF_ANNOT | FPDF_REVERSE_BYTE_ORDER);
        const buffer = this.m.FPDFBitmap_GetBuffer(bmp);
        const paso = this.m.FPDFBitmap_GetStride(bmp);
        const pixeles = new Uint8ClampedArray(ancho * alto * 4);
        const heap = this.heap();
        const fila = ancho * 4;
        if (paso === fila) {
          pixeles.set(heap.subarray(buffer, buffer + fila * alto));
        } else {
          for (let y = 0; y < alto; y++) {
            pixeles.set(heap.subarray(buffer + y * paso, buffer + y * paso + fila), y * fila);
          }
        }
        return { ancho, alto, pixeles };
      } finally {
        this.m.FPDFBitmap_Destroy(bmp);
      }
    });
  }

  /** Crea una anotación /Highlight estándar con /QuadPoints, color, opacidad y apariencia generada
   *  (ADR-003), para que se vea igual en cualquier lector. */
  crearResaltado(id: IdDocumento, pagina: number, cuadros: Cuadro[], color: Color): void {
    if (cuadros.length === 0) throw new ErrorMotor('operacion', 'Un resaltado necesita al menos un cuadro.');
    this.conPagina(id, pagina, (pag) => {
      const annot = this.m.FPDFPage_CreateAnnot(pag, FPDF_ANNOT_HIGHLIGHT);
      if (!annot) throw new ErrorMotor('operacion', 'PDFium no pudo crear la anotación.');
      const ptr = this.reserva(32); // FS_QUADPOINTSF: ocho float; también vale para FS_RECTF
      try {
        const alfa = Math.round(Math.min(1, Math.max(0, color.opacidad)) * 255);
        this.exige(
          this.m.FPDFAnnot_SetColor(annot, FPDFANNOT_COLORTYPE_COLOR, color.r, color.g, color.b, alfa),
        );
        const total = { izquierda: Infinity, abajo: Infinity, derecha: -Infinity, arriba: -Infinity };
        for (const c of cuadros) {
          // Orden de /QuadPoints que esperan los lectores: arriba-izq., arriba-der., abajo-izq., abajo-der.
          new Float32Array(this.heap().buffer, ptr, 8).set([
            c.izquierda, c.arriba, c.derecha, c.arriba, c.izquierda, c.abajo, c.derecha, c.abajo,
          ]); // prettier-ignore
          this.exige(this.m.FPDFAnnot_AppendAttachmentPoints(annot, ptr));
          total.izquierda = Math.min(total.izquierda, c.izquierda);
          total.abajo = Math.min(total.abajo, c.abajo);
          total.derecha = Math.max(total.derecha, c.derecha);
          total.arriba = Math.max(total.arriba, c.arriba);
        }
        // FS_RECTF: left, top, right, bottom.
        new Float32Array(this.heap().buffer, ptr, 4).set([
          total.izquierda,
          total.arriba,
          total.derecha,
          total.abajo,
        ]);
        this.exige(this.m.FPDFAnnot_SetRect(annot, ptr));
        this.exige(this.m.FPDFAnnot_SetFlags(annot, FPDF_ANNOT_FLAG_PRINT));
        this.exige(this.m.EPDFAnnot_GenerateAppearance(annot));
      } catch (error) {
        // Una anotación a medio hacer no se queda en la página.
        const indice = this.m.FPDFPage_GetAnnotIndex(pag, annot);
        if (indice >= 0) this.m.FPDFPage_RemoveAnnot(pag, indice);
        throw error;
      } finally {
        this.libera(ptr);
        this.m.FPDFPage_CloseAnnot(annot);
      }
    });
  }

  anotaciones(id: IdDocumento, pagina: number): Anotacion[] {
    return this.conPagina(id, pagina, (pag) => {
      const total = this.m.FPDFPage_GetAnnotCount(pag);
      const lista: Anotacion[] = [];
      for (let i = 0; i < total; i++) {
        const annot = this.m.FPDFPage_GetAnnot(pag, i);
        if (!annot) continue;
        const subtipo = this.m.FPDFAnnot_GetSubtype(annot);
        this.m.FPDFPage_CloseAnnot(annot);
        lista.push({ subtipo: SUBTIPOS[subtipo] ?? `Desconocido(${subtipo})` });
      }
      return lista;
    });
  }

  /** Serializa el documento. Incremental: los bytes originales quedan intactos al principio y los
   *  cambios se añaden detrás (constitución §3: conserva las firmas digitales). */
  guardar(id: IdDocumento, incremental: boolean): Uint8Array<ArrayBuffer> {
    const { doc } = this.documento(id);
    const escritor = this.m.PDFiumExt_OpenFileWriter();
    if (!escritor) throw new ErrorMotor('operacion', 'Sin memoria para guardar.');
    try {
      const ok = this.m.FPDF_SaveAsCopy(doc, escritor, incremental ? FPDF_INCREMENTAL : FPDF_NO_INCREMENTAL);
      if (!ok) throw new ErrorMotor('operacion', 'PDFium no pudo guardar el documento.');
      const tamano = this.m.PDFiumExt_GetFileWriterSize(escritor);
      const ptr = this.reserva(Math.max(1, tamano));
      try {
        this.m.PDFiumExt_GetFileWriterData(escritor, ptr, tamano);
        return this.heap().slice(ptr, ptr + tamano);
      } finally {
        this.libera(ptr);
      }
    } finally {
      this.m.PDFiumExt_CloseFileWriter(escritor);
    }
  }

  cerrar(id: IdDocumento): void {
    const abierto = this.abiertos.get(id);
    if (!abierto) return;
    this.abiertos.delete(id);
    this.m.FPDF_CloseDocument(abierto.doc);
    this.libera(abierto.datos);
  }

  private exige(ok: boolean): void {
    if (!ok) throw new ErrorMotor('operacion', 'PDFium rechazó la operación sobre la anotación.');
  }
}
