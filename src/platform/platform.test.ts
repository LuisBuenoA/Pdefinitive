import { describe, expect, test } from 'vitest';
import { WriteError } from './platform';

describe('WriteError', () => {
  test('keeps the code sent by the desktop', () => {
    const e = WriteError.from({
      code: 'read_only',
      detail: 'C:\\x.pdf: el fichero es de solo lectura',
    });
    expect(e).toBeInstanceOf(WriteError);
    expect(e.code).toBe('read_only');
    expect(e.message).toContain('solo lectura');
    expect(WriteError.from({ code: 'locked', detail: '' }).code).toBe('locked');
  });

  test('anything else is "other", with its message', () => {
    expect(WriteError.from(new Error('disco lleno')).code).toBe('other');
    expect(WriteError.from(new Error('disco lleno')).message).toBe('disco lleno');
    expect(WriteError.from({ code: 'invented' }).code).toBe('other');
    expect(WriteError.from('texto').code).toBe('other');
    expect(WriteError.from(null).code).toBe('other');
  });
});
