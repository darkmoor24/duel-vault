import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(rootDir, 'public', 'ocr');

const ASSETS = [
  {
    src: path.join(rootDir, 'node_modules', 'tesseract.js', 'dist', 'worker.min.js'),
    dest: path.join(outDir, 'worker.min.js'),
  },
  {
    src: path.join(rootDir, 'node_modules', 'tesseract.js', 'dist', 'worker.min.js.LICENSE.txt'),
    dest: path.join(outDir, 'worker.min.js.LICENSE.txt'),
  },
  {
    src: path.join(rootDir, 'node_modules', 'tesseract.js-core', 'tesseract-core-simd-lstm.wasm.js'),
    dest: path.join(outDir, 'tesseract-core-simd-lstm.wasm.js'),
  },
  {
    src: path.join(rootDir, 'node_modules', 'tesseract.js-core', 'tesseract-core-lstm.wasm.js'),
    dest: path.join(outDir, 'tesseract-core-lstm.wasm.js'),
  },
  {
    src: path.join(rootDir, 'node_modules', '@tesseract.js-data', 'eng', '4.0.0_best_int', 'eng.traineddata.gz'),
    dest: path.join(outDir, 'eng.traineddata.gz'),
  },
];

fs.mkdirSync(outDir, { recursive: true });

let copied = 0;
for (const item of ASSETS) {
  if (!fs.existsSync(item.src)) {
    throw new Error(`Falta asset OCR requerido: ${item.src}`);
  }
  const srcStat = fs.statSync(item.src);
  const destExists = fs.existsSync(item.dest);
  const destStat = destExists ? fs.statSync(item.dest) : null;
  if (!destStat || destStat.size !== srcStat.size || destStat.mtimeMs < srcStat.mtimeMs) {
    fs.copyFileSync(item.src, item.dest);
    copied++;
  }
}

console.log(`OCR self-hosted assets listos en public/ocr/ (${copied} actualizados, ${ASSETS.length} total).`);
