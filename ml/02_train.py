import json
import math
from pathlib import Path

import albumentations as A
import cv2
import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F
from albumentations.pytorch import ToTensorV2
from torch.utils.data import DataLoader, Dataset
from torchvision.models import MobileNet_V3_Small_Weights, mobilenet_v3_small
from tqdm import tqdm

IMG_DIR = Path("dataset/cropped")
CATALOG_PATH = Path("dataset/catalog.json")
CKPT_PATH = Path("checkpoints/card_embedder_best.pt")

IMG_SIZE = 160
EMBED_DIM = 128
BATCH_SIZE = 64
EPOCHS = 25
LR = 3e-4


class CardArtworkDataset(Dataset):
    def __init__(self, items: list[dict], transform: A.Compose):
        self.items = items
        self.transform = transform

    def __len__(self) -> int:
        return len(self.items)

    def __getitem__(self, idx: int):
        item = self.items[idx]
        img = cv2.imread(str(IMG_DIR / f"{item['image_id']}.jpg"))
        if img is None:
            img = np.zeros((IMG_SIZE, IMG_SIZE, 3), dtype=np.uint8)
        else:
            img = cv2.cvtColor(img, cv2.COLOR_BGR2RGB)
        tensor = self.transform(image=img)["image"]
        return tensor, item["label"]


class CardEmbedder(nn.Module):
    def __init__(self, embed_dim: int = EMBED_DIM):
        super().__init__()
        backbone = mobilenet_v3_small(weights=MobileNet_V3_Small_Weights.IMAGENET1K_V1)
        in_features = backbone.classifier[0].in_features
        backbone.classifier = nn.Identity()
        self.backbone = backbone
        self.head = nn.Linear(in_features, embed_dim)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        feat = self.backbone(x)
        emb = self.head(feat)
        return F.normalize(emb, p=2, dim=1)


class ArcMarginProduct(nn.Module):
    def __init__(self, in_features: int, out_features: int, s: float = 30.0, m: float = 0.30):
        super().__init__()
        self.weight = nn.Parameter(torch.FloatTensor(out_features, in_features))
        nn.init.xavier_uniform_(self.weight)
        self.s = s
        self.m = m
        self.cos_m = math.cos(m)
        self.sin_m = math.sin(m)
        self.th = math.cos(math.pi - m)
        self.mm = math.sin(math.pi - m) * m

    def forward(self, emb: torch.Tensor, labels: torch.Tensor) -> torch.Tensor:
        cosine = F.linear(emb, F.normalize(self.weight))
        sine = torch.sqrt((1.0 - torch.pow(cosine, 2)).clamp(1e-6, 1.0))
        phi = cosine * self.cos_m - sine * self.sin_m
        phi = torch.where(cosine > self.th, phi, cosine - self.mm)
        one_hot = torch.zeros_like(cosine)
        one_hot.scatter_(1, labels.view(-1, 1).long(), 1.0)
        output = (one_hot * phi) + ((1.0 - one_hot) * cosine)
        return output * self.s


def build_transforms():
    train_tf = A.Compose([
        A.RandomResizedCrop(size=(IMG_SIZE, IMG_SIZE), scale=(0.82, 1.0), ratio=(0.9, 1.1)),
        A.Perspective(scale=(0.03, 0.09), p=0.7),
        A.Rotate(limit=15, border_mode=cv2.BORDER_REFLECT_101, p=0.7),
        A.RandomSunFlare(
            flare_roi=(0, 0, 1, 0.7),
            src_radius=80,
            p=0.45,
        ),
        A.ColorJitter(brightness=0.25, contrast=0.25, saturation=0.2, hue=0.05, p=0.8),
        A.OneOf([
            A.MotionBlur(blur_limit=5, p=1.0),
            A.GaussianBlur(blur_limit=(3, 5), p=1.0),
        ], p=0.35),
        A.GaussNoise(p=0.4),
        A.ImageCompression(quality_range=(55, 95), p=0.4),
        A.Normalize(mean=(0.485, 0.456, 0.406), std=(0.229, 0.224, 0.225)),
        ToTensorV2(),
    ])
    val_tf = A.Compose([
        A.Resize(IMG_SIZE, IMG_SIZE),
        A.Normalize(mean=(0.485, 0.456, 0.406), std=(0.229, 0.224, 0.225)),
        ToTensorV2(),
    ])
    return train_tf, val_tf


@torch.no_grad()
def evaluate_recall(model: nn.Module, gallery_loader: DataLoader, query_loader: DataLoader, device: torch.device):
    model.eval()
    g_embs, g_labels = [], []
    for x, y in gallery_loader:
        g_embs.append(model(x.to(device)).cpu())
        g_labels.append(y)
    G = torch.cat(g_embs, dim=0)
    GL = torch.cat(g_labels, dim=0)

    r1, r3, total = 0, 0, 0
    for x, y in query_loader:
        q = model(x.to(device)).cpu()
        sims = q @ G.T
        top3 = sims.topk(3, dim=1).indices
        preds = GL[top3]
        r1 += (preds[:, 0] == y).sum().item()
        r3 += (preds == y.unsqueeze(1)).any(dim=1).sum().item()
        total += y.size(0)
    return r1 / max(1, total), r3 / max(1, total)


def main() -> None:
    CKPT_PATH.parent.mkdir(parents=True, exist_ok=True)
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    raw = json.loads(CATALOG_PATH.read_text(encoding="utf-8"))
    existing = [m for m in raw if (IMG_DIR / f"{m['image_id']}.jpg").exists()]
    items = [{**m, "label": i} for i, m in enumerate(existing)]
    print(f"Training on {len(items)} artworks using {device}")

    train_tf, val_tf = build_transforms()
    train_loader = DataLoader(CardArtworkDataset(items, train_tf), batch_size=BATCH_SIZE, shuffle=True, num_workers=4, pin_memory=True)
    gallery_loader = DataLoader(CardArtworkDataset(items, val_tf), batch_size=128, shuffle=False, num_workers=4)
    query_loader = DataLoader(CardArtworkDataset(items[:2000], train_tf), batch_size=128, shuffle=False, num_workers=4)

    model = CardEmbedder(EMBED_DIM).to(device)
    arc = ArcMarginProduct(EMBED_DIM, len(items)).to(device)
    optimizer = torch.optim.AdamW([
        {"params": model.parameters(), "lr": LR},
        {"params": arc.parameters(), "lr": LR * 2},
    ], weight_decay=1e-4)
    scheduler = torch.optim.lr_scheduler.CosineAnnealingLR(optimizer, T_max=EPOCHS)
    scaler = torch.amp.GradScaler("cuda", enabled=device.type == "cuda")

    best_r1 = 0.0
    for epoch in range(1, EPOCHS + 1):
        model.train()
        arc.train()
        total_loss = 0.0
        for x, y in tqdm(train_loader, desc=f"Epoch {epoch}/{EPOCHS}"):
            x, y = x.to(device, non_blocking=True), y.to(device, non_blocking=True)
            optimizer.zero_grad(set_to_none=True)
            with torch.amp.autocast("cuda", enabled=device.type == "cuda"):
                emb = model(x)
                logits = arc(emb, y)
                loss = F.cross_entropy(logits, y)
            scaler.scale(loss).backward()
            scaler.step(optimizer)
            scaler.update()
            total_loss += loss.item()
        scheduler.step()

        if epoch % 5 == 0 or epoch == EPOCHS:
            r1, r3 = evaluate_recall(model, gallery_loader, query_loader, device)
            print(f"Epoch {epoch}: loss={total_loss/len(train_loader):.4f} Recall@1={r1:.4f} Recall@3={r3:.4f}")
            if r1 >= best_r1:
                best_r1 = r1
                torch.save(model.state_dict(), CKPT_PATH)
                print(f"Saved best checkpoint ({best_r1:.4f}) to {CKPT_PATH}")


if __name__ == "__main__":
    main()
