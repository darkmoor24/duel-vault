# Plan: catálogo unificado EN + ES (nombres en español)

## El problema

La API de YGOPRODeck **no tiene español**. Verificado en vivo (2026-12-10):
`language=es` devuelve error; solo acepta `'fr', 'de', 'it' o 'pt'`.
La fuente de nombres ES es **Yugipedia**: cada carta trae el nombre oficial
de su impresión en español en el campo `es_name` del infobox.

## Los dos catálogos

| | Catálogo EN (canónico) | Nombres ES |
|---|---|---|
| Fuente | YGOPRODeck API (`cardinfo.php`) | Yugipedia (MediaWiki API) |
| Archivo local | `ml/dataset/catalog.json` | `ml/dataset/es_names_cache.json` (caché) |
| Forma | `[{image_id, card_id, name}]` | `{nombre_EN: {name_es, dbid, status}}` |
| Clave | `card_id` (passcode) + `name` EN | nombre EN (título de página) |

**Clave de unión: el nombre en inglés exacto.** El `database_id` de Yugipedia
NO sirve para unir: es el id de la base oficial (yugioh-card.com), distinto
del `id` de YGOPRODeck (passcode de 8 dígitos). Ej. Dark Magician:
YGOPRODeck `46986414`, Yugipedia `database_id 4041`. Solo se guarda como
diagnóstico.

## Catálogo unificado

Archivo: `ml/dataset/catalog_es.json` (lo genera `ml/merge_es_names.py`).

```json
[{ "image_id": 93332803, "card_id": 93332803,
   "name": "Dogoran, the Mad Flame Kaiju",
   "name_es": "Dogoran, el Kaiju de la Llama Loca" }]
```

- Mismo orden y mismos campos que el catálogo base + `name_es`
  (`string` o `null` si Yugipedia no tiene nombre ES para esa carta).
- El `name` en inglés NO cambia: es la clave canónica. El catálogo base
  nunca se modifica (el script escribe un archivo nuevo).
- Cobertura medida en muestra de 150 cartas (2026-12-10): **146/150 (97,3%)**
  tienen `es_name`. El ~3% restante (ej. `Finger Game`, `Mech Bass`,
  `Shining Draw`) son cartas sin impresión ES o sin el campo lleno:
  quedan en `null` y la app muestra inglés.

## ¿Nuevos hashes o .bin? NO

El dHash se calcula **solo de los píxeles del arte**; el nombre es solo una
etiqueta del índice. Re-correr `build_art_hashes.py` con el catálogo
unificado produce un `art_hashes.bin` **byte-idéntico** (verificable con
checksum antes/después). No se re-descarga ninguna imagen ni se generan
hashes nuevos. Lo único que cambia es `art_hash_index.json`, que gana el
campo `name_es` (ya implementado en `build_art_hashes.py`).

## Flujo completo

```powershell
cd <repo>
python ml/merge_es_names.py            # ~4-5 min, reanudable (caché)
python ml/build_art_hashes.py --cardinfo ml/dataset/catalog_es.json
npm run build                           # y redesplegar si aplica
```

`merge_es_names.py` consulta Yugipedia en lotes de 50 títulos (solo la
sección 0 del wikitext, donde va el infobox), 0,3 s entre llamadas,
`maxlag=5` y reintentos. El caché (`es_names_cache.json`) guarda lo
avanzado: si se interrumpe, re-correr reanuda donde quedó.

## Paso siguiente (app, implementado 2026-12-10)

El índice con `name_es` ya se lee y se muestra:

1. `src/scanner/types.ts`: `ArtHashEntry` y `HashMatch` ganan `nameEs`
   (opcional: los índices viejos no lo traen) y el helper
   `displayCardName(name, nameEs)` = `nameEs ?? name`.
2. `src/scanner/pipeline.ts`: `loadHashGallery()` pasa `name_es` a las
   entradas; `findTopKHashes` y `matchTitleFuzzy` propagan `nameEs`;
   las entradas fuzzy llevan `normalizedEs` del `nameEs`, así un título
   OCR en español también casa.
3. `src/scanner/CardScannerModal.tsx`: Top 3, info y confirmación
   muestran `nameEs ?? name`. Prioridad de lo que se ve: **alias del
   usuario > `name_es` de Yugipedia > inglés**. El inglés sigue siendo
   la clave canónica para vincular con la colección y guardar: al guardar
   una carta nueva, el `name` es el canónico EN y el ES visible se añade
   como alias (si el usuario editó el campo a mano, su texto manda).
4. Verificar con una carta física con nombre ES (ej. Dogoran) y con una
   sin `name_es` (debe seguir mostrando inglés sin romperse).
