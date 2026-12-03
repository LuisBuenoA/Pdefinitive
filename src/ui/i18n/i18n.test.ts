import { describe, expect, test } from 'vitest';
import { CATALOGOS, IDIOMAS } from './catalogos';
import { i18n, idiomaDelSistema, resuelve, t } from './i18n.svelte';

const marcadores = (texto: string) => [...texto.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe('i18n', () => {
  test('es y en tienen las mismas claves y los mismos marcadores', () => {
    const claves = Object.keys(CATALOGOS.es).sort();
    for (const idioma of IDIOMAS) {
      expect(Object.keys(CATALOGOS[idioma]).sort()).toEqual(claves);
      for (const clave of claves) {
        expect(CATALOGOS[idioma][clave].trim(), `${idioma}:${clave}`).not.toBe('');
        expect(marcadores(CATALOGOS[idioma][clave]), `${idioma}:${clave}`).toEqual(
          marcadores(CATALOGOS.es[clave]),
        );
      }
    }
  });

  test('una clave o un valor que faltan son un fallo, no texto crudo', () => {
    expect(() => resuelve(CATALOGOS.es, 'no.existe')).toThrow(/no existe la clave/);
    expect(() => resuelve(CATALOGOS.es, 'error.formato')).toThrow(/falta el valor \{nombre\}/);
    expect(resuelve(CATALOGOS.es, 'error.formato', { nombre: 'a.pdf' })).toContain('«a.pdf»');
  });

  test('idioma del sistema y cambio en caliente', () => {
    expect(idiomaDelSistema(['en-GB', 'es-ES'])).toBe('en');
    expect(idiomaDelSistema(['fr-FR', 'es-MX'])).toBe('es');
    expect(idiomaDelSistema(['de'])).toBe('es');
    i18n.cambia('en');
    expect(t('barra.abrir')).toBe('Open');
    i18n.cambia('es');
    expect(t('barra.abrir')).toBe('Abrir');
  });
});
