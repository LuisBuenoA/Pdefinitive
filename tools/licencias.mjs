// Puerta de licencias (ADR-005 y ADR-006): lista las licencias de las dependencias de producción,
// npm y cargo, transitivas incluidas, y falla ante una no admitida.
//   node tools/licencias.mjs            resumen y fallos
//   node tools/licencias.mjs --todo     además, cada paquete con su licencia
// npm: `pnpm licenses list --prod`. cargo: dependencias normales (no dev ni build) de
// src-tauri para las plataformas de escritorio de RNF-01, con `cargo metadata`.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');

// --- Política: transcripción literal de ADR-005, más ADR-006 -------------------------------------
export const ADMITIDAS = new Set([
  'MIT',
  'Apache-2.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'ISC',
  '0BSD',
  'Zlib',
  'CC0-1.0',
  'Unlicense',
  // ADR-006: Unicode License v3 (OSI, permisiva). Su aviso va en los avisos de terceros (H5).
  'Unicode-3.0',
]);
// MPL-2.0 «solo sin modificar»: se admite mientras el proyecto no parchee dependencias.
// OFL-1.1 «solo para fuentes»: se admite en paquetes de fuentes.
export const PLATAFORMAS_CARGO = [
  'x86_64-pc-windows-msvc',
  'x86_64-apple-darwin',
  'aarch64-apple-darwin',
  'x86_64-unknown-linux-gnu',
];

// --- Expresiones SPDX ------------------------------------------------------------------------------
function trocea(expresion) {
  // Formato antiguo de cargo: «MIT/Apache-2.0» significa «MIT OR Apache-2.0».
  return expresion
    .replace(/\//g, ' OR ')
    .replace(/([()])/g, ' $1 ')
    .split(/\s+/)
    .filter(Boolean);
}

/** Árbol de una expresión SPDX: precedencia WITH > AND > OR. */
export function analiza(expresion) {
  const fichas = trocea(expresion);
  let i = 0;
  const primaria = () => {
    const ficha = fichas[i++];
    if (ficha === undefined) throw new Error(`expresión incompleta: ${expresion}`);
    if (ficha === '(') {
      const nodo = o();
      if (fichas[i++] !== ')') throw new Error(`falta «)»: ${expresion}`);
      return nodo;
    }
    if (/^(AND|OR|WITH|\))$/i.test(ficha)) throw new Error(`ficha inesperada «${ficha}»: ${expresion}`);
    let nodo = { licencia: ficha.replace(/\+$/, '') };
    if (fichas[i]?.toUpperCase() === 'WITH') {
      i++;
      nodo = { ...nodo, excepcion: fichas[i++] };
    }
    return nodo;
  };
  const y = () => {
    const partes = [primaria()];
    while (fichas[i]?.toUpperCase() === 'AND') {
      i++;
      partes.push(primaria());
    }
    return partes.length === 1 ? partes[0] : { y: partes };
  };
  const o = () => {
    const partes = [y()];
    while (fichas[i]?.toUpperCase() === 'OR') {
      i++;
      partes.push(y());
    }
    return partes.length === 1 ? partes[0] : { o: partes };
  };
  const arbol = o();
  if (i !== fichas.length) throw new Error(`sobra texto en: ${expresion}`);
  return arbol;
}

/**
 * ¿Admite ADR-005 la expresión para el paquete `nombre`? Una excepción (WITH) solo amplía permisos:
 * cuenta lo que diga la licencia base.
 */
export function admitida(expresion, { nombre = '', hayParches = false } = {}) {
  if (!expresion || /^(UNKNOWN|UNLICENSED|NOASSERTION|SEE LICENSE)/i.test(expresion.trim())) return false;
  const evalua = (nodo) => {
    if (nodo.o) return nodo.o.some(evalua);
    if (nodo.y) return nodo.y.every(evalua);
    if (ADMITIDAS.has(nodo.licencia)) return true;
    if (nodo.licencia === 'MPL-2.0') return !hayParches;
    if (nodo.licencia === 'OFL-1.1') return /font/i.test(nombre);
    return false;
  };
  try {
    return evalua(analiza(expresion));
  } catch {
    return false;
  }
}

// --- Recogida ----------------------------------------------------------------------------------
function ejecuta(orden, args) {
  const opciones = {
    cwd: RAIZ,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'ignore'],
  };
  // En Windows pnpm es un .cmd: solo arranca por el shell, y entonces la orden va en una sola cadena.
  if (process.platform === 'win32' && orden === 'pnpm') {
    return execFileSync([orden, ...args].join(' '), { ...opciones, shell: true });
  }
  return execFileSync(orden, args, opciones);
}

function hayParches() {
  const paquete = JSON.parse(readFileSync(join(RAIZ, 'package.json'), 'utf8'));
  const cargo = readFileSync(join(RAIZ, 'src-tauri', 'Cargo.toml'), 'utf8');
  return Boolean(paquete.pnpm?.patchedDependencies) || /^\[patch\b/m.test(cargo);
}

export function paquetesNpm() {
  const datos = JSON.parse(ejecuta('pnpm', ['licenses', 'list', '--prod', '--json']));
  const lista = [];
  for (const paquetes of Object.values(datos)) {
    for (const p of paquetes) {
      for (const version of p.versions)
        lista.push({ ecosistema: 'npm', nombre: p.name, version, licencia: p.license });
    }
  }
  return lista;
}

export function paquetesCargo() {
  const vistos = new Map();
  for (const plataforma of PLATAFORMAS_CARGO) {
    const meta = JSON.parse(
      ejecuta('cargo', [
        'metadata',
        '--format-version',
        '1',
        '--locked',
        '--manifest-path',
        join(RAIZ, 'src-tauri', 'Cargo.toml'),
        '--filter-platform',
        plataforma,
      ]),
    );
    const porId = new Map(meta.packages.map((p) => [p.id, p]));
    const nodos = new Map(meta.resolve.nodes.map((n) => [n.id, n]));
    const raiz = meta.resolve.root;
    const pendientes = [raiz];
    const alcanzados = new Set([raiz]);
    while (pendientes.length) {
      for (const dep of nodos.get(pendientes.shift())?.deps ?? []) {
        const normal = dep.dep_kinds.some((k) => k.kind === null);
        if (normal && !alcanzados.has(dep.pkg)) {
          alcanzados.add(dep.pkg);
          pendientes.push(dep.pkg);
        }
      }
    }
    alcanzados.delete(raiz); // el código propio es MIT
    for (const id of alcanzados) {
      const p = porId.get(id);
      const clave = `${p.name}@${p.version}`;
      if (!vistos.has(clave)) {
        vistos.set(clave, {
          ecosistema: 'cargo',
          nombre: p.name,
          version: p.version,
          licencia: p.license ?? (p.license_file ? `fichero: ${p.license_file}` : null),
          plataformas: [],
        });
      }
      vistos.get(clave).plataformas.push(plataforma);
    }
  }
  return [...vistos.values()];
}

function main() {
  const parches = hayParches();
  const paquetes = [...paquetesNpm(), ...paquetesCargo()];
  const rechazados = paquetes.filter((p) => !admitida(p.licencia, { nombre: p.nombre, hayParches: parches }));
  const porLicencia = new Map();
  for (const p of paquetes) porLicencia.set(p.licencia, (porLicencia.get(p.licencia) ?? 0) + 1);

  if (process.argv.includes('--todo')) {
    for (const p of paquetes) console.log(`${p.ecosistema}\t${p.nombre}@${p.version}\t${p.licencia}`);
  }
  const npm = paquetes.filter((p) => p.ecosistema === 'npm').length;
  console.log(
    `Licencias (ADR-005, ADR-006): ${npm} paquetes npm y ${paquetes.length - npm} crates de producción.`,
  );
  for (const [licencia, n] of [...porLicencia].sort((a, b) => b[1] - a[1]))
    console.log(`  ${n}\t${licencia}`);
  if (rechazados.length === 0) {
    console.log('OK: todas admitidas.');
    return 0;
  }
  console.log(`\nFALLO: ${rechazados.length} sin licencia admitida por ADR-005 ni ADR-006:`);
  for (const p of rechazados) console.log(`  ${p.ecosistema}\t${p.nombre}@${p.version}\t${p.licencia}`);
  return 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
