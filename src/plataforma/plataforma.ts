/**
 * Lo propio de cada plataforma (ADR-001, ADR-004; constitución §6). La interfaz no sabe en cuál
 * corre: habla solo con esto. Las rutas viajan como referencias opacas; nunca se componen fuera
 * del adaptador.
 */

export interface FicheroAbierto {
  nombre: string;
  datos: Uint8Array<ArrayBuffer>;
  /** Para volver a guardar en el mismo sitio (F-11). Solo la interpreta su adaptador. */
  referencia?: unknown;
}

/** ADR-004: JSON versionado. El contenido se define en F-07 y F-13. */
export interface Ajustes {
  version: 1;
  [clave: string]: unknown;
}
export interface Reciente {
  version: 1;
  nombre: string;
  [clave: string]: unknown;
}
export interface FirmaGuardada {
  version: 1;
  png: Uint8Array;
}

export interface Plataforma {
  readonly tipo: 'web' | 'escritorio';
  /** Diálogo de abrir. `null` si se cancela. */
  abrir(): Promise<FicheroAbierto | null>;
  /** El PDF con que se lanzó la app («Abrir con»), si lo hay. */
  ficheroDeArranque(): Promise<FicheroAbierto | null>;
  /** `false` si se cancela. */
  guardarComo(datos: Uint8Array, nombreSugerido: string): Promise<boolean>;

  // Declarado; se implementa en su funcionalidad.
  guardar(fichero: FicheroAbierto, datos: Uint8Array): Promise<void>; // F-11
  recientes(): Promise<Reciente[]>; // F-07
  leerAjustes(): Promise<Ajustes | null>; // ADR-004
  guardarAjustes(ajustes: Ajustes): Promise<void>;
  firmas(): Promise<FirmaGuardada[]>; // F-13
  guardarFirma(firma: FirmaGuardada): Promise<void>;
}

/** Por qué no se pudo guardar. El texto lo pone la interfaz (i18n) a partir del código. */
export type CodigoEscritura = 'solo_lectura' | 'bloqueado' | 'sin_permiso' | 'otro';
const CODIGOS_ESCRITURA: readonly string[] = ['solo_lectura', 'bloqueado', 'sin_permiso', 'otro'];

export class ErrorEscritura extends Error {
  constructor(
    readonly codigo: CodigoEscritura,
    detalle: string,
  ) {
    super(detalle);
    this.name = 'ErrorEscritura';
  }

  /** Desde lo que rechace el adaptador: `{ codigo, detalle }` del escritorio, o cualquier otra cosa. */
  static desde(error: unknown): ErrorEscritura {
    if (error instanceof ErrorEscritura) return error;
    const { codigo, detalle } = (error ?? {}) as { codigo?: unknown; detalle?: unknown };
    if (typeof codigo === 'string' && CODIGOS_ESCRITURA.includes(codigo)) {
      return new ErrorEscritura(codigo as CodigoEscritura, String(detalle ?? ''));
    }
    return new ErrorEscritura('otro', error instanceof Error ? error.message : String(error));
  }
}

export class NoImplementado extends Error {
  constructor(funcionalidad: string) {
    super(`No implementado todavía (${funcionalidad}).`);
    this.name = 'NoImplementado';
  }
}

/** Lo que aún no existe en ninguna plataforma: igual en las dos. */
export const pendientes = {
  guardar: async () => {
    throw new NoImplementado('F-11');
  },
  recientes: async () => [],
  leerAjustes: async () => null,
  guardarAjustes: async () => {
    throw new NoImplementado('ADR-004');
  },
  firmas: async () => [],
  guardarFirma: async () => {
    throw new NoImplementado('F-13');
  },
} satisfies Partial<Plataforma>;
