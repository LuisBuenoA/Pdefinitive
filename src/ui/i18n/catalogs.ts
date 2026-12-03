/**
 * Catálogos de interfaz es/en (F-16). Cada cadena visible vive aquí; `i18n.test.ts` exige que los
 * dos idiomas tengan las mismas claves y los mismos marcadores `{name}`.
 */
export const LOCALES = ['es', 'en'] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = 'es';

export type Catalog = Readonly<Record<string, string>>;

export const CATALOGS: Readonly<Record<Locale, Catalog>> = {
  es: {
    'toolbar.open': 'Abrir',
    'toolbar.open_hint': 'Abrir un PDF (Ctrl+O)',
    'empty.message': 'Abre un PDF para empezar.',
    'status.opening': 'Abriendo…',
    'viewer.label': 'Documento {name}',
    'page.label': 'Página {number}',
    'notice.dismiss': 'Cerrar aviso',
    'error.format': 'No se pudo abrir «{name}»: no es un PDF legible o está dañado.',
    'error.password': '«{name}» está protegido con contraseña y todavía no se puede abrir.',
    'error.security': '«{name}» usa una protección que no se admite.',
    'error.read': 'No se pudo leer el fichero.',
    'error.engine_crashed': 'El motor de PDF falló y se ha reiniciado. Vuelve a abrir el documento.',
    'error.unknown': 'No se pudo abrir «{name}».',
    'error.page': 'No se pudo pintar la página {number}.',
  },
  en: {
    'toolbar.open': 'Open',
    'toolbar.open_hint': 'Open a PDF (Ctrl+O)',
    'empty.message': 'Open a PDF to get started.',
    'status.opening': 'Opening…',
    'viewer.label': 'Document {name}',
    'page.label': 'Page {number}',
    'notice.dismiss': 'Dismiss',
    'error.format': 'Could not open “{name}”: it is not a readable PDF or it is damaged.',
    'error.password': '“{name}” is password-protected and cannot be opened yet.',
    'error.security': '“{name}” uses an unsupported protection scheme.',
    'error.read': 'Could not read the file.',
    'error.engine_crashed': 'The PDF engine failed and was restarted. Please open the document again.',
    'error.unknown': 'Could not open “{name}”.',
    'error.page': 'Could not render page {number}.',
  },
};
