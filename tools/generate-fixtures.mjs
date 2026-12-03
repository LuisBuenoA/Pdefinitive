// Genera los PDF de prueba de fixtures/ (deterministas: misma salida en cada ejecución).
//   node tools/generate-fixtures.mjs
// - varias-paginas.pdf: 12 páginas A4 con texto; la 7 apaisada (tamaños mezclados). Sin /ID, para el
//   camino de reserva de la identidad (ruta, tamaño y fecha).
// - corrupto.pdf: cabecera PDF seguida de bytes sin estructura; ningún lector puede abrirlo.
// - contrasena.pdf: dos páginas cifradas con el gestor estándar V4/R4 AESV2 de 128 bits (ISO 32000-1
//   §7.6). Contraseña de usuario FIXTURE_PASSWORD; la de propietario es otra.
// Importarlo no escribe nada: solo lanzado como script.
import { createCipheriv, createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFStream,
  PDFString,
  StandardFonts,
  rgb,
} from 'pdf-lib';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TARGET = join(ROOT, 'fixtures');
const A4 = [595.28, 841.89];
const FIXED_DATE = new Date('2026-01-01T00:00:00Z');

export const FIXTURE_PASSWORD = 'pdefinitive';
const OWNER_PASSWORD = 'pdefinitive-propietario';

const md5 = (...parts) => {
  const hash = createHash('md5');
  for (const part of parts) hash.update(part);
  return hash.digest();
};

/** /ID fijo de cada fixture nuevo: 16 bytes derivados de su nombre. */
const fixedId = (name) => md5(`pdefinitive-fixture:${name}`);
export const FIXED_IDS = Object.freeze({
  'contrasena.pdf': fixedId('contrasena.pdf').toString('hex'),
});

function setId(pdf, name) {
  const id = PDFHexString.of(fixedId(name).toString('hex'));
  pdf.context.trailerInfo.ID = pdf.context.obj([id, id]);
}

async function multiPage() {
  const pdf = await PDFDocument.create({ updateMetadata: false });
  pdf.setTitle('Pdefinitive: fixture de varias páginas');
  pdf.setCreationDate(FIXED_DATE);
  pdf.setModificationDate(FIXED_DATE);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= 12; i++) {
    const [width, height] = i === 7 ? [A4[1], A4[0]] : A4;
    const page = pdf.addPage([width, height]);
    page.drawText(`Página ${i}`, {
      x: 72,
      y: height - 120,
      size: 48,
      font,
      color: rgb(0.1, 0.1, 0.1),
    });
    for (let line = 0; line < 20; line++) {
      page.drawText(`Línea ${line + 1} de la página ${i}: texto de prueba para pintar y buscar.`, {
        x: 72,
        y: height - 180 - line * 20,
        size: 12,
        font,
      });
    }
    page.drawRectangle({
      x: 36,
      y: 36,
      width: width - 72,
      height: height - 72,
      borderColor: rgb(0.2, 0.4, 0.8),
      borderWidth: 2,
    });
  }
  return pdf.save({ useObjectStreams: false });
}

function corrupt() {
  // Generador congruencial fijo: bytes «aleatorios» pero idénticos en cada ejecución.
  let seed = 20261202;
  const garbage = new Uint8Array(4096);
  for (let i = 0; i < garbage.length; i++) {
    seed = (seed * 1103515245 + 12345) >>> 0;
    garbage[i] = seed >>> 24;
  }
  const header = new TextEncoder().encode('%PDF-1.7\n');
  const trailer = new TextEncoder().encode('\n%%EOF\n');
  const out = new Uint8Array(header.length + garbage.length + trailer.length);
  out.set(header, 0);
  out.set(garbage, header.length);
  out.set(trailer, header.length + garbage.length);
  return out;
}

// --- Cifrado estándar (ISO 32000-1 §7.6.3), revisión 4 con AESV2 ---

const PASSWORD_PADDING = Buffer.from(
  '28bf4e5e4e758a4164004e56fffa01082e2e00b6d0683e802f0ca9fe6453697a',
  'hex',
);
const padPassword = (password) =>
  Buffer.concat([Buffer.from(password, 'latin1'), PASSWORD_PADDING]).subarray(0, 32);

/** RC4, que OpenSSL 3 ya no trae por defecto. Solo para /O y /U. */
function rc4(key, data) {
  const s = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 0, j = 0; i < 256; i++) {
    j = (j + s[i] + key[i % key.length]) & 255;
    [s[i], s[j]] = [s[j], s[i]];
  }
  const out = Buffer.alloc(data.length);
  for (let k = 0, i = 0, j = 0; k < data.length; k++) {
    i = (i + 1) & 255;
    j = (j + s[i]) & 255;
    [s[i], s[j]] = [s[j], s[i]];
    out[k] = data[k] ^ s[(s[i] + s[j]) & 255];
  }
  return out;
}

/** RC4 y 19 pasadas más con la clave XOR i (algoritmos 3 y 5, R ≥ 3). */
function rc4Twenty(key, data) {
  let out = rc4(key, data);
  for (let i = 1; i <= 19; i++) out = rc4(Buffer.from(key.map((b) => b ^ i)), out);
  return out;
}

/** Algoritmo 3: entrada /O. */
function ownerEntry(owner, user) {
  let hash = md5(padPassword(owner));
  for (let i = 0; i < 50; i++) hash = md5(hash);
  return rc4Twenty(hash.subarray(0, 16), padPassword(user));
}

/** Algoritmo 2: clave de cifrado del fichero (128 bits; /EncryptMetadata true). */
function fileKey(user, ownerValue, permissions, firstId) {
  const p = Buffer.alloc(4);
  p.writeInt32LE(permissions);
  let hash = md5(padPassword(user), ownerValue, p, firstId);
  for (let i = 0; i < 50; i++) hash = md5(hash.subarray(0, 16));
  return hash.subarray(0, 16);
}

/** Algoritmo 5: entrada /U (16 bytes y 16 de relleno, aquí ceros). */
const userEntry = (key, firstId) =>
  Buffer.concat([rc4Twenty(key, md5(PASSWORD_PADDING, firstId)), Buffer.alloc(16)]);

/** Algoritmo 1 con AESV2: clave del objeto y AES-128-CBC con relleno PKCS#7, IV delante. El IV sale
 *  del número de objeto para que el resultado sea determinista. */
function encryptObjectData(key, ref, data) {
  const suffix = Buffer.alloc(5);
  suffix.writeUIntLE(ref.objectNumber, 0, 3);
  suffix.writeUInt16LE(ref.generationNumber, 3);
  const objectKey = md5(key, suffix, Buffer.from('sAlT', 'latin1'));
  const iv = md5(`pdefinitive-iv:${ref.objectNumber}:${ref.generationNumber}`);
  const cipher = createCipheriv('aes-128-cbc', objectKey, iv);
  return Buffer.concat([iv, cipher.update(data), cipher.final()]);
}

/** Cifra en sitio las cadenas de un objeto directo (diccionarios y matrices, recursivo). */
function encryptStrings(object, encrypt) {
  const encryptValue = (value) => {
    if (value instanceof PDFString || value instanceof PDFHexString) {
      return PDFHexString.of(encrypt(Buffer.from(value.asBytes())).toString('hex'));
    }
    encryptStrings(value, encrypt);
    return value;
  };
  if (object instanceof PDFDict) {
    for (const [key, value] of object.entries()) object.set(key, encryptValue(value));
  } else if (object instanceof PDFArray) {
    for (let i = 0; i < object.size(); i++) object.set(i, encryptValue(object.get(i)));
  }
}

/** Cifra todo el documento con el gestor estándar V4/R4 AESV2. Necesita el /ID ya puesto. */
async function encryptDocument(pdf, { user, owner, permissions = -4 }) {
  await pdf.flush(); // las fuentes se incrustan al guardar: antes de cifrar, que existan
  const context = pdf.context;
  const firstId = Buffer.from(context.trailerInfo.ID.get(0).asBytes());
  const ownerValue = ownerEntry(owner, user);
  const key = fileKey(user, ownerValue, permissions, firstId);

  for (const [ref, object] of context.enumerateIndirectObjects()) {
    const encrypt = (data) => encryptObjectData(key, ref, data);
    if (object instanceof PDFStream) {
      const dict = object.dict.clone(context);
      encryptStrings(dict, encrypt);
      context.assign(ref, PDFRawStream.of(dict, encrypt(Buffer.from(object.getContents()))));
    } else if (object instanceof PDFString || object instanceof PDFHexString) {
      context.assign(ref, PDFHexString.of(encrypt(Buffer.from(object.asBytes())).toString('hex')));
    } else {
      encryptStrings(object, encrypt);
    }
  }

  // El diccionario /Encrypt y el /ID no se cifran: se añaden después.
  const standardFilter = context.obj({
    Type: 'CryptFilter',
    CFM: 'AESV2',
    AuthEvent: 'DocOpen',
    Length: 16,
  });
  context.trailerInfo.Encrypt = context.register(
    context.obj({
      Filter: 'Standard',
      V: 4,
      R: 4,
      Length: 128,
      CF: context.obj({ StdCF: standardFilter }),
      StmF: PDFName.of('StdCF'),
      StrF: PDFName.of('StdCF'),
      O: PDFHexString.of(ownerValue.toString('hex')),
      U: PDFHexString.of(userEntry(key, firstId).toString('hex')),
      P: PDFNumber.of(permissions),
    }),
  );
}

async function passwordProtected() {
  const pdf = await PDFDocument.create({ updateMetadata: false });
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= 2; i++) {
    const page = pdf.addPage(A4);
    page.drawText(`Página ${i} de 2`, { x: 72, y: A4[1] - 120, size: 36, font });
    page.drawText('Documento protegido con contraseña para las pruebas de Pdefinitive.', {
      x: 72,
      y: A4[1] - 170,
      size: 12,
      font,
    });
  }
  setId(pdf, 'contrasena.pdf');
  await encryptDocument(pdf, { user: FIXTURE_PASSWORD, owner: OWNER_PASSWORD });
  return pdf.save({ useObjectStreams: false });
}

/** Bytes de cada fixture, por nombre. No escribe nada. */
export async function buildFixtures() {
  return {
    'varias-paginas.pdf': await multiPage(),
    'corrupto.pdf': corrupt(),
    'contrasena.pdf': await passwordProtected(),
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  mkdirSync(TARGET, { recursive: true });
  const fixtures = await buildFixtures();
  for (const [name, bytes] of Object.entries(fixtures)) writeFileSync(join(TARGET, name), bytes);
  console.log(`fixtures/ generados: ${Object.keys(fixtures).join(', ')}`);
}
