// Adaptador WASM single-thread para WebKit (specs §4.5).
// Copia a public/ml/ únicamente los archivos del backend WASM que trae la
// versión instalada de onnxruntime-web. El worker fija
// ort.env.wasm.numThreads = 1, simd = true, proxy = false, así la ejecución
// es de un solo hilo aunque el paquete distribuya el binario threaded.
// No toca ningún dataset de imágenes: eso es flujo local del usuario.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ortDir = path.join(rootDir, 'node_modules', 'onnxruntime-web', 'dist');
const outDir = path.join(rootDir, 'public', 'ml');

// Archivos del backend WASM, en orden de preferencia. Las versiones de
// onnxruntime-web cambian los nombres (p. ej. 1.31 solo distribuye el
// binario threaded SIMD); se copia lo que exista, nunca se inventa un archivo.
const CANDIDATES = [
  'ort-wasm-simd.wasm',
  'ort-wasm-simd.mjs',
  'ort-wasm-simd-threaded.wasm',
  'ort-wasm-simd-threaded.mjs',
  'ort-wasm.wasm',
  'ort-wasm.mjs',
];

fs.mkdirSync(outDir, { recursive: true });

const copied = [];
const missing = [];
for (const file of CANDIDATES) {
  const src = path.join(ortDir, file);
  if (!fs.existsSync(src)) {
    missing.push(file);
    continue;
  }
  const dest = path.join(outDir, file);
  const srcStat = fs.statSync(src);
  const destExists = fs.existsSync(dest);
  const destStat = destExists ? fs.statSync(dest) : null;
  if (!destStat || destStat.size !== srcStat.size || destStat.mtimeMs < srcStat.mtimeMs) {
    fs.copyFileSync(src, dest);
  }
  copied.push(file);
}

if (copied.length === 0) {
  throw new Error(
    'No se encontró ningún binario WASM de onnxruntime-web en node_modules. Ejecuta npm install primero.',
  );
}

console.log(`WASM ML listo en public/ml/ (${copied.join(', ')}).`);
if (missing.length > 0) {
  console.log(`No distribuidos por esta versión de onnxruntime-web (omitidos): ${missing.join(', ')}.`);
}
console.log(
  'Nota: si solo existe el binario threaded, verifica en iOS Safari que instancie con numThreads=1 sin COOP/COEP; ' +
    'ver public/ml/README.md.',
);
