/**
 * Operaciones síncronas sobre PDFium (ADR-002). Sin DOM ni mensajes: el Worker las envuelve y los
 * tests las ejercen en Node con el mismo `.wasm`.
 */
import type { WrappedPdfiumModule } from '@embedpdf/pdfium';
import {
  bitmapSize,
  EngineError,
  rotatedSize,
  ROTATIONS,
  type Annotation,
  type Clip,
  type Color,
  type Destination,
  type DocumentId,
  type LinkTarget,
  type OpenDocument,
  type OutlineItem,
  type PageLink,
  type Place,
  type Rect,
  type Rotation,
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
// Tipos de acción (fpdf_doc.h). JavaScript y las demás que PDFium no conoce son PDFACTION_UNSUPPORTED.
const PDFACTION_GOTO = 1;
const PDFACTION_REMOTEGOTO = 2;
const PDFACTION_URI = 3;
const PDFACTION_LAUNCH = 4;
const PDFACTION_EMBEDDEDGOTO = 5;

// Topes contra documentos hostiles: un índice o una lista de enlaces sin fin no cuelga el Worker.
const MAX_OUTLINE_ITEMS = 20_000;
const MAX_OUTLINE_DEPTH = 64;
const MAX_LINKS_PER_PAGE = 5_000;
/** Lado máximo de la página entera de la que sale una tesela: no se reserva, pero PDFium cuenta en
 *  enteros. */
const MAX_VIRTUAL_SIDE = 1 << 20;
/** Resolución con que `locate` lleva un punto a la página mostrada. */
const LOCATE_UNITS = 100_000;
/**
 * Solape, en píxeles de dispositivo, con que se pinta una tesela por la izquierda y por arriba antes
 * de recortarla. PDFium no da los mismos píxeles al mover el origen del mapa de bits: un glifo que
 * cruza el borde izquierdo o superior sale desplazado (hasta 136 niveles de diferencia en el borde
 * de la tesela) y el suavizado varía en ±1–2 niveles. Con 64 px, medido en los fixtures y en el PDF de
 * 1.005 páginas a escala 1,7–10,7 y con giro, no queda ninguna diferencia mayor de 2 niveles con la
 * página entera, y cuesta un 13 % más pintar cada tesela.
 */
const TILE_MARGIN = 64;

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

/** La región cae entera dentro del mapa de bits, en píxeles enteros. */
function insideBitmap(r: Clip, size: Size): boolean {
  return (
    [r.x, r.y, r.width, r.height].every(Number.isInteger) &&
    r.x >= 0 &&
    r.y >= 0 &&
    r.width >= 1 &&
    r.height >= 1 &&
    r.x + r.width <= size.width &&
    r.y + r.height <= size.height
  );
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

  /**
   * Pinta una página: los píxeles salen de la memoria del motor a un ArrayBuffer propio, que da
   * `allocate` (el Worker reutiliza los que le devuelve la interfaz, ADR-007).
   *
   * Con `rotation`, girada a la derecha; con `clip`, solo esa región (una tesela). La tesela es la
   * misma transformación que la página entera, movida un número entero de píxeles (el origen del
   * mapa de bits va a `-clip.x, -clip.y`), así que coincide píxel a píxel con su recorte (CA4).
   */
  render(
    id: DocumentId,
    page: number,
    scale: number,
    allocate: (bytes: number) => Uint8ClampedArray<ArrayBuffer> = (bytes) => new Uint8ClampedArray(bytes),
    { rotation = 0, clip }: { rotation?: Rotation; clip?: Clip } = {},
  ): RgbaBitmap {
    if (!(scale > 0) || !Number.isFinite(scale)) {
      throw new EngineError('operation', `Escala no válida: ${scale}.`);
    }
    if (!ROTATIONS.includes(rotation)) throw new EngineError('operation', `Giro no válido: ${rotation}.`);
    return this.withPage(id, page, (pagePtr) => {
      const full = rotatedSize(
        bitmapSize(
          { width: this.m.FPDF_GetPageWidthF(pagePtr), height: this.m.FPDF_GetPageHeightF(pagePtr) },
          scale,
        ),
        rotation,
      );
      if (Math.max(full.width, full.height) > MAX_VIRTUAL_SIDE) {
        throw new EngineError('operation', `Escala demasiado grande (${full.width} × ${full.height}).`);
      }
      const region = clip ?? { x: 0, y: 0, width: full.width, height: full.height };
      if (!insideBitmap(region, full)) {
        throw new EngineError('operation', `Región fuera de la página: ${JSON.stringify(region)}.`);
      }
      const { width, height } = region;
      // Solape de la tesela a la izquierda y arriba, que luego se descarta (ver TILE_MARGIN).
      const mx = clip ? Math.min(TILE_MARGIN, region.x) : 0;
      const my = clip ? Math.min(TILE_MARGIN, region.y) : 0;
      const drawWidth = width + mx;
      const drawHeight = height + my;
      if (drawWidth * drawHeight > MAX_PIXELS) {
        throw new EngineError('operation', `Mapa de bits demasiado grande (${width} × ${height}).`);
      }
      const bmp = this.m.FPDFBitmap_Create(drawWidth, drawHeight, 1);
      if (!bmp) throw new EngineError('operation', 'Sin memoria para el mapa de bits.');
      try {
        this.m.FPDFBitmap_FillRect(bmp, 0, 0, drawWidth, drawHeight, OPAQUE_WHITE);
        this.m.FPDF_RenderPageBitmap(
          bmp,
          pagePtr,
          -(region.x - mx),
          -(region.y - my),
          full.width,
          full.height,
          rotation / 90,
          FPDF_ANNOT | FPDF_REVERSE_BYTE_ORDER,
        );
        const buffer = this.m.FPDFBitmap_GetBuffer(bmp);
        const stride = this.m.FPDFBitmap_GetStride(bmp);
        const heap = this.heap();
        const row = width * 4;
        const pixels = allocate(row * height);
        if (stride === row && mx === 0 && my === 0) {
          pixels.set(heap.subarray(buffer, buffer + row * height));
        } else {
          // Filas con relleno o con solape: se compactan.
          for (let y = 0; y < height; y++) {
            const start = buffer + (y + my) * stride + mx * 4;
            pixels.set(heap.subarray(start, start + row), y * row);
          }
        }
        return { width, height, pixels };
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

  /** Árbol de marcadores (/Outlines), con el destino de cada uno si lo tiene. */
  outline(id: DocumentId): OutlineItem[] {
    const { doc } = this.entry(id);
    // Un marcador que ya salió corta el recorrido: un /Next o un /First que vuelve atrás no da vueltas.
    const seen = new Set<number>();
    let budget = MAX_OUTLINE_ITEMS;
    const walk = (parent: number, depth: number): OutlineItem[] => {
      const items: OutlineItem[] = [];
      if (depth >= MAX_OUTLINE_DEPTH) return items;
      let b = this.m.FPDFBookmark_GetFirstChild(doc, parent);
      while (b && !seen.has(b) && budget > 0) {
        seen.add(b);
        budget--;
        items.push({
          title: this.bookmarkTitle(b),
          dest: this.bookmarkDest(doc, b),
          children: walk(b, depth + 1),
        });
        b = this.m.FPDFBookmark_GetNextSibling(doc, b);
      }
      return items;
    };
    return walk(0, 0);
  }

  /** Enlaces de una página, en el orden de /Annots. */
  links(id: DocumentId, page: number): PageLink[] {
    const { doc } = this.entry(id);
    return this.withPage(id, page, (pagePtr) => {
      // int start_pos, FPDF_LINK, FS_RECTF (left, top, right, bottom) y dos int para PageToDevice.
      const ptr = this.alloc(32);
      try {
        new Int32Array(this.heap().buffer, ptr, 1)[0] = 0;
        const list: PageLink[] = [];
        /** Punto del espacio de usuario en la página mostrada, en fracciones. */
        const toPage = (x: number, y: number): [number, number] => {
          this.m.FPDF_PageToDevice(pagePtr, 0, 0, LOCATE_UNITS, LOCATE_UNITS, 0, x, y, ptr + 24, ptr + 28);
          const [dx, dy] = new Int32Array(this.heap().buffer, ptr + 24, 2);
          return [dx / LOCATE_UNITS, dy / LOCATE_UNITS];
        };
        let seen = 0;
        while (seen++ < MAX_LINKS_PER_PAGE && this.m.FPDFLink_Enumerate(pagePtr, ptr, ptr + 4)) {
          const link = new Int32Array(this.heap().buffer, ptr + 4, 1)[0];
          if (!link || !this.m.FPDFLink_GetAnnotRect(link, ptr + 8)) continue;
          const [left, top, right, bottom] = new Float32Array(this.heap().buffer, ptr + 8, 4);
          const target = this.linkTarget(doc, link);
          if (!target) continue;
          const rect = {
            left: Math.min(left, right),
            bottom: Math.min(top, bottom),
            right: Math.max(left, right),
            top: Math.max(top, bottom),
          };
          const [x0, y0] = toPage(rect.left, rect.top);
          const [x1, y1] = toPage(rect.right, rect.bottom);
          const clamp = (v: number) => Math.min(1, Math.max(0, v));
          const area = {
            left: clamp(Math.min(x0, x1)),
            top: clamp(Math.min(y0, y1)),
            right: clamp(Math.max(x0, x1)),
            bottom: clamp(Math.max(y0, y1)),
          };
          list.push({ rect, area, target });
        }
        return list;
      } finally {
        this.free(ptr);
      }
    });
  }

  /** Lleva un destino a la página mostrada (con su /Rotate y su caja): fracciones desde arriba a la
   *  izquierda. */
  locate(id: DocumentId, dest: Destination): Place {
    if (dest.x === null && dest.y === null) return { page: dest.page, left: null, top: null };
    return this.withPage(id, dest.page, (pagePtr) => {
      const ptr = this.alloc(8);
      try {
        const ok = this.m.FPDF_PageToDevice(
          pagePtr, 0, 0, LOCATE_UNITS, LOCATE_UNITS, 0, dest.x ?? 0, dest.y ?? 0, ptr, ptr + 4,
        ); // prettier-ignore
        if (!ok) return { page: dest.page, left: null, top: null };
        const [x, y] = new Int32Array(this.heap().buffer, ptr, 2);
        const fraction = (v: number) => Math.min(1, Math.max(0, v / LOCATE_UNITS));
        return {
          page: dest.page,
          left: dest.x === null ? null : fraction(x),
          top: dest.y === null ? null : fraction(y),
        };
      } finally {
        this.free(ptr);
      }
    });
  }

  private bookmarkTitle(bookmark: number): string {
    const bytes = this.m.FPDFBookmark_GetTitle(bookmark, 0, 0);
    if (bytes <= 2) return '';
    const ptr = this.alloc(bytes);
    try {
      this.m.FPDFBookmark_GetTitle(bookmark, ptr, bytes);
      return new TextDecoder('utf-16le').decode(this.heap().subarray(ptr, ptr + bytes - 2));
    } finally {
      this.free(ptr);
    }
  }

  private bookmarkDest(doc: number, bookmark: number): Destination | null {
    const dest = this.m.FPDFBookmark_GetDest(doc, bookmark);
    if (dest) return this.destination(doc, dest);
    const action = this.m.FPDFBookmark_GetAction(bookmark);
    if (action && this.m.FPDFAction_GetType(action) === PDFACTION_GOTO) {
      const target = this.m.FPDFAction_GetDest(doc, action);
      if (target) return this.destination(doc, target);
    }
    return null;
  }

  private linkTarget(doc: number, link: number): LinkTarget | null {
    const dest = this.m.FPDFLink_GetDest(doc, link);
    if (dest) {
      const d = this.destination(doc, dest);
      return d && { kind: 'internal', dest: d };
    }
    const action = this.m.FPDFLink_GetAction(link);
    if (!action) return null;
    switch (this.m.FPDFAction_GetType(action)) {
      case PDFACTION_GOTO: {
        const target = this.m.FPDFAction_GetDest(doc, action);
        const d = target ? this.destination(doc, target) : null;
        return d ? { kind: 'internal', dest: d } : { kind: 'other', action: 'unsupported' };
      }
      case PDFACTION_URI:
        return { kind: 'uri', uri: this.actionUri(doc, action) };
      case PDFACTION_LAUNCH:
        return { kind: 'other', action: 'launch' };
      case PDFACTION_REMOTEGOTO:
        return { kind: 'other', action: 'remote' };
      case PDFACTION_EMBEDDEDGOTO:
        return { kind: 'other', action: 'embedded' };
      default:
        return { kind: 'other', action: 'unsupported' };
    }
  }

  /** Página y punto de un destino; `null` si su página no existe. */
  private destination(doc: number, dest: number): Destination | null {
    const page = this.m.FPDFDest_GetDestPageIndex(doc, dest);
    if (page < 0 || page >= this.m.FPDF_GetPageCount(doc)) return null;
    // FPDF_BOOL hasX, hasY, hasZoom y FS_FLOAT x, y, zoom.
    const ptr = this.alloc(24);
    try {
      const ok = this.m.FPDFDest_GetLocationInPage(dest, ptr, ptr + 4, ptr + 8, ptr + 12, ptr + 16, ptr + 20);
      if (!ok) return { page, x: null, y: null };
      const [hasX, hasY] = new Int32Array(this.heap().buffer, ptr, 2);
      const [x, y] = new Float32Array(this.heap().buffer, ptr + 12, 2);
      return { page, x: hasX ? x : null, y: hasY ? y : null };
    } finally {
      this.free(ptr);
    }
  }

  /** URI de una acción: PDFium la da en bytes de 7 bits; se leen tal cual, sin interpretar. */
  private actionUri(doc: number, action: number): string {
    const bytes = this.m.FPDFAction_GetURIPath(doc, action, 0, 0);
    if (bytes <= 1) return '';
    const ptr = this.alloc(bytes);
    try {
      this.m.FPDFAction_GetURIPath(doc, action, ptr, bytes);
      return new TextDecoder('latin1').decode(this.heap().subarray(ptr, ptr + bytes - 1));
    } finally {
      this.free(ptr);
    }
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
