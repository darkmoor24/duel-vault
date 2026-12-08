import type { CardIndexEntry, CardMatch } from './types';

export const EMBED_DIM = 128;

/**
 * Pure TypeScript Top-K cosine similarity search over L2-normalized
 * query vector and Int8-quantized gallery embeddings (scale 127).
 */
export function findTopKMatches(
  query: Float32Array,
  galleryInt8: Int8Array,
  indexMap: readonly CardIndexEntry[],
  topK = 3,
): CardMatch[] {
  const count = Math.min(indexMap.length, Math.floor(galleryInt8.length / EMBED_DIM));
  if (count === 0) return [];

  // L2-normalize query and pre-scale by 1/127
  let normSq = 0;
  for (let d = 0; d < EMBED_DIM; d++) {
    const v = query[d] ?? 0;
    normSq += v * v;
  }
  const invNorm = 1 / (Math.sqrt(normSq) * 127 + 1e-8);
  const scaledQ = new Float32Array(EMBED_DIM);
  for (let d = 0; d < EMBED_DIM; d++) {
    scaledQ[d] = (query[d] ?? 0) * invNorm;
  }

  const best: CardMatch[] = [];
  for (let i = 0; i < count; i++) {
    const offset = i * EMBED_DIM;
    let dot = 0;
    for (let d = 0; d < EMBED_DIM; d++) {
      dot += scaledQ[d]! * galleryInt8[offset + d]!;
    }
    if (best.length < topK || dot > best[best.length - 1]!.score) {
      const entry = indexMap[i]!;
      best.push({
        imageId: entry.image_id,
        cardId: entry.card_id,
        name: entry.name,
        score: dot,
      });
      best.sort((a, b) => b.score - a.score);
      if (best.length > topK) best.pop();
    }
  }
  return best;
}
