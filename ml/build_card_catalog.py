#!/usr/bin/env python3
"""Genera el catálogo para el creador de mazos en public/ml/.

Fuente de cartas: API pública de YGOPRODeck (una descarga) o un volcado
local con --cardinfo. Nombres en español: public/ml/art_hash_index.json
(el índice del escáner, por card_id) o ml/dataset/catalog_es.json.

Formato compacto partido: card_catalog.json es un manifiesto pequeño
(cabecera con columnas, diccionarios y lista de partes) y cada
card_catalog_N.json trae una parte de las cartas como tuplas
posicionales. Va partido porque un solo JSON de ~6 MB no se puede
publicar por el conector de GitHub (413). La ilustración se guarda como
image_id y la base de la URL viene en la cabecera, para no repetirla
14 mil veces.

Uso:
    python ml/build_card_catalog.py
    python ml/build_card_catalog.py --cardinfo ml/dataset/cardinfo.json

Requiere internet solo si no se pasa --cardinfo. El archivo generado es
local (como set_codes.json): no se precachea; la app lo carga al abrir el
creador y queda en caché runtime.
"""
import argparse
import gzip
import json
import os
import sys
import tempfile
import unicodedata
import urllib.request
from datetime import date
from pathlib import Path

API_URL = "https://db.ygoprodeck.com/api/v7/cardinfo.php"
COLS = [
    "id",
    "name",
    "name_es",
    "type",
    "frame",
    "race",
    "attribute",
    "level",
    "rank",
    "link",
    "linkmarkers",
    "atk",
    "def",
    "archetype",
    "desc",
    "image_id",
]
DICT_COLS = ["type", "frame", "race", "attribute", "archetype"]


def normalize_name(name: str) -> str:
    decomposed = unicodedata.normalize("NFD", name)
    plain = "".join(ch for ch in decomposed if not unicodedata.combining(ch))
    return plain.lower()


def load_json(path: Path):
    with path.open(encoding="utf-8") as f:
        return json.load(f)


def download_cardinfo() -> dict:
    req = urllib.request.Request(API_URL, headers={"User-Agent": "DuelVault/1.0"})
    with urllib.request.urlopen(req, timeout=180) as resp:
        return json.load(resp)


def es_names_from_index(path: Path) -> dict[int, str]:
    names: dict[int, str] = {}
    conflicts = 0
    for entry in load_json(path):
        if not isinstance(entry, dict):
            continue
        card_id = entry.get("card_id")
        name_es = entry.get("name_es")
        if not isinstance(card_id, int) or not name_es:
            continue
        previous = names.get(card_id)
        if previous and previous != name_es:
            conflicts += 1
            continue
        names[card_id] = name_es
    if conflicts:
        print(f"Aviso: {conflicts} nombres ES en conflicto entre artes; se conservó el primero.")
    return names


def es_names_from_catalog(path: Path) -> dict[int, str]:
    data = load_json(path)
    rows = data.get("data", data) if isinstance(data, dict) else data
    names: dict[int, str] = {}
    for entry in rows:
        if not isinstance(entry, dict):
            continue
        card_id = entry.get("id") or entry.get("card_id")
        name_es = entry.get("name_es") or entry.get("es_name")
        if isinstance(card_id, int) and name_es:
            names.setdefault(card_id, name_es)
    return names


def load_es_names(es_index: Path, catalog_es: Path) -> dict[int, str]:
    if es_index.exists():
        print(f"Nombres ES desde {es_index}")
        return es_names_from_index(es_index)
    if catalog_es.exists():
        print(f"Nombres ES desde {catalog_es}")
        return es_names_from_catalog(catalog_es)
    print(
        "Aviso: no se encontró art_hash_index.json ni catalog_es.json; "
        "name_es quedará vacío.",
        file=sys.stderr,
    )
    return {}


def build_catalog(cards: list[dict], es_names: dict[int, str]) -> dict:
    dictionaries: dict[str, list[str]] = {col: [] for col in DICT_COLS}
    dict_index: dict[str, dict[str, int]] = {col: {} for col in DICT_COLS}

    def dict_value(col: str, value):
        if value is None or value == "":
            return None
        index = dict_index[col]
        if value not in index:
            index[value] = len(dictionaries[col])
            dictionaries[col].append(value)
        return index[value]

    rows = []
    seen_ids: set[int] = set()
    image_base = None
    for card in cards:
        card_id = card.get("id")
        name = card.get("name")
        card_type = card.get("type")
        frame = card.get("frameType")
        desc = card.get("desc")
        images = card.get("card_images") or []
        image = images[0] if images else {}
        image_id = image.get("id")
        if not isinstance(card_id, int) or not name or not card_type or not frame or desc is None:
            raise ValueError(f"Carta incompleta en la fuente: {card_id!r} {name!r}")
        if card_id in seen_ids:
            raise ValueError(f"Id duplicado en la fuente: {card_id}")
        seen_ids.add(card_id)
        if not isinstance(image_id, int):
            raise ValueError(f"Carta sin ilustración en la fuente: {card_id} {name}")

        small_url = image.get("image_url_small") or ""
        if image_base is None and small_url:
            image_base = small_url.rsplit("/", 1)[0] + "/"

        level = card.get("level")
        rank = level if frame == "xyz" else None
        plain_level = None if frame == "xyz" else level
        rows.append(
            [
                card_id,
                name,
                es_names.get(card_id),
                dict_value("type", card_type),
                dict_value("frame", frame),
                dict_value("race", card.get("race")),
                dict_value("attribute", card.get("attribute")),
                plain_level,
                rank,
                card.get("linkval"),
                card.get("linkmarkers"),
                card.get("atk"),
                card.get("def"),
                dict_value("archetype", card.get("archetype")),
                desc,
                image_id,
            ]
        )

    rows.sort(key=lambda row: normalize_name(row[1]))
    return {
        "v": 1,
        "generated_at": date.today().isoformat(),
        "count": len(rows),
        "image_base": image_base,
        "cols": COLS,
        "dict": dictionaries,
        "cards": rows,
    }


def write_atomic(path: Path, payload: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=path.name + ".", dir=str(path.parent))
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(payload)
        os.replace(tmp_name, path)
    except BaseException:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", default="public/ml/card_catalog.json")
    parser.add_argument("--cardinfo", help="Volcado local de cardinfo.php; sin esto se descarga")
    parser.add_argument("--es-index", default="public/ml/art_hash_index.json")
    parser.add_argument("--catalog-es", default="ml/dataset/catalog_es.json")
    args = parser.parse_args()

    try:
        data = load_json(Path(args.cardinfo)) if args.cardinfo else download_cardinfo()
        cards = data.get("data") if isinstance(data, dict) else None
        if not isinstance(cards, list) or not cards:
            raise ValueError("La fuente no trae una lista de cartas válida.")
        es_names = load_es_names(Path(args.es_index), Path(args.catalog_es))
        catalog = build_catalog(cards, es_names)
    except Exception as err:  # noqa: BLE001 - mensaje claro y sin tocar el archivo anterior
        print(f"Error generando el catálogo: {err}", file=sys.stderr)
        return 1

    payload = json.dumps(catalog, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    out = Path(args.out)
    # Partido en 4: cada parte queda ~1.5 MB, publicable por el conector.
    cards = catalog.pop("cards")
    part_count = 4
    chunk = (len(cards) + part_count - 1) // part_count
    parts = []
    total_bytes = 0
    for index in range(part_count):
        part_cards = cards[index * chunk : (index + 1) * chunk]
        if not part_cards:
            continue
        part_name = f"card_catalog_{index}.json"
        part_payload = json.dumps(
            {"cards": part_cards}, ensure_ascii=False, separators=(",", ":")
        ).encode("utf-8")
        write_atomic(out.parent / part_name, part_payload)
        parts.append({"file": part_name, "count": len(part_cards)})
        total_bytes += len(part_payload)
    manifest = {**catalog, "v": 2, "parts": parts}
    manifest_payload = json.dumps(
        manifest, ensure_ascii=False, separators=(",", ":")
    ).encode("utf-8")
    write_atomic(out, manifest_payload)
    total_bytes += len(manifest_payload)

    with_es = sum(1 for row in cards if row[2])
    print(f"{catalog['count']} cartas -> {out} + {len(parts)} partes")
    print(f"Nombre en español: {with_es}/{catalog['count']}")
    print(f"Tamaño total: {total_bytes} bytes ({len(gzip.compress(payload))} gzip aprox.)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
