#!/usr/bin/env python3
"""Genera public/ml/art_hashes.bin + art_hash_index.json (dHash 64 bits).

Trabaja UNICAMENTE contra el dataset LOCAL del usuario (las +13k imagenes
recortadas y el volcado local de cardinfo de YGOPRODeck). NO descarga nada:
ni imagenes ni cardinfo. El dataset local no esta en el repo a proposito y
tampoco lo estaran estos archivos generados (son grandes y se regeneran).

Entradas (locales, flujo existente del usuario):
  --images-dir  Directorio con las imagenes ya recortadas
                (image_url_cropped): <image_id>.jpg/.png/.jpeg
  --cardinfo    Volcado JSON local con el mapeo image_id -> (card_id, name).
                Acepta TRES formas (se detecta por el contenido, no por el
                nombre del archivo):
                1. Volcado de la API: {"data": [{"id": <card_id>, "name": ...,
                   "card_images": [{"id": <image_id>, ...}]}]}
                2. Lista de cartas de la API: [{"id": ..., "name": ...,
                   "card_images": [...]}]  (sin la envoltura "data")
                3. Catalogo de 01_download_dataset.py
                   (ml/dataset/catalog.json): [{"image_id": ..., "card_id": ...,
                   "name": ...}]  (sin "card_images")
                La forma 3 es la recomendada si ya la tienes: es el mapeo
                exacto que uso tu descarga de imagenes. Si el catalogo es
                el UNIFICADO (ml/dataset/catalog_es.json, generado por
                ml/merge_es_names.py), cada entrada trae ademas `name_es`
                (nombre oficial en espanol de Yugipedia, o null) y se pasa
                tal cual al indice. Las formas 1 y 2 no tienen espanol:
                su `name_es` queda en null.

                Tipo de carta (item 7, zona por defecto Main/Extra): si la
                entrada trae `type` (campo de la API, ej. "Fusion Monster",
                "Spell Card") o `card_type`, se pasa al indice como `type`,
                junto a `name_es` en la forma unificada. El catalogo base
                NO trae ese campo (solo {image_id, card_id, name} +
                name_es): se anade con ml/enrich_catalog_type.py, que lo
                cruza desde el cardinfo local por card_id sin tocar
                name_es, y despues se re-corre este script. Sin `type`,
                queda en null y la app usa Main por defecto. El .bin no
                cambia: el tipo es solo etiqueta.

Salidas (mismo orden en ambos archivos):
  --out-bin     Binario plano de uint64 little-endian (BigUint64Array en TS)
  --out-index   JSON [{image_id, card_id, name, name_es, type}]

  NOTA: el nombre es solo una etiqueta del indice. El dHash se calcula
  SOLO de los pixeles del arte, asi que cambiar nombres (o anadir
  name_es) NO cambia el .bin: re-correr este script con el catalogo
  unificado produce un art_hashes.bin byte-identico (verificable con
  checksum antes/despues). No hacen falta hashes nuevos.

Algoritmo (debe coincidir BIT A BIT con computeArtHash en
src/scanner/pipeline.ts; si cambia aqui, cambia alli):
  1. Gris, resize a 9x8 con filtro BOX (promedio por celda).
  2. Bit i (fila y, columna x, i = y*8+x) = 1 si el pixel de la derecha
     es mas claro que el de la izquierda.

Notas de correspondencia con la camara (specs 4.1/4.2/5.2):
  - La ROI de arte de la camara es top 21.8%, height 44.6%, left 13.8%,
    width 72.4% sobre el marco 59:86, sin el borde gris/dorado del arte.
  - image_url_cropped YA es solo el arte, sin marco ni texto, asi que no
    se recorta de nuevo: el hash se calcula sobre la imagen recortada tal
    cual. Ojo: el cropped de YGOPRODeck es cuadrado (624x624) mientras la
    ROI de camara es ~1.11:1; el dHash redimensiona ambas a 9x8, asi que la
    diferencia de aspecto se absorbe y la distancia de Hamming para la
    misma carta queda baja, pero no esperes distancia exactamente 0.
  - Algunas cartas no tienen image_url_cropped en la API: esas imagenes
    simplemente no estan en el dataset local y se saltan (se avisa).

Uso:
  python3 ml/build_art_hashes.py \
    --images-dir ml/dataset/cropped \
    --cardinfo ml/dataset/cardinfo.json \
    --out-bin public/ml/art_hashes.bin \
    --out-index public/ml/art_hash_index.json

Requiere: Pillow (pip install pillow).
"""

import argparse
import json
import struct
import sys
from pathlib import Path

try:
    from PIL import Image
except ImportError:
    print("Falta Pillow: pip install pillow", file=sys.stderr)
    raise SystemExit(1)

EXTENSIONS = (".jpg", ".jpeg", ".png")


def dhash_64(path: Path) -> int:
    """dHash de 64 bits, mismo algoritmo que src/scanner/pipeline.ts."""
    with Image.open(path) as im:
        gray = im.convert("L").resize((9, 8), Image.BOX)
        pixels = list(gray.getdata())
    h = 0
    for y in range(8):
        for x in range(8):
            left = pixels[y * 9 + x]
            right = pixels[y * 9 + x + 1]
            if right > left:
                h |= 1 << (y * 8 + x)
    return h


def find_local_image(images_dir: Path, image_id: int) -> Path | None:
    for ext in EXTENSIONS:
        candidate = images_dir / f"{image_id}{ext}"
        if candidate.is_file():
            return candidate
    return None


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--images-dir", default="ml/dataset/cropped")
    parser.add_argument("--cardinfo", default="ml/dataset/cardinfo.json")
    parser.add_argument("--out-bin", default="public/ml/art_hashes.bin")
    parser.add_argument("--out-index", default="public/ml/art_hash_index.json")
    parser.add_argument("--limit", type=int, default=0, help="0 = sin limite (pruebas)")
    args = parser.parse_args()

    images_dir = Path(args.images_dir)
    cardinfo_path = Path(args.cardinfo)
    if not images_dir.is_dir():
        print(f"No existe el dataset local: {images_dir}", file=sys.stderr)
        print("Este script no descarga imagenes; usa tu flujo local existente.", file=sys.stderr)
        return 1
    if not cardinfo_path.is_file():
        print(f"No existe el volcado local de cardinfo: {cardinfo_path}", file=sys.stderr)
        return 1

    with cardinfo_path.open(encoding="utf-8") as fh:
        cardinfo = json.load(fh)

    def card_type_of(item: dict) -> str | None:
        value = item.get("type") or item.get("card_type")
        return str(value) if value else None

    # Normalizar a una lista de (image_id, card_id, name, name_es, type). OJO: no se puede
    # escribir cardinfo.get("data", ...) aqui, porque si cardinfo es una
    # lista (formas 2 y 3) la lista no tiene .get y Python falla ANTES de
    # evaluar el valor por defecto. Primero se pregunta el tipo y despues
    # se lee el contenido.
    triples: list[tuple[int, int, str, str | None, str | None]] = []
    if isinstance(cardinfo, list):
        for item in cardinfo:
            if not isinstance(item, dict):
                continue
            if "image_id" in item:
                # Forma 3: catalogo de 01_download_dataset.py (o el unificado
                # catalog_es.json, que ademas trae name_es).
                name_es = item.get("name_es")
                triples.append(
                    (int(item["image_id"]), int(item["card_id"]), str(item.get("name", "")),
                     str(name_es) if name_es else None, card_type_of(item))
                )
            else:
                # Forma 2: lista de cartas de la API
                for img in item.get("card_images", []) or []:
                    if img.get("id") is not None:
                        triples.append((int(img["id"]), int(item["id"]), str(item.get("name", "")), None,
                                        card_type_of(item)))
    elif isinstance(cardinfo, dict):
        # Forma 1: volcado de la API {"data": [...]}
        for card in cardinfo.get("data", []) or []:
            for img in card.get("card_images", []) or []:
                if img.get("id") is not None:
                    triples.append((int(img["id"]), int(card["id"]), str(card.get("name", "")), None,
                                card_type_of(card)))
    else:
        print(f"Formato no reconocido en {cardinfo_path}: se esperaba un objeto o una lista.", file=sys.stderr)
        return 1

    entries = []
    hashes = []
    missing = 0
    for image_id, card_id, name, name_es, card_type in triples:
        local = find_local_image(images_dir, image_id)
        if local is None:
            # Sin image_url_cropped (o sin archivo local): se salta.
            missing += 1
            continue
        try:
            h = dhash_64(local)
        except Exception as exc:  # imagen corrupta: saltar, no abortar
            print(f"Aviso: no se pudo hashear {local}: {exc}", file=sys.stderr)
            missing += 1
            continue
        hashes.append(h)
        entries.append({"image_id": image_id, "card_id": card_id, "name": name,
                        "name_es": name_es, "type": card_type})
        if args.limit and len(entries) >= args.limit:
            break

    out_bin = Path(args.out_bin)
    out_index = Path(args.out_index)
    out_bin.parent.mkdir(parents=True, exist_ok=True)
    out_index.parent.mkdir(parents=True, exist_ok=True)
    with out_bin.open("wb") as fh:
        for h in hashes:
            fh.write(struct.pack("<Q", h))
    with out_index.open("w", encoding="utf-8") as fh:
        json.dump(entries, fh, ensure_ascii=False, indent=1)

    print(f"{len(entries)} hashes -> {out_bin} ({out_bin.stat().st_size} bytes) + {out_index}")
    with_type = sum(1 for e in entries if e["type"])
    print(f"Entradas con type: {with_type}/{len(entries)}"
          + ("" if with_type else " (el catalogo no trae type/card_type: zona por defecto Main)"))
    if missing:
        print(f"{missing} imagenes sin archivo local (sin cropped o no descargadas): saltadas.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
