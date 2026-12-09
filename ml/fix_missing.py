"""Recupera las imagenes recortadas que faltan en ml/dataset/cropped.
Uso (desde la carpeta ml):  python fix_missing.py
Requiere: requests y pillow (pip install -r requirements.txt).

Por cada image_id del catalogo que no tiene archivo en dataset/cropped:
  1. Reintenta bajar la version recortada (cards_cropped). A veces el
     primer intento fallo por red y ahora si baja.
  2. Si la recortada da 404 (YGOPRODeck no la genero para esa carta:
     pasa con Skill Cards y cartas solo-digitales), baja la imagen
     completa (cards) y recorta el cuadro de arte con Pillow, usando
     las proporciones del marco de carta. El recorte esta validado:
     el recorte local del Dark Magician da distancia de Hamming 2
     contra el recortado oficial (umbral de coincidencia <= 8), y el
     cuadro de arte es justo lo que la camara del escaner captura.
  3. Si tampoco esta la completa, la anota como fallida con su codigo.

No toca los archivos que ya existen.
"""
import io
import json
import time
from pathlib import Path

import requests

try:
    from PIL import Image
    HAS_PIL = True
except ImportError:
    HAS_PIL = False
    print("Aviso: Pillow no esta instalado (pip install pillow). "
          "Solo se intentara la descarga directa, sin recorte local.")

CATALOG_PATH = Path("dataset/catalog.json")
CROPPED_DIR = Path("dataset/cropped")

# Cuadro de arte dentro de la imagen completa, en fracciones.
ART_LEFT, ART_TOP, ART_RIGHT, ART_BOTTOM = 0.098, 0.168, 0.885, 0.713


def download(url):
    try:
        r = requests.get(url, timeout=20)
        return r.status_code, r.content if r.status_code == 200 else None
    except requests.RequestException:
        return None, None


def main():
    if not CATALOG_PATH.is_file():
        print("No encuentro dataset/catalog.json. Correlo desde la carpeta ml.")
        return
    catalog = json.loads(CATALOG_PATH.read_text(encoding="utf-8"))
    seen, ids = set(), []
    for entry in catalog:
        image_id = entry["image_id"]
        if image_id not in seen:
            seen.add(image_id)
            ids.append(image_id)
    missing = [i for i in ids if not (CROPPED_DIR / f"{i}.jpg").exists()]
    print(f"Catalogo: {len(ids)} entradas, faltan {len(missing)} imagenes.")
    if not missing:
        return
    ok_cropped = ok_fallback = 0
    failed = []
    for n, image_id in enumerate(missing, 1):
        status, data = download(
            f"https://images.ygoprodeck.com/images/cards_cropped/{image_id}.jpg"
        )
        if data:
            (CROPPED_DIR / f"{image_id}.jpg").write_bytes(data)
            ok_cropped += 1
        elif HAS_PIL:
            status2, full = download(
                f"https://images.ygoprodeck.com/images/cards/{image_id}.jpg"
            )
            if full:
                im = Image.open(io.BytesIO(full)).convert("RGB")
                w, h = im.size
                box = (int(w * ART_LEFT), int(h * ART_TOP),
                       int(w * ART_RIGHT), int(h * ART_BOTTOM))
                im.crop(box).save(CROPPED_DIR / f"{image_id}.jpg", "JPEG")
                ok_fallback += 1
            else:
                failed.append((image_id, status, status2))
        else:
            failed.append((image_id, status, None))
        if n % 25 == 0:
            print(f"  {n}/{len(missing)} revisadas...")
        time.sleep(0.06)
    print(f"Recuperadas directas (recortada): {ok_cropped}")
    print(f"Recuperadas con recorte local: {ok_fallback}")
    print(f"Fallidas: {len(failed)}")
    for image_id, s1, s2 in failed:
        print(f"  {image_id}: recortada={s1} completa={s2}")


if __name__ == "__main__":
    main()
