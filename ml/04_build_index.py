import json
from pathlib import Path

import albumentations as A
import cv2
import numpy as np
import onnxruntime as ort
from albumentations.pytorch import ToTensorV2
from tqdm import tqdm

IMG_DIR = Path("dataset/cropped")
CATALOG_PATH = Path("dataset/catalog.json")
ONNX_PATH = Path("../public/ml/card_embedder_int8.onnx")
OUT_BIN = Path("../public/ml/embeddings.bin")
OUT_MAP = Path("../public/ml/index_map.json")
IMG_SIZE = 160


def main() -> None:
    sess = ort.InferenceSession(str(ONNX_PATH), providers=["CPUExecutionProvider"])
    tf = A.Compose([
        A.Resize(IMG_SIZE, IMG_SIZE),
        A.Normalize(mean=(0.485, 0.456, 0.406), std=(0.229, 0.224, 0.225)),
        ToTensorV2(),
    ])

    raw = json.loads(CATALOG_PATH.read_text(encoding="utf-8"))
    vectors = []
    index_map = []

    for m in tqdm(raw, desc="Building vector index"):
        p = IMG_DIR / f"{m['image_id']}.jpg"
        if not p.exists():
            continue
        img = cv2.cvtColor(cv2.imread(str(p)), cv2.COLOR_BGR2RGB)
        x = tf(image=img)["image"].unsqueeze(0).numpy()
        emb = sess.run(["embedding"], {"input": x})[0][0]
        emb = emb / (np.linalg.norm(emb) + 1e-8)
        vectors.append(np.clip(np.round(emb * 127.0), -127, 127).astype(np.int8))
        index_map.append({"image_id": m["image_id"], "card_id": m["card_id"], "name": m["name"]})

    mat = np.vstack(vectors)
    mat.tofile(OUT_BIN)
    OUT_MAP.write_text(json.dumps(index_map, ensure_ascii=False), encoding="utf-8")
    print(f"Saved {len(index_map)} embeddings ({OUT_BIN.stat().st_size / 1024:.1f} KB)")


if __name__ == "__main__":
    main()
