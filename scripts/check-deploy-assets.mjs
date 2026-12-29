// Verifica que dist/ml/ tenga todos los assets ML antes de publicar.
// Si falta alguno, el deploy se detiene con un mensaje claro en vez de
// subir un sitio donde el escaner dice "galeria no instalada".
// Uso: node scripts/check-deploy-assets.mjs
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const mlDir = join(root, 'dist', 'ml');

// Archivo, para que sirve, y como conseguirlo si falta.
const REQUIRED = [
  {
    file: 'art_hashes.bin',
    what: 'galeria de hashes (huellas del arte)',
    how: 'python ml/build_art_hashes.py',
  },
  {
    file: 'art_hash_index.json',
    what: 'indice de la galeria (nombres EN + ES)',
    how: 'python ml/build_art_hashes.py',
  },
  {
    file: 'latin_PP-OCRv3_rec.onnx',
    what: 'modelo OCR',
    how: 'descargar desde Hugging Face (ver guia, Paso 3)',
  },
  {
    file: 'latin_dict.txt',
    what: 'diccionario del modelo OCR',
    how: 'descargar desde Hugging Face (ver guia, Paso 3)',
  },
  {
    file: 'card_catalog.json',
    what: 'catalogo completo para crear mazos',
    how: 'python ml/build_card_catalog.py',
  },
  {
    file: 'set_codes.json',
    what: 'busqueda por set code (ej. LAVD-ENS10)',
    how: 'copiar el archivo entregado a public/ml/ o correr python ml/build_set_codes.py',
  },
];

const missing = [];
for (const { file, what } of REQUIRED) {
  const p = join(mlDir, file);
  const ok = existsSync(p) && statSync(p).isFile() && statSync(p).size > 0;
  console.log(`${ok ? 'OK     ' : 'FALTA  '} dist/ml/${file}  (${what})`);
  if (!ok) missing.push({ file, what, how: REQUIRED.find((r) => r.file === file).how });
}

// El catálogo va partido: el manifiesto lista las partes que deben existir.
try {
  const manifest = JSON.parse(readFileSync(join(mlDir, 'card_catalog.json'), 'utf8'));
  for (const part of manifest.parts ?? []) {
    const p = join(mlDir, part.file);
    const ok = existsSync(p) && statSync(p).isFile() && statSync(p).size > 0;
    console.log(`${ok ? 'OK     ' : 'FALTA  '} dist/ml/${part.file}  (parte del catalogo)`);
    if (!ok) {
      missing.push({ file: part.file, what: 'parte del catalogo', how: 'python ml/build_card_catalog.py' });
    }
  }
} catch {
  // Sin manifiesto legible ya quedó reportado arriba como faltante.
}

if (missing.length > 0) {
  console.log('');
  console.log('El deploy se detiene: faltan archivos ML en dist/ml/.');
  console.log('Esos archivos viven en public/ml/ (local, no se suben al repo).');
  console.log('Para cada archivo faltante:');
  for (const m of missing) {
    console.log(`  - ${m.file}: ${m.how}`);
  }
  console.log('Despues vuelve a correr: npm run deploy');
  process.exit(1);
}

console.log('');
console.log('Assets ML completos en dist/ml/. Listo para publicar.');
