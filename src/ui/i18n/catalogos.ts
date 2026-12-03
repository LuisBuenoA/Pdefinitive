/**
 * Catálogos de interfaz es/en (F-16). Cada cadena visible vive aquí; `i18n.test.ts` exige que los
 * dos idiomas tengan las mismas claves y los mismos marcadores `{nombre}`.
 */
export const IDIOMAS = ['es', 'en'] as const;
export type Idioma = (typeof IDIOMAS)[number];
export const IDIOMA_POR_DEFECTO: Idioma = 'es';

export type Catalogo = Readonly<Record<string, string>>;

export const CATALOGOS: Readonly<Record<Idioma, Catalogo>> = {
  es: {
    'barra.abrir': 'Abrir',
    'barra.abrir_ayuda': 'Abrir un PDF (Ctrl+O)',
    'vacio.mensaje': 'Abre un PDF para empezar.',
    'estado.abriendo': 'Abriendo…',
    'visor.etiqueta': 'Documento {nombre}',
    'pagina.etiqueta': 'Página {numero}',
    'aviso.cerrar': 'Cerrar aviso',
    'error.formato': 'No se pudo abrir «{nombre}»: no es un PDF legible o está dañado.',
    'error.contrasena': '«{nombre}» está protegido con contraseña y todavía no se puede abrir.',
    'error.seguridad': '«{nombre}» usa una protección que no se admite.',
    'error.lectura': 'No se pudo leer el fichero.',
    'error.motor_caido': 'El motor de PDF falló y se ha reiniciado. Vuelve a abrir el documento.',
    'error.desconocido': 'No se pudo abrir «{nombre}».',
    'error.pagina': 'No se pudo pintar la página {numero}.',
  },
  en: {
    'barra.abrir': 'Open',
    'barra.abrir_ayuda': 'Open a PDF (Ctrl+O)',
    'vacio.mensaje': 'Open a PDF to get started.',
    'estado.abriendo': 'Opening…',
    'visor.etiqueta': 'Document {nombre}',
    'pagina.etiqueta': 'Page {numero}',
    'aviso.cerrar': 'Dismiss',
    'error.formato': 'Could not open “{nombre}”: it is not a readable PDF or it is damaged.',
    'error.contrasena': '“{nombre}” is password-protected and cannot be opened yet.',
    'error.seguridad': '“{nombre}” uses an unsupported protection scheme.',
    'error.lectura': 'Could not read the file.',
    'error.motor_caido': 'The PDF engine failed and was restarted. Please open the document again.',
    'error.desconocido': 'Could not open “{nombre}”.',
    'error.pagina': 'Could not render page {numero}.',
  },
};
