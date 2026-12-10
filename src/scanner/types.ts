// Tipos del pipeline híbrido de 3 etapas (specs §4). El índice de arte es
// por hash perceptual de 64 bits, no por embeddings: no hay vectores aquí.

export interface ArtHashEntry {
  imageId: number;
  cardId: number;
  name: string;
  /** Nombre oficial en español (Yugipedia `es_name`, catálogo unificado
   *  `ml/dataset/catalog_es.json`), o null si el índice no lo trae.
   *  Opcional: los índices generados antes del catálogo unificado no
   *  tienen el campo y se comportan como null. */
  nameEs?: string | null;
  /** Hash dHash de 64 bits del arte, mismo orden de bits que ml/build_art_hashes.py. */
  hash: bigint;
}

export interface HashMatch {
  imageId: number;
  cardId: number;
  name: string;
  /** Nombre oficial en español (Yugipedia `es_name`), o null si no lo hay. */
  nameEs?: string | null;
  /** Distancia de Hamming (0-64) entre el hash capturado y el de la galería. */
  hamming: number;
  /** 1 - hamming/64. */
  score: number;
}

/** Nombre que se muestra en la UI: el ES oficial si existe, si no el
 *  canónico en inglés. El inglés se conserva como clave canónica para
 *  guardar y matchear; esto solo decide lo visible. Prioridad completa:
 *  alias del usuario > `nameEs` > inglés (ver CardScannerModal). */
export function displayCardName(name: string, nameEs?: string | null): string {
  return nameEs ?? name;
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
