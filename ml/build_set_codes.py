#!/usr/bin/env python3
"""Genera public/ml/set_codes.json desde la API de YGOPRODeck.

Cada fila es [set_code, card_id, english_name]. Un set code identifica
una impresión concreta (ej. LAVD-ENS10 = Nibiru, the Primal Being, y
SR14-SP042 = Diamond Dire Wolf en español). El mismo código puede
aparecer varias veces en la API (varias rarezas) para la misma carta,
así que se conserva la primera ocurrencia.

El archivo es SOLO local (como art_hashes.bin / art_hash_index.json):
no se sube al repo. La app lo carga bajo demanda cuando el usuario
escribe en el campo "Código de carta" y busca en vivo mientras escribe.

Uso:
    python ml/build_set_codes.py [--out public/ml/set_codes.json]

Requiere internet solo para este paso (la API no necesita clave).
"""
import argparse
import json
import urllib.request

API_URL = "https://db.ygoprodeck.com/api/v7/cardinfo.php"


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="public/ml/set_codes.json")
    args = ap.parse_args()

    req = urllib.request.Request(API_URL, headers={"User-Agent": "DuelVault/1.0"})
    with urllib.request.urlopen(req, timeout=180) as resp:
        data = json.load(resp)

    seen: dict[str, list] = {}
    for card in data.get("data", []):
        for s in card.get("card_sets") or []:
            code = (s.get("set_code") or "").strip().upper()
            if code and code not in seen:
                seen[code] = [code, card["id"], card["name"]]

    rows = [seen[k] for k in sorted(seen)]
    with open(args.out, "w", encoding="utf-8") as f:
        json.dump(rows, f, ensure_ascii=False, separators=(",", ":"))

    print(f"{len(rows)} set codes -> {args.out}")


if __name__ == "__main__":
    main()
