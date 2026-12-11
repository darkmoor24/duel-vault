import { getAppState, setAppState } from './db';
import type { LicensePayload, LicenseState } from './types';

// Clave pública Ed25519 de desarrollo (SPKI base64).
// Antes de vender, genera tu par de llaves propio con `node scripts/gen-license-keys.mjs`
// y reemplaza esta constante con tu clave pública de producción.
export const DEFAULT_LICENSE_PUBLIC_KEY_SPKI =
  'MCowBQYDK2VwAyEAtR+f7R6vN3K3vN0k8sZ3S6z4M3sP8vN7q0t5r8m8w3g=';

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function fromBase64Url(input: string): Uint8Array {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((input.length + 3) % 4);
  return fromBase64(padded);
}

function fromBase64(input: string): Uint8Array {
  const binary = atob(input);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

export interface LicenseVerifyResult {
  valid: boolean;
  payload?: LicensePayload;
  error?: string;
}

function isLicensePayload(value: unknown): value is LicensePayload {
  return (
    !!value &&
    typeof value === 'object' &&
    typeof (value as LicensePayload).id === 'string' &&
    (value as LicensePayload).tier === 'pro' &&
    typeof (value as LicensePayload).issuedAt === 'string'
  );
}

export async function verifyLicenseKey(
  token: string,
  publicKeySpkiBase64: string = DEFAULT_LICENSE_PUBLIC_KEY_SPKI,
): Promise<LicenseVerifyResult> {
  const trimmed = token.trim();
  const parts = trimmed.split('.');
  if (parts.length !== 3 || parts[0] !== 'DV1' || !parts[1] || !parts[2]) {
    return { valid: false, error: 'Formato de clave inválido (debe iniciar con DV1.).' };
  }

  const signingInput = `DV1.${parts[1]}`;
  let sigBytes: Uint8Array;
  let payloadBytes: Uint8Array;
  try {
    payloadBytes = fromBase64Url(parts[1]);
    sigBytes = fromBase64Url(parts[2]);
  } catch {
    return { valid: false, error: 'Clave corrupta o mal codificada.' };
  }

  if (sigBytes.length !== 64) {
    return { valid: false, error: 'Longitud de firma Ed25519 inválida.' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(textDecoder.decode(payloadBytes));
  } catch {
    return { valid: false, error: 'Payload JSON inválido en la clave.' };
  }

  if (!isLicensePayload(parsed)) {
    return { valid: false, error: 'Campos de licencia incompletos.' };
  }

  try {
    const spki = fromBase64(publicKeySpkiBase64);
    const key = await crypto.subtle.importKey(
      'spki',
      toArrayBuffer(spki),
      { name: 'Ed25519' },
      false,
      ['verify'],
    );
    const ok = await crypto.subtle.verify(
      'Ed25519',
      key,
      toArrayBuffer(sigBytes),
      textEncoder.encode(signingInput),
    );
    if (!ok) {
      return { valid: false, error: 'Firma digital inválida.' };
    }
    return { valid: true, payload: parsed };
  } catch (err) {
    return {
      valid: false,
      error: err instanceof Error ? err.message : 'Error verificando firma Ed25519.',
    };
  }
}

export async function getStoredLicense(): Promise<LicenseState | null> {
  const entry = await getAppState('license');
  return entry?.key === 'license' ? entry.value : null;
}

export async function activateLicense(
  token: string,
  publicKeySpkiBase64: string = DEFAULT_LICENSE_PUBLIC_KEY_SPKI,
): Promise<LicenseVerifyResult & { state?: LicenseState }> {
  const result = await verifyLicenseKey(token, publicKeySpkiBase64);
  if (!result.valid || !result.payload) {
    return result;
  }
  const state: LicenseState = {
    token: token.trim(),
    payload: result.payload,
    activatedAt: Date.now(),
  };
  await setAppState({ key: 'license', value: state, updatedAt: Date.now() });
  return { ...result, state };
}
