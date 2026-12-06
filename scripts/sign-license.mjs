import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const keyFile = path.join(rootDir, 'keys', 'license-keypair.private.json');

if (!fs.existsSync(keyFile)) {
  console.error('No existe keys/license-keypair.private.json. Ejecuta primero: node scripts/gen-license-keys.mjs');
  process.exit(1);
}

const { privateKeyPkcs8Base64 } = JSON.parse(fs.readFileSync(keyFile, 'utf8'));
const label = process.argv.slice(2).join(' ').trim() || undefined;

const pkcs8 = Buffer.from(privateKeyPkcs8Base64, 'base64');
const privateKey = await crypto.subtle.importKey('pkcs8', pkcs8, { name: 'Ed25519' }, false, ['sign']);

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
console.log(`${body}.${toB64Url(sig)}`);
