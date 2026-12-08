import * as ort from 'onnxruntime-web';
import type { CardIndexEntry, CardMatch } from './types';
import { findTopKMatches } from './vectorSearch';

const IMG_SIZE = 160;
const MEAN = [0.485, 0.456, 0.406] as const;
const STD = [0.229, 0.224, 0.225] as const;

let session: ort.InferenceSession | null = null;
let galleryInt8: Int8Array | null = null;
let indexMap: CardIndexEntry[] | null = null;

async function ensureReady(): Promise<void> {
  if (session && galleryInt8 && indexMap) return;

  ort.env.wasm.wasmPaths = '/ml/';

  const [sess, binBuf, mapRes] = await Promise.all([
    ort.InferenceSession.create('/ml/card_embedder_int8.onnx', {
      executionProviders: ['wasm'],
    }),
    fetch('/ml/embeddings.bin').then((r) => {
      if (!r.ok) throw new Error('Modelo ML no encontrado en /ml/embeddings.bin');
      return r.arrayBuffer();
    }),
    fetch('/ml/index_map.json').then((r) => {
      if (!r.ok) throw new Error('Índice ML no encontrado en /ml/index_map.json');
      return r.json() as Promise<CardIndexEntry[]>;
    }),
  ]);

  session = sess;
  galleryInt8 = new Int8Array(binBuf);
  indexMap = mapRes;
}

function preprocessBitmap(bitmap: ImageBitmap): Float32Array {
  const canvas = new OffscreenCanvas(IMG_SIZE, IMG_SIZE);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('OffscreenCanvas 2D no disponible');
  ctx.drawImage(bitmap, 0, 0, IMG_SIZE, IMG_SIZE);
  const { data } = ctx.getImageData(0, 0, IMG_SIZE, IMG_SIZE);

  const area = IMG_SIZE * IMG_SIZE;
  const tensor = new Float32Array(3 * area);
  for (let i = 0; i < area; i++) {
    const p = i * 4;
    tensor[i] = (data[p]! / 255 - MEAN[0]) / STD[0];
    tensor[area + i] = (data[p + 1]! / 255 - MEAN[1]) / STD[1];
    tensor[2 * area + i] = (data[p + 2]! / 255 - MEAN[2]) / STD[2];
  }
  return tensor;
}

self.onmessage = async (ev: MessageEvent<{ id: number; type: 'init' | 'recognize'; bitmap?: ImageBitmap }>) => {
  const { id, type, bitmap } = ev.data;
  try {
    if (type === 'init') {
      await ensureReady();
      self.postMessage({ id, ok: true });
      return;
    }
    if (type === 'recognize' && bitmap) {
      await ensureReady();
      const inputData = preprocessBitmap(bitmap);
      bitmap.close();
      const inputTensor = new ort.Tensor('float32', inputData, [1, 3, IMG_SIZE, IMG_SIZE]);
      const outputs = await session!.run({ input: inputTensor });
      const emb = outputs.embedding!.data as Float32Array;
      const matches: CardMatch[] = findTopKMatches(emb, galleryInt8!, indexMap!, 3);
      self.postMessage({ id, ok: true, matches });
    }
  } catch (err) {
    bitmap?.close();
    self.postMessage({
      id,
      ok: false,
      error: err instanceof Error ? err.message : 'Error en inferencia ML',
    });
  }
};
