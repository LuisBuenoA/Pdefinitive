/**
 * Búferes de píxeles que la interfaz devuelve tras pintarlos (ADR-007). Se reutilizan para la
 * siguiente página del mismo tamaño: sin ellos, cada página deja 4–31 MB al recolector y la memoria
 * del renderizador sube en dientes de sierra al recorrer un PDF grande.
 *
 * Guardan como mucho lo que ocupan dos páginas a la escala actual (el tamaño del último pintado a
 * resolución completa, por dos), no un número fijo de búferes: con escala 2, cuatro búferes de una
 * Carta a 150 % son 124 MB.
 */
export class SpareBuffers {
  private buffers: ArrayBuffer[] = [];
  private limit = 0;

  /** Bytes guardados ahora. */
  get bytes(): number {
    return this.buffers.reduce((sum, b) => sum + b.byteLength, 0);
  }

  /**
   * Un búfer de `bytes`: uno devuelto del mismo tamaño o uno nuevo. Un pintado a resolución completa
   * (`full`) fija el límite en dos páginas como esa.
   */
  take(bytes: number, full: boolean): ArrayBuffer {
    if (full) {
      this.limit = 2 * bytes;
      this.trim();
    }
    const i = this.buffers.findIndex((b) => b.byteLength === bytes);
    return i >= 0 ? this.buffers.splice(i, 1)[0] : new ArrayBuffer(bytes);
  }

  /** Guarda un búfer devuelto; si no cabe, se van los más antiguos (al recolector). */
  give(buffer: ArrayBuffer): void {
    if (buffer.byteLength === 0) return; // separado: no sirve
    this.buffers.push(buffer);
    this.trim();
  }

  private trim(): void {
    let total = this.bytes;
    while (total > this.limit && this.buffers.length > 0) total -= this.buffers.shift()!.byteLength;
  }
}
