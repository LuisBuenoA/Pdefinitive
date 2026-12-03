import { describe, expect, test } from 'vitest';
import { ReadError, WriteError } from './platform';

describe('ReadError', () => {
  test('keeps the code sent by the desktop (D-01: not_allowed)', () => {
    expect(ReadError.from({ code: 'not_allowed', detail: 'C:\\x.pdf' }).code).toBe('not_allowed');
    expect(ReadError.from({ code: 'not_found', detail: '' }).code).toBe('not_found');
  });

  test('anything else is "other", with its message', () => {
    expect(ReadError.from(new Error('disco')).code).toBe('other');
    expect(ReadError.from(new Error('disco')).message).toBe('disco');
    expect(ReadError.from({ code: 'invented' }).code).toBe('other');
    expect(ReadError.from(undefined).code).toBe('other');
  });
});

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
    expect(WriteError.from({ code: 'not_allowed', detail: '' }).code).toBe('not_allowed');
  });

  test('anything else is "other", with its message', () => {
    expect(WriteError.from(new Error('disco lleno')).code).toBe('other');
    expect(WriteError.from(new Error('disco lleno')).message).toBe('disco lleno');
    expect(WriteError.from({ code: 'invented' }).code).toBe('other');
    expect(WriteError.from('text').code).toBe('other');
    expect(WriteError.from(null).code).toBe('other');
  });
});
