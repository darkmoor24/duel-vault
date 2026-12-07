import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  addPhysicalCopies,
  createDeck,
  deleteCustomAudioAsset,
  getCardMediaBlob,
  getCardPhysicalSummary,
  getCustomAudioAsset,
  getDeckDetails,
  listCardsWithLocations,
  listDecksWithSummaries,
  movePhysicalCopies,
  removePhysicalCopiesFromBinder,
  resetDbConnectionForTests,
  saveCustomAudioAsset,
  setDeckSlot,
  upsertCard,
} from '../src/core/db';
import { BINDER_LOCATION } from '../src/core/types';

async function clearDb(): Promise<void> {
  await resetDbConnectionForTests();
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase('duel-vault-db');
    req.onsuccess = () => resolve();
    req.onerror = () => resolve();
    req.onblocked = () => resolve();
  });
}

describe('vault query, movement, and audio helpers', () => {
  beforeEach(clearDb);
  afterEach(resetDbConnectionForTests);

  it('lists cards with locations, media blobs, and moves/removes physical copies safely', async () => {
    const deckA = await createDeck('Fire Kings');
    const deckB = await createDeck('Rescue-ACE');
    const jpg = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], { type: 'image/jpeg' });

    const card = await upsertCard({
      name: 'Ash Blossom',
      mediaBlob: jpg,
      addPhysicalCopies: 2,
      copyLocationDeckId: deckA.id,
    });
    await setDeckSlot(deckA.id, card.id, 'MAIN', 2);
    await setDeckSlot(deckB.id, card.id, 'MAIN', 3);

    await addPhysicalCopies(card.id, 2, BINDER_LOCATION);
    const removed = await removePhysicalCopiesFromBinder(card.id, 1);
    expect(removed).toBe(1);

    const moved = await movePhysicalCopies(card.id, deckA.id, deckB.id, 1);
    expect(moved).toBe(1);

    const cardsList = await listCardsWithLocations();
    expect(cardsList).toHaveLength(1);
    expect(cardsList[0]?.hasMedia).toBe(true);
    expect(cardsList[0]?.totalCopies).toBe(3);

    const media = await getCardMediaBlob(card.id);
    expect(media?.type).toBe('image/jpeg');

    const summary = await getCardPhysicalSummary(card.id);
    expect(summary.totalCopies).toBe(3);
    expect(summary.inBinder).toBe(1);
    expect(summary.usedInDecks).toHaveLength(2);

    const summaries = await listDecksWithSummaries();
    const sumB = summaries.find((s) => s.deck.id === deckB.id);
    expect(sumB?.presentPhysicalCount).toBe(1);
    expect(sumB?.missingPhysicalCount).toBe(2);

    const detailsB = await getDeckDetails(deckB.id);
    expect(detailsB.statusByCardId[card.id]?.inBinder).toBe(1);
    expect(detailsB.statusByCardId[card.id]?.elsewhere).toEqual([
      { deckId: deckA.id, deckName: 'Fire Kings', count: 1 },
    ]);
  });

  it('reads and deletes custom audio assets', async () => {
    const mp3 = new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/mpeg' });
    await saveCustomAudioAsset(mp3, 'boom.mp3', 1.4);
    const loaded = await getCustomAudioAsset();
    expect(loaded?.fileName).toBe('boom.mp3');

    await deleteCustomAudioAsset();
    expect(await getCustomAudioAsset()).toBeNull();
  });
});
