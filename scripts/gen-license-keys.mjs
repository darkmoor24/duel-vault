#!/usr/bin/env node
// Genera el par de llaves Ed25519 de licencias (UNA sola vez, en tu máquina).
// La llave privada firma licencias con scripts/sign-license.mjs; la pública se
// pega en src/core/licensing.ts. Guía: docs/licencia-offline.md
//
// Seguridad:
// - Sin --out escribe en keys/license-keypair.private.json (carpeta en .gitignore).
//   Recomendado: --out con una ruta FUERA del repo.
// - Nunca sobrescribe un archivo existente salvo --force explícito: regenerar
//   el par deja huérfanas todas las licencias ya emitidas con el par anterior.
// - El archivo se crea con permisos 0600 (en Windows manda la ACL de la carpeta).
// - La llave privada nunca se imprime por consola.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const defaultOut = path.join(rootDir, 'keys', 'license-keypair.private.json');

const HELP = `Uso: node scripts/gen-license-keys.mjs [--out <ruta>] [--force]

Genera un par de llaves Ed25519 para firmar licencias offline.
Hazlo UNA sola vez y guarda el archivo fuera del repo, con respaldo.

Opciones:
  --out <ruta>  Dónde guardar el par (privada + pública en JSON).
                Por defecto: keys/license-keypair.private.json (en .gitignore).
                Recomendado: una ruta fuera del repo, p. ej.
                --out C:\\Users\\tu-usuario\\duel-vault-keys\\license-keypair.private.json
  --force       Sobrescribe el archivo si ya existe. PELIGRO: las licencias
                firmadas con el par anterior dejan de validar cuando cambies
                la clave pública en la app.
  -h, --help    Muestra esta ayuda y no genera nada.

Después: pega la clave PÚBLICA que imprime en DEFAULT_LICENSE_PUBLIC_KEY_SPKI
(src/core/licensing.ts) y firma licencias con scripts/sign-license.mjs.
Guía completa: docs/licencia-offline.md`;

function fail(message) {
  console.error(`Error: ${message}`);
  console.error('Ayuda: node scripts/gen-license-keys.mjs --help');
  process.exit(2);
}

let outPath = defaultOut;
let force = false;
const args = process.argv.slice(2);
for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  if (arg === '-h' || arg === '--help') {
    console.log(HELP);
    process.exit(0);
  } else if (arg === '--force') {
    force = true;
  } else if (arg === '--out') {
    const value = args[i + 1];
    if (!value || value.startsWith('--')) fail('--out necesita una ruta.');
    outPath = path.resolve(value);
    i++;
  } else {
    fail(`argumento desconocido: ${arg}`);
  }
}

// Dentro del repo solo se permite keys/ (está en .gitignore); en cualquier otra
// carpeta del repo la privada podría acabar en un commit por accidente.
const relativeToRoot = path.relative(rootDir, outPath);
const insideRepo =
  relativeToRoot !== '' &&
  relativeToRoot !== '..' &&
  !relativeToRoot.startsWith(`..${path.sep}`) &&
  !path.isAbsolute(relativeToRoot);
const insideKeysDir = insideRepo && relativeToRoot.split(path.sep)[0] === 'keys';
if (insideRepo && !insideKeysDir) {
  fail(
    `la ruta está dentro del repo pero fuera de keys/ (${relativeToRoot}). ` +
      'Guarda la llave privada fuera del repo o en keys/ (que está en .gitignore).',
  );
}

if (fs.existsSync(outPath) && !force) {
  console.error(`Error: ya existe ${outPath} y no se sobrescribe.`);
  console.error('Si de verdad quieres un par nuevo (las licencias anteriores dejarán de validar');
  console.error('al cambiar la clave pública en la app), repite con --force.');
  process.exit(1);
}

const keyPair = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
const spki = Buffer.from(await crypto.subtle.exportKey('spki', keyPair.publicKey)).toString('base64');
const pkcs8 = Buffer.from(await crypto.subtle.exportKey('pkcs8', keyPair.privateKey)).toString('base64');
const content = JSON.stringify(
  { publicKeySpkiBase64: spki, privateKeyPkcs8Base64: pkcs8, createdAt: new Date().toISOString() },
  null,
  2,
);

fs.mkdirSync(path.dirname(outPath), { recursive: true });
try {
  // 'wx' = crear solo si no existe (evita pisar por carrera); con --force, 'w'.
  fs.writeFileSync(outPath, content, { encoding: 'utf8', mode: 0o600, flag: force ? 'w' : 'wx' });
  if (force) fs.chmodSync(outPath, 0o600);
} catch (err) {
  if (err && err.code === 'EEXIST') {
    console.error(`Error: ya existe ${outPath} y no se sobrescribe (usa --force si es intencional).`);
    process.exit(1);
  }
  throw err;
}

console.log('Par de llaves Ed25519 guardado en (NO subir a git, NO compartir):');
console.log(`  ${outPath}`);
console.log('');
console.log('Pega esta clave PÚBLICA en src/core/licensing.ts (DEFAULT_LICENSE_PUBLIC_KEY_SPKI):');
console.log(spki);
console.log('');
console.log('Siguientes pasos (docs/licencia-offline.md):');
console.log('  1. Respalda el archivo de llaves fuera del repo (si lo pierdes, no podrás');
console.log('     firmar licencias nuevas que la app acepte).');
console.log('  2. Pega la pública de arriba en licensing.ts (si no, sign-license.mjs');
console.log('     se niega a firmar por no coincidir con la embebida) y firma una de prueba:');
console.log(`     node scripts/sign-license.mjs --key "${outPath}" --label "Prueba"`);
console.log('  3. Actívala en la app (Ajustes > Respaldo y Licencia) antes de vender.');
