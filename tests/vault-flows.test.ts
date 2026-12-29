import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  DuplicateCardError,
  addNewCardToDeck,
  addPhysicalCopies,
  createDeck,
  deleteCustomAudioAsset,
  getAppState,
  getCardMediaBlob,
  getCardPhysicalSummary,
  getCustomAudioAsset,
  getDb,
  getDeckDetails,
  listCardsWithLocations,
  listDecksWithSummaries,
  movePhysicalCopies,
  removePhysicalCopiesFromBinder,
  resetDbConnectionForTests,
  saveCustomAudioAsset,
  searchCardsFuzzy,
  setDeckSlot,
  upsertCard,
} from '../src/core/db';
import { BINDER_LOCATION } from '../src/core/types';
import { importDecks, parseDeckImportJson } from '../src/vault/deckImport';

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

  it('registrar copias en un mazo usa primero las de la colección, sin duplicar', async () => {
    const deck = await createDeck('Test');
    const card = await upsertCard({ name: 'Worldsea Dragon Zealantis', addPhysicalCopies: 5 });
    await setDeckSlot(deck.id, card.id, 'MAIN', 3, { type: 'add-new-copies', count: 3 });
    await setDeckSlot(deck.id, card.id, 'SIDE', 2, { type: 'add-new-copies', count: 2 });
    const summary = await getCardPhysicalSummary(card.id);
    expect(summary.totalCopies).toBe(5);
    expect(summary.inBinder).toBe(0);
    expect(summary.inDecks).toEqual([{ deckId: deck.id, deckName: 'Test', count: 5 }]);
  });

  it('importa mazos desde JSON usando primero las copias de la colección', async () => {
    await upsertCard({ name: 'Ash Blossom & Joyous Spring', addPhysicalCopies: 3 });
    const parsed = parseDeckImportJson(
      JSON.stringify({
        formato: 'duel-vault-deck',
        version: 1,
        copiasFisicas: 'coleccion',
        mazos: [
          {
            nombre: 'Principal',
            main: [{ nombre: 'Ash Blossom & Joyous Spring', cantidad: 3 }],
            extra: [{ nombre: 'Salamangreat Raging Phoenix', cantidad: 1 }],
            side: [{ nombre: 'Nibiru, the Primal Being', cantidad: 2 }],
          },
        ],
      }),
    );
    const result = await importDecks(parsed);
    expect(result).toEqual({ deckNames: ['Principal'], cardCount: 6 });
    const decks = await listDecksWithSummaries();
    expect(decks).toHaveLength(1);
    // Las copias que faltaban se registraron en la colección y entraron.
    expect(decks[0]?.presentPhysicalCount).toBe(6);
    expect(decks[0]?.missingPhysicalCount).toBe(0);

    // Reimportar el mismo JSON reusa el mazo y no duplica copias.
    await importDecks(parsed);
    expect(await listDecksWithSummaries()).toHaveLength(1);
    const ash = await searchCardsFuzzy('Ash Blossom');
    const summary = await getCardPhysicalSummary(ash[0]!.id);
    expect(summary.totalCopies).toBe(3);
    expect(() => parseDeckImportJson('{no es json')).toThrow(/JSON válido/);
  });

  it('lists cards with locations, media blobs, and moves/removes physical copies safely', async () => {
    const deckA = await createDeck('Fire Kings');
    const deckB = await createDeck('Rescue-ACE');
    const jpg = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], { type: 'image/jpeg' });

    const card = await upsertCard({
      name: 'Ash Blossom',
      mediaBlob: jpg,
      addPhysicalCopies: 2,
    });
    await setDeckSlot(deckA.id, card.id, 'MAIN', 2, { type: 'pull-from-binder', count: 2 });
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

describe('addNewCardToDeck (ítems 12/13: carta nueva a un mazo, atómico)', () => {
  beforeEach(clearDb);
  afterEach(resetDbConnectionForTests);

  it('éxito: crea carta, media, slot y copias físicas en el mazo en una sola operación', async () => {
    const deck = await createDeck('Branded');
    // Calienta la caché fuzzy: tras crear, debe quedar invalidada.
    expect(await searchCardsFuzzy('lubellion')).toEqual([]);
    const metaBefore = (await getAppState('meta'))?.value.changesSinceBackup ?? 0;
    const jpg = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], { type: 'image/jpeg' });

    const card = await addNewCardToDeck({
      deckId: deck.id,
      zone: 'EXTRA',
      quantity: 2,
      name: 'Lubellion the Searing Dragon',
      aliases: ['Lubellion, el Dragón Abrasador'],
      defaultZone: 'EXTRA',
      mediaBlob: jpg,
    });

    expect(card.name).toBe('Lubellion the Searing Dragon');
    expect(card.aliases).toEqual(['Lubellion, el Dragón Abrasador']);
    expect(card.defaultZone).toBe('EXTRA');

    const details = await getDeckDetails(deck.id);
    expect(details.slots).toEqual([
      { deckId: deck.id, cardId: card.id, zone: 'EXTRA', quantity: 2 },
    ]);
    // physicalCopies por defecto = quantity, ubicadas en el mazo.
    expect(details.statusByCardId[card.id]?.present).toBe(2);
    expect(details.statusByCardId[card.id]?.notOwned).toBe(0);

    expect((await getCardMediaBlob(card.id))?.type).toBe('image/jpeg');
    const hits = await searchCardsFuzzy('dragon abrasador');
    expect(hits[0]?.id).toBe(card.id);
    const metaAfter = (await getAppState('meta'))?.value.changesSinceBackup ?? 0;
    expect(metaAfter).toBe(metaBefore + 1);
  });

  it('límite excedido: no crea carta, copias ni slot', async () => {
    const deck = await createDeck('Reglas', { enforceLimits: true, maxCopiesPerCard: 3 });
    // quantity 4 supera el máximo de 3 en la zona, también para carta nueva.
    await expect(
      addNewCardToDeck({ deckId: deck.id, zone: 'MAIN', quantity: 4, name: 'Carta Prohibida' }),
    ).rejects.toThrow(/excede el máximo de 3 copias/);

    const db = await getDb();
    expect(await db.getAll('cards')).toEqual([]);
    expect(await db.getAll('physical_copies')).toEqual([]);
    expect(await db.getAll('deck_slots')).toEqual([]);

    // Total de zona: Extra lleno a 15, una carta nueva más no entra ni se crea.
    const wide = await createDeck('Extra Lleno', { enforceLimits: true });
    for (let i = 1; i <= 15; i++) {
      await addNewCardToDeck({
        deckId: wide.id,
        zone: 'EXTRA',
        quantity: 1,
        name: `Relleno Extra ${i}`,
        physicalCopies: 0,
      });
    }
    await expect(
      addNewCardToDeck({ deckId: wide.id, zone: 'EXTRA', quantity: 1, name: 'Extra Dieciseis' }),
    ).rejects.toThrow(/Extra Deck no puede exceder 15/);
    expect(await db.getAll('cards')).toHaveLength(15);
    expect(await db.getAll('deck_slots')).toHaveLength(15);
    expect(await db.getAll('physical_copies')).toEqual([]);
  });

  it('duplicado por nombre o alias: DuplicateCardError sin crear copias, slot ni media', async () => {
    const deck = await createDeck('Branded');
    const existing = await upsertCard({
      name: 'Fallen of Albaz',
      aliases: ['Caído de Albaz'],
      addPhysicalCopies: 1,
    });
    const jpg = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], { type: 'image/jpeg' });

    await expect(
      addNewCardToDeck({
        deckId: deck.id,
        zone: 'MAIN',
        quantity: 3,
        name: 'Caído de Albaz',
        mediaBlob: jpg,
      }),
    ).rejects.toBeInstanceOf(DuplicateCardError);
    await expect(
      addNewCardToDeck({
        deckId: deck.id,
        zone: 'MAIN',
        quantity: 1,
        name: 'Otra Carta',
        aliases: ['Fallen of Albaz'],
      }),
    ).rejects.toBeInstanceOf(DuplicateCardError);

    const db = await getDb();
    expect((await db.getAll('cards')).map((c) => c.id)).toEqual([existing.id]);
    expect(await db.getAll('deck_slots')).toEqual([]);
    expect(await db.getAll('card_media')).toEqual([]);
    const copies = await db.getAll('physical_copies');
    expect(copies).toHaveLength(1);
    expect(copies[0]?.locationDeckId).toBe(BINDER_LOCATION);
  });

  it('physicalCopies 0: deja el slot sin copias físicas', async () => {
    const deck = await createDeck('Sin Físicas');
    const card = await addNewCardToDeck({
      deckId: deck.id,
      zone: 'MAIN',
      quantity: 3,
      name: 'Carta Virtual',
      physicalCopies: 0,
    });

    expect(card.defaultZone).toBe('MAIN');
    const details = await getDeckDetails(deck.id);
    expect(details.slots).toEqual([
      { deckId: deck.id, cardId: card.id, zone: 'MAIN', quantity: 3 },
    ]);
    expect(details.statusByCardId[card.id]?.present).toBe(0);
    expect(details.statusByCardId[card.id]?.notOwned).toBe(3);
    const db = await getDb();
    expect(await db.getAll('physical_copies')).toEqual([]);
  });

  it('entradas inválidas (mazo inexistente, media no jpeg, físicas > quantity, nombre vacío): cero registros', async () => {
    const deck = await createDeck('Validaciones');
    const png = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' });

    await expect(
      addNewCardToDeck({ deckId: 'no-existe', zone: 'MAIN', quantity: 1, name: 'Carta X' }),
    ).rejects.toThrow(/mazo no existe/i);
    await expect(
      addNewCardToDeck({ deckId: deck.id, zone: 'MAIN', quantity: 1, name: 'Carta X', mediaBlob: png }),
    ).rejects.toThrow(/image\/jpeg/);
    await expect(
      addNewCardToDeck({ deckId: deck.id, zone: 'MAIN', quantity: 2, name: 'Carta X', physicalCopies: 3 }),
    ).rejects.toThrow();
    await expect(
      addNewCardToDeck({ deckId: deck.id, zone: 'MAIN', quantity: 1, name: '---!!!' }),
    ).rejects.toThrow();

    const db = await getDb();
    expect(await db.getAll('cards')).toEqual([]);
    expect(await db.getAll('physical_copies')).toEqual([]);
    expect(await db.getAll('deck_slots')).toEqual([]);
    expect(await db.getAll('card_media')).toEqual([]);
  });
});
