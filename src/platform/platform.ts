/**
 * Lo propio de cada plataforma (ADR-001, ADR-004; constitución §6). La interfaz no sabe en cuál
 * corre: habla solo con esto. Las rutas viajan como referencias opacas; nunca se componen fuera
 * del adaptador.
 */

export interface OpenedFile {
  name: string;
  data: Uint8Array<ArrayBuffer>;
  /** Para volver a guardar en el mismo sitio (F-11). Solo la interpreta su adaptador. */
  ref?: unknown;
}

/** ADR-004: JSON versionado. El contenido se define en F-07 y F-13. */
export interface Settings {
  version: 1;
  [key: string]: unknown;
}
export interface RecentFile {
  version: 1;
  name: string;
  [key: string]: unknown;
}
export interface SavedSignature {
  version: 1;
  png: Uint8Array;
}

export interface Platform {
  readonly kind: 'web' | 'desktop';
  /** Diálogo de abrir. `null` si se cancela. */
  open(): Promise<OpenedFile | null>;
  /** El PDF con que se lanzó la app («Abrir con»), si lo hay. */
  startupFile(): Promise<OpenedFile | null>;
  /** `false` si se cancela. */
  saveAs(data: Uint8Array, suggestedName: string): Promise<boolean>;

  // Declarado; se implementa en su funcionalidad.
  save(file: OpenedFile, data: Uint8Array): Promise<void>; // F-11
  recentFiles(): Promise<RecentFile[]>; // F-07
  readSettings(): Promise<Settings | null>; // ADR-004
  saveSettings(settings: Settings): Promise<void>;
  signatures(): Promise<SavedSignature[]>; // F-13
  saveSignature(signature: SavedSignature): Promise<void>;
}

/** Por qué no se pudo guardar. El texto lo pone la interfaz (i18n) a partir del código. */
export type WriteErrorCode = 'read_only' | 'locked' | 'permission_denied' | 'other';
const WRITE_ERROR_CODES: readonly string[] = ['read_only', 'locked', 'permission_denied', 'other'];

export class WriteError extends Error {
  constructor(
    readonly code: WriteErrorCode,
    detail: string,
  ) {
    super(detail);
    this.name = 'WriteError';
  }

  /** Desde lo que rechace el adaptador: `{ code, detail }` del escritorio, o cualquier otra cosa. */
  static from(error: unknown): WriteError {
    if (error instanceof WriteError) return error;
    const { code, detail } = (error ?? {}) as { code?: unknown; detail?: unknown };
    if (typeof code === 'string' && WRITE_ERROR_CODES.includes(code)) {
      return new WriteError(code as WriteErrorCode, String(detail ?? ''));
    }
    return new WriteError('other', error instanceof Error ? error.message : String(error));
  }
}

export class NotImplemented extends Error {
  constructor(feature: string) {
    super(`No implementado todavía (${feature}).`);
    this.name = 'NotImplemented';
  }
}

/** Lo que aún no existe en ninguna plataforma: igual en las dos. */
export const notYetImplemented = {
  save: async () => {
    throw new NotImplemented('F-11');
  },
  recentFiles: async () => [],
  readSettings: async () => null,
  saveSettings: async () => {
    throw new NotImplemented('ADR-004');
  },
  signatures: async () => [],
  saveSignature: async () => {
    throw new NotImplemented('F-13');
  },
} satisfies Partial<Platform>;
