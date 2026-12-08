import { describe, expect, it } from 'vitest';
import type { CardIndexEntry, CardMatch, CardRecognizer } from '../src/scanner/types';
import { EMBED_DIM, findTopKMatches } from '../src/scanner/vectorSearch';

describe('scanner vectorSearch & CardRecognizer', () => {
  it('ranks Top 3 matches by cosine similarity over Int8 embeddings', () => {
    const indexMap: CardIndexEntry[] = [
      { image_id: 101, card_id: 1, name: 'Dark Magician' },
      { image_id: 102, card_id: 2, name: 'Blue-Eyes White Dragon' },
      { image_id: 103, card_id: 3, name: 'Red-Eyes Black Dragon' },
      { image_id: 104, card_id: 4, name: 'Kuriboh' },
    ];

    const gallery = new Int8Array(indexMap.length * EMBED_DIM);
    // Card 0: [127, 0, ...]
    gallery[0 * EMBED_DIM] = 127;
    // Card 1: [90, 90, ...]
    gallery[1 * EMBED_DIM] = 90;
    gallery[1 * EMBED_DIM + 1] = 90;
    // Card 2: [0, 127, ...]
    gallery[2 * EMBED_DIM + 1] = 127;
    // Card 3: [-127, 0, ...]
    gallery[3 * EMBED_DIM] = -127;

    const query = new Float32Array(EMBED_DIM);
    query[0] = 0.95;
    query[1] = 0.31;

    const top3 = findTopKMatches(query, gallery, indexMap, 3);
    expect(top3).toHaveLength(3);
    expect(top3[0]?.name).toBe('Dark Magician');
    expect(top3[1]?.name).toBe('Blue-Eyes White Dragon');
    expect(top3[2]?.name).toBe('Red-Eyes Black Dragon');
    expect(top3[0]!.score).toBeGreaterThan(top3[1]!.score);
  });

  it('supports mocked CardRecognizer without WASM', async () => {
    const mock: CardRecognizer = {
      async init() {},
      async recognize(): Promise<CardMatch[]> {
        return [{ imageId: 101, cardId: 1, name: 'Dark Magician', score: 0.98 }];
      },
      async dispose() {},
    };
    await mock.init();
    const res = await mock.recognize(new Blob());
    expect(res[0]?.name).toBe('Dark Magician');
    await mock.dispose();
  });
});
