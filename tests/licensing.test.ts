import 'fake-indexeddb/auto';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { resetDbConnectionForTests, setAppState } from '../src/core/db';
import {
  activateLicense,
  deactivateLicense,
  getStoredLicense,
  getStoredLicenseStatus,
  verifyLicenseKey,
} from '../src/core/licensing';

// Todas las llaves de este archivo son efímeras: se generan en memoria o en un
// directorio temporal FUERA del repo y se borran al terminar. Nunca se escribe
// una llave privada real en el repo.

function toBase64(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i] ?? 0);
  }
  return btoa(binary);
}

function toB64Url(buf: ArrayBuffer | Uint8Array): string {
  return toBase64(buf).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

interface EphemeralKey {
  pair: CryptoKeyPair;
  spkiBase64: string;
}

async function makeEphemeralKey(): Promise<EphemeralKey> {
  const pair = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
  return { pair, spkiBase64: toBase64(await crypto.subtle.exportKey('spki', pair.publicKey)) };
}

async function signPayload(key: EphemeralKey, payload: unknown): Promise<string> {
  const body = `DV1.${toB64Url(new TextEncoder().encode(JSON.stringify(payload)))}`;
  const sig = await crypto.subtle.sign('Ed25519', key.pair.privateKey, new TextEncoder().encode(body));
  return `${body}.${toB64Url(sig)}`;
}

const VALID_PAYLOAD = { id: 'lic-001', tier: 'pro' as const, issuedAt: '2026-12-05T00:00:00Z' };

describe('offline Ed25519 licensing — verifyLicenseKey', () => {
  it('accepts a correctly signed key and returns its payload (label included)', async () => {
    const key = await makeEphemeralKey();
    const token = await signPayload(key, { ...VALID_PAYLOAD, label: 'Cliente prueba' });

    const ok = await verifyLicenseKey(`  ${token}  `, key.spkiBase64);
    expect(ok.valid).toBe(true);
    expect(ok.payload).toEqual({ ...VALID_PAYLOAD, label: 'Cliente prueba' });
  });

  it('rejects a tampered payload (same signature, different id)', async () => {
    const key = await makeEphemeralKey();
    const token = await signPayload(key, VALID_PAYLOAD);
    const forgedBody = `DV1.${toB64Url(
      new TextEncoder().encode(JSON.stringify({ ...VALID_PAYLOAD, id: 'hacked' })),
    )}`;

    const result = await verifyLicenseKey(`${forgedBody}.${token.split('.')[2]}`, key.spkiBase64);
    expect(result.valid).toBe(false);
  });

  it('rejects a tampered signature (one byte flipped)', async () => {
    const key = await makeEphemeralKey();
    const token = await signPayload(key, VALID_PAYLOAD);
    const [prefix, body, sig] = token.split('.');
    const sigBytes = Uint8Array.from(atob(sig!.replace(/-/g, '+').replace(/_/g, '/')), (c) =>
      c.charCodeAt(0),
    );
    sigBytes[0] = (sigBytes[0] ?? 0) ^ 0xff;

    const result = await verifyLicenseKey(`${prefix}.${body}.${toB64Url(sigBytes)}`, key.spkiBase64);
    expect(result.valid).toBe(false);
  });

  it('rejects a key signed by a different keypair, and under a different public key', async () => {
    const issuer = await makeEphemeralKey();
    const other = await makeEphemeralKey();
    const token = await signPayload(issuer, VALID_PAYLOAD);
    const foreignToken = await signPayload(other, VALID_PAYLOAD);

    expect((await verifyLicenseKey(token, other.spkiBase64)).valid).toBe(false);
    expect((await verifyLicenseKey(foreignToken, issuer.spkiBase64)).valid).toBe(false);
    // Y contra la clave pública por defecto de la app tampoco valida.
    expect((await verifyLicenseKey(token)).valid).toBe(false);
  });

  it('has no expiry in the current format: a very old issuedAt still validates', async () => {
    // El payload DV1 no trae expiresAt; documentado en docs/licencia-offline.md.
    // Si algún día se añade expiración, este test debe cambiar a propósito.
    const key = await makeEphemeralKey();
    const token = await signPayload(key, { ...VALID_PAYLOAD, issuedAt: '2020-01-01T00:00:00Z' });

    expect((await verifyLicenseKey(token, key.spkiBase64)).valid).toBe(true);
  });

  it('rejects malformed tokens', async () => {
    const key = await makeEphemeralKey();
    const token = await signPayload(key, VALID_PAYLOAD);
    const sig = token.split('.')[2];
    const malformed = [
      '',
      'not-a-token',
      `DV2.${token.split('.')[1]}.${sig}`, // prefijo desconocido
      `DV1.${token.split('.')[1]}`, // falta la firma
      `${token}.extra`, // parte de más
      `DV1..${sig}`, // payload vacío
      `DV1.!!!.${sig}`, // base64url inválido
      `DV1.${toB64Url(new TextEncoder().encode('esto no es json'))}.${sig}`,
      `DV1.${token.split('.')[1]}.${toB64Url(new Uint8Array(10))}`, // firma corta
    ];

    for (const bad of malformed) {
      expect((await verifyLicenseKey(bad, key.spkiBase64)).valid, bad).toBe(false);
    }
  });

  it('rejects signed payloads with incomplete or invalid fields', async () => {
    const key = await makeEphemeralKey();
    const badPayloads: unknown[] = [
      'solo-texto',
      ['lic-001'],
      { tier: 'pro', issuedAt: VALID_PAYLOAD.issuedAt }, // sin id
      { id: '', tier: 'pro', issuedAt: VALID_PAYLOAD.issuedAt }, // id vacío
      { id: '   ', tier: 'pro', issuedAt: VALID_PAYLOAD.issuedAt }, // id en blanco
      { id: 'lic-001', tier: 'free', issuedAt: VALID_PAYLOAD.issuedAt }, // tier no pro
      { id: 'lic-001', tier: 'pro' }, // sin issuedAt
      { id: 'lic-001', tier: 'pro', issuedAt: 'no-es-una-fecha' },
      { ...VALID_PAYLOAD, label: 42 }, // label no textual
    ];

    for (const payload of badPayloads) {
      const token = await signPayload(key, payload);
      expect((await verifyLicenseKey(token, key.spkiBase64)).valid, JSON.stringify(payload)).toBe(false);
    }
  });
});

describe('offline Ed25519 licensing — activation storage', () => {
  beforeEach(async () => {
    await resetDbConnectionForTests();
    await new Promise<void>((resolve) => {
      const req = indexedDB.deleteDatabase('duel-vault-db');
      req.onsuccess = () => resolve();
      req.onerror = () => resolve();
      req.onblocked = () => resolve();
    });
  });

  it('stores a valid activation and does not store an invalid one', async () => {
    const key = await makeEphemeralKey();
    const token = await signPayload(key, VALID_PAYLOAD);

    const rejected = await activateLicense('DV1.invalida.invalida', key.spkiBase64);
    expect(rejected.valid).toBe(false);
    expect(await getStoredLicense(key.spkiBase64)).toBeNull();

    const activated = await activateLicense(token, key.spkiBase64);
    expect(activated.valid).toBe(true);
    const stored = await getStoredLicense(key.spkiBase64);
    expect(stored?.payload.id).toBe('lic-001');
    expect(stored?.token).toBe(token);
    // Contra otra pública (la de desarrollo por defecto) ya no cuenta activa:
    // getStoredLicense re-verifica la firma, no confía en lo guardado.
    expect(await getStoredLicense()).toBeNull();
  });

  it('rotation: stored license goes stale under a new public key, is kept, and can be replaced', async () => {
    const oldKey = await makeEphemeralKey();
    const newKey = await makeEphemeralKey();
    const oldToken = await signPayload(oldKey, VALID_PAYLOAD);
    const newToken = await signPayload(newKey, { ...VALID_PAYLOAD, id: 'lic-002' });

    await activateLicense(oldToken, oldKey.spkiBase64);
    expect((await getStoredLicenseStatus(oldKey.spkiBase64)).state?.payload.id).toBe('lic-001');

    // Rotó la pública: no activa, pero tampoco borrada a lo bruto.
    const stale = await getStoredLicenseStatus(newKey.spkiBase64);
    expect(stale.state).toBeNull();
    expect(stale.stale).toBe(true);
    expect(await getStoredLicense(newKey.spkiBase64)).toBeNull();
    expect((await getStoredLicenseStatus(oldKey.spkiBase64)).state?.token).toBe(oldToken);

    // Reemplazo fallido conserva la anterior; el válido la sustituye.
    expect((await activateLicense('DV1.invalida.invalida', newKey.spkiBase64)).valid).toBe(false);
    expect((await getStoredLicenseStatus(oldKey.spkiBase64)).state?.token).toBe(oldToken);
    expect((await activateLicense(newToken, newKey.spkiBase64)).valid).toBe(true);
    const replaced = await getStoredLicenseStatus(newKey.spkiBase64);
    expect(replaced.stale).toBe(false);
    expect(replaced.state?.payload.id).toBe('lic-002');
  });

  it('deactivate clears the active license and is not reported as stale', async () => {
    const key = await makeEphemeralKey();
    await activateLicense(await signPayload(key, VALID_PAYLOAD), key.spkiBase64);
    expect(await getStoredLicense(key.spkiBase64)).not.toBeNull();

    await deactivateLicense();
    const status = await getStoredLicenseStatus(key.spkiBase64);
    expect(status.state).toBeNull();
    expect(status.stale).toBe(false);
    expect(await getStoredLicense(key.spkiBase64)).toBeNull();
  });

  it('corrupt stored value is stale (replaceable), not active and not a crash', async () => {
    await setAppState({
      key: 'license',
      value: { token: 42 } as never,
      updatedAt: Date.now(),
    });
    const status = await getStoredLicenseStatus();
    expect(status.state).toBeNull();
    expect(status.stale).toBe(true);
  });
});

// --- Flujo completo con los scripts locales (llaves efímeras en tmp) ---

const scriptsDir = fileURLToPath(new URL('../scripts/', import.meta.url));

interface ScriptResult {
  code: number;
  stdout: string;
  stderr: string;
}

function runScript(name: string, args: string[]): Promise<ScriptResult> {
  return runScriptPath(path.join(scriptsDir, name), args);
}

function runScriptPath(scriptPath: string, args: string[]): Promise<ScriptResult> {
  return new Promise((resolve) => {
    execFile(process.execPath, [scriptPath, ...args], (error, stdout, stderr) => {
      resolve({
        code: error ? (typeof error.code === 'number' ? error.code : 1) : 0,
        stdout,
        stderr,
      });
    });
  });
}

describe('license tooling scripts (gen + sign, ephemeral keys in tmp)', () => {
  let tmpDir: string;
  let keyFile: string;

  beforeAll(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'duel-vault-lic-test-'));
    keyFile = path.join(tmpDir, 'license-keypair.private.json');
  });

  afterAll(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('--help prints usage and creates nothing', async () => {
    const help = await runScript('gen-license-keys.mjs', ['--out', keyFile, '--help']);
    expect(help.code).toBe(0);
    expect(help.stdout).toContain('Uso:');
    expect(fs.existsSync(keyFile)).toBe(false);

    const signHelp = await runScript('sign-license.mjs', ['--help']);
    expect(signHelp.code).toBe(0);
    expect(signHelp.stdout).toContain('Uso:');
    expect(signHelp.stdout).not.toMatch(/^DV1\./m); // la ayuda menciona el formato, no emite llave
  });

  it('rejects unknown flags instead of treating them as data', async () => {
    const gen = await runScript('gen-license-keys.mjs', ['--out', keyFile, '--inventado']);
    expect(gen.code).not.toBe(0);
    expect(fs.existsSync(keyFile)).toBe(false);

    const sign = await runScript('sign-license.mjs', ['--inventado']);
    expect(sign.code).not.toBe(0);
    expect(sign.stdout).not.toContain('DV1.');
  });

  it('generates a keypair outside the repo and refuses to overwrite it', async () => {
    const gen = await runScript('gen-license-keys.mjs', ['--out', keyFile]);
    expect(gen.code).toBe(0);
    expect(fs.existsSync(keyFile)).toBe(true);
    if (process.platform !== 'win32') {
      expect(fs.statSync(keyFile).mode & 0o777).toBe(0o600);
    }
    const firstContent = fs.readFileSync(keyFile, 'utf8');
    const parsed = JSON.parse(firstContent) as Record<string, unknown>;
    expect(typeof parsed.publicKeySpkiBase64).toBe('string');
    expect(typeof parsed.privateKeyPkcs8Base64).toBe('string');
    // La privada nunca se imprime por consola.
    expect(gen.stdout).not.toContain(parsed.privateKeyPkcs8Base64 as string);
    expect(gen.stdout).toContain(parsed.publicKeySpkiBase64 as string);

    const again = await runScript('gen-license-keys.mjs', ['--out', keyFile]);
    expect(again.code).not.toBe(0);
    expect(fs.readFileSync(keyFile, 'utf8')).toBe(firstContent);
  });

  it('signs a license that verifyLicenseKey accepts (label + positional compat)', async () => {
    const keyData = JSON.parse(fs.readFileSync(keyFile, 'utf8')) as { publicKeySpkiBase64: string };

    const signed = await runScript('sign-license.mjs', ['--key', keyFile, '--allow-mismatch', '--label', 'Cliente prueba']);
    expect(signed.code).toBe(0);
    const token = signed.stdout.trim();
    expect(token.split('\n')).toHaveLength(1); // stdout = solo la llave
    const ok = await verifyLicenseKey(token, keyData.publicKeySpkiBase64);
    expect(ok.valid).toBe(true);
    expect(ok.payload?.tier).toBe('pro');
    expect(ok.payload?.label).toBe('Cliente prueba');

    // Compatibilidad: etiqueta posicional como antes.
    const positional = await runScript('sign-license.mjs', ['--key', keyFile, '--allow-mismatch', 'Cliente', 'posicional']);
    expect(positional.code).toBe(0);
    const okPositional = await verifyLicenseKey(positional.stdout.trim(), keyData.publicKeySpkiBase64);
    expect(okPositional.valid).toBe(true);
    expect(okPositional.payload?.label).toBe('Cliente posicional');
  });

  it('refuses to sign when the pair public key differs from the embedded one', async () => {
    // La pública efímera de tmp no es DEFAULT_LICENSE_PUBLIC_KEY_SPKI: sin
    // --allow-mismatch debe fallar ANTES de emitir (stdout sin llave).
    const refused = await runScript('sign-license.mjs', ['--key', keyFile, '--label', 'X']);
    expect(refused.code).not.toBe(0);
    expect(refused.stdout).not.toContain('DV1.');
    expect(refused.stderr).toContain('NO coincide');
    expect(refused.stderr).toContain('licensing.ts');
    expect(refused.stderr).toContain('--allow-mismatch');

    const allowed = await runScript('sign-license.mjs', ['--key', keyFile, '--allow-mismatch']);
    expect(allowed.code).toBe(0);
    expect(allowed.stdout.trim()).toMatch(/^DV1\./);
    expect(allowed.stderr).toContain('--allow-mismatch');
  });

  it('signs without --allow-mismatch when the embedded public key matches the pair', async () => {
    // Árbol copiado en tmp: mismo script, licensing.ts con la pública efímera.
    const keyData = JSON.parse(fs.readFileSync(keyFile, 'utf8')) as { publicKeySpkiBase64: string };
    const tree = path.join(tmpDir, 'tree');
    fs.mkdirSync(path.join(tree, 'scripts'), { recursive: true });
    fs.mkdirSync(path.join(tree, 'src', 'core'), { recursive: true });
    fs.copyFileSync(path.join(scriptsDir, 'sign-license.mjs'), path.join(tree, 'scripts', 'sign-license.mjs'));
    fs.writeFileSync(
      path.join(tree, 'src', 'core', 'licensing.ts'),
      `export const DEFAULT_LICENSE_PUBLIC_KEY_SPKI =\n  '${keyData.publicKeySpkiBase64}';\n`,
      'utf8',
    );
    const signed = await runScriptPath(path.join(tree, 'scripts', 'sign-license.mjs'), [
      '--key',
      keyFile,
      '--label',
      'Coincide',
    ]);
    expect(signed.code).toBe(0);
    expect(signed.stderr).not.toContain('NO coincide');
    const ok = await verifyLicenseKey(signed.stdout.trim(), keyData.publicKeySpkiBase64);
    expect(ok.valid).toBe(true);
    expect(ok.payload?.label).toBe('Coincide');
  });

  it('fails clearly when the key file is missing or corrupt', async () => {
    const missing = await runScript('sign-license.mjs', ['--key', path.join(tmpDir, 'no-existe.json')]);
    expect(missing.code).not.toBe(0);
    expect(missing.stdout).not.toContain('DV1.');
    expect(missing.stderr).toContain('gen-license-keys');

    const corruptFile = path.join(tmpDir, 'corrupta.json');
    fs.writeFileSync(corruptFile, '{"privateKeyPkcs8Base64": 123}', 'utf8');
    const corrupt = await runScript('sign-license.mjs', ['--key', corruptFile]);
    expect(corrupt.code).not.toBe(0);
    expect(corrupt.stdout).not.toContain('DV1.');
  });
});
