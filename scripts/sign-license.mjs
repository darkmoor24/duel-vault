#!/usr/bin/env node
// Firma una licencia offline DV1 con tu llave privada Ed25519 (solo en local).
// Imprime SOLO la llave de licencia por stdout; los avisos van a stderr.
// Guía: docs/licencia-offline.md
import { createPrivateKey, createPublicKey } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const defaultKeyFile = path.join(rootDir, 'keys', 'license-keypair.private.json');
const MAX_LABEL_LENGTH = 120;

const HELP = `Uso: node scripts/sign-license.mjs [--key <ruta>] [--label <texto>] [etiqueta...]

Firma una licencia "pro" offline (formato DV1.<payload>.<firma>) y la imprime
por stdout. Entrégala al cliente; la activa en la app sin conexión.

Opciones:
  --key <ruta>    Archivo del par de llaves generado por gen-license-keys.mjs.
                  Por defecto: keys/license-keypair.private.json.
                  Si guardaste el par fuera del repo, pasa aquí su ruta.
  --label <texto> Etiqueta opcional dentro de la licencia (p. ej. el cliente).
                  Máximo ${MAX_LABEL_LENGTH} caracteres. También se acepta como texto
                  posicional, como antes: node scripts/sign-license.mjs Cliente X
  --allow-mismatch
                  Emite aunque la clave pública del par NO coincida con la
                  embebida en src/core/licensing.ts. Solo para preparar una
                  rotación antes de publicar la pública nueva: esas licencias
                  NO validan en la app actual.
  -h, --help      Muestra esta ayuda y no firma nada.

Antes de emitir, el script compara la clave pública del par con
DEFAULT_LICENSE_PUBLIC_KEY_SPKI (src/core/licensing.ts); si no coinciden,
falla sin emitir, porque esa licencia no validaría en la app.

La licencia no expira y no se puede revocar (validación 100% offline);
ver docs/licencia-offline.md.`;

function fail(message, code = 2) {
  console.error(`Error: ${message}`);
  console.error('Ayuda: node scripts/sign-license.mjs --help');
  process.exit(code);
}

let keyFile = defaultKeyFile;
let label;
let allowMismatch = false;
const positional = [];
const args = process.argv.slice(2);
for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  if (arg === '-h' || arg === '--help') {
    console.log(HELP);
    process.exit(0);
  } else if (arg === '--allow-mismatch') {
    allowMismatch = true;
  } else if (arg === '--key' || arg === '--label') {
    const value = args[i + 1];
    if (value === undefined || value.startsWith('--')) fail(`${arg} necesita un valor.`);
    if (arg === '--key') keyFile = path.resolve(value);
    else label = value;
    i++;
  } else if (arg.startsWith('-')) {
    fail(`argumento desconocido: ${arg}`);
  } else {
    positional.push(arg);
  }
}
if (label !== undefined && positional.length > 0) {
  fail('usa --label o la etiqueta posicional, no ambas.');
}
label = (label ?? positional.join(' ')).trim() || undefined;
if (label !== undefined) {
  if (label.length > MAX_LABEL_LENGTH) fail(`la etiqueta supera ${MAX_LABEL_LENGTH} caracteres.`);
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(label)) fail('la etiqueta contiene caracteres de control.');
}

if (!fs.existsSync(keyFile)) {
  console.error(`Error: no existe el archivo de llaves: ${keyFile}`);
  console.error('Genera el par una sola vez con: node scripts/gen-license-keys.mjs');
  console.error('o pasa la ruta correcta con --key <ruta>. Ver docs/licencia-offline.md');
  process.exit(1);
}

let keyData;
try {
  keyData = JSON.parse(fs.readFileSync(keyFile, 'utf8'));
} catch {
  fail(`el archivo de llaves no es JSON válido: ${keyFile}`, 1);
}
const { privateKeyPkcs8Base64, publicKeySpkiBase64 } = keyData ?? {};
if (typeof privateKeyPkcs8Base64 !== 'string' || privateKeyPkcs8Base64.trim() === '') {
  fail(`el archivo de llaves no trae privateKeyPkcs8Base64: ${keyFile}`, 1);
}

let privateKey;
try {
  privateKey = await crypto.subtle.importKey(
    'pkcs8',
    Buffer.from(privateKeyPkcs8Base64, 'base64'),
    { name: 'Ed25519' },
    false,
    ['sign'],
  );
} catch {
  fail('la llave privada del archivo no es una llave Ed25519 PKCS8 válida.', 1);
}

// La pública que importa es la derivada de la privada (la del archivo podría
// estar mezclada); debe coincidir con la embebida en la app o la licencia
// emitida no validaría en ningún cliente.
let derivedPublicSpkiBase64;
try {
  const privateKeyObject = createPrivateKey({
    key: Buffer.from(privateKeyPkcs8Base64, 'base64'),
    format: 'der',
    type: 'pkcs8',
  });
  derivedPublicSpkiBase64 = createPublicKey(privateKeyObject)
    .export({ format: 'der', type: 'spki' })
    .toString('base64');
} catch {
  fail('no se pudo derivar la clave pública de la llave privada.', 1);
}

const licensingPath = path.join(rootDir, 'src', 'core', 'licensing.ts');
let embeddedPublicSpkiBase64 = null;
try {
  const licensingSource = fs.readFileSync(licensingPath, 'utf8');
  const match = licensingSource.match(
    /DEFAULT_LICENSE_PUBLIC_KEY_SPKI\s*=\s*['"`]([A-Za-z0-9+/=\s]+)['"`]/,
  );
  if (match) embeddedPublicSpkiBase64 = match[1].replace(/\s+/g, '');
} catch {
  // Se reporta abajo como no verificable.
}
const samePublicKey =
  embeddedPublicSpkiBase64 !== null &&
  Buffer.from(derivedPublicSpkiBase64, 'base64').equals(
    Buffer.from(embeddedPublicSpkiBase64, 'base64'),
  );
if (!samePublicKey) {
  const detail =
    embeddedPublicSpkiBase64 === null
      ? `no se pudo leer DEFAULT_LICENSE_PUBLIC_KEY_SPKI de ${licensingPath}`
      : 'la clave pública de este par NO coincide con DEFAULT_LICENSE_PUBLIC_KEY_SPKI ' +
        'en src/core/licensing.ts';
  if (!allowMismatch) {
    console.error(`Error: ${detail}.`);
    console.error('La licencia no validaría en la app actual; no se emite nada.');
    console.error(
      'Pega la clave pública de este par en src/core/licensing.ts y publica esa versión, ' +
        'o usa --allow-mismatch solo si preparas una rotación aún no publicada.',
    );
    process.exit(1);
  }
  console.error(
    `Aviso (--allow-mismatch): ${detail}. La licencia emitida NO valida en la app actual.`,
  );
}

const payload = {
  id: crypto.randomUUID(),
  tier: 'pro',
  issuedAt: new Date().toISOString(),
  ...(label ? { label } : {}),
};

const toB64Url = (buf) =>
  Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

const body = `DV1.${toB64Url(JSON.stringify(payload))}`;
const sig = await crypto.subtle.sign('Ed25519', privateKey, new TextEncoder().encode(body));

// Auto-verificación: si el archivo trae la pública, comprueba que la firma
// valida contra ella antes de entregar la licencia (detecta un par mezclado).
if (typeof publicKeySpkiBase64 === 'string' && publicKeySpkiBase64.trim() !== '') {
  try {
    const publicKey = await crypto.subtle.importKey(
      'spki',
      Buffer.from(publicKeySpkiBase64, 'base64'),
      { name: 'Ed25519' },
      false,
      ['verify'],
    );
    const ok = await crypto.subtle.verify(
      'Ed25519',
      publicKey,
      sig,
      new TextEncoder().encode(body),
    );
    if (!ok) {
      console.error('Error: la firma no valida contra la clave pública del archivo; no se emite la licencia.');
      process.exit(1);
    }
  } catch {
    fail('la clave pública del archivo no es una clave Ed25519 SPKI válida.', 1);
  }
} else {
  console.error('Aviso: el archivo no trae publicKeySpkiBase64; no se pudo auto-verificar la firma.');
}

console.log(`${body}.${toB64Url(sig)}`);
