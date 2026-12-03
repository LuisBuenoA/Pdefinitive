import { describe, expect, test } from 'vitest';
import { ErrorEscritura } from './plataforma';

describe('ErrorEscritura', () => {
  test('conserva el código que manda el escritorio', () => {
    const e = ErrorEscritura.desde({
      codigo: 'solo_lectura',
      detalle: 'C:\\x.pdf: el fichero es de solo lectura',
    });
    expect(e).toBeInstanceOf(ErrorEscritura);
    expect(e.codigo).toBe('solo_lectura');
    expect(e.message).toContain('solo lectura');
    expect(ErrorEscritura.desde({ codigo: 'bloqueado', detalle: '' }).codigo).toBe('bloqueado');
  });

  test('cualquier otra cosa es «otro», con su mensaje', () => {
    expect(ErrorEscritura.desde(new Error('disco lleno')).codigo).toBe('otro');
    expect(ErrorEscritura.desde(new Error('disco lleno')).message).toBe('disco lleno');
    expect(ErrorEscritura.desde({ codigo: 'inventado' }).codigo).toBe('otro');
    expect(ErrorEscritura.desde('texto').codigo).toBe('otro');
    expect(ErrorEscritura.desde(null).codigo).toBe('otro');
  });
});
