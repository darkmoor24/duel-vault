// Pipeline híbrido de 3 etapas (specs §4), TS puro y testeable sin WASM.
// Etapa 0: quality gates sobre ImageData. Etapa 1: dHash 64 bits + Hamming.
// Etapa 2: preproceso del título (RGB, 48px, [-1,1], NCHW) + CTC greedy +
// fuzzy bilingüe ES/EN. Etapa 3: votación multi-frame.
// El OCR ONNX en sí vive en scanner.worker.ts; aquí solo va el preproceso
// y la decodificación, que no necesitan WASM.
import { fuzzyTitleScore, levenshtein, normalizeText } from '../core/normalize';
import type { ArtHashEntry, HashMatch, RgbImage, TitleTensor } from './types';

/** Marco guía de la carta: 59x86 mm (specs §4.1). */
export const FRAME_ASPECT_W = 59;
export const FRAME_ASPECT_H = 86;

/** ROI del título sobre el marco: top 6.2%, height 7.2%, left 6.5%, width 87.5%.
 * El ROI original del spec (left 9.0%, width 72.0%) cortaba la primera y la
 * última letra en nombres largos y dejaba muy pocos pasos CTC (T=W/8): con la
 * foto real de Thunder King el OCR leía "HrinG HE LilGSRe" (fuzzy 0.39, sin
 * coincidencia). Verificado contra el modelo real con la imagen oficial de la
 * carta: este ROI lee "Thunder kinG he LiHtninGStriKe Aju" (fuzzy 0.89) y
 * "DARK MAGICIAN" exacto. Top/height sin cambios: un ROI más alto empeora. */
export const TITLE_ROI = { top: 0.062, height: 0.072, left: 0.065, width: 0.875 } as const;
/** ROI del arte sobre el marco: top 21.8%, height 44.6%, left 13.8%, width 72.4%.
 *  Debe coincidir con image_url_cropped de YGOPRODeck, sin el borde del arte. */
export const ART_ROI = { top: 0.218, height: 0.446, left: 0.138, width: 0.724 } as const;

/** Altura fija del título para PP-OCRv4_rec (specs §4.3). */
export const TITLE_HEIGHT_PX = 48;

/** Umbral de desenfoque: varianza del Laplaciano por debajo => frame borroso. */
export const MIN_LAPLACIAN_VARIANCE = 25;
/** Umbral de glare: % de píxeles quemados (R,G,B > 245) por encima => reflejo. */
export const MAX_GLARE_PCT = 5;
/** Canal quemado: un píxel con R, G y B por encima se cuenta como glare. */
export const GLARE_CHANNEL = 245;

/** Hash directo a votación: Top 1 con distancia baja y ventaja clara sobre Top 2. */
export const HASH_DIRECT_MAX_DISTANCE = 8;
export const HASH_DIRECT_MIN_MARGIN = 4;

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface RoiFractions {
  top: number;
  height: number;
  left: number;
  width: number;
}

/** Recorta un ROI (fracciones sobre un rectángulo) a píxeles enteros. */
export function roiToPixels(frame: Rect, roi: RoiFractions): Rect {
  return {
    x: Math.round(frame.x + frame.width * roi.left),
    y: Math.round(frame.y + frame.height * roi.top),
    width: Math.max(1, Math.round(frame.width * roi.width)),
    height: Math.max(1, Math.round(frame.height * roi.height)),
  };
}

/** Geometría compartida del mapeo object-cover: escala y desplazamiento
 *  del vídeo dentro del elemento (misma fórmula para rects y puntos). */
function objectCoverGeometry(
  videoWidth: number,
  videoHeight: number,
  elementWidth: number,
  elementHeight: number,
): { scale: number; offsetX: number; offsetY: number } {
  const scale = Math.max(elementWidth / videoWidth, elementHeight / videoHeight);
  return {
    scale,
    offsetX: (elementWidth - videoWidth * scale) / 2,
    offsetY: (elementHeight - videoHeight * scale) / 2,
  };
}

/**
 * Mapeo object-cover: el rectángulo del marco guía, medido en coordenadas
 * del elemento <video> (CSS px), a píxeles reales del vídeo
 * (video.videoWidth / video.videoHeight), compensando el recorte de
 * object-cover (specs §4.1).
 */
export function mapObjectCoverRect(
  videoWidth: number,
  videoHeight: number,
  elementWidth: number,
  elementHeight: number,
  frameInElement: Rect,
): Rect {
  const { scale, offsetX, offsetY } = objectCoverGeometry(
    videoWidth,
    videoHeight,
    elementWidth,
    elementHeight,
  );
  return {
    x: Math.max(0, (frameInElement.x - offsetX) / scale),
    y: Math.max(0, (frameInElement.y - offsetY) / scale),
    width: Math.min(videoWidth, frameInElement.width / scale),
    height: Math.min(videoHeight, frameInElement.height / scale),
  };
}

/** Punto en el plano (px de vídeo o fracción del preview, según el uso). */
export interface QuadPoint {
  x: number;
  y: number;
}

/** Mapeo object-cover para un PUNTO: del elemento <video> (CSS px) a píxeles
 *  reales del vídeo. Misma geometría que mapObjectCoverRect. */
export function mapObjectCoverPoint(
  videoWidth: number,
  videoHeight: number,
  elementWidth: number,
  elementHeight: number,
  point: QuadPoint,
): QuadPoint {
  const { scale, offsetX, offsetY } = objectCoverGeometry(
    videoWidth,
    videoHeight,
    elementWidth,
    elementHeight,
  );
  return {
    x: Math.max(0, (point.x - offsetX) / scale),
    y: Math.max(0, (point.y - offsetY) / scale),
  };
}

/** Cuadrilátero centrado (rectángulo) para el marco guía: alto = scale *
 *  alto del preview y aspecto 59:86. Coordenadas en fracciones del preview
 *  (0..1), orden [sup-izq, sup-der, inf-der, inf-izq]. */
export function centeredQuad(
  scale: number,
  previewW: number,
  previewH: number,
): [QuadPoint, QuadPoint, QuadPoint, QuadPoint] {
  const h = scale * previewH;
  const w = (h * FRAME_ASPECT_W) / FRAME_ASPECT_H;
  const cx = previewW / 2;
  const cy = previewH / 2;
  const x0 = (cx - w / 2) / previewW;
  const x1 = (cx + w / 2) / previewW;
  const y0 = (cy - h / 2) / previewH;
  const y1 = (cy + h / 2) / previewH;
  return [
    { x: x0, y: y0 },
    { x: x1, y: y0 },
    { x: x1, y: y1 },
    { x: x0, y: y1 },
  ];
}

/** Área de un cuadrilátero (fórmula de la lazada). Sirve para no dejar que
 *  el marco colapse a una línea al arrastrar una esquina. */
export function quadArea(quad: readonly QuadPoint[]): number {
  let sum = 0;
  for (let i = 0; i < quad.length; i++) {
    const a = quad[i]!;
    const b = quad[(i + 1) % quad.length]!;
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) / 2;
}

/** Tamaño de salida del warp de perspectiva: rectángulo 59:86. 354x516 px
 *  es suficiente para el hash (que baja a 9x8) y el título (48 px de alto)
 *  sin frenar el bucle en vivo (~300 ms por frame). */
export const WARP_OUT_WIDTH = 354;
export const WARP_OUT_HEIGHT = 516;

/**
 * Resuelve la homografía (DLT, 8 incógnitas, h33=1) que lleva el rectángulo
 * destino (0,0)-(dstW,dstH) al cuadrilátero origen `src`. Devuelve los 8
 * coeficientes [h11,h12,h13,h21,h22,h23,h31,h32] o null si el cuadrilátero
 * es degenerado (sistema singular).
 */
function solveHomography(
  src: readonly QuadPoint[],
  dstW: number,
  dstH: number,
): number[] | null {
  const dst: QuadPoint[] = [
    { x: 0, y: 0 },
    { x: dstW, y: 0 },
    { x: dstW, y: dstH },
    { x: 0, y: dstH },
  ];
  // Sistema A·h = b (8x8), con h = [h11,h12,h13,h21,h22,h23,h31,h32].
  const a: number[][] = [];
  const b: number[] = [];
  for (let i = 0; i < 4; i++) {
    const u = dst[i]!.x;
    const v = dst[i]!.y;
    const x = src[i]!.x;
    const y = src[i]!.y;
    a.push([u, v, 1, 0, 0, 0, -u * x, -v * x]);
    b.push(x);
    a.push([0, 0, 0, u, v, 1, -u * y, -v * y]);
    b.push(y);
  }
  // Eliminación gaussiana con pivoteo parcial.
  const n = 8;
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let row = col + 1; row < n; row++) {
      if (Math.abs(a[row]![col]!) > Math.abs(a[pivot]![col]!)) pivot = row;
    }
    if (Math.abs(a[pivot]![col]!) < 1e-9) return null;
    if (pivot !== col) {
      [a[col], a[pivot]] = [a[pivot]!, a[col]!];
      [b[col], b[pivot]] = [b[pivot]!, b[col]!];
    }
    for (let row = col + 1; row < n; row++) {
      const f = a[row]![col]! / a[col]![col]!;
      for (let k = col; k < n; k++) a[row]![k]! -= f * a[col]![k]!;
      b[row]! -= f * b[col]!;
    }
  }
  const h = new Array<number>(n).fill(0);
  for (let row = n - 1; row >= 0; row--) {
    let s = b[row]!;
    for (let k = row + 1; k < n; k++) s -= a[row]![k]! * h[k]!;
    h[row] = s / a[row]![row]!;
  }
  return h;
}

function sampleBilinear(image: RgbImage, x: number, y: number): [number, number, number] {
  const w = image.width;
  const h = image.height;
  const cx = Math.max(0, Math.min(w - 1, x));
  const cy = Math.max(0, Math.min(h - 1, y));
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const x1 = Math.min(w - 1, x0 + 1);
  const y1 = Math.min(h - 1, y0 + 1);
  const fx = cx - x0;
  const fy = cy - y0;
  const d = image.data;
  const p00 = (y0 * w + x0) * 4;
  const p10 = (y0 * w + x1) * 4;
  const p01 = (y1 * w + x0) * 4;
  const p11 = (y1 * w + x1) * 4;
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
  // Un canal: interpolación bilineal entre los 4 píxeles vecinos.
  const channel = (c: number) =>
    lerp(
      lerp(d[p00 + c] ?? 0, d[p10 + c] ?? 0, fx),
      lerp(d[p01 + c] ?? 0, d[p11 + c] ?? 0, fx),
      fy,
    );
  return [channel(0), channel(1), channel(2)];
}

/**
 * Warp de perspectiva: transforma el cuadrilátero `quad` (píxeles de la
 * imagen origen, orden [sup-izq, sup-der, inf-der, inf-izq]) a un
 * rectángulo de outWidth x outHeight. Mapeo inverso + interpolación
 * bilineal; fuera de rango se toma el borde más cercano. Si el
 * cuadrilátero es degenerado devuelve la imagen en negro (el quality gate
 * la rechaza). Un cuadrilátero igual al rectángulo destino es la identidad.
 */
export function warpQuadToRect(
  image: RgbImage,
  quad: readonly [QuadPoint, QuadPoint, QuadPoint, QuadPoint],
  outWidth: number,
  outHeight: number,
): RgbImage {
  const out = new Uint8ClampedArray(outWidth * outHeight * 4);
  const h = solveHomography(quad, outWidth, outHeight);
  if (!h) {
    for (let i = 3; i < out.length; i += 4) out[i] = 255;
    return { width: outWidth, height: outHeight, data: out };
  }
  const [h11, h12, h13, h21, h22, h23, h31, h32] = h as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  for (let v = 0; v < outHeight; v++) {
    for (let u = 0; u < outWidth; u++) {
      const w = h31! * u + h32! * v + 1;
      const sx = (h11! * u + h12! * v + h13!) / w;
      const sy = (h21! * u + h22! * v + h23!) / w;
      const [r, g, b] = sampleBilinear(image, sx, sy);
      const o = (v * outWidth + u) * 4;
      out[o] = r;
      out[o + 1] = g;
      out[o + 2] = b;
      out[o + 3] = 255;
    }
  }
  return { width: outWidth, height: outHeight, data: out };
}

function grayAt(image: RgbImage, x: number, y: number): number {
  const p = (y * image.width + x) * 4;
  return (
    0.299 * (image.data[p] ?? 0) +
    0.587 * (image.data[p + 1] ?? 0) +
    0.114 * (image.data[p + 2] ?? 0)
  );
}

/** Varianza del Laplaciano (kernel 3x3) sobre la imagen en gris: 0 = plano. */
export function laplacianVariance(image: RgbImage): number {
  const { width, height } = image;
  if (width < 3 || height < 3) return 0;
  let n = 0;
  let sum = 0;
  let sumSq = 0;
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const lap =
        4 * grayAt(image, x, y) -
        grayAt(image, x - 1, y) -
        grayAt(image, x + 1, y) -
        grayAt(image, x, y - 1) -
        grayAt(image, x, y + 1);
      n++;
      sum += lap;
      sumSq += lap * lap;
    }
  }
  if (n === 0) return 0;
  const mean = sum / n;
  return Math.max(0, sumSq / n - mean * mean);
}

/** % de píxeles con R, G y B por encima de GLARE_CHANNEL (reflejo especular). */
export function glarePercent(image: RgbImage): number {
  const total = image.width * image.height;
  if (total === 0) return 0;
  let burned = 0;
  for (let i = 0; i < image.data.length; i += 4) {
    if (
      (image.data[i] ?? 0) > GLARE_CHANNEL &&
      (image.data[i + 1] ?? 0) > GLARE_CHANNEL &&
      (image.data[i + 2] ?? 0) > GLARE_CHANNEL
    ) {
      burned++;
    }
  }
  return (burned / total) * 100;
}

export interface QualityResult {
  laplacianVariance: number;
  glarePct: number;
  sharp: boolean;
  glare: boolean;
  /** Frame válido para votar: nítido y sin reflejo. */
  valid: boolean;
}

export function evaluateQuality(image: RgbImage): QualityResult {
  const variance = laplacianVariance(image);
  const glare = glarePercent(image);
  const sharp = variance >= MIN_LAPLACIAN_VARIANCE;
  const hasGlare = glare > MAX_GLARE_PCT;
  return {
    laplacianVariance: variance,
    glarePct: glare,
    sharp,
    glare: hasGlare,
    valid: sharp && !hasGlare,
  };
}

// --- Etapa 1: dHash 64 bits -------------------------------------------------
// El hash se calcula sobre una rejilla 9x8 en gris: el bit i (fila y,
// columna x) es 1 si el píxel de la derecha es más claro que el de la
// izquierda. ml/build_art_hashes.py usa exactamente el mismo algoritmo
// (promedio por celda + comparación horizontal, orden fila por fila), por
// eso ambas partes deben cambiar juntas si esto cambia.

function downscaleGray9x8(image: RgbImage): number[] {
  // Promedio por celda con pesos por área de solape exacta (filtro BOX),
  // igual que PIL Image.resize((9, 8), Image.BOX) en ml/build_art_hashes.py.
  const out = new Array<number>(72).fill(0);
  const cellW = image.width / 9;
  const cellH = image.height / 8;
  for (let cy = 0; cy < 8; cy++) {
    for (let cx = 0; cx < 9; cx++) {
      const x0 = cx * cellW;
      const x1 = (cx + 1) * cellW;
      const y0 = cy * cellH;
      const y1 = (cy + 1) * cellH;
      let sum = 0;
      let weight = 0;
      for (let y = Math.floor(y0); y < Math.ceil(y1) && y < image.height; y++) {
        const wy = Math.min(y + 1, y1) - Math.max(y, y0);
        if (wy <= 0) continue;
        for (let x = Math.floor(x0); x < Math.ceil(x1) && x < image.width; x++) {
          const wx = Math.min(x + 1, x1) - Math.max(x, x0);
          if (wx <= 0) continue;
          const w = wx * wy;
          sum += grayAt(image, x, y) * w;
          weight += w;
        }
      }
      // Redondeo a entero como PIL (que devuelve grises enteros): sin él,
      // errores de coma flotante (~255.00000000000003 vs 255) invertirían
      // comparaciones entre celdas nominalmente iguales.
      out[cy * 9 + cx] = weight > 0 ? Math.round(sum / weight) : 0;
    }
  }
  return out;
}

/** dHash de 64 bits del arte (bigint, bit i = fila*(8) + columna). */
export function computeArtHash(image: RgbImage): bigint {
  const gray = downscaleGray9x8(image);
  let hash = 0n;
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      const left = gray[y * 9 + x] ?? 0;
      const right = gray[y * 9 + x + 1] ?? 0;
      if (right > left) hash |= 1n << BigInt(y * 8 + x);
    }
  }
  return hash;
}

/** Distancia de Hamming entre dos hashes de 64 bits (XOR + popcount). */
export function hammingDistance(a: bigint, b: bigint): number {
  let v = a ^ b;
  let count = 0;
  while (v !== 0n) {
    count += Number(v & 1n);
    v >>= 1n;
  }
  return count;
}

/** Top-K por distancia de Hamming ascendente. */
export function findTopKHashes(
  query: bigint,
  gallery: BigUint64Array,
  index: readonly ArtHashEntry[],
  topK = 3,
): HashMatch[] {
  const count = Math.min(index.length, gallery.length);
  const scored: HashMatch[] = [];
  for (let i = 0; i < count; i++) {
    const entry = index[i]!;
    const dist = hammingDistance(query, gallery[i]!);
    scored.push({
      imageId: entry.imageId,
      cardId: entry.cardId,
      name: entry.name,
      nameEs: entry.nameEs ?? null,
      cardType: entry.cardType ?? null,
      hamming: dist,
      score: Math.max(0, 1 - dist / 64),
    });
  }
  scored.sort((a, b) => a.hamming - b.hamming || a.name.localeCompare(b.name));
  return scored.slice(0, topK);
}

/** ¿El Top 1 pasa directo a votación sin invocar ONNX? (specs §4.2) */
export function isHashConfident(top: readonly HashMatch[]): boolean {
  const first = top[0];
  if (!first) return false;
  if (first.hamming > HASH_DIRECT_MAX_DISTANCE) return false;
  const second = top[1];
  if (second && first.hamming + HASH_DIRECT_MIN_MARGIN > second.hamming) return false;
  return true;
}

// --- Etapa 2: preproceso del título + CTC greedy ---------------------------
// VERIFICADO contra el modelo real (PaddleOCR release/2.8, latin_PP-OCRv3_rec):
// el modelo latino de la era v4 es el v3 rec — `latin_PP-OCRv4_rec` NO existe
// oficialmente (ver public/ml/README.md). Entrada BGR (cv2.imread, sin
// conversión a RGB en inferencia): el canvas del navegador es RGB, así que
// aquí se permutan R<->B. Sin binarizar, altura 48px manteniendo aspect
// ratio, normalización a [-1, 1] ((v / 255 - 0.5) / 0.5), layout NCHW
// [1, 3, 48, W]. Salida del modelo: softmax [1, T, numClasses], T = W/8,
// blank CTC = índice 0, numClasses = len(dict) + 2 (blank + espacio extra).
// El worker falla con mensaje claro si el modelo no está instalado; el
// pipeline sigue funcionando en modo solo-hash sin el modelo.

/** Redimensiona el título a 48px de alto (aspect ratio), permuta RGB->BGR y normaliza a [-1, 1] NCHW. */
export function preprocessTitle(image: RgbImage): TitleTensor {
  const height = TITLE_HEIGHT_PX;
  const width = Math.max(1, Math.round((image.width * height) / Math.max(1, image.height)));
  const data = new Float32Array(3 * height * width);
  const area = height * width;
  for (let y = 0; y < height; y++) {
    const srcY = Math.min(image.height - 1, Math.floor((y * image.height) / height));
    for (let x = 0; x < width; x++) {
      const srcX = Math.min(image.width - 1, Math.floor((x * image.width) / width));
      const p = (srcY * image.width + srcX) * 4;
      const i = y * width + x;
      // Canal 0 = B, canal 1 = G, canal 2 = R (modelo entrenado en BGR).
      data[i] = ((image.data[p + 2] ?? 0) / 127.5 - 1) as number;
      data[area + i] = ((image.data[p + 1] ?? 0) / 127.5 - 1) as number;
      data[2 * area + i] = ((image.data[p] ?? 0) / 127.5 - 1) as number;
    }
  }
  return { data, width, height };
}

/**
 * Decodificador CTC greedy: argmax por paso de tiempo, colapsa repeticiones
 * y elimina el blank (índice 0). `logits` es [seqLen, numClasses] aplanado.
 */
export function ctcGreedyDecode(
  logits: Float32Array,
  seqLen: number,
  numClasses: number,
  dict: readonly string[],
): string {
  let out = '';
  let prev = -1;
  for (let t = 0; t < seqLen; t++) {
    let best = 0;
    let bestVal = -Infinity;
    for (let c = 0; c < numClasses; c++) {
      const v = logits[t * numClasses + c] ?? -Infinity;
      if (v > bestVal) {
        bestVal = v;
        best = c;
      }
    }
    if (best !== 0 && best !== prev) {
      out += dict[best - 1] ?? '';
    }
    prev = best;
  }
  return out;
}

// --- Etapa 2 (cont.): fuzzy bilingüe ES/EN ---------------------------------

export interface FuzzyTitleMatch {
  cardId: string;
  name: string;
  /** Nombre oficial en español (Yugipedia `es_name`), o null si no lo hay. */
  nameEs?: string | null;
  /** Tipo de carta del índice, o null si no lo trae (zona por defecto). */
  cardType?: string | null;
  score: number;
  /** Idioma del nombre contra el que mejor casó el texto OCR: 'es' si el
   *  título leído es el español, 'en' si es el inglés. Decide qué nombre se
   *  muestra: una carta en inglés debe mostrar su nombre en inglés aunque
   *  el índice tenga `name_es`. */
  matchedLang: 'en' | 'es';
}

export interface FuzzyTitleEntry {
  cardId: string;
  name: string;
  /** Nombre oficial en español (Yugipedia `es_name`), o null si no lo hay. */
  nameEs?: string | null;
  /** Tipo de carta del índice, o null si no lo trae (zona por defecto). */
  cardType?: string | null;
  /** Nombre normalizado en inglés (name_en). */
  normalizedEn: string;
  /** Nombre normalizado en español (name_es), si existe. */
  normalizedEs?: string;
}

/** Similitud Levenshtein normalizada (0..1): 1 = idénticos. */
function levenshteinSimilarity(a: string, b: string): number {
  return Math.max(0, 1 - levenshtein(a, b) / Math.max(a.length, b.length));
}

/** Cruza un texto OCR contra el índice normalizado ES/EN (trigramas + Levenshtein). */
export function matchTitleFuzzy(
  ocrText: string,
  entries: readonly FuzzyTitleEntry[],
  limit = 3,
): FuzzyTitleMatch[] {
  const queryNorm = normalizeText(ocrText);
  if (!queryNorm) return [];
  const scored: FuzzyTitleMatch[] = [];
  for (const entry of entries) {
    // Puntuación por idioma, por separado: el inglés usa trigramas +
    // Levenshtein, el español trigramas. El mejor de los dos es el score
    // (idéntico al cálculo anterior) y el idioma ganador es `matchedLang`.
    const scoreEn = Math.max(
      fuzzyTitleScore(queryNorm, entry.normalizedEn),
      // El Levenshtein puro ayuda con errores de 1-2 caracteres del OCR.
      levenshteinSimilarity(queryNorm, entry.normalizedEn),
    );
    const scoreEs = entry.normalizedEs
      ? fuzzyTitleScore(queryNorm, entry.normalizedEs)
      : -1;
    const best = Math.max(scoreEn, scoreEs);
    const matchedLang: 'en' | 'es' = scoreEs > scoreEn ? 'es' : 'en';
    if (best >= 0.3) {
      scored.push({ cardId: entry.cardId, name: entry.name, nameEs: entry.nameEs ?? null, cardType: entry.cardType ?? null, score: Number(best.toFixed(4)), matchedLang });
    }
  }
  scored.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  return scored.slice(0, limit);
}

// --- Fusión de señales (specs §4.3) ----------------------------------------

/**
 * Si el pHash (Top 10) y el OCR coinciden en card_id, la confianza sube al
 * máximo. Devuelve el card_id fusionado o null si no hay coincidencia.
 */
export function fuseHashAndOcr(
  hashTop: readonly HashMatch[],
  ocrCardId: number | null,
): { cardId: number; confidence: number } | null {
  if (ocrCardId === null) return null;
  const hit = hashTop.find((m) => m.cardId === ocrCardId);
  if (!hit) return null;
  return { cardId: ocrCardId, confidence: 1 };
}

// --- Etapa 3: votación multi-frame ------------------------------------------

export interface VoteCandidate {
  cardId: number;
  name: string;
  /** Nombre oficial en español (Yugipedia `es_name`), o null si no lo hay. */
  nameEs?: string | null;
  /** Tipo de carta del índice, o null si no lo trae (zona por defecto). */
  cardType?: string | null;
  /** Idioma detectado por el OCR para esta carta ('es'/'en'), si el voto
   *  vino del título leído. Los votos por hash no lo tienen (el arte no
   *  tiene idioma); el ganador conserva el idioma si algún voto lo trajo. */
  matchedLang?: 'en' | 'es';
}

/** Votación sobre los últimos 5 frames válidos: gana con >= 3 votos. */
export class MultiFrameVoter {
  private readonly window: VoteCandidate[] = [];

  push(candidate: VoteCandidate): void {
    this.window.push(candidate);
    if (this.window.length > 5) this.window.shift();
  }

  get size(): number {
    return this.window.length;
  }

  winner(): (VoteCandidate & { votes: number }) | null {
    const counts = new Map<number, { name: string; nameEs?: string | null; cardType?: string | null; matchedLang?: 'en' | 'es'; votes: number }>();
    for (const c of this.window) {
      const cur = counts.get(c.cardId) ?? { name: c.name, nameEs: c.nameEs ?? null, cardType: c.cardType ?? null, votes: 0 };
      cur.votes++;
      // Si algún voto de esta carta trajo idioma (OCR), el ganador lo lleva.
      if (c.matchedLang) cur.matchedLang = c.matchedLang;
      if (c.cardType) cur.cardType = c.cardType;
      counts.set(c.cardId, cur);
    }
    let best: (VoteCandidate & { votes: number }) | null = null;
    for (const [cardId, v] of counts) {
      if (!best || v.votes > best.votes) {
        best = { cardId, name: v.name, nameEs: v.nameEs ?? null, cardType: v.cardType ?? null, matchedLang: v.matchedLang, votes: v.votes };
      }
    }
    return best && best.votes >= 3 ? best : null;
  }

  reset(): void {
    this.window.length = 0;
  }
}

// --- Interfaz desacoplada (testeable sin WASM) ------------------------------

/** Galería de hashes cargada en local (public/ml/, flujo local del usuario). */
export interface HashGallery {
  hashes: BigUint64Array;
  entries: ArtHashEntry[];
}

/** Base de los assets ML (public/ml/) relativa a la base de Vite: con
 *  `base: './'` es './ml/' y funciona igual en local y bajo cualquier
 *  subpath (GitHub Pages /duel-vault/). Nunca '/ml/' absoluto, que se
 *  rompería bajo un subpath. */
export const ML_BASE = `${import.meta.env.BASE_URL}ml/`;

/**
 * Carga la galería de hashes. Los assets viven en local en la máquina del
 * usuario (no están en el repo a propósito); si faltan, devuelve null y el
 * llamador debe avisar con mensaje claro, no romper la app.
 */
export async function loadHashGallery(base = ML_BASE): Promise<HashGallery | null> {
  let buf: ArrayBuffer;
  let raw: {
    image_id: number;
    card_id: number;
    name: string;
    name_es?: string | null;
    // Tipo de carta opcional (ítem 7): `type` es el campo que escribe
    // ml/build_art_hashes.py; `card_type` se acepta por si el índice
    // viene de otra fuente. Índices viejos no traen ninguno.
    type?: string | null;
    card_type?: string | null;
  }[];
  try {
    const [binRes, idxRes] = await Promise.all([
      fetch(`${base}art_hashes.bin`),
      fetch(`${base}art_hash_index.json`),
    ]);
    if (!binRes.ok || !idxRes.ok) return null;
    buf = await binRes.arrayBuffer();
    raw = (await idxRes.json()) as typeof raw;
  } catch {
    return null;
  }
  // Validación de sincronía índice<->binario: la posición i del índice es
  // el hash i del .bin. Si no coinciden en longitud, cada hash quedaría
  // asignado a otra carta en silencio; mejor un error claro y accionable
  // (el llamador lo muestra) que una galería corrupta. Esto NO devuelve
  // null: los archivos existen, están desincronizados.
  if (!Array.isArray(raw)) {
    throw new Error(
      'art_hash_index.json no es una lista de entradas. Regenera el índice y los hashes juntos con ml/build_art_hashes.py.',
    );
  }
  if (buf.byteLength % 8 !== 0) {
    throw new Error(
      `art_hashes.bin está truncado: ${buf.byteLength} bytes no es múltiplo de 8 (un hash uint64 por entrada). Regenera ambos archivos con ml/build_art_hashes.py.`,
    );
  }
  const hashes = new BigUint64Array(buf);
  if (raw.length !== hashes.length) {
    throw new Error(
      `Índice ML desincronizado: art_hash_index.json tiene ${raw.length} entradas y art_hashes.bin ${hashes.length} hashes. Regenera ambos juntos con ml/build_art_hashes.py y vuelve a desplegar.`,
    );
  }
  return {
    hashes,
    entries: raw.map((e, i) => ({
      imageId: e.image_id,
      cardId: e.card_id,
      name: e.name,
      // Índices viejos (antes del catálogo unificado) no traen name_es.
      nameEs: e.name_es ?? null,
      cardType: e.type || e.card_type || null,
      hash: hashes[i] ?? 0n,
    })),
  };
}

export interface CardScannerPipeline {
  evaluateQuality(image: RgbImage): QualityResult;
  computeArtHash(image: RgbImage): bigint;
  searchArt(hash: bigint, topK?: number): HashMatch[];
  preprocessTitle(image: RgbImage): TitleTensor;
  matchTitleFuzzy(ocrText: string, limit?: number): FuzzyTitleMatch[];
  voter: MultiFrameVoter;
}

/** Implementación del pipeline con una galería de hashes y un índice fuzzy opcionales. */
export class HybridScannerPipeline implements CardScannerPipeline {
  readonly voter = new MultiFrameVoter();

  constructor(
    private readonly gallery: HashGallery | null,
    private readonly fuzzyEntries: readonly FuzzyTitleEntry[] = [],
  ) {}

  evaluateQuality(image: RgbImage): QualityResult {
    return evaluateQuality(image);
  }

  computeArtHash(image: RgbImage): bigint {
    return computeArtHash(image);
  }

  searchArt(hash: bigint, topK = 3): HashMatch[] {
    if (!this.gallery) return [];
    return findTopKHashes(hash, this.gallery.hashes, this.gallery.entries, topK);
  }

  preprocessTitle(image: RgbImage): TitleTensor {
    return preprocessTitle(image);
  }

  matchTitleFuzzy(ocrText: string, limit = 3): FuzzyTitleMatch[] {
    return matchTitleFuzzy(ocrText, this.fuzzyEntries, limit);
  }
}

/** Normaliza una consulta de código (set code o passcode): mayúsculas, sin espacios. */
export function normalizeCodeQuery(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, '');
}

/** Fila de public/ml/set_codes.json: [set_code, card_id, english_name]. */
export type SetCodeRow = [string, number, string];

/** Entrada de set code ya cargada: `code` es el código tal como lo trae
 *  la API (ej. SR14-EN042) y `norm` su forma sin idioma. */
export interface SetCodeEntry {
  code: string;
  norm: string;
  cardId: number;
  name: string;
}

/** Normaliza un set code quitando el segmento de idioma (2 letras tras
 *  el guion): SR14-SP042 (impreso en la carta en español) y SR14-EN042
 *  (el que trae la API) quedan igual, "SR14-042". Sin guion o sin
 *  idioma (ej. AST-000) queda tal cual. También tolera el idioma a
 *  medias mientras se escribe ("SR14-SP" -> "SR14-"). */
export function normalizeSetCode(raw: string): string {
  const code = normalizeCodeQuery(raw);
  const full = /^([A-Z0-9]+)-([A-Z]{2})(.*)$/.exec(code);
  if (full) return `${full[1]}-${full[3]}`;
  const partial = /^([A-Z0-9]+)-([A-Z]{0,2})$/.exec(code);
  if (partial) return `${partial[1]}-`;
  return code;
}

/** Coincidencias de set code para una consulta ya normalizada: primero
 *  prefijo, luego "contiene", hasta `limit`. La consulta debe tener al
 *  menos 2 caracteres. */
export function findSetCodeMatches(
  queryNorm: string,
  entries: SetCodeEntry[],
  limit = 8,
): SetCodeEntry[] {
  if (queryNorm.length < 2) return [];
  // Una sola pasada: primero los prefijos (en orden) y luego los que
  // "contienen" (en orden), hasta `limit` en total.
  const prefix: SetCodeEntry[] = [];
  const contains: SetCodeEntry[] = [];
  for (const e of entries) {
    if (e.norm.startsWith(queryNorm)) prefix.push(e);
    else if (e.norm.includes(queryNorm)) contains.push(e);
  }
  return [...prefix, ...contains].slice(0, limit);
}
