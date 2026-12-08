// Tipos del pipeline híbrido de 3 etapas (specs §4). El índice de arte es
// por hash perceptual de 64 bits, no por embeddings: no hay vectores aquí.

export interface ArtHashEntry {
  imageId: number;
  cardId: number;
  name: string;
  /** Hash dHash de 64 bits del arte, mismo orden de bits que ml/build_art_hashes.py. */
  hash: bigint;
}

export interface HashMatch {
  imageId: number;
  cardId: number;
  name: string;
  /** Distancia de Hamming (0-64) entre el hash capturado y el de la galería. */
  hamming: number;
  /** 1 - hamming/64. */
  score: number;
}

export interface TitleTensor {
  /** Datos NCHW [1, 3, 48, W], BGR (modelo entrenado en BGR), normalizados a [-1, 1]. */
  data: Float32Array;
  width: number;
  height: number;
}

export interface OcrTitleResult {
  /** Texto ya decodificado con CTC greedy (sin blank ni repeticiones). */
  text: string;
  elapsedMs: number;
}

/** Imagen RGB mínima (estructuralmente compatible con ImageData) para que
 *  el pipeline sea testeable en Node/Vitest sin DOM ni canvas. */
export interface RgbImage {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}
