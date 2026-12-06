import { describe, expect, it } from 'vitest';
import { createStoreZip, readStoreZip } from '../src/core/zip';

describe('zip STORE writer/reader', () => {
  it('round-trips UTF-8 JSON and binary JPEG-like payloads', () => {
    const manifestBytes = new TextEncoder().encode(
      JSON.stringify({ name: 'Dragón Blanco · Año 1', backupVersion: 1 }),
    );
    const imgBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 0xff, 0xd9]);

    const zipped = createStoreZip([
      { name: 'manifest.json', data: manifestBytes },
      { name: 'media/card-1.jpg', data: imgBytes },
    ]);

    const extracted = readStoreZip(zipped);
    expect(extracted.size).toBe(2);
    expect(new TextDecoder().decode(extracted.get('manifest.json'))).toContain('Dragón Blanco');
    expect(Array.from(extracted.get('media/card-1.jpg') ?? [])).toEqual(Array.from(imgBytes));
  });

  it('rejects corrupted CRC32 bytes', () => {
    const zipped = createStoreZip([{ name: 'a.txt', data: new TextEncoder().encode('hello') }]);
    const copy = new Uint8Array(zipped);
    // Flip a byte inside the stored file payload (offset 30 + 'a.txt'.length = 35)
    copy[35] = (copy[35] ?? 0) ^ 0xff;
    expect(() => readStoreZip(copy)).toThrow(/CRC32/);
  });

  it('rejects truncated archives', () => {
    const zipped = createStoreZip([{ name: 'a.txt', data: new TextEncoder().encode('hello') }]);
    expect(() => readStoreZip(zipped.slice(0, 18))).toThrow();
  });
});
