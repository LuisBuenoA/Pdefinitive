// Tipos de generate-fixtures.mjs para los tests en TypeScript (vitest y Playwright).
/** Contraseña de usuario de fixtures/contrasena.pdf. */
export const FIXTURE_PASSWORD: string;
/** Primer elemento del /ID de cada fixture que lo lleva, en hexadecimal (minúsculas). */
export const FIXED_IDS: Readonly<Record<string, string>>;
/** Bytes de cada fixture, por nombre, sin escribir nada en disco. */
export function buildFixtures(): Promise<Record<string, Uint8Array>>;
