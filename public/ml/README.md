# Assets ML locales (`public/ml/`)

Estos archivos **no están en el repo a propósito**: son el flujo local del
usuario (dataset de +13k imágenes, modelos y WASM). Se generan/copian en
local y se sirven desde el mismo origen. Si falta alguno en runtime, el
escáner lo dice con un mensaje claro y sigue en modo solo-hash.

## Archivos esperados

| Archivo | Origen local | Uso |
|---|---|---|
| `latin_PP-OCRv3_rec.onnx` | Conversión a ONNX del modelo Paddle latino (ver abajo) | OCR del título en `scanner.worker.ts` |
| `latin_dict.txt` | PaddleOCR oficial, `release/2.8`, `ppocr/utils/dict/latin_dict.txt` (185 líneas) | Mapa de clases del OCR |
| `art_hashes.bin` | Generado en local con `ml/build_art_hashes.py` | Galería de dHash 64 bits (`BigUint64Array`) |
| `art_hash_index.json` | Generado en local con `ml/build_art_hashes.py` | `[{image_id, card_id, name}]`, mismo orden que el `.bin` |
| `ort-wasm-simd*.wasm` / `.mjs` | Copiados con `npm run setup:ml` (`scripts/copy-ml-assets.mjs`) | Backend WASM de onnxruntime-web |
| `set_codes.json` | Generado con `ml/build_set_codes.py` | Búsqueda por código de carta |
| `card_catalog.json` + `card_catalog_N.json` | Generado con `ml/build_card_catalog.py` | Catálogo completo del creador de mazos, partido en 4; carga perezosa, no precache |

## Corrección importante: el modelo latino NO es `latin_PP-OCRv4_rec`

Verificado contra las fuentes oficiales de PaddleOCR (listas de modelos
`release/2.7/2.8/2.9` y configs `PP-OCRv4/`): **`latin_PP-OCRv4_rec` no
existe**. El modelo latino de la era v4 es **`latin_PP-OCRv3_rec`**
(`latin_PP-OCRv3_rec_infer.tar` en el CDN oficial, 200; el v4 latino da
404). En v5 el latino es `latin_PP-OCRv5_rec`. El worker prueba primero
`latin_PP-OCRv3_rec.onnx` y luego `latin_PP-OCRv4_rec.onnx` por si el
usuario ya tiene ese nombre en local.

Además, PaddleOCR **no distribuye `.onnx` oficial**: distribuye el grafo
Paddle (`.tar` con `inference.pdmodel` / `inference.pdiparams`) y el `.onnx`
se obtiene convirtiendo con Paddle2ONNX. Las conversiones que circulan
(RapidOCR/ModelScope) están verificadas por SHA contra su `default_models.yaml`.

## Formato verificado del modelo (latin v3 rec, inspección del ONNX)

- Entrada: `x`, `[N, 3, H, W]` dinámica, `float32`.
- Salida: `softmax_2.tmp_0`, `[N, T, 187]`, `float32`, con `T = W/8`.
  La salida ya es softmax, no logits crudos (el argmax CTC es el mismo).
- Clases: **187 = 1 blank (índice 0) + 185 del dict + 1 espacio extra**
  (`use_space_char: true`; el dict ya empieza por `' '`, así que el espacio
  queda duplicado en los índices 1 y 186).
- Preproceso (código oficial `predict_rec.py` / `resize_norm_img`):
  altura fija **48px** manteniendo aspect ratio, normalización a
  **[-1, 1]** (`/255`, `-0.5`, `/0.5`). **BGR, no RGB**: la inferencia
  oficial lee con `cv2.imread` (BGR) y no convierte a RGB; el canvas del
  navegador es RGB, así que `preprocessTitle` permuta R↔B.
- El worker rechaza el modelo si `numClasses != len(dict) + 1` (187 para
  latin v3), en vez de devolver texto basura.

## WASM en iOS Safari (pendiente de verificar en dispositivo)

`scripts/copy-ml-assets.mjs` copia el backend WASM que trae la versión
instalada de `onnxruntime-web`. La 1.31.1 solo distribuye el binario
**threaded SIMD** (`ort-wasm-simd-threaded.wasm/.mjs`); no trae un
`ort-wasm-simd.wasm` single-thread. El worker fija `numThreads = 1`,
`simd = true`, `proxy = false`, pero hay que verificar en iOS Safari que
el binario threaded instancie sin COOP/COEP. Si no instancia, las opciones
son fijar una versión de `onnxruntime-web` que distribuya el wasm
single-thread, o servir con COOP/COEP (fuera del alcance de este cambio).

## Generar los hashes (local, sin descargas)

```sh
python3 ml/build_art_hashes.py \
  --images-dir ml/dataset/cropped \
  --cardinfo ml/dataset/cardinfo.json \
  --out-bin public/ml/art_hashes.bin \
  --out-index public/ml/art_hash_index.json
```

El script trabaja solo sobre el dataset local; no descarga las 13k
imágenes. Ver su docstring para el formato exacto y la correspondencia
de la ROI de arte con `image_url_cropped`.


## Generar el catálogo del creador de mazos

```powershell
python ml/build_card_catalog.py
```

Descarga los datos de cartas una vez y toma los nombres en español de
`public/ml/art_hash_index.json` si existe; si no, de
`ml/dataset/catalog_es.json`. El resultado queda en
`public/ml/card_catalog.json` (manifiesto) y `card_catalog_0.json` a
`card_catalog_3.json` (partes de ~1.5 MB, porque un solo JSON de ~6 MB
no se puede publicar por el conector), son locales y no se suben al
repo. La app los
carga solo al abrir **Crear con catálogo** y lo guarda en caché runtime.
Las ilustraciones en línea son opcionales: solo se piden las que se ven
o están en mazos, nunca todo el catálogo.
