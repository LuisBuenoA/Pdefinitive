import { describe, expect, test } from 'vitest';
import { SpareBuffers } from './spare';

const PAGE = 31_000_000; // una Carta a 150 % con escala 2, en bytes (aprox.)
const LOW = 4_000_000; // una página a baja resolución (≤ 1 MP)

/** Un búfer ya transferido: queda separado, con 0 bytes. */
function detached(): ArrayBuffer {
  const buffer = new ArrayBuffer(16);
  structuredClone(buffer, { transfer: [buffer] });
  return buffer;
}

describe('spare pixel buffers (ADR-007), limited by bytes', () => {
  test('a returned buffer is reused for the next page of the same size', () => {
    const spare = new SpareBuffers();
    const first = spare.take(PAGE, true);
    spare.give(first);
    expect(spare.take(PAGE, true)).toBe(first);
    expect(spare.bytes).toBe(0);
  });

  test('keeps at most two pages at the current scale; the oldest goes to the collector', () => {
    const spare = new SpareBuffers();
    spare.take(PAGE, true);
    const [a, b, c] = [new ArrayBuffer(PAGE), new ArrayBuffer(PAGE), new ArrayBuffer(PAGE)];
    spare.give(a);
    spare.give(b);
    spare.give(c);
    expect(spare.bytes).toBe(2 * PAGE);
    const reused = [spare.take(PAGE, true), spare.take(PAGE, true)];
    expect(reused).toContain(b);
    expect(reused).toContain(c);
    expect(reused).not.toContain(a);
  });

  test('low-resolution buffers count towards the same limit', () => {
    const spare = new SpareBuffers();
    spare.take(PAGE, true);
    spare.give(new ArrayBuffer(PAGE));
    spare.give(new ArrayBuffer(PAGE));
    spare.give(new ArrayBuffer(LOW));
    expect(spare.bytes).toBe(PAGE + LOW);
  });

  test('a low-resolution render does not change the limit', () => {
    const spare = new SpareBuffers();
    spare.take(PAGE, true);
    spare.take(LOW, false);
    spare.give(new ArrayBuffer(PAGE));
    spare.give(new ArrayBuffer(PAGE));
    expect(spare.bytes).toBe(2 * PAGE);
  });

  test('a smaller scale lowers the limit and drops what no longer fits', () => {
    const spare = new SpareBuffers();
    spare.take(PAGE, true);
    spare.give(new ArrayBuffer(PAGE));
    spare.give(new ArrayBuffer(PAGE));
    const small = PAGE / 4;
    spare.take(small, true);
    expect(spare.bytes).toBe(0);
    spare.give(new ArrayBuffer(PAGE)); // llegó tarde, a la escala anterior: no cabe
    expect(spare.bytes).toBe(0);
  });

  test('detached buffers are not kept', () => {
    const spare = new SpareBuffers();
    spare.take(PAGE, true);
    spare.give(detached());
    expect(spare.bytes).toBe(0);
  });
});
