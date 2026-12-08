import { createWorker, OEM, type Worker } from 'tesseract.js';

export const OCR_CACHE_NAME = 'duel-vault-ocr-v1';

function ocrUrl(file: string): string {
  const base = import.meta.env.BASE_URL.endsWith('/')
    ? import.meta.env.BASE_URL
    : `${import.meta.env.BASE_URL}/`;
  return new URL(`${base}ocr/${file}`, window.location.href).href;
}

function supportsWasmSimd(): boolean {
  try {
    return WebAssembly.validate(
      new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]),
    );
  } catch {
    return false;
  }
}

export function getRequiredOcrFiles(): string[] {
  const coreFile = supportsWasmSimd()
    ? 'tesseract-core-simd-lstm.wasm.js'
    : 'tesseract-core-lstm.wasm.js';
  return ['worker.min.js', coreFile, 'eng.traineddata.gz'];
}

export interface OcrDownloadStatus {
  ready: boolean;
  cachedCount: number;
  totalCount: number;
}

export async function getOcrDownloadStatus(): Promise<OcrDownloadStatus> {
  const files = getRequiredOcrFiles();
  if (typeof caches === 'undefined') {
    return { ready: false, cachedCount: 0, totalCount: files.length };
  }
  const cache = await caches.open(OCR_CACHE_NAME);
  let cachedCount = 0;
  for (const file of files) {
    const match = await cache.match(ocrUrl(file));
    if (match) cachedCount++;
  }
  return {
    ready: cachedCount === files.length,
    cachedCount,
    totalCount: files.length,
  };
}

export async function downloadOcrAssets(
  onProgress?: (percent: number, currentFile: string) => void,
): Promise<void> {
  const files = getRequiredOcrFiles();
  const cache = await caches.open(OCR_CACHE_NAME);

  for (let idx = 0; idx < files.length; idx++) {
    const file = files[idx]!;
    const url = ocrUrl(file);
    onProgress?.(Math.round((idx / files.length) * 100), file);

    const resp = await fetch(url, { cache: 'no-cache' });
    if (!resp.ok) {
      throw new Error(`No se pudo descargar ${file} (HTTP ${resp.status}).`);
    }
    const contentType = resp.headers.get('content-type') || 'application/octet-stream';
    const total = Number(resp.headers.get('content-length') || 0);

    let data: Uint8Array;
    if (resp.body && total > 0) {
      const reader = resp.body.getReader();
      const chunks: Uint8Array[] = [];
      let received = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(value);
          received += value.byteLength;
          const fileFraction = Math.min(1, received / total);
          const overall = ((idx + fileFraction) / files.length) * 100;
          onProgress?.(Math.round(overall), file);
        }
      }
      data = new Uint8Array(received);
      let offset = 0;
      for (const ch of chunks) {
        data.set(ch, offset);
        offset += ch.byteLength;
      }
    } else {
      data = new Uint8Array(await resp.arrayBuffer());
    }

    const bodyBuf = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
    await cache.put(
      url,
      new Response(bodyBuf, {
        status: 200,
        headers: { 'Content-Type': contentType },
      }),
    );
  }
  onProgress?.(100, 'Listo');
}

let activeWorker: Worker | null = null;

export async function terminateOcrWorker(): Promise<void> {
  if (activeWorker) {
    await activeWorker.terminate().catch(() => {});
    activeWorker = null;
  }
}

export async function recognizeCardTitle(
  imageBlob: Blob,
  onProgress?: (pct: number) => void,
): Promise<{ text: string; confidence: number; elapsedMs: number }> {
  const status = await getOcrDownloadStatus();
  if (!status.ready) {
    throw new Error('Motor OCR offline no descargado. Toca "Descargar OCR" primero.');
  }

  const startedAt = performance.now();
  if (!activeWorker) {
    activeWorker = await createWorker('eng', OEM.LSTM_ONLY, {
      workerPath: ocrUrl('worker.min.js'),
      corePath: ocrUrl('').replace(/\/$/, ''),
      langPath: ocrUrl('').replace(/\/$/, ''),
      cacheMethod: 'none',
      gzip: true,
      logger: (msg) => {
        if (msg.status === 'recognizing text' && typeof msg.progress === 'number') {
          onProgress?.(Math.round(msg.progress * 100));
        }
      },
    });
  }

  const result = await activeWorker.recognize(imageBlob);
  const cleaned = result.data.text.replace(/\s+/g, ' ').trim();
  const capitalized = cleaned
    ? cleaned
        .split(' ')
        .map((w) => (w ? w.charAt(0).toUpperCase() + w.slice(1).toLowerCase() : ''))
        .join(' ')
    : '';
  return {
    text: capitalized,
    confidence: Math.round(result.data.confidence),
    elapsedMs: Math.round(performance.now() - startedAt),
  };
}

export interface DownscaledImage {
  width: number;
  height: number;
  drawRegion: (
    canvas: HTMLCanvasElement,
    sx: number,
    sy: number,
    sw: number,
    sh: number,
    outMaxWidth: number,
  ) => void;
  release: () => void;
}

export async function downscaleImageFile(
  file: File,
  maxWidth = 1200,
): Promise<DownscaledImage> {
  if (typeof createImageBitmap === 'function') {
    try {
      const probe = await createImageBitmap(file);
      const targetW = Math.min(maxWidth, probe.width);
      let bitmap = probe;
      if (targetW < probe.width) {
        probe.close();
        bitmap = await createImageBitmap(file, {
          resizeWidth: targetW,
          resizeQuality: 'high',
        });
      }
      return {
        width: bitmap.width,
        height: bitmap.height,
        drawRegion(canvas, sx, sy, sw, sh, outMaxWidth) {
          const scale = Math.min(1, outMaxWidth / Math.max(1, sw));
          canvas.width = Math.max(1, Math.round(sw * scale));
          canvas.height = Math.max(1, Math.round(sh * scale));
          const ctx = canvas.getContext('2d');
          if (!ctx) throw new Error('Contexto 2D no disponible.');
          ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
        },
        release() {
          bitmap.close();
        },
      };
    } catch {
      // Fall back to <img> loader below
    }
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('No se pudo cargar la imagen seleccionada.'));
      el.src = objectUrl;
    });
    const ratio = Math.min(1, maxWidth / Math.max(1, img.naturalWidth));
    const width = Math.max(1, Math.round(img.naturalWidth * ratio));
    const height = Math.max(1, Math.round(img.naturalHeight * ratio));
    const baseCanvas = document.createElement('canvas');
    baseCanvas.width = width;
    baseCanvas.height = height;
    const baseCtx = baseCanvas.getContext('2d');
    if (!baseCtx) throw new Error('Contexto 2D no disponible.');
    baseCtx.drawImage(img, 0, 0, width, height);

    return {
      width,
      height,
      drawRegion(canvas, sx, sy, sw, sh, outMaxWidth) {
        const scale = Math.min(1, outMaxWidth / Math.max(1, sw));
        canvas.width = Math.max(1, Math.round(sw * scale));
        canvas.height = Math.max(1, Math.round(sh * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Contexto 2D no disponible.');
        ctx.drawImage(baseCanvas, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
      },
      release() {
        baseCanvas.width = 0;
        baseCanvas.height = 0;
      },
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function applyOcrTitlePreprocessing(
  canvas: HTMLCanvasElement,
  invertPolarity: boolean,
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const data = imgData.data;

  let minLum = 255;
  let maxLum = 0;
  for (let i = 0; i < data.length; i += 4) {
    const lum = 0.299 * (data[i] ?? 0) + 0.587 * (data[i + 1] ?? 0) + 0.114 * (data[i + 2] ?? 0);
    if (lum < minLum) minLum = lum;
    if (lum > maxLum) maxLum = lum;
  }

  const span = Math.max(1, maxLum - minLum);
  for (let i = 0; i < data.length; i += 4) {
    const lum = 0.299 * (data[i] ?? 0) + 0.587 * (data[i + 1] ?? 0) + 0.114 * (data[i + 2] ?? 0);
    let stretched = ((lum - minLum) / span) * 255;
    if (invertPolarity) stretched = 255 - stretched;
    const v = Math.max(0, Math.min(255, Math.round(stretched)));
    data[i] = v;
    data[i + 1] = v;
    data[i + 2] = v;
  }
  ctx.putImageData(imgData, 0, 0);
}

export async function canvasToJpegBlob(
  canvas: HTMLCanvasElement,
  quality = 0.75,
): Promise<Blob> {
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob((b) => resolve(b), 'image/jpeg', quality),
  );
  if (!blob) throw new Error('No se pudo codificar la imagen en JPEG.');
  return blob;
}
