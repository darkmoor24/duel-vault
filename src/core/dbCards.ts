import {
  assertNonEmptyNormalized,
  fuzzySearchCards,
  generateId,
  normalizeAliases,
} from './normalize';
import {
  BINDER_LOCATION,
  type CardRecord,
  type DefaultCardZone,
  type FuzzyCardIndexEntry,
  type FuzzySearchMatch,
} from './types';
import {
  DuplicateCardError,
  broadcast,
  bumpChangesInTx,
  getDb,
  getFuzzyCache,
  setFuzzyCache,
} from './dbConnection';

export async function getFuzzyCardIndex(): Promise<FuzzyCardIndexEntry[]> {
  const cached = getFuzzyCache();
  if (cached) return cached;
  const db = await getDb();
  const all = await db.getAll('cards');
  const next = all.map((c) => ({
    id: c.id,
    name: c.name,
    normalizedName: c.normalizedName,
    aliases: c.aliases,
    normalizedAliases: c.normalizedAliases,
  }));
  setFuzzyCache(next);
  return next;
}

export async function searchCardsFuzzy(query: string, limit = 5): Promise<FuzzySearchMatch[]> {
  const index = await getFuzzyCardIndex();
  return fuzzySearchCards(query, index, limit);
}

export interface UpsertCardInput {
  id?: string;
  name: string;
  aliases?: string[];
  defaultZone?: DefaultCardZone;
  notes?: string;
  mediaBlob?: Blob;
  addPhysicalCopies?: number;
  copyLocationDeckId?: string;
}

export async function upsertCard(input: UpsertCardInput): Promise<CardRecord> {
  const trimmedName = input.name.trim();
  const normalizedName = assertNonEmptyNormalized(trimmedName, 'Nombre de carta');
  const { aliases, normalizedAliases } = normalizeAliases(input.aliases ?? [], normalizedName);
  const addCopies = input.addPhysicalCopies ?? 0;
  if (!Number.isInteger(addCopies) || addCopies < 0) {
    throw new Error('La cantidad de copias físicas debe ser un entero mayor o igual a 0.');
  }
  if (input.mediaBlob && input.mediaBlob.type !== 'image/jpeg') {
    throw new Error('Las fotos de cartas deben estar en formato image/jpeg.');
  }

  const db = await getDb();
  const now = Date.now();
  const cardId = input.id ?? generateId();
  const targetDeckId = input.copyLocationDeckId ?? BINDER_LOCATION;

  const tx = db.transaction(
    ['cards', 'card_media', 'physical_copies', 'decks', 'app_state'],
    'readwrite',
  );
  const cardsStore = tx.objectStore('cards');
  const nameIdx = cardsStore.index('by-normalizedName');
  const aliasIdx = cardsStore.index('by-normalizedAlias');

  if (targetDeckId !== BINDER_LOCATION) {
    const targetDeck = await tx.objectStore('decks').get(targetDeckId);
    if (!targetDeck) {
      throw new Error('El mazo destino seleccionado no existe.');
    }
  }

  const allTerms = [normalizedName, ...normalizedAliases];
  for (const term of allTerms) {
    const byName = await nameIdx.get(term);
    if (byName && byName.id !== cardId) {
      throw new DuplicateCardError(byName, term);
    }
    const byAlias = await aliasIdx.get(term);
    if (byAlias && byAlias.id !== cardId) {
      throw new DuplicateCardError(byAlias, term);
    }
  }

  const existing = await cardsStore.get(cardId);
  const record: CardRecord = {
    id: cardId,
    name: trimmedName,
    normalizedName,
    aliases,
    normalizedAliases,
    defaultZone: input.defaultZone ?? existing?.defaultZone ?? 'MAIN',
    notes: input.notes?.trim() || undefined,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
  await cardsStore.put(record);

  if (input.mediaBlob) {
    await tx.objectStore('card_media').put({
      cardId,
      blob: input.mediaBlob,
      mimeType: 'image/jpeg',
      updatedAt: now,
    });
  }

  if (addCopies > 0) {
    const copiesStore = tx.objectStore('physical_copies');
    for (let k = 0; k < addCopies; k++) {
      await copiesStore.put({
        id: generateId(),
        cardId,
        locationDeckId: targetDeckId,
        updatedAt: now,
      });
    }
  }

  await bumpChangesInTx(tx.objectStore('app_state'));
  await tx.done;

  setFuzzyCache(null);
  broadcast({ type: 'cards-changed' });
  return record;
}

export async function deleteCard(cardId: string): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(
    ['cards', 'card_media', 'physical_copies', 'deck_slots', 'app_state'],
    'readwrite',
  );
  await tx.objectStore('cards').delete(cardId);
  await tx.objectStore('card_media').delete(cardId);

  const copiesIdx = tx.objectStore('physical_copies').index('by-card');
  let copyCursor = await copiesIdx.openCursor(cardId);
  while (copyCursor) {
    await copyCursor.delete();
    copyCursor = await copyCursor.continue();
  }

  const slotsIdx = tx.objectStore('deck_slots').index('by-card');
  let slotCursor = await slotsIdx.openCursor(cardId);
  while (slotCursor) {
    await slotCursor.delete();
    slotCursor = await slotCursor.continue();
  }

  await bumpChangesInTx(tx.objectStore('app_state'));
  await tx.done;

  setFuzzyCache(null);
  broadcast({ type: 'cards-changed' });
}


export interface CardWithLocationSummary {
  card: CardRecord;
  totalCopies: number;
  locations: Array<{ deckId: string; label: string; count: number }>;
  hasMedia: boolean;
}

export async function listCardsWithLocations(): Promise<CardWithLocationSummary[]> {
  const db = await getDb();
  const tx = db.transaction(['cards', 'physical_copies', 'decks', 'card_media'], 'readonly');
  const [cards, copies, decks, mediaKeys] = await Promise.all([
    tx.objectStore('cards').getAll(),
    tx.objectStore('physical_copies').getAll(),
    tx.objectStore('decks').getAll(),
    tx.objectStore('card_media').getAllKeys(),
  ]);
  await tx.done;

  const deckNames = new Map(decks.map((d) => [d.id, d.name]));
  const mediaSet = new Set(mediaKeys);
  const copiesByCard = new Map<string, Map<string, number>>();
  const totalByCard = new Map<string, number>();

  for (const copy of copies) {
    totalByCard.set(copy.cardId, (totalByCard.get(copy.cardId) ?? 0) + 1);
    let locMap = copiesByCard.get(copy.cardId);
    if (!locMap) {
      locMap = new Map<string, number>();
      copiesByCard.set(copy.cardId, locMap);
    }
    locMap.set(copy.locationDeckId, (locMap.get(copy.locationDeckId) ?? 0) + 1);
  }

  return cards
    .map((card) => {
      const locMap = copiesByCard.get(card.id) ?? new Map<string, number>();
      const locations = Array.from(locMap.entries())
        .map(([deckId, count]) => ({
          deckId,
          label: deckId === BINDER_LOCATION ? 'Carpeta' : (deckNames.get(deckId) ?? 'Otro mazo'),
          count,
        }))
        .sort((a, b) => {
          if (a.deckId === BINDER_LOCATION) return 1;
          if (b.deckId === BINDER_LOCATION) return -1;
          return a.label.localeCompare(b.label);
        });
      return {
        card,
        totalCopies: totalByCard.get(card.id) ?? 0,
        locations,
        hasMedia: mediaSet.has(card.id),
      };
    })
    .sort((a, b) => a.card.name.localeCompare(b.card.name));
}

export async function getCardMediaBlob(cardId: string): Promise<Blob | null> {
  const db = await getDb();
  const row = await db.get('card_media', cardId);
  return row?.blob ?? null;
}

export interface CardPhysicalSummary {
  totalCopies: number;
  inBinder: number;
  inDecks: Array<{ deckId: string; deckName: string; count: number }>;
  usedInDecks: Array<{ deckId: string; deckName: string; quantity: number }>;
}

export async function getCardPhysicalSummary(cardId: string): Promise<CardPhysicalSummary> {
  const db = await getDb();
  const tx = db.transaction(['physical_copies', 'deck_slots', 'decks'], 'readonly');
  const [copies, slots, decks] = await Promise.all([
    tx.objectStore('physical_copies').index('by-card').getAll(cardId),
    tx.objectStore('deck_slots').index('by-card').getAll(cardId),
    tx.objectStore('decks').getAll(),
  ]);
  await tx.done;

  const deckNames = new Map(decks.map((d) => [d.id, d.name]));
  let inBinder = 0;
  const deckCopyCounts = new Map<string, number>();
  for (const copy of copies) {
    if (copy.locationDeckId === BINDER_LOCATION) {
      inBinder++;
    } else {
      deckCopyCounts.set(
        copy.locationDeckId,
        (deckCopyCounts.get(copy.locationDeckId) ?? 0) + 1,
      );
    }
  }

  const slotQtyByDeck = new Map<string, number>();
  for (const slot of slots) {
    slotQtyByDeck.set(slot.deckId, (slotQtyByDeck.get(slot.deckId) ?? 0) + slot.quantity);
  }

  return {
    totalCopies: copies.length,
    inBinder,
    inDecks: Array.from(deckCopyCounts.entries())
      .map(([deckId, count]) => ({
        deckId,
        deckName: deckNames.get(deckId) ?? 'Otro mazo',
        count,
      }))
      .sort((a, b) => a.deckName.localeCompare(b.deckName)),
    usedInDecks: Array.from(slotQtyByDeck.entries())
      .map(([deckId, quantity]) => ({
        deckId,
        deckName: deckNames.get(deckId) ?? 'Otro mazo',
        quantity,
      }))
      .sort((a, b) => a.deckName.localeCompare(b.deckName)),
  };
}

export async function addPhysicalCopies(
  cardId: string,
  count: number,
  locationDeckId = BINDER_LOCATION,
): Promise<void> {
  if (!Number.isInteger(count) || count < 1) {
    throw new Error('La cantidad de copias a agregar debe ser >= 1.');
  }
  const db = await getDb();
  const now = Date.now();
  const tx = db.transaction(['cards', 'decks', 'physical_copies', 'app_state'], 'readwrite');
  const card = await tx.objectStore('cards').get(cardId);
  if (!card) throw new Error('La carta no existe.');
  if (locationDeckId !== BINDER_LOCATION) {
    const deck = await tx.objectStore('decks').get(locationDeckId);
    if (!deck) throw new Error('El mazo destino no existe.');
  }
  const copiesStore = tx.objectStore('physical_copies');
  for (let i = 0; i < count; i++) {
    await copiesStore.put({ id: generateId(), cardId, locationDeckId, updatedAt: now });
  }
  await bumpChangesInTx(tx.objectStore('app_state'));
  await tx.done;
}

export async function removePhysicalCopiesFromBinder(
  cardId: string,
  count: number,
): Promise<number> {
  if (!Number.isInteger(count) || count < 1) {
    throw new Error('La cantidad a quitar debe ser >= 1.');
  }
  const db = await getDb();
  const tx = db.transaction(['physical_copies', 'app_state'], 'readwrite');
  const copiesStore = tx.objectStore('physical_copies');
  const binderCopies = await copiesStore
    .index('by-card-location')
    .getAll([cardId, BINDER_LOCATION]);
  const toDelete = Math.min(count, binderCopies.length);
  for (let i = 0; i < toDelete; i++) {
    const copy = binderCopies[i];
    if (copy) await copiesStore.delete(copy.id);
  }
  if (toDelete > 0) {
    await bumpChangesInTx(tx.objectStore('app_state'));
  }
  await tx.done;
  return toDelete;
}

export async function movePhysicalCopies(
  cardId: string,
  fromDeckId: string,
  toDeckId: string,
  count: number,
): Promise<number> {
  if (!Number.isInteger(count) || count < 1) {
    throw new Error('La cantidad a mover debe ser >= 1.');
  }
  if (fromDeckId === toDeckId) return 0;

  const db = await getDb();
  const now = Date.now();
  const tx = db.transaction(['decks', 'physical_copies', 'app_state'], 'readwrite');
  if (toDeckId !== BINDER_LOCATION) {
    const deck = await tx.objectStore('decks').get(toDeckId);
    if (!deck) throw new Error('El mazo destino no existe.');
  }
  const copiesStore = tx.objectStore('physical_copies');
  const candidates = await copiesStore.index('by-card-location').getAll([cardId, fromDeckId]);
  const toMove = Math.min(count, candidates.length);
  for (let i = 0; i < toMove; i++) {
    const copy = candidates[i];
    if (copy) {
      await copiesStore.put({ ...copy, locationDeckId: toDeckId, updatedAt: now });
    }
  }
  if (toMove > 0) {
    await bumpChangesInTx(tx.objectStore('app_state'));
  }
  await tx.done;
  return toMove;
}

