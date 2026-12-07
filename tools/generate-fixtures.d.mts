// Tipos de generate-fixtures.mjs para los tests en TypeScript (vitest y Playwright).
/** Contraseña de usuario de fixtures/contrasena.pdf. */
export const FIXTURE_PASSWORD: string;
/** Primer elemento del /ID de cada fixture que lo lleva, en hexadecimal (minúsculas). */
export const FIXED_IDS: Readonly<Record<string, string>>;
/** Altura (puntos desde abajo) del destino /XYZ del marcador «2.1» de indice.pdf, en la página 7. */
export const INDEX_XYZ_TOP: number;
/** Rectángulo [izquierda, abajo, derecha, arriba] del enlace `k` de la página 1 de enlaces.pdf. */
export function linkRect(k: number): [number, number, number, number];
/** Bytes de cada fixture, por nombre, sin escribir nada en disco. */
export function buildFixtures(): Promise<Record<string, Uint8Array>>;
