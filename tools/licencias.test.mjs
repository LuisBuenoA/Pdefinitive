import { describe, expect, test } from 'vitest';
import { admitida, analiza } from './licencias.mjs';

describe('licencias (ADR-005, ADR-006)', () => {
  test('identificadores sueltos', () => {
    for (const l of [
      'MIT',
      'Apache-2.0',
      'BSD-2-Clause',
      'BSD-3-Clause',
      'ISC',
      '0BSD',
      'Zlib',
      'CC0-1.0',
      'Unlicense',
    ]) {
      expect(admitida(l), l).toBe(true);
    }
    for (const l of ['GPL-3.0', 'LGPL-2.1', 'AGPL-3.0', 'SSPL-1.0', 'CC-BY-NC-4.0', 'BSL-1.0']) {
      expect(admitida(l), l).toBe(false);
    }
  });

  test('ADR-006: Unicode-3.0 sola pasa, y también la expresión de unicode-ident', () => {
    expect(admitida('Unicode-3.0')).toBe(true);
    expect(admitida('(MIT OR Apache-2.0) AND Unicode-3.0')).toBe(true);
  });

  test('AND con una licencia no admitida falla', () => {
    expect(admitida('Unicode-3.0 AND GPL-3.0')).toBe(false);
    expect(admitida('(MIT OR Apache-2.0) AND LGPL-2.1')).toBe(false);
    expect(admitida('MIT AND (GPL-2.0 OR AGPL-3.0)')).toBe(false);
  });

  test('OR con una licencia admitida pasa', () => {
    expect(admitida('GPL-3.0 OR Unicode-3.0')).toBe(true);
    expect(admitida('(GPL-2.0 AND LGPL-2.1) OR MIT')).toBe(true);
    expect(admitida('AGPL-3.0 OR SSPL-1.0')).toBe(false);
  });

  test('sin licencia o desconocida: rechazada', () => {
    expect(admitida(null)).toBe(false);
    expect(admitida('')).toBe(false);
    expect(admitida('UNKNOWN')).toBe(false);
    expect(admitida('UNLICENSED')).toBe(false);
    expect(admitida('SEE LICENSE IN LICENSE.txt')).toBe(false);
  });

  test('OR basta con una; AND las exige todas; WITH cuenta la base', () => {
    expect(admitida('MIT OR Apache-2.0')).toBe(true);
    expect(admitida('GPL-3.0 OR MIT')).toBe(true);
    expect(admitida('MIT/Apache-2.0')).toBe(true); // formato antiguo de cargo
    expect(admitida('MIT AND BSD-3-Clause')).toBe(true);
    expect(admitida('(Apache-2.0 OR MIT) AND BSD-3-Clause')).toBe(true);
    expect(admitida('Apache-2.0 WITH LLVM-exception')).toBe(true);
    expect(admitida('Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT')).toBe(true);
    expect(admitida('GPL-2.0 WITH Classpath-exception-2.0')).toBe(false);
  });

  test('MPL-2.0 solo sin parches; OFL-1.1 solo en fuentes', () => {
    expect(admitida('MPL-2.0', { hayParches: false })).toBe(true);
    expect(admitida('MPL-2.0', { hayParches: true })).toBe(false);
    expect(admitida('OFL-1.1', { nombre: '@fontsource/inter' })).toBe(true);
    expect(admitida('OFL-1.1', { nombre: 'una-biblioteca' })).toBe(false);
  });

  test('precedencia: AND antes que OR', () => {
    expect(analiza('A OR B AND C')).toEqual({
      o: [{ licencia: 'A' }, { y: [{ licencia: 'B' }, { licencia: 'C' }] }],
    });
    // «GPL OR (MIT AND BSL)»: ninguna rama entera está admitida.
    expect(admitida('GPL-3.0 OR MIT AND BSL-1.0')).toBe(false);
    // «MIT OR (GPL AND BSL)»: basta la primera rama.
    expect(admitida('MIT OR GPL-3.0 AND BSL-1.0')).toBe(true);
  });
});
