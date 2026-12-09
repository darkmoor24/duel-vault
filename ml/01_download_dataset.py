import json
import time
from pathlib import Path

import requests
from tqdm import tqdm

OUT_DIR = Path("dataset/cropped")
CATALOG_PATH = Path("dataset/catalog.json")
API_URL = "https://db.ygoprodeck.com/api/v7/cardinfo.php"


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    print("Fetching card catalog from YGOPRODeck...")
    resp = requests.get(API_URL, timeout=60)
    resp.raise_for_status()
    cards = resp.json()["data"]

    meta = []
    for card in tqdm(cards, desc="Downloading artworks"):
        for img in card.get("card_images", []):
            img_id = img["id"]
            url = img.get("image_url_cropped")
            if not url:
                continue
            dst = OUT_DIR / f"{img_id}.jpg"
            meta.append({"image_id": img_id, "card_id": card["id"], "name": card["name"]})
            if dst.exists():
                continue
            try:
                r = requests.get(url, timeout=20)
                if r.status_code == 200:
                    dst.write_bytes(r.content)
            except requests.RequestException:
                pass
            time.sleep(0.06)  # <= 16 req/s (respects 20 req/s limit)

    CATALOG_PATH.write_text(json.dumps(meta, ensure_ascii=False), encoding="utf-8")
    print(f"Done. {len(meta)} artwork entries saved to {CATALOG_PATH}")


if __name__ == "__main__":
    main()
