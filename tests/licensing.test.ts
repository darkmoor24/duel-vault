import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetDbConnectionForTests } from '../src/core/db';
import { activateLicense, getStoredLicense, verifyLicenseKey } from '../src/core/licensing';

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

describe('offline Ed25519 licensing', () => {
  beforeEach(async () => {
    await resetDbConnectionForTests();
    await new Promise<void>((resolve) => {
      const req = indexedDB.deleteDatabase('duel-vault-db');
      req.onsuccess = () => resolve();
      req.onerror = () => resolve();
      req.onblocked = () => resolve();
    });
  });

  it('verifies valid Ed25519 token, rejects tampered payload/signature, and stores activation', async () => {
    const keyPair = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
    const spkiBase64 = toBase64(await crypto.subtle.exportKey('spki', keyPair.publicKey));

    const payload = { id: 'lic-001', tier: 'pro' as const, issuedAt: '2026-12-05T00:00:00Z' };
    const body = `DV1.${toB64Url(new TextEncoder().encode(JSON.stringify(payload)))}`;
    const sig = await crypto.subtle.sign(
      'Ed25519',
      keyPair.privateKey,
      new TextEncoder().encode(body),
    );
    const validToken = `${body}.${toB64Url(sig)}`;

    const ok = await verifyLicenseKey(validToken, spkiBase64);
    expect(ok.valid).toBe(true);
    expect(ok.payload?.id).toBe('lic-001');

    // Tampered payload
    const fakePayload = `DV1.${toB64Url(
      new TextEncoder().encode(JSON.stringify({ ...payload, id: 'hacked' })),
    )}.${validToken.split('.')[2]}`;
    expect((await verifyLicenseKey(fakePayload, spkiBase64)).valid).toBe(false);

    // Malformed token
    expect((await verifyLicenseKey('not-a-token', spkiBase64)).valid).toBe(false);

    // Persists activation in IndexedDB
    const activated = await activateLicense(validToken, spkiBase64);
    expect(activated.valid).toBe(true);
    const stored = await getStoredLicense();
    expect(stored?.payload.id).toBe('lic-001');
  });
});
