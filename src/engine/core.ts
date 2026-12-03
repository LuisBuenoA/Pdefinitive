/**
 * Operaciones síncronas sobre PDFium (ADR-002). Sin DOM ni mensajes: el Worker las envuelve y los
 * tests las ejercen en Node con el mismo `.wasm`.
 */
import type { WrappedPdfiumModule } from '@embedpdf/pdfium';
import {
  bitmapSize,
  EngineError,
  type Annotation,
  type Color,
  type DocumentId,
  type OpenDocument,
  type Rect,
  type Size,
} from './protocol';

// Constantes de la API pública de PDFium (fpdfview.h, fpdf_annot.h, fpdf_save.h).
// Al pintar: anotaciones sí, y ninguno de FPDF_RENDER_NO_SMOOTHTEXT, _NO_SMOOTHIMAGE ni
// _NO_SMOOTHPATH (0x1000, 0x2000, 0x4000), que quitan el suavizado.
const FPDF_ANNOT = 0x01;
const FPDF_REVERSE_BYTE_ORDER = 0x10; // pinta en RGBA en vez de BGRA
const FPDF_INCREMENTAL = 1;
const FPDF_NO_INCREMENTAL = 2;
const FPDF_ANNOT_HIGHLIGHT = 9;
const FPDFANNOT_COLORTYPE_COLOR = 0;
const FPDF_ANNOT_FLAG_PRINT = 1 << 2;
const FILEIDTYPE_PERMANENT = 0;
const OPAQUE_WHITE = 0xffffffff;

const SUBTYPES = [
  'Unknown', 'Text', 'Link', 'FreeText', 'Line', 'Square', 'Circle', 'Polygon', 'PolyLine',
  'Highlight', 'Underline', 'Squiggly', 'StrikeOut', 'Stamp', 'Caret', 'Ink', 'Popup',
  'FileAttachment', 'Sound', 'Movie', 'Widget', 'Screen', 'PrinterMark', 'TrapNet', 'Watermark',
  'ThreeD', 'RichMedia', 'XFAWidget', 'Redact',
] as const; // prettier-ignore

/** Nombre del subtipo de anotación de PDFium. Un dato, no un texto: si llega a la interfaz, pasa por
 *  i18n. Un número fuera de la tabla (una versión de PDFium más nueva) queda como `Unknown(n)`. */
export function subtypeName(subtype: number): string {
  return SUBTYPES[subtype] ?? `Unknown(${subtype})`;
}

/** Límite de píxeles de un mapa de bits pintado (≈ 8.000 × 8.000): evita agotar la memoria del WASM. */
export const MAX_PIXELS = 64_000_000;

export interface RgbaBitmap {
  width: number;
  height: number;
  /** RGBA, `width * height * 4` bytes. */
  pixels: Uint8ClampedArray<ArrayBuffer>;
}

interface OpenEntry {
  doc: number;
  data: number; // memoria del WASM con el fichero: PDFium la lee mientras el documento vive
}

function openError(code: number): EngineError {
  switch (code) {
    case 4:
      return new EngineError('password', 'El documento necesita contraseña.');
    case 5:
      return new EngineError('security', 'El esquema de seguridad del documento no está admitido.');
    case 2:
    case 3:
      return new EngineError('format', 'El fichero no es un PDF legible.');
    default:
      return new EngineError('unknown', `PDFium no pudo abrir el documento (error ${code}).`);
  }
}

export class Core {
  private readonly docs = new Map<DocumentId, OpenEntry>();
  private nextId = 1;

  constructor(private readonly m: WrappedPdfiumModule) {
    m.PDFiumExt_Init();
  }

  private heap(): Uint8Array {
    // La vista se renueva cuando el WASM crece: se pide siempre al módulo, nunca se guarda.
    return (this.m.pdfium as unknown as { HEAPU8: Uint8Array }).HEAPU8;
  }

  private alloc(bytes: number): number {
    const ptr = this.m.pdfium.wasmExports.malloc(bytes);
    if (!ptr) throw new EngineError('operation', 'Sin memoria en el motor.');
    return ptr;
  }

  private free(ptr: number): void {
    this.m.pdfium.wasmExports.free(ptr);
  }

  private entry(id: DocumentId): OpenEntry {
    const entry = this.docs.get(id);
    if (!entry) throw new EngineError('document', `No hay ningún documento abierto con id ${id}.`);
    return entry;
  }

  private withPage<T>(id: DocumentId, page: number, fn: (pagePtr: number) => T): T {
    const { doc } = this.entry(id);
    const total = this.m.FPDF_GetPageCount(doc);
    if (!Number.isInteger(page) || page < 0 || page >= total) {
      throw new EngineError('page', `Página ${page} fuera de rango (0–${total - 1}).`);
    }
    const pagePtr = this.m.FPDF_LoadPage(doc, page);
    if (!pagePtr) throw new EngineError('page', `PDFium no pudo cargar la página ${page}.`);
    try {
      return fn(pagePtr);
    } finally {
      this.m.FPDF_ClosePage(pagePtr);
    }
  }

  open(bytes: Uint8Array, password = ''): OpenDocument {
    if (bytes.length === 0) throw new EngineError('format', 'El fichero está vacío.');
    const data = this.alloc(bytes.length);
    this.heap().set(bytes, data);
    const doc = this.m.FPDF_LoadMemDocument(data, bytes.length, password);
    if (!doc) {
      const code = this.m.FPDF_GetLastError();
      this.free(data);
      throw openError(code);
    }
    const pageCount = this.m.FPDF_GetPageCount(doc);
    if (pageCount <= 0) {
      this.m.FPDF_CloseDocument(doc);
      this.free(data);
      throw new EngineError('format', 'El documento no tiene páginas.');
    }
    const id = this.nextId++;
    this.docs.set(id, { doc, data });
    return { id, pageCount };
  }

  /** Primer elemento del /ID del trailer (el permanente, que no cambia al guardar), en hexadecimal;
   *  `null` si el documento no lo tiene. Identifica el documento en recientes (ADR-004). */
  fileId(id: DocumentId): string | null {
    const { doc } = this.entry(id);
    const length = this.m.FPDF_GetFileIdentifier(doc, FILEIDTYPE_PERMANENT, 0, 0);
    if (length <= 1) return null; // solo el NUL final: no hay /ID
    const ptr = this.alloc(length);
    try {
      this.m.FPDF_GetFileIdentifier(doc, FILEIDTYPE_PERMANENT, ptr, length);
      const bytes = this.heap().subarray(ptr, ptr + length - 1);
      return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    } finally {
      this.free(ptr);
    }
  }

  pageSizes(id: DocumentId): Size[] {
    const { doc } = this.entry(id);
    const total = this.m.FPDF_GetPageCount(doc);
    const ptr = this.alloc(8); // FS_SIZEF: dos float
    try {
      const result: Size[] = new Array(total);
      for (let i = 0; i < total; i++) {
        if (!this.m.FPDF_GetPageSizeByIndexF(doc, i, ptr)) {
          throw new EngineError('page', `PDFium no pudo leer el tamaño de la página ${i}.`);
        }
        const f = new Float32Array(this.heap().buffer, ptr, 2);
        result[i] = { width: f[0], height: f[1] };
      }
      return result;
    } finally {
      this.free(ptr);
    }
  }

  render(id: DocumentId, page: number, scale: number): RgbaBitmap {
    return this.renderInPlace(id, page, scale, (rgba) => ({ ...rgba, pixels: rgba.pixels.slice() }));
  }

  /**
   * Como `render`, pero `use` recibe los píxeles sin copiar, en la memoria del motor: solo valen
   * durante la llamada. Ahorra una copia de la página entera (4–7 MB) que luego recoge el recolector.
   */
  renderInPlace<T>(id: DocumentId, page: number, scale: number, use: (rgba: RgbaBitmap) => T): T {
    if (!(scale > 0) || !Number.isFinite(scale)) {
      throw new EngineError('operation', `Escala no válida: ${scale}.`);
    }
    return this.withPage(id, page, (pagePtr) => {
      const { width, height } = bitmapSize(
        { width: this.m.FPDF_GetPageWidthF(pagePtr), height: this.m.FPDF_GetPageHeightF(pagePtr) },
        scale,
      );
      if (width * height > MAX_PIXELS) {
        throw new EngineError('operation', `Mapa de bits demasiado grande (${width} × ${height}).`);
      }
      const bmp = this.m.FPDFBitmap_Create(width, height, 1);
      if (!bmp) throw new EngineError('operation', 'Sin memoria para el mapa de bits.');
      try {
        this.m.FPDFBitmap_FillRect(bmp, 0, 0, width, height, OPAQUE_WHITE);
        this.m.FPDF_RenderPageBitmap(
          bmp,
          pagePtr,
          0,
          0,
          width,
          height,
          0,
          FPDF_ANNOT | FPDF_REVERSE_BYTE_ORDER,
        );
        const buffer = this.m.FPDFBitmap_GetBuffer(bmp);
        const stride = this.m.FPDFBitmap_GetStride(bmp);
        const heap = this.heap();
        const row = width * 4;
        if (stride === row) {
          // La memoria del WASM no es compartida: la vista es de un ArrayBuffer normal.
          const view = new Uint8ClampedArray(heap.buffer as ArrayBuffer, buffer, row * height);
          return use({ width, height, pixels: view });
        }
        // Filas con relleno: se compactan en una copia.
        const pixels = new Uint8ClampedArray(row * height);
        for (let y = 0; y < height; y++) {
          pixels.set(heap.subarray(buffer + y * stride, buffer + y * stride + row), y * row);
        }
        return use({ width, height, pixels });
      } finally {
        this.m.FPDFBitmap_Destroy(bmp);
      }
    });
  }

  /** Crea una anotación /Highlight estándar con /QuadPoints, color, opacidad y apariencia generada
   *  (ADR-003), para que se vea igual en cualquier lector. */
  createHighlight(id: DocumentId, page: number, rects: Rect[], color: Color): void {
    if (rects.length === 0) throw new EngineError('operation', 'Un resaltado necesita al menos un cuadro.');
    this.withPage(id, page, (pagePtr) => {
      const annot = this.m.FPDFPage_CreateAnnot(pagePtr, FPDF_ANNOT_HIGHLIGHT);
      if (!annot) throw new EngineError('operation', 'PDFium no pudo crear la anotación.');
      const ptr = this.alloc(32); // FS_QUADPOINTSF: ocho float; también vale para FS_RECTF
      try {
        const alpha = Math.round(Math.min(1, Math.max(0, color.opacity)) * 255);
        this.check(
          this.m.FPDFAnnot_SetColor(annot, FPDFANNOT_COLORTYPE_COLOR, color.r, color.g, color.b, alpha),
        );
        const bounds = { left: Infinity, bottom: Infinity, right: -Infinity, top: -Infinity };
        for (const r of rects) {
          // Orden de /QuadPoints que esperan los lectores: arriba-izq., arriba-der., abajo-izq., abajo-der.
          new Float32Array(this.heap().buffer, ptr, 8).set([
            r.left, r.top, r.right, r.top, r.left, r.bottom, r.right, r.bottom,
          ]); // prettier-ignore
          this.check(this.m.FPDFAnnot_AppendAttachmentPoints(annot, ptr));
          bounds.left = Math.min(bounds.left, r.left);
          bounds.bottom = Math.min(bounds.bottom, r.bottom);
          bounds.right = Math.max(bounds.right, r.right);
          bounds.top = Math.max(bounds.top, r.top);
        }
        // FS_RECTF: left, top, right, bottom.
        new Float32Array(this.heap().buffer, ptr, 4).set([
          bounds.left,
          bounds.top,
          bounds.right,
          bounds.bottom,
        ]);
        this.check(this.m.FPDFAnnot_SetRect(annot, ptr));
        this.check(this.m.FPDFAnnot_SetFlags(annot, FPDF_ANNOT_FLAG_PRINT));
        this.check(this.m.EPDFAnnot_GenerateAppearance(annot));
      } catch (error) {
        // Una anotación a medio hacer no se queda en la página.
        const index = this.m.FPDFPage_GetAnnotIndex(pagePtr, annot);
        if (index >= 0) this.m.FPDFPage_RemoveAnnot(pagePtr, index);
        throw error;
      } finally {
        this.free(ptr);
        this.m.FPDFPage_CloseAnnot(annot);
      }
    });
  }

  annotations(id: DocumentId, page: number): Annotation[] {
    return this.withPage(id, page, (pagePtr) => {
      const total = this.m.FPDFPage_GetAnnotCount(pagePtr);
      const list: Annotation[] = [];
      for (let i = 0; i < total; i++) {
        const annot = this.m.FPDFPage_GetAnnot(pagePtr, i);
        if (!annot) continue;
        const subtype = this.m.FPDFAnnot_GetSubtype(annot);
        this.m.FPDFPage_CloseAnnot(annot);
        list.push({ subtype: subtypeName(subtype) });
      }
      return list;
    });
  }

  /** Serializa el documento. Incremental: los bytes originales quedan intactos al principio y los
   *  cambios se añaden detrás (constitución §3: conserva las firmas digitales). */
  save(id: DocumentId, incremental: boolean): Uint8Array<ArrayBuffer> {
    const { doc } = this.entry(id);
    const writer = this.m.PDFiumExt_OpenFileWriter();
    if (!writer) throw new EngineError('operation', 'Sin memoria para guardar.');
    try {
      const ok = this.m.FPDF_SaveAsCopy(doc, writer, incremental ? FPDF_INCREMENTAL : FPDF_NO_INCREMENTAL);
      if (!ok) throw new EngineError('operation', 'PDFium no pudo guardar el documento.');
      const size = this.m.PDFiumExt_GetFileWriterSize(writer);
      const ptr = this.alloc(Math.max(1, size));
      try {
        this.m.PDFiumExt_GetFileWriterData(writer, ptr, size);
        return this.heap().slice(ptr, ptr + size);
      } finally {
        this.free(ptr);
      }
    } finally {
      this.m.PDFiumExt_CloseFileWriter(writer);
    }
  }

  close(id: DocumentId): void {
    const entry = this.docs.get(id);
    if (!entry) return;
    this.docs.delete(id);
    this.m.FPDF_CloseDocument(entry.doc);
    this.free(entry.data);
  }

  private check(ok: boolean): void {
    if (!ok) throw new EngineError('operation', 'PDFium rechazó la operación sobre la anotación.');
  }
}
