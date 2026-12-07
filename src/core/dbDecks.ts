import { type IDBPTransaction } from 'idb';
import {
  assertNonEmptyNormalized,
  generateId,
} from './normalize';
import {
  BINDER_LOCATION,
  type AssembleMove,
  type AssemblePlan,
  type AssembleUnfulfilled,
  type CardRecord,
  type CardZone,
  type CopyAction,
  type DeckCardPhysicalStatus,
  type DeckRecord,
  type DeckSlotRecord,
  type DeckValidityReport,
  type PhysicalCopyRecord,
} from './types';
import {
  AssembleDriftError,
  type DuelVaultDBSchema,
  bumpChangesInTx,
  getDb,
} from './dbConnection';

export async function createDeck(
  name: string,
  options: { enforceLimits?: boolean; maxCopiesPerCard?: number } = {},
): Promise<DeckRecord> {
  const trimmed = name.trim();
  const nameKey = assertNonEmptyNormalized(trimmed, 'Nombre del mazo');
  const maxCopies = options.maxCopiesPerCard ?? 3;
  if (!Number.isInteger(maxCopies) || maxCopies < 1) {
    throw new Error('maxCopiesPerCard debe ser un entero >= 1.');
  }

  const db = await getDb();
  const now = Date.now();
  const tx = db.transaction(['decks', 'app_state'], 'readwrite');
  const existing = await tx.objectStore('decks').index('by-nameKey').get(nameKey);
  if (existing) {
    throw new Error(`Ya existe un mazo llamado "${existing.name}".`);
  }

  const deck: DeckRecord = {
    id: generateId(),
    name: trimmed,
    nameKey,
    enforceLimits: options.enforceLimits ?? true,
    maxCopiesPerCard: maxCopies,
    createdAt: now,
    updatedAt: now,
  };
  await tx.objectStore('decks').put(deck);
  await bumpChangesInTx(tx.objectStore('app_state'));
  await tx.done;
  return deck;
}

export async function renameDeck(deckId: string, newName: string): Promise<DeckRecord> {
  const trimmed = newName.trim();
  const nameKey = assertNonEmptyNormalized(trimmed, 'Nombre del mazo');
  const db = await getDb();
  const tx = db.transaction(['decks', 'app_state'], 'readwrite');
  const decksStore = tx.objectStore('decks');
  const deck = await decksStore.get(deckId);
  if (!deck) throw new Error('El mazo no existe.');

  const collision = await decksStore.index('by-nameKey').get(nameKey);
  if (collision && collision.id !== deckId) {
    throw new Error(`Ya existe un mazo llamado "${collision.name}".`);
  }

  const updated: DeckRecord = {
    ...deck,
    name: trimmed,
    nameKey,
    updatedAt: Date.now(),
  };
  await decksStore.put(updated);
  await bumpChangesInTx(tx.objectStore('app_state'));
  await tx.done;
  return updated;
}

function buildValidityReport(
  deck: DeckRecord,
  slots: DeckSlotRecord[],
  cardNames: Map<string, string>,
): DeckValidityReport {
  let mainCount = 0;
  let extraCount = 0;
  let sideCount = 0;
  const perCardTotals = new Map<string, number>();

  for (const s of slots) {
    if (s.zone === 'MAIN') mainCount += s.quantity;
    else if (s.zone === 'EXTRA') extraCount += s.quantity;
    else sideCount += s.quantity;
    perCardTotals.set(s.cardId, (perCardTotals.get(s.cardId) ?? 0) + s.quantity);
  }

  const violations: string[] = [];
  if (deck.enforceLimits) {
    if (mainCount < 40) {
      violations.push(`Main Deck incompleto: ${mainCount}/40 cartas (faltan ${40 - mainCount}).`);
    } else if (mainCount > 60) {
      violations.push(`Main Deck excede el máximo de 60 cartas (${mainCount}).`);
    }
    if (extraCount > 15) {
      violations.push(`Extra Deck excede 15 cartas (${extraCount}).`);
    }
    if (sideCount > 15) {
      violations.push(`Side Deck excede 15 cartas (${sideCount}).`);
    }
    for (const [cid, total] of perCardTotals) {
      if (total > deck.maxCopiesPerCard) {
        const label = cardNames.get(cid) ?? cid;
        violations.push(`${label}: ${total}/${deck.maxCopiesPerCard} copias combinadas.`);
      }
    }
  }

  return {
    valid: violations.length === 0,
    mainCount,
    extraCount,
    sideCount,
    violations,
  };
}

export async function setDeckEnforceLimits(
  deckId: string,
  enforceLimits: boolean,
): Promise<DeckValidityReport> {
  const db = await getDb();
  const tx = db.transaction(['decks', 'deck_slots', 'cards', 'app_state'], 'readwrite');
  const deck = await tx.objectStore('decks').get(deckId);
  if (!deck) throw new Error('El mazo no existe.');

  const updated: DeckRecord = { ...deck, enforceLimits, updatedAt: Date.now() };
  await tx.objectStore('decks').put(updated);

  const slots = await tx.objectStore('deck_slots').index('by-deck').getAll(deckId);
  const cardNames = new Map<string, string>();
  for (const s of slots) {
    if (!cardNames.has(s.cardId)) {
      const c = await tx.objectStore('cards').get(s.cardId);
      if (c) cardNames.set(s.cardId, c.name);
    }
  }
  await bumpChangesInTx(tx.objectStore('app_state'));
  await tx.done;

  return buildValidityReport(updated, slots, cardNames);
}

export async function deleteDeck(deckId: string): Promise<void> {
  const db = await getDb();
  const now = Date.now();
  const tx = db.transaction(['decks', 'deck_slots', 'physical_copies', 'app_state'], 'readwrite');
  await tx.objectStore('decks').delete(deckId);

  const slotsIdx = tx.objectStore('deck_slots').index('by-deck');
  let slotCursor = await slotsIdx.openCursor(deckId);
  while (slotCursor) {
    await slotCursor.delete();
    slotCursor = await slotCursor.continue();
  }

  const copiesIdx = tx.objectStore('physical_copies').index('by-location');
  let copyCursor = await copiesIdx.openCursor(deckId);
  while (copyCursor) {
    await copyCursor.update({ ...copyCursor.value, locationDeckId: BINDER_LOCATION, updatedAt: now });
    copyCursor = await copyCursor.continue();
  }

  await bumpChangesInTx(tx.objectStore('app_state'));
  await tx.done;
}

export async function getDeckValidity(deckId: string): Promise<DeckValidityReport> {
  const db = await getDb();
  const tx = db.transaction(['decks', 'deck_slots', 'cards'], 'readonly');
  const deck = await tx.objectStore('decks').get(deckId);
  if (!deck) throw new Error('El mazo no existe.');
  const slots = await tx.objectStore('deck_slots').index('by-deck').getAll(deckId);
  const cardNames = new Map<string, string>();
  for (const s of slots) {
    if (!cardNames.has(s.cardId)) {
      const c = await tx.objectStore('cards').get(s.cardId);
      if (c) cardNames.set(s.cardId, c.name);
    }
  }
  await tx.done;
  return buildValidityReport(deck, slots, cardNames);
}

export async function setDeckSlot(
  deckId: string,
  cardId: string,
  zone: CardZone,
  quantity: number,
  copyAction: CopyAction = { type: 'none' },
): Promise<void> {
  if (!Number.isInteger(quantity) || quantity < 0) {
    throw new Error('La cantidad debe ser un entero >= 0.');
  }

  const db = await getDb();
  const now = Date.now();
  const tx = db.transaction(
    ['decks', 'cards', 'deck_slots', 'physical_copies', 'app_state'],
    'readwrite',
  );
  const deck = await tx.objectStore('decks').get(deckId);
  if (!deck) throw new Error('El mazo no existe.');
  const card = await tx.objectStore('cards').get(cardId);
  if (!card) throw new Error('La carta no existe.');

  const slotsStore = tx.objectStore('deck_slots');
  const currentSlots = await slotsStore.index('by-deck').getAll(deckId);

  let oldQtyInZone = 0;
  let zoneTotalWithoutCard = 0;
  let cardOtherZonesTotal = 0;

  for (const s of currentSlots) {
    if (s.zone === zone) {
      if (s.cardId === cardId) oldQtyInZone = s.quantity;
      else zoneTotalWithoutCard += s.quantity;
    } else if (s.cardId === cardId) {
      cardOtherZonesTotal += s.quantity;
    }
  }

  const newZoneTotal = zoneTotalWithoutCard + quantity;
  const newCardCrossZoneTotal = cardOtherZonesTotal + quantity;

  if (deck.enforceLimits && quantity > oldQtyInZone) {
    if (zone === 'EXTRA' && newZoneTotal > 15) {
      throw new Error('Extra Deck no puede exceder 15 cartas con reglas activas.');
    }
    if (zone === 'SIDE' && newZoneTotal > 15) {
      throw new Error('Side Deck no puede exceder 15 cartas con reglas activas.');
    }
    if (newCardCrossZoneTotal > deck.maxCopiesPerCard) {
      throw new Error(
        `"${card.name}" excede el máximo de ${deck.maxCopiesPerCard} copias combinadas entre Main/Extra/Side.`,
      );
    }
  }

  if (quantity === 0) {
    await slotsStore.delete([deckId, cardId, zone]);
  } else {
    await slotsStore.put({ deckId, cardId, zone, quantity });
  }

  const copiesStore = tx.objectStore('physical_copies');
  const inDeckCopies = await copiesStore.index('by-card-location').getAll([cardId, deckId]);

  if (inDeckCopies.length > newCardCrossZoneTotal) {
    const surplus = inDeckCopies.length - newCardCrossZoneTotal;
    for (let k = 0; k < surplus; k++) {
      const copy = inDeckCopies[k];
      if (copy) {
        await copiesStore.put({ ...copy, locationDeckId: BINDER_LOCATION, updatedAt: now });
      }
    }
  }

  const presentAfterRelease = Math.min(inDeckCopies.length, newCardCrossZoneTotal);
  const remainingNeed = Math.max(0, newCardCrossZoneTotal - presentAfterRelease);

  if (copyAction.type === 'pull-from-binder' && copyAction.count > 0 && remainingNeed > 0) {
    const binderCopies = await copiesStore
      .index('by-card-location')
      .getAll([cardId, BINDER_LOCATION]);
    const take = Math.min(copyAction.count, remainingNeed, binderCopies.length);
    for (let k = 0; k < take; k++) {
      const copy = binderCopies[k];
      if (copy) {
        await copiesStore.put({ ...copy, locationDeckId: deckId, updatedAt: now });
      }
    }
  } else if (copyAction.type === 'add-new-copies' && copyAction.count > 0) {
    const toDeck = Math.min(copyAction.count, remainingNeed);
    for (let k = 0; k < copyAction.count; k++) {
      await copiesStore.put({
        id: generateId(),
        cardId,
        locationDeckId: k < toDeck ? deckId : BINDER_LOCATION,
        updatedAt: now,
      });
    }
  }

  await bumpChangesInTx(tx.objectStore('app_state'));
  await tx.done;
}

export async function getDeckPhysicalStatus(deckId: string): Promise<DeckCardPhysicalStatus[]> {
  const db = await getDb();
  const tx = db.transaction(['decks', 'deck_slots', 'physical_copies'], 'readonly');
  const deck = await tx.objectStore('decks').get(deckId);
  if (!deck) throw new Error('El mazo no existe.');

  const allDecks = await tx.objectStore('decks').getAll();
  const deckNameById = new Map(allDecks.map((d) => [d.id, d.name]));
  const slots = await tx.objectStore('deck_slots').index('by-deck').getAll(deckId);

  const neededByCard = new Map<string, number>();
  for (const s of slots) {
    neededByCard.set(s.cardId, (neededByCard.get(s.cardId) ?? 0) + s.quantity);
  }

  const copiesIdx = tx.objectStore('physical_copies').index('by-card');
  const results: DeckCardPhysicalStatus[] = [];

  for (const [cardId, needed] of neededByCard) {
    const copies = await copiesIdx.getAll(cardId);
    let present = 0;
    let inBinder = 0;
    const elsewhereCounts = new Map<string, number>();

    for (const copy of copies) {
      if (copy.locationDeckId === deckId) {
        present++;
      } else if (copy.locationDeckId === BINDER_LOCATION) {
        inBinder++;
      } else {
        elsewhereCounts.set(
          copy.locationDeckId,
          (elsewhereCounts.get(copy.locationDeckId) ?? 0) + 1,
        );
      }
    }

    const totalOwned = copies.length;
    const notOwned = Math.max(0, needed - totalOwned);
    const elsewhere = Array.from(elsewhereCounts.entries())
      .map(([otherId, count]) => ({
        deckId: otherId,
        deckName: deckNameById.get(otherId) ?? 'Mazo desconocido',
        count,
      }))
      .sort((a, b) => a.deckName.localeCompare(b.deckName));

    results.push({ cardId, needed, present, inBinder, elsewhere, notOwned });
  }

  await tx.done;
  return results;
}

async function computeAssemblePlanInTx(
  tx: IDBPTransaction<
    DuelVaultDBSchema,
    Array<'decks' | 'deck_slots' | 'physical_copies' | 'cards'> | Array<'decks' | 'deck_slots' | 'physical_copies' | 'cards' | 'app_state'>,
    'readonly' | 'readwrite'
  >,
  deckId: string,
): Promise<{ plan: AssemblePlan; copyIdsToMove: string[] }> {
  const decks = await tx.objectStore('decks').getAll();
  const targetDeck = decks.find((d) => d.id === deckId);
  if (!targetDeck) throw new Error('El mazo no existe.');

  const deckOrder = new Map<string, number>();
  const deckById = new Map<string, DeckRecord>();
  const sortedOtherDecks = decks
    .filter((d) => d.id !== deckId)
    .sort((a, b) => a.nameKey.localeCompare(b.nameKey) || a.id.localeCompare(b.id));
  sortedOtherDecks.forEach((d, idx) => {
    deckOrder.set(d.id, idx + 1);
    deckById.set(d.id, d);
  });

  const slots = await tx.objectStore('deck_slots').index('by-deck').getAll(deckId);
  const neededByCard = new Map<string, number>();
  for (const s of slots) {
    neededByCard.set(s.cardId, (neededByCard.get(s.cardId) ?? 0) + s.quantity);
  }

  const cardsMap = new Map<string, CardRecord>();
  for (const cardId of neededByCard.keys()) {
    const c = await tx.objectStore('cards').get(cardId);
    if (c) cardsMap.set(cardId, c);
  }

  const orderedCardIds = Array.from(neededByCard.keys()).sort((a, b) => {
    const na = cardsMap.get(a)?.normalizedName ?? a;
    const nb = cardsMap.get(b)?.normalizedName ?? b;
    return na.localeCompare(nb);
  });

  const copiesIdx = tx.objectStore('physical_copies').index('by-card');
  const moves: AssembleMove[] = [];
  const unfulfilled: AssembleUnfulfilled[] = [];
  const copyIdsToMove: string[] = [];

  for (const cardId of orderedCardIds) {
    const needed = neededByCard.get(cardId) ?? 0;
    const cardName = cardsMap.get(cardId)?.name ?? cardId;
    const allCopies = await copiesIdx.getAll(cardId);

    let present = 0;
    const candidates: PhysicalCopyRecord[] = [];
    for (const copy of allCopies) {
      if (copy.locationDeckId === deckId) present++;
      else candidates.push(copy);
    }

    const shortfall = Math.max(0, needed - present);
    if (shortfall === 0) continue;

    candidates.sort((a, b) => {
      const rankA = a.locationDeckId === BINDER_LOCATION ? 0 : (deckOrder.get(a.locationDeckId) ?? 9999);
      const rankB = b.locationDeckId === BINDER_LOCATION ? 0 : (deckOrder.get(b.locationDeckId) ?? 9999);
      return rankA - rankB || a.id.localeCompare(b.id);
    });

    const chosen = candidates.slice(0, shortfall);
    const groupedBySource = new Map<string, number>();
    for (const copy of chosen) {
      copyIdsToMove.push(copy.id);
      groupedBySource.set(
        copy.locationDeckId,
        (groupedBySource.get(copy.locationDeckId) ?? 0) + 1,
      );
    }

    for (const [fromDeckId, count] of groupedBySource) {
      moves.push({
        cardId,
        cardName,
        fromDeckId,
        fromLabel: fromDeckId === BINDER_LOCATION ? 'Carpeta' : (deckById.get(fromDeckId)?.name ?? 'Otro mazo'),
        count,
      });
    }

    if (chosen.length < shortfall) {
      unfulfilled.push({
        cardId,
        cardName,
        missingCount: shortfall - chosen.length,
      });
    }
  }

  const fingerprint = JSON.stringify({ deckId, moves, unfulfilled, copyIdsToMove });
  return {
    plan: { deckId, fingerprint, moves, unfulfilled },
    copyIdsToMove,
  };
}

export async function previewAssembleDeck(deckId: string): Promise<AssemblePlan> {
  const db = await getDb();
  const tx = db.transaction(['decks', 'deck_slots', 'physical_copies', 'cards'], 'readonly');
  const { plan } = await computeAssemblePlanInTx(tx, deckId);
  await tx.done;
  return plan;
}

export async function executeAssembleDeck(
  deckId: string,
  expectedFingerprint: string,
): Promise<AssemblePlan> {
  const db = await getDb();
  const now = Date.now();
  const tx = db.transaction(
    ['decks', 'deck_slots', 'physical_copies', 'cards', 'app_state'],
    'readwrite',
  );
  const { plan, copyIdsToMove } = await computeAssemblePlanInTx(tx, deckId);
  if (plan.fingerprint !== expectedFingerprint) {
    tx.abort();
    await tx.done.catch(() => {});
    throw new AssembleDriftError();
  }

  const copiesStore = tx.objectStore('physical_copies');
  for (const copyId of copyIdsToMove) {
    const copy = await copiesStore.get(copyId);
    if (copy) {
      await copiesStore.put({ ...copy, locationDeckId: deckId, updatedAt: now });
    }
  }

  await bumpChangesInTx(tx.objectStore('app_state'));
  await tx.done;
  return plan;
}


export interface DeckSummaryItem {
  deck: DeckRecord;
  validity: DeckValidityReport;
  missingPhysicalCount: number;
  presentPhysicalCount: number;
  totalNeededCount: number;
}

export async function listDecksWithSummaries(): Promise<DeckSummaryItem[]> {
  const db = await getDb();
  const tx = db.transaction(['decks', 'deck_slots', 'physical_copies', 'cards'], 'readonly');
  const [decks, allSlots, allCopies, allCards] = await Promise.all([
    tx.objectStore('decks').getAll(),
    tx.objectStore('deck_slots').getAll(),
    tx.objectStore('physical_copies').getAll(),
    tx.objectStore('cards').getAll(),
  ]);
  await tx.done;

  const cardNames = new Map(allCards.map((c) => [c.id, c.name]));
  const slotsByDeck = new Map<string, DeckSlotRecord[]>();
  for (const s of allSlots) {
    const list = slotsByDeck.get(s.deckId) ?? [];
    list.push(s);
    slotsByDeck.set(s.deckId, list);
  }

  const copiesByDeckAndCard = new Map<string, number>();
  for (const c of allCopies) {
    const k = `${c.locationDeckId}:${c.cardId}`;
    copiesByDeckAndCard.set(k, (copiesByDeckAndCard.get(k) ?? 0) + 1);
  }

  return decks
    .map((deck) => {
      const slots = slotsByDeck.get(deck.id) ?? [];
      const validity = buildValidityReport(deck, slots, cardNames);
      const neededByCard = new Map<string, number>();
      for (const s of slots) {
        neededByCard.set(s.cardId, (neededByCard.get(s.cardId) ?? 0) + s.quantity);
      }

      let totalNeededCount = 0;
      let presentPhysicalCount = 0;
      let missingPhysicalCount = 0;
      for (const [cardId, needed] of neededByCard) {
        totalNeededCount += needed;
        const present = Math.min(needed, copiesByDeckAndCard.get(`${deck.id}:${cardId}`) ?? 0);
        presentPhysicalCount += present;
        missingPhysicalCount += Math.max(0, needed - present);
      }

      return {
        deck,
        validity,
        missingPhysicalCount,
        presentPhysicalCount,
        totalNeededCount,
      };
    })
    .sort((a, b) => b.deck.updatedAt - a.deck.updatedAt);
}

export interface DeckDetailsResult {
  deck: DeckRecord;
  slots: DeckSlotRecord[];
  cardsById: Record<string, CardRecord>;
  validity: DeckValidityReport;
  statusByCardId: Record<string, DeckCardPhysicalStatus>;
}

export async function getDeckDetails(deckId: string): Promise<DeckDetailsResult> {
  const db = await getDb();
  const tx = db.transaction(['decks', 'deck_slots', 'cards', 'physical_copies'], 'readonly');
  const [deck, allDecks, slots, allCopies] = await Promise.all([
    tx.objectStore('decks').get(deckId),
    tx.objectStore('decks').getAll(),
    tx.objectStore('deck_slots').index('by-deck').getAll(deckId),
    tx.objectStore('physical_copies').getAll(),
  ]);
  if (!deck) throw new Error('El mazo no existe.');

  const cardsById: Record<string, CardRecord> = {};
  const cardNames = new Map<string, string>();
  const neededByCard = new Map<string, number>();
  for (const s of slots) {
    neededByCard.set(s.cardId, (neededByCard.get(s.cardId) ?? 0) + s.quantity);
    if (!cardsById[s.cardId]) {
      const card = await tx.objectStore('cards').get(s.cardId);
      if (card) {
        cardsById[s.cardId] = card;
        cardNames.set(card.id, card.name);
      }
    }
  }
  await tx.done;

  const deckNames = new Map(allDecks.map((d) => [d.id, d.name]));
  const copiesByCard = new Map<string, PhysicalCopyRecord[]>();
  for (const copy of allCopies) {
    if (!neededByCard.has(copy.cardId)) continue;
    const list = copiesByCard.get(copy.cardId) ?? [];
    list.push(copy);
    copiesByCard.set(copy.cardId, list);
  }

  const statusByCardId: Record<string, DeckCardPhysicalStatus> = {};
  for (const [cardId, needed] of neededByCard) {
    const copies = copiesByCard.get(cardId) ?? [];
    let present = 0;
    let inBinder = 0;
    const elsewhereCounts = new Map<string, number>();
    for (const copy of copies) {
      if (copy.locationDeckId === deckId) present++;
      else if (copy.locationDeckId === BINDER_LOCATION) inBinder++;
      else {
        elsewhereCounts.set(
          copy.locationDeckId,
          (elsewhereCounts.get(copy.locationDeckId) ?? 0) + 1,
        );
      }
    }
    statusByCardId[cardId] = {
      cardId,
      needed,
      present,
      inBinder,
      elsewhere: Array.from(elsewhereCounts.entries())
        .map(([otherId, count]) => ({
          deckId: otherId,
          deckName: deckNames.get(otherId) ?? 'Mazo desconocido',
          count,
        }))
        .sort((a, b) => a.deckName.localeCompare(b.deckName)),
      notOwned: Math.max(0, needed - copies.length),
    };
  }

  return {
    deck,
    slots,
    cardsById,
    validity: buildValidityReport(deck, slots, cardNames),
    statusByCardId,
  };
}

