import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(rootDir, 'public', 'icons');
fs.mkdirSync(outDir, { recursive: true });

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function renderIconPng(size, safeScale = 0.72) {
  const stride = size * 4 + 1;
  const raw = Buffer.alloc(stride * size);
  const half = size / 2;
  const rOuter = half * safeScale;
  const rInner = rOuter * 0.56;

  for (let y = 0; y < size; y++) {
    const rowStart = y * stride;
    raw[rowStart] = 0; // filter None
    for (let x = 0; x < size; x++) {
      const px = rowStart + 1 + x * 4;
      const dx = x - half + 0.5;
      const dy = y - half + 0.5;
      const manhattan = Math.abs(dx) + Math.abs(dy);
      const dist = Math.hypot(dx, dy);

      // Base background #09090b
      let r = 9;
      let g = 9;
      let b = 11;

      // Subtle dark card frame circle
      if (dist <= rOuter * 1.08) {
        r = 24;
        g = 24;
        b = 27;
      }

      // Split diamond motif: top half amber (#f59e0b), bottom half emerald (#10b981)
      if (manhattan <= rOuter && manhattan >= rInner) {
        if (dy < -size * 0.015) {
          r = 245;
          g = 158;
          b = 11;
        } else if (dy > size * 0.015) {
          r = 16;
          g = 185;
          b = 129;
        } else {
          r = 244;
          g = 244;
          b = 245;
        }
      } else if (manhattan < rInner * 0.55) {
        // Center metallic core
        r = 228;
        g = 228;
        b = 231;
      }

      raw[px] = r;
      raw[px + 1] = g;
      raw[px + 2] = b;
      raw[px + 3] = 255;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

fs.writeFileSync(path.join(outDir, 'icon-192.png'), renderIconPng(192, 0.78));
fs.writeFileSync(path.join(outDir, 'icon-512.png'), renderIconPng(512, 0.78));
fs.writeFileSync(path.join(outDir, 'icon-maskable-512.png'), renderIconPng(512, 0.56));
fs.writeFileSync(path.join(outDir, 'apple-touch-icon-180.png'), renderIconPng(180, 0.76));

const iconSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <rect width="512" height="512" rx="96" fill="#09090b"/>
  <polygon points="256,64 448,248 378,248 256,128 134,248 64,248" fill="#f59e0b"/>
  <rect x="64" y="252" width="384" height="8" fill="#e4e4e7"/>
  <polygon points="256,448 448,264 378,264 256,384 134,264 64,264" fill="#10b981"/>
  <polygon points="256,204 308,256 256,308 204,256" fill="#e4e4e7"/>
</svg>
`;
fs.writeFileSync(path.join(outDir, 'icon.svg'), iconSvg, 'utf8');

console.log('Iconos PWA generados en public/icons/.');
