/**
 * Mecanismo de i18n (adaptado de Códex, `lib/i18n/`): una clave que falta es un fallo, nunca un
 * identificador filtrado a la pantalla. El idioma es un `$state` compartido: cambiarlo redibuja
 * todos los textos sin reiniciar.
 */
import { CATALOGOS, IDIOMA_POR_DEFECTO, IDIOMAS, type Catalogo, type Idioma } from './catalogos';

export type Valores = Readonly<Record<string, string | number>>;

/** Pura: resuelve `clave` en `catalogo` e interpola `{marcadores}`. Lanza si falta algo. */
export function resuelve(catalogo: Catalogo, clave: string, valores: Valores = {}): string {
  const plantilla = catalogo[clave];
  if (plantilla === undefined) throw new Error(`i18n: no existe la clave ${JSON.stringify(clave)}`);
  return plantilla.replace(/\{(\w+)\}/g, (_, nombre: string) => {
    if (!(nombre in valores)) throw new Error(`i18n: falta el valor {${nombre}} de ${JSON.stringify(clave)}`);
    return String(valores[nombre]);
  });
}

export function idiomaDelSistema(preferidos: readonly string[]): Idioma {
  for (const etiqueta of preferidos) {
    const base = etiqueta.toLowerCase().split('-')[0];
    if ((IDIOMAS as readonly string[]).includes(base)) return base as Idioma;
  }
  return IDIOMA_POR_DEFECTO;
}

const estado = $state<{ idioma: Idioma }>({
  idioma: typeof navigator === 'undefined' ? IDIOMA_POR_DEFECTO : idiomaDelSistema(navigator.languages ?? []),
});

export const i18n = {
  get idioma(): Idioma {
    return estado.idioma;
  },
  cambia(idioma: Idioma): void {
    estado.idioma = idioma;
  },
};

/** Texto de interfaz en el idioma actual. Reactivo dentro de componentes. */
export function t(clave: string, valores?: Valores): string {
  return resuelve(CATALOGOS[estado.idioma], clave, valores);
}
