const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', { fatal: true });

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    crc = (CRC_TABLE[(crc ^ (data[i] ?? 0)) & 0xff] ?? 0) ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export interface ZipInputEntry {
  name: string;
  data: Uint8Array;
}

function assertSafeEntryName(name: string): void {
  if (!name || name.startsWith('/') || name.includes('..') || name.includes('\\')) {
    throw new Error(`Nombre de archivo inválido en respaldo ZIP: "${name}"`);
  }
}

export function createStoreZip(entries: ZipInputEntry[]): Uint8Array {
  const prepared = entries.map((entry) => {
    assertSafeEntryName(entry.name);
    const nameBytes = textEncoder.encode(entry.name);
    const sum = crc32(entry.data);
    return {
      nameBytes,
      data: entry.data,
      crc: sum,
      offset: 0,
    };
  });

  let localTotal = 0;
  let cdTotal = 0;
  for (const item of prepared) {
    localTotal += 30 + item.nameBytes.length + item.data.length;
    cdTotal += 46 + item.nameBytes.length;
  }

  const out = new Uint8Array(localTotal + cdTotal + 22);
  const view = new DataView(out.buffer);
  let pos = 0;

  for (const item of prepared) {
    item.offset = pos;
    view.setUint32(pos, 0x04034b50, true);
    view.setUint16(pos + 4, 20, true);
    view.setUint16(pos + 6, 0x0800, true); // UTF-8
    view.setUint16(pos + 8, 0, true); // STORE
    view.setUint16(pos + 10, 0, true);
    view.setUint16(pos + 12, 0x5421, true);
    view.setUint32(pos + 14, item.crc, true);
    view.setUint32(pos + 18, item.data.length, true);
    view.setUint32(pos + 22, item.data.length, true);
    view.setUint16(pos + 26, item.nameBytes.length, true);
    view.setUint16(pos + 28, 0, true);
    out.set(item.nameBytes, pos + 30);
    out.set(item.data, pos + 30 + item.nameBytes.length);
    pos += 30 + item.nameBytes.length + item.data.length;
  }

  const cdStart = pos;
  for (const item of prepared) {
    view.setUint32(pos, 0x02014b50, true);
    view.setUint16(pos + 4, 20, true);
    view.setUint16(pos + 6, 20, true);
    view.setUint16(pos + 8, 0x0800, true);
    view.setUint16(pos + 10, 0, true);
    view.setUint16(pos + 12, 0, true);
    view.setUint16(pos + 14, 0x5421, true);
    view.setUint32(pos + 16, item.crc, true);
    view.setUint32(pos + 20, item.data.length, true);
    view.setUint32(pos + 24, item.data.length, true);
    view.setUint16(pos + 28, item.nameBytes.length, true);
    view.setUint16(pos + 30, 0, true);
    view.setUint16(pos + 32, 0, true);
    view.setUint16(pos + 34, 0, true);
    view.setUint16(pos + 36, 0, true);
    view.setUint32(pos + 38, 0, true);
    view.setUint32(pos + 42, item.offset, true);
    out.set(item.nameBytes, pos + 46);
    pos += 46 + item.nameBytes.length;
  }

  const cdSize = pos - cdStart;
  view.setUint32(pos, 0x06054b50, true);
  view.setUint16(pos + 4, 0, true);
  view.setUint16(pos + 6, 0, true);
  view.setUint16(pos + 8, prepared.length, true);
  view.setUint16(pos + 10, prepared.length, true);
  view.setUint32(pos + 12, cdSize, true);
  view.setUint32(pos + 16, cdStart, true);
  view.setUint16(pos + 20, 0, true);

  return out;
}

export function readStoreZip(bytes: Uint8Array): Map<string, Uint8Array> {
  if (bytes.length < 22) {
    throw new Error('Archivo ZIP corrupto o truncado.');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  let eocdOffset = -1;
  const minSearch = Math.max(0, bytes.length - 22 - 65535);
  for (let i = bytes.length - 22; i >= minSearch; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      const commentLen = view.getUint16(i + 20, true);
      if (i + 22 + commentLen === bytes.length) {
        eocdOffset = i;
        break;
      }
    }
  }
  if (eocdOffset < 0) {
    throw new Error('Firma EOCD no encontrada: el archivo no es un ZIP válido.');
  }

  const entryCount = view.getUint16(eocdOffset + 10, true);
  const cdSize = view.getUint32(eocdOffset + 12, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  if (cdOffset + cdSize > eocdOffset) {
    throw new Error('Directorio central del ZIP fuera de rango.');
  }

  const result = new Map<string, Uint8Array>();
  let pos = cdOffset;

  for (let idx = 0; idx < entryCount; idx++) {
    if (pos + 46 > eocdOffset || view.getUint32(pos, true) !== 0x02014b50) {
      throw new Error('Entrada del directorio central ZIP inválida.');
    }
    const method = view.getUint16(pos + 10, true);
    if (method !== 0) {
      throw new Error(`Método de compresión ZIP no soportado (${method}); se esperaba STORE (0).`);
    }
    const expectedCrc = view.getUint32(pos + 16, true);
    const compSize = view.getUint32(pos + 20, true);
    const uncompSize = view.getUint32(pos + 24, true);
    if (compSize !== uncompSize) {
      throw new Error('Entrada ZIP inconsistente.');
    }
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const localHeaderOffset = view.getUint32(pos + 42, true);

    if (pos + 46 + nameLen + extraLen + commentLen > eocdOffset) {
      throw new Error('Entrada del directorio central ZIP truncada.');
    }

    const name = textDecoder.decode(bytes.subarray(pos + 46, pos + 46 + nameLen));
    assertSafeEntryName(name);

    if (localHeaderOffset + 30 > cdOffset || view.getUint32(localHeaderOffset, true) !== 0x04034b50) {
      throw new Error(`Cabecera local ZIP inválida para "${name}".`);
    }
    const lhNameLen = view.getUint16(localHeaderOffset + 26, true);
    const lhExtraLen = view.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + lhNameLen + lhExtraLen;
    const dataEnd = dataStart + uncompSize;
    if (dataEnd > cdOffset) {
      throw new Error(`Datos ZIP truncados para "${name}".`);
    }

    const payload = bytes.slice(dataStart, dataEnd);
    if (crc32(payload) !== expectedCrc) {
      throw new Error(`Checksum CRC32 inválido para "${name}".`);
    }
    result.set(name, payload);
    pos += 46 + nameLen + extraLen + commentLen;
  }

  return result;
}
