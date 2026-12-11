#!/usr/bin/env python3
"""Anade `type` (tipo de carta) al catalogo local desde cardinfo.json.

El catalogo de 01_download_dataset.py (ml/dataset/catalog.json) y el
unificado de merge_es_names.py (ml/dataset/catalog_es.json) solo traen
{image_id, card_id, name} (+ name_es en el unificado). Sin `type`,
build_art_hashes.py escribe `type: null` en el indice y la app no puede
mandar Fusion/Synchro/Xyz/Link al Extra Deck por tipo (item 7).

Este script cruza el catalogo con el volcado local de cardinfo de
YGOPRODeck por `card_id` (el passcode, campo `id` en cardinfo) y anade
`type` a cada entrada (ej. "Fusion Monster", "Spell Card"). NO descarga
nada y NO toca ningun otro campo: `name_es` y cualquier campo extra se
preservan tal cual. Es idempotente: re-correrlo da el mismo resultado.

Orden recomendado (cualquiera de los dos funciona, merge_es_names.py
preserva los campos extra del catalogo base):

  A) Enriquecer el unificado ya generado (lo mas corto):
       python ml/enrich_catalog_type.py
       python ml/build_art_hashes.py --cardinfo ml/dataset/catalog_es.json
  B) Enriquecer el catalogo base antes de unir nombres ES:
       python ml/enrich_catalog_type.py --catalog ml/dataset/catalog.json
       python ml/merge_es_names.py
       python ml/build_art_hashes.py --cardinfo ml/dataset/catalog_es.json

El .bin NO cambia (el hash es solo del arte); solo art_hash_index.json
gana `type`. Al final build_art_hashes.py imprime "Entradas con type:
X/Y": esa es la cobertura real del indice desplegado.

Entradas:
  --catalog   Catalogo forma 3: [{image_id, card_id, name, ...}]
              (defecto: ml/dataset/catalog_es.json)
  --cardinfo  Volcado local de cardinfo (defecto:
              ml/dataset/cardinfo.json). Acepta {"data": [{id, type,
              ...}]}, [{id, type, ...}] o [{card_id, type/card_type}].
  --out       Salida (defecto: el mismo --catalog, escritura atomica).

Uso:
  python3 ml/enrich_catalog_type.py \
    --catalog ml/dataset/catalog_es.json \
    --cardinfo ml/dataset/cardinfo.json

Requiere: solo la libreria estandar.
"""

import argparse
import json
import os
import sys
from pathlib import Path


def load_json(path: Path, label: str):
    if not path.is_file():
        print(f"No existe {label}: {path}", file=sys.stderr)
        return None
    with path.open(encoding="utf-8") as fh:
        return json.load(fh)


def type_by_card_id(cardinfo) -> dict[int, str]:
    """Mapa card_id -> type desde cualquiera de las formas de cardinfo."""
    if isinstance(cardinfo, dict):
        rows = cardinfo.get("data") or []
    elif isinstance(cardinfo, list):
        rows = cardinfo
    else:
        rows = []
    out: dict[int, str] = {}
    for row in rows:
        if not isinstance(row, dict):
            continue
        raw_id = row.get("id", row.get("card_id"))
        card_type = row.get("type") or row.get("card_type")
        if raw_id is None or not card_type:
            continue
        try:
            card_id = int(raw_id)
        except (TypeError, ValueError):
            continue
        # Primera aparicion gana; el tipo de una carta no varia por imagen.
        out.setdefault(card_id, str(card_type))
    return out


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--catalog", default="ml/dataset/catalog_es.json")
    parser.add_argument("--cardinfo", default="ml/dataset/cardinfo.json")
    parser.add_argument("--out", default="", help="defecto: el mismo --catalog")
    args = parser.parse_args()

    catalog_path = Path(args.catalog)
    cardinfo_path = Path(args.cardinfo)
    out_path = Path(args.out) if args.out else catalog_path

    catalog = load_json(catalog_path, "el catalogo")
    if catalog is None:
        print("Generalo con tu flujo local (01_download_dataset.py) o con "
              "ml/merge_es_names.py si es el unificado.", file=sys.stderr)
        return 1
    if not isinstance(catalog, list) or not catalog or not isinstance(catalog[0], dict) \
            or "card_id" not in catalog[0]:
        print("Se esperaba el catalogo forma 3: [{image_id, card_id, name, ...}]",
              file=sys.stderr)
        return 1

    cardinfo = load_json(cardinfo_path, "el volcado local de cardinfo")
    if cardinfo is None:
        print("Este script no descarga nada; usa tu volcado local de cardinfo "
              "(el mismo que acepta ml/build_art_hashes.py).", file=sys.stderr)
        return 1
    types = type_by_card_id(cardinfo)
    if not types:
        print(f"Sin tipos en {cardinfo_path}: se esperaba el campo `type` por carta "
              "(formas {\"data\": [{id, type}]} o [{id, type}]).", file=sys.stderr)
        return 1

    enriched = []
    with_type = 0
    cards_with: set[int] = set()
    cards_total: set[int] = set()
    missing: list[str] = []
    for item in catalog:
        entry = dict(item)  # preserva name_es y cualquier campo extra
        try:
            card_id = int(entry["card_id"])
        except (KeyError, TypeError, ValueError):
            enriched.append(entry)
            continue
        cards_total.add(card_id)
        card_type = types.get(card_id) or entry.get("type") or entry.get("card_type")
        entry["type"] = str(card_type) if card_type else None
        if entry["type"]:
            with_type += 1
            cards_with.add(card_id)
        elif len(missing) < 10:
            missing.append(f"{entry.get('name', '?')} (card_id {card_id})")
        enriched.append(entry)

    # Escritura atomica: si algo falla a mitad, el catalogo queda intacto.
    out_path.parent.mkdir(parents=True, exist_ok=True)
    tmp = out_path.with_suffix(out_path.suffix + ".tmp")
    with tmp.open("w", encoding="utf-8") as fh:
        json.dump(enriched, fh, ensure_ascii=False, indent=1)
    os.replace(tmp, out_path)

    total = len(enriched)
    print(f"Catalogo enriquecido: {out_path} ({total} imagenes)")
    print(f"Entradas con type: {with_type}/{total} "
          f"({100.0 * with_type / max(1, total):.1f}%)")
    print(f"Cartas unicas con type: {len(cards_with)}/{len(cards_total)}")
    if missing:
        print(f"Sin type en cardinfo (primeras {len(missing)}): {missing}")
    print("Siguiente paso: python ml/build_art_hashes.py --cardinfo " + str(out_path))
    print("Nota: el .bin NO cambia (los hashes son del arte, no del tipo).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
