#!/usr/bin/env python3
"""Une el catalogo EN de YGOPRODeck con los nombres ES de Yugipedia.

Problema: la API de YGOPRODeck NO tiene espanol. Su parametro `language`
solo acepta 'fr', 'de', 'it' o 'pt' (`language=es` devuelve error). Por
eso los nombres en espanol se sacan de Yugipedia, donde cada carta trae
el nombre oficial de su impresion en espanol en el campo `es_name`
(ej. Dogoran -> "Dogoran, el Kaiju de la Llama Loca").

Como se unen los dos catalogos (plan):
  - Catalogo base (EN, canonico): ml/dataset/catalog.json, la lista
    [{image_id, card_id, name}] que ya genera 01_download_dataset.py.
    El `name` en ingles NO cambia: es la clave canonica (lo que trae
    YGOPRODeck, lo impreso en la mayoria de las cartas y lo unico que
    existe para las 14k).
  - Nombres ES: se consultan a Yugipedia por titulo de pagina (el titulo
    ES el nombre en ingles). Clave de union = nombre en ingles exacto.
    OJO: el `database_id` de Yugipedia NO sirve para unir: es el id de la
    base oficial (yugioh-card.com), distinto del `id` de YGOPRODeck
    (passcode de 8 digitos). Ej. Dark Magician: YGOPRODeck 46986414,
    Yugipedia database_id 4041. Solo se guarda como diagnostico.
  - Salida (catalogo unificado): mismo orden y campos que el catalogo
    base + `name_es` (string o null si Yugipedia no tiene nombre ES para
    esa carta). "Al menos con los nombres que tenga": las cartas sin
    `es_name` quedan en null y la app muestra el ingles (o el alias del
    usuario, que tiene prioridad). Los campos extra del catalogo base se
    preservan tal cual (dict(item)): si el catalogo trae `type` o
    `card_type` (tipo de carta, item 7; se anade con
    ml/enrich_catalog_type.py desde el cardinfo local), sobrevive al
    unificado y build_art_hashes.py lo pasa al indice junto a name_es.
    Tambien se puede enriquecer el unificado ya generado.
  - La API de Yugipedia no tiene Cargo habilitado para consultas externas
    (`cargoquery` da error), asi que se usa la API de MediaWiki:
    `action=query&titles=...&prop=revisions&rvsection=0` (solo la seccion
    0, donde va el infobox con `es_name`), 50 titulos por llamada,
    con `redirects=1`. El cache permite reanudar si se interrumpe.

Flujo completo (despues de este script):
  1. python ml/merge_es_names.py   (genera ml/dataset/catalog_es.json)
  2. python ml/build_art_hashes.py --cardinfo ml/dataset/catalog_es.json
     (regenera public/ml/art_hash_index.json CON name_es)
  3. La app lee name_es del indice y lo muestra cuando existe
     (paso siguiente, aun no implementado: ver ml/es_names_plan.md).

NO hacen falta hashes ni .bin nuevos: el dHash se calcula SOLO del arte
(pixeles de la imagen recortada), el nombre es solo una etiqueta del
indice. Re-correr build_art_hashes.py con el catalogo unificado produce
un art_hashes.bin BYTE-IDENTICO (verificable con checksum antes/despues);
lo unico que cambia es art_hash_index.json, que gana el campo name_es.
No se re-descarga ninguna imagen.

Uso:
  python3 ml/merge_es_names.py \
    --catalog ml/dataset/catalog.json \
    --out ml/dataset/catalog_es.json
  python3 ml/merge_es_names.py --limit 200   (prueba con 200 cartas)

Requiere: solo la libreria estandar (urllib). No descarga imagenes.
Se educado con Yugipedia: 0.3 s entre llamadas y maxlag=5.
"""

import argparse
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

API_URL = "https://yugipedia.com/api.php"
USER_AGENT = "DuelVault/1.0 (https://github.com/darkmoor24/duel-vault; local catalog merge)"
BATCH = 50


def parse_card_section(content: str) -> tuple[str | None, int | None]:
    """Saca (es_name, database_id) de la seccion 0 (infobox CardTable2)."""
    es_name: str | None = None
    dbid: int | None = None
    for raw in content.splitlines():
        line = raw.strip()
        if line.startswith("| es_name"):
            _, _, value = line.partition("=")
            value = value.strip()
            es_name = value if value else None
        elif line.startswith("| database_id"):
            _, _, value = line.partition("=")
            try:
                dbid = int(value.strip())
            except ValueError:
                dbid = None
    return es_name, dbid


def fetch_batch(names: list[str], delay: float) -> dict[str, dict]:
    """Una llamada a Yugipedia para hasta 50 titulos. Devuelve por nombre
    pedido: {"name_es": str|None, "dbid": int|None, "status": str}."""
    titles = "|".join(names)
    params = {
        "action": "query",
        "titles": titles,
        "prop": "revisions",
        "rvprop": "content",
        "rvslots": "main",
        "rvsection": "0",
        "redirects": "1",
        "maxlag": "5",
        "format": "json",
        "formatversion": "2",
    }
    url = API_URL + "?" + urllib.parse.urlencode(params)
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    last_exc: Exception | None = None
    for attempt in range(4):
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                data = json.load(resp)
            break
        except urllib.error.HTTPError as exc:
            last_exc = exc
            if exc.code == 503:  # maxlag u otro 503: esperar y reintentar
                time.sleep(5 * (attempt + 1))
                continue
            raise
        except (urllib.error.URLError, TimeoutError) as exc:
            last_exc = exc
            time.sleep(2 * (attempt + 1))
            continue
    else:
        raise RuntimeError(f"Yugipedia no responde tras 4 intentos: {last_exc}")
    if "error" in data:
        raise RuntimeError(f"Error de Yugipedia: {data['error'].get('info', data['error'])}")
    if delay:
        time.sleep(delay)

    query = data.get("query", {})
    by_title: dict[str, dict] = {}
    for page in query.get("pages", []):
        by_title[page.get("title", "")] = page
    redirects = {r.get("from", ""): r.get("to", "") for r in query.get("redirects", []) or []}

    out: dict[str, dict] = {}
    for name in names:
        page = by_title.get(name) or by_title.get(redirects.get(name, ""), {})
        if not page or "missing" in page:
            out[name] = {"name_es": None, "dbid": None, "status": "missing"}
            continue
        try:
            content = page["revisions"][0]["slots"]["main"]["content"]
        except (KeyError, IndexError):
            out[name] = {"name_es": None, "dbid": None, "status": "no-content"}
            continue
        es_name, dbid = parse_card_section(content)
        status = "ok" if es_name else "empty"
        out[name] = {"name_es": es_name, "dbid": dbid, "status": status}
    return out


def save_cache(cache_path: Path, cache: dict) -> None:
    tmp = cache_path.with_suffix(cache_path.suffix + ".tmp")
    with tmp.open("w", encoding="utf-8") as fh:
        json.dump(cache, fh, ensure_ascii=False, indent=1)
    os.replace(tmp, cache_path)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--catalog", default="ml/dataset/catalog.json")
    parser.add_argument("--out", default="ml/dataset/catalog_es.json")
    parser.add_argument("--cache", default="ml/dataset/es_names_cache.json")
    parser.add_argument("--limit", type=int, default=0, help="0 = todas (pruebas)")
    parser.add_argument("--delay", type=float, default=0.3, help="segundos entre llamadas")
    parser.add_argument("--refresh", action="store_true", help="ignora el cache y re-consulta todo")
    args = parser.parse_args()

    catalog_path = Path(args.catalog)
    if not catalog_path.is_file():
        print(f"No existe el catalogo: {catalog_path}", file=sys.stderr)
        return 1
    with catalog_path.open(encoding="utf-8") as fh:
        catalog = json.load(fh)
    if not isinstance(catalog, list) or not catalog or "image_id" not in catalog[0]:
        print("Se esperaba el catalogo forma 3: [{image_id, card_id, name}]", file=sys.stderr)
        return 1

    # Cartas unicas por nombre EN (una carta puede tener varias imagenes).
    unique: dict[str, int] = {}
    for item in catalog:
        name = str(item.get("name", "")).strip()
        if not name:
            continue
        card_id = int(item["card_id"])
        if name in unique and unique[name] != card_id:
            print(f"Aviso: mismo nombre EN con dos card_id: {name!r} ({unique[name]} vs {card_id})", file=sys.stderr)
            continue
        unique.setdefault(name, card_id)
    names = sorted(unique)
    if args.limit:
        names = names[: args.limit]
    print(f"Catalogo: {len(catalog)} imagenes, {len(unique)} cartas unicas en ingles.")

    cache_path = Path(args.cache)
    cache: dict[str, dict] = {}
    if cache_path.is_file() and not args.refresh:
        with cache_path.open(encoding="utf-8") as fh:
            cache = json.load(fh)
        print(f"Cache cargado: {len(cache)} cartas (reanuda donde quedo).")
    cache_path.parent.mkdir(parents=True, exist_ok=True)

    pending = [n for n in names if n not in cache]
    print(f"Pendientes de consultar en Yugipedia: {len(pending)}")
    for start in range(0, len(pending), BATCH):
        batch = pending[start : start + BATCH]
        try:
            result = fetch_batch(batch, args.delay)
        except Exception as exc:
            print(f"Error en el lote {start // BATCH + 1}: {exc}", file=sys.stderr)
            print("El cache guarda lo avanzado; re-corre el script para reanudar.", file=sys.stderr)
            return 1
        cache.update(result)
        save_cache(cache_path, cache)
        done = start + len(batch)
        got = sum(1 for n in batch if result[n]["status"] == "ok")
        print(f"  lote {start // BATCH + 1}: {done}/{len(pending)} cartas, con ES en este lote: {got}")

    # Catalogo unificado: mismo orden y campos + name_es (null si no hay).
    unified = []
    with_es = 0
    for item in catalog:
        name = str(item.get("name", "")).strip()
        entry = dict(item)
        es = cache.get(name, {}).get("name_es") if name else None
        entry["name_es"] = es
        if es:
            with_es += 1
        unified.append(entry)
    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    with out_path.open("w", encoding="utf-8") as fh:
        json.dump(unified, fh, ensure_ascii=False, indent=1)

    total_cards = len(names)
    with_cards = sum(1 for n in names if (cache.get(n) or {}).get("name_es"))
    missing = [n for n in names if not (cache.get(n) or {}).get("name_es")]
    print(f"\nUnificado: {out_path} ({len(unified)} imagenes)")
    print(f"Cartas con nombre ES: {with_cards}/{total_cards} ({100.0 * with_cards / max(1, total_cards):.1f}%)")
    print(f"Imagenes con nombre ES: {with_es}/{len(unified)}")
    if missing:
        print(f"Sin nombre ES (primeras 10): {missing[:10]}")
    print("Siguiente paso: python ml/build_art_hashes.py --cardinfo " + str(out_path))
    print("Nota: el .bin NO cambia (los hashes son del arte, no del nombre).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
