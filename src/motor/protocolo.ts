/**
 * Contrato del motor (ADR-002): tipos compartidos entre el hilo de la interfaz y el Worker.
 * Todo es asíncrono y por identificador de documento.
 */

export type IdDocumento = number;

/** Tamaño de una página en puntos PDF (1/72 de pulgada), ya girada según su /Rotate. */
export interface Tamano {
  ancho: number;
  alto: number;
}

/** Rectángulo en el espacio de usuario PDF de la página: puntos, origen abajo a la izquierda. */
export interface Cuadro {
  izquierda: number;
  abajo: number;
  derecha: number;
  arriba: number;
}

/** Color RGB 0–255 y opacidad 0–1. */
export interface Color {
  r: number;
  g: number;
  b: number;
  opacidad: number;
}

export interface DocumentoAbierto {
  id: IdDocumento;
  paginas: number;
}

export interface Anotacion {
  subtipo: string;
}

export type CodigoError =
  | 'formato' // el fichero no es un PDF legible
  | 'contrasena' // falta la contraseña o no es correcta
  | 'seguridad' // esquema de seguridad no admitido
  | 'documento' // identificador desconocido o ya cerrado
  | 'pagina' // número de página fuera de rango o página ilegible
  | 'operacion' // PDFium rechazó la operación
  | 'cancelado' // la petición quedó obsoleta
  | 'motor_caido' // el Worker murió; se reinicia solo
  | 'desconocido';

export interface ErrorSerializado {
  codigo: CodigoError;
  mensaje: string;
}

export class ErrorMotor extends Error {
  readonly codigo: CodigoError;
  constructor(codigo: CodigoError, mensaje: string) {
    super(mensaje);
    this.name = 'ErrorMotor';
    this.codigo = codigo;
  }
}

/** Operaciones del Worker: nombre → [argumentos, resultado]. */
export interface Operaciones {
  abrir: [{ datos: ArrayBuffer; contrasena?: string }, DocumentoAbierto];
  tamanos: [{ id: IdDocumento }, Tamano[]];
  pintar: [{ id: IdDocumento; pagina: number; escala: number }, ImageBitmap];
  crearResaltado: [{ id: IdDocumento; pagina: number; cuadros: Cuadro[]; color: Color }, void];
  anotaciones: [{ id: IdDocumento; pagina: number }, Anotacion[]];
  guardar: [{ id: IdDocumento; incremental: boolean }, ArrayBuffer];
  cerrar: [{ id: IdDocumento }, void];
}

export type NombreOperacion = keyof Operaciones;

export type Peticion =
  | { tipo: 'peticion'; num: number; op: NombreOperacion; args: Operaciones[NombreOperacion][0] }
  | { tipo: 'cancelar'; num: number };

export type Respuesta =
  | { tipo: 'listo' }
  | { tipo: 'ok'; num: number; resultado: unknown }
  | { tipo: 'error'; num: number; error: ErrorSerializado }
  | { tipo: 'caido'; error: ErrorSerializado };
