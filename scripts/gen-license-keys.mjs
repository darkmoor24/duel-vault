import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const keysDir = path.join(rootDir, 'keys');
fs.mkdirSync(keysDir, { recursive: true });

const keyPair = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
const spki = Buffer.from(await crypto.subtle.exportKey('spki', keyPair.publicKey)).toString('base64');
const pkcs8 = Buffer.from(await crypto.subtle.exportKey('pkcs8', keyPair.privateKey)).toString('base64');

const outPath = path.join(keysDir, 'license-keypair.private.json');
fs.writeFileSync(
  outPath,
  JSON.stringify({ publicKeySpkiBase64: spki, privateKeyPkcs8Base64: pkcs8, createdAt: new Date().toISOString() }, null, 2),
  'utf8',
);

console.log('Par de llaves Ed25519 guardado en (NO subir a git):', outPath);
console.log('Pega esta clave pública en src/core/licensing.ts (DEFAULT_LICENSE_PUBLIC_KEY_SPKI):');
console.log(spki);
