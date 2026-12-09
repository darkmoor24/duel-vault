import importlib
from pathlib import Path
import torch
from onnxruntime.quantization import QuantType, quantize_dynamic

train_mod = importlib.import_module("02_train")
CardEmbedder = train_mod.CardEmbedder
EMBED_DIM = train_mod.EMBED_DIM
IMG_SIZE = train_mod.IMG_SIZE

CKPT_PATH = Path("checkpoints/card_embedder_best.pt")
FP32_ONNX = Path("checkpoints/card_embedder_fp32.onnx")
INT8_ONNX = Path("../public/ml/card_embedder_int8.onnx")


def main() -> None:
    INT8_ONNX.parent.mkdir(parents=True, exist_ok=True)
    model = CardEmbedder(EMBED_DIM)
    model.load_state_dict(torch.load(CKPT_PATH, map_location="cpu"))
    model.eval()

    dummy = torch.randn(1, 3, IMG_SIZE, IMG_SIZE)
    torch.onnx.export(
        model,
        dummy,
        str(FP32_ONNX),
        input_names=["input"],
        output_names=["embedding"],
        dynamic_axes={"input": {0: "batch"}, "embedding": {0: "batch"}},
        opset_version=17,
    )
    quantize_dynamic(str(FP32_ONNX), str(INT8_ONNX), weight_type=QuantType.QInt8)
    size_mb = INT8_ONNX.stat().st_size / (1024 * 1024)
    print(f"Exported quantized ONNX model to {INT8_ONNX} ({size_mb:.2f} MB)")


if __name__ == "__main__":
    main()
