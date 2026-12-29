import { type IDBPTransaction } from 'idb';
import {
  assertNonEmptyNormalized,
  generateId,
  normalizeAliases,
} from './normalize';
import {
  BINDER_LOCATION,
  CARD_ZONE_LABELS,
  MAX_COPIES_PER_ZONE,
  MIN_MAIN_DECK_CARDS,
  type AssembleMove,
  type AssemblePlan,
  type AssembleUnfulfilled,
  type CardRecord,
  type CardZone,
  type CopyAction,
  type DefaultCardZone,
  type DeckCardPhysicalStatus,
  type DeckRecord,
  type DeckSlotRecord,
  type DeckValidityReport,
  type PhysicalCopyRecord,
} from './types';
import {
  ALLOWED_ZONES,
  AssembleDriftError,
  DuplicateCardError,
  type DuelVaultDBSchema,
  assertCardExists,
  assertDeckExists,
  assertIntegerAtLeast,
  broadcast,
  bumpChangesInTx,
  deleteAllByIndex,
  getDb,
  getOrCreate,
  moveCopiesTo,
  setFuzzyCache,
  updateAllByIndex,
} from './dbConnection';

/** Suma las cantidades de slots por carta. */
function sumSlotQuantities(slots: DeckSlotRecord[]): Map<string, number> {
  const neededByCard = new Map<string, number>();
  for (const s of slots) {
    neededByCard.set(s.cardId, (neededByCard.get(s.cardId) ?? 0) + s.quantity);
  }
  return neededByCard;
}

/** Nombres de las cartas de `slots` (una lectura por carta distinta). */
async function loadCardNames(
  cardsStore: { get(id: string): Promise<CardRecord | undefined> },
  slots: DeckSlotRecord[],
): Promise<Map<string, string>> {
  const cardNames = new Map<string, string>();
  for (const s of slots) {
    if (!cardNames.has(s.cardId)) {
      const c = await cardsStore.get(s.cardId);
      if (c) cardNames.set(s.cardId, c.name);
    }
  }
  return cardNames;
}

/** Estado físico de una carta respecto a `deckId` (presente / colección / otros). */
function buildDeckCardStatus(
  cardId: string,
  needed: number,
  copies: PhysicalCopyRecord[],
  deckId: string,
  deckNames: Map<string, string>,
): DeckCardPhysicalStatus {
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
  return {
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

export async function createDeck(
  name: string,
  options: { enforceLimits?: boolean; maxCopiesPerCard?: number } = {},
): Promise<DeckRecord> {
  const trimmed = name.trim();
  const nameKey = assertNonEmptyNormalized(trimmed, 'Nombre del mazo');
  // Campo histórico de compatibilidad: la regla vigente es fija,
  // máximo 3 por zona, así que ya no se acepta otro valor.
  void options.maxCopiesPerCard;
  const maxCopies = MAX_COPIES_PER_ZONE;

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

  for (const s of slots) {
    if (s.zone === 'MAIN') mainCount += s.quantity;
    else if (s.zone === 'EXTRA') extraCount += s.quantity;
    else sideCount += s.quantity;
  }

  const violations: string[] = [];
  // Máximo 3 por zona, también en casual. Un exceso histórico se avisa
  // y se puede bajar, pero no se borra solo.
  for (const slot of slots) {
    if (slot.quantity > MAX_COPIES_PER_ZONE) {
      const label = cardNames.get(slot.cardId) ?? slot.cardId;
      violations.push(
        `${label}: ${slot.quantity}/${MAX_COPIES_PER_ZONE} copias en ${CARD_ZONE_LABELS[slot.zone]}.`,
      );
    }
  }
  if (deck.enforceLimits) {
    if (mainCount < MIN_MAIN_DECK_CARDS) {
      violations.push(
        `Main Deck incompleto: ${mainCount}/${MIN_MAIN_DECK_CARDS} cartas (faltan ${MIN_MAIN_DECK_CARDS - mainCount}).`,
      );
    } else if (mainCount > 60) {
      violations.push(`Main Deck excede el máximo de 60 cartas (${mainCount}).`);
    }
    if (extraCount > 15) {
      violations.push(`Extra Deck excede 15 cartas (${extraCount}).`);
    }
    if (sideCount > 15) {
      violations.push(`Side Deck excede 15 cartas (${sideCount}).`);
    }
  }

  // Ítem 15: sin mínimo 40 en Main no es válido ni listo para jugar, ni
  // siquiera en modo casual (donde el resto de reglas no genera
  // violaciones). Extra y Side son opcionales: sin mínimo.
  const readyToPlay = mainCount >= MIN_MAIN_DECK_CARDS && violations.length === 0;
  return {
    valid: readyToPlay,
    readyToPlay,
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
  const deck = await assertDeckExists(tx.objectStore('decks'), deckId);

  const updated: DeckRecord = { ...deck, enforceLimits, updatedAt: Date.now() };
  await tx.objectStore('decks').put(updated);

  const slots = await tx.objectStore('deck_slots').index('by-deck').getAll(deckId);
  const cardNames = await loadCardNames(tx.objectStore('cards'), slots);
  await bumpChangesInTx(tx.objectStore('app_state'));
  await tx.done;

  return buildValidityReport(updated, slots, cardNames);
}

export async function deleteDeck(deckId: string): Promise<void> {
  const db = await getDb();
  const now = Date.now();
  const tx = db.transaction(['decks', 'deck_slots', 'physical_copies', 'app_state'], 'readwrite');
  await tx.objectStore('decks').delete(deckId);

  await deleteAllByIndex(tx.objectStore('deck_slots').index('by-deck'), deckId);

  await updateAllByIndex<PhysicalCopyRecord>(
    tx.objectStore('physical_copies').index('by-location'),
    deckId,
    (copy) => ({ ...copy, locationDeckId: BINDER_LOCATION, updatedAt: now }),
  );

  await bumpChangesInTx(tx.objectStore('app_state'));
  await tx.done;
}

export async function getDeckValidity(deckId: string): Promise<DeckValidityReport> {
  const db = await getDb();
  const tx = db.transaction(['decks', 'deck_slots', 'cards'], 'readonly');
  const deck = await assertDeckExists(tx.objectStore('decks'), deckId);
  const slots = await tx.objectStore('deck_slots').index('by-deck').getAll(deckId);
  const cardNames = await loadCardNames(tx.objectStore('cards'), slots);
  await tx.done;
  return buildValidityReport(deck, slots, cardNames);
}

export interface SetDeckSlotResult {
  releasedToBinder: number;
  pulledFromBinder: number;
  movedFromDeck: number;
  createdInDeck: number;
  createdInBinder: number;
}

/**
 * Fija el total de una carta en una zona. El máximo es 3 por zona,
 * también en mazos casuales; un exceso histórico se puede mantener o
 * bajar, pero nunca aumentar. Las copias físicas del mazo siguen la
 * necesidad total de todas las zonas y nunca pasan de ella.
 */
export async function setDeckSlot(
  deckId: string,
  cardId: string,
  zone: CardZone,
  quantity: number,
  copyAction: CopyAction = { type: 'none' },
): Promise<SetDeckSlotResult> {
  assertIntegerAtLeast(quantity, 0, 'La cantidad debe ser un entero >= 0.');
  if (copyAction.type !== 'none') {
    assertIntegerAtLeast(copyAction.count, 0, 'La cantidad de copias debe ser un entero >= 0.');
  }

  const db = await getDb();
  const now = Date.now();
  const tx = db.transaction(
    ['decks', 'cards', 'deck_slots', 'physical_copies', 'app_state'],
    'readwrite',
  );
  const deck = await assertDeckExists(tx.objectStore('decks'), deckId);
  const card = await assertCardExists(tx.objectStore('cards'), cardId);

  const slotsStore = tx.objectStore('deck_slots');
  const currentSlots = await slotsStore.index('by-deck').getAll(deckId);

  let oldQtyInZone = 0;
  let zoneTotalWithoutCard = 0;
  let cardOtherZonesTotal = 0;

  for (const slot of currentSlots) {
    if (slot.zone === zone) {
      if (slot.cardId === cardId) oldQtyInZone = slot.quantity;
      else zoneTotalWithoutCard += slot.quantity;
    } else if (slot.cardId === cardId) {
      cardOtherZonesTotal += slot.quantity;
    }
  }

  if (quantity > MAX_COPIES_PER_ZONE && quantity > oldQtyInZone) {
    throw new Error(
      `"${card.name}" excede el máximo de ${MAX_COPIES_PER_ZONE} copias en ${CARD_ZONE_LABELS[zone]}.`,
    );
  }

  const newZoneTotal = zoneTotalWithoutCard + quantity;
  const newCardTotal = cardOtherZonesTotal + quantity;

  if (deck.enforceLimits && quantity > oldQtyInZone) {
    if (zone === 'EXTRA' && newZoneTotal > 15) {
      throw new Error('Extra Deck no puede exceder 15 cartas con reglas activas.');
    }
    if (zone === 'SIDE' && newZoneTotal > 15) {
      throw new Error('Side Deck no puede exceder 15 cartas con reglas activas.');
    }
  }

  if (quantity === 0) {
    await slotsStore.delete([deckId, cardId, zone]);
  } else {
    await slotsStore.put({ deckId, cardId, zone, quantity });
  }

  const result: SetDeckSlotResult = {
    releasedToBinder: 0,
    pulledFromBinder: 0,
    movedFromDeck: 0,
    createdInDeck: 0,
    createdInBinder: 0,
  };
  const copiesStore = tx.objectStore('physical_copies');
  const inDeckCopies = await copiesStore.index('by-card-location').getAll([cardId, deckId]);

  if (inDeckCopies.length > newCardTotal) {
    result.releasedToBinder = inDeckCopies.length - newCardTotal;
    await moveCopiesTo(copiesStore, inDeckCopies, result.releasedToBinder, BINDER_LOCATION, now);
  }

  const presentAfterRelease = Math.min(inDeckCopies.length, newCardTotal);
  let remainingNeed = Math.max(0, newCardTotal - presentAfterRelease);

  const pullFrom = async (fromDeckId: string, count: number): Promise<number> => {
    if (count <= 0 || remainingNeed <= 0) return 0;
    const candidates = await copiesStore.index('by-card-location').getAll([cardId, fromDeckId]);
    const take = Math.min(count, remainingNeed, candidates.length);
    await moveCopiesTo(copiesStore, candidates, take, deckId, now);
    remainingNeed -= take;
    return take;
  };

  const createCopies = async (count: number, overflowToBinder: boolean): Promise<void> => {
    const toDeck = Math.min(count, remainingNeed);
    const toBinder = overflowToBinder ? count - toDeck : 0;
    for (let k = 0; k < toDeck + toBinder; k++) {
      await copiesStore.put({
        id: generateId(),
        cardId,
        locationDeckId: k < toDeck ? deckId : BINDER_LOCATION,
        updatedAt: now,
      });
    }
    result.createdInDeck += toDeck;
    result.createdInBinder += toBinder;
    remainingNeed -= toDeck;
  };

  if (copyAction.type === 'pull-from-binder') {
    result.pulledFromBinder = await pullFrom(BINDER_LOCATION, copyAction.count);
  } else if (copyAction.type === 'move-from-deck') {
    if (copyAction.fromDeckId !== deckId) {
      await assertDeckExists(
        tx.objectStore('decks'),
        copyAction.fromDeckId,
        'El mazo de origen no existe.',
      );
      result.movedFromDeck = await pullFrom(copyAction.fromDeckId, copyAction.count);
    }
  } else if (copyAction.type === 'pull-or-create') {
    result.pulledFromBinder = await pullFrom(BINDER_LOCATION, copyAction.count);
    await createCopies(copyAction.count - result.pulledFromBinder, false);
  } else if (copyAction.type === 'add-new-copies') {
    // Nunca duplicar: si ya hay copias en la colección, esas entran al
    // mazo primero y solo se registran nuevas por las que falten. El
    // excedente tampoco se crea en la colección.
    result.pulledFromBinder = await pullFrom(BINDER_LOCATION, copyAction.count);
    await createCopies(copyAction.count - result.pulledFromBinder, false);
  }

  await bumpChangesInTx(tx.objectStore('app_state'));
  await tx.done;
  return result;
}

export async function getDeckPhysicalStatus(deckId: string): Promise<DeckCardPhysicalStatus[]> {
  const db = await getDb();
  const tx = db.transaction(['decks', 'deck_slots', 'physical_copies'], 'readonly');
  await assertDeckExists(tx.objectStore('decks'), deckId);

  const allDecks = await tx.objectStore('decks').getAll();
  const deckNameById = new Map(allDecks.map((d) => [d.id, d.name]));
  const slots = await tx.objectStore('deck_slots').index('by-deck').getAll(deckId);

  const neededByCard = sumSlotQuantities(slots);

  const copiesIdx = tx.objectStore('physical_copies').index('by-card');
  const results: DeckCardPhysicalStatus[] = [];

  for (const [cardId, needed] of neededByCard) {
    const copies = await copiesIdx.getAll(cardId);
    results.push(buildDeckCardStatus(cardId, needed, copies, deckId, deckNameById));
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
  const neededByCard = sumSlotQuantities(slots);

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
        fromLabel: fromDeckId === BINDER_LOCATION ? 'Colección' : (deckById.get(fromDeckId)?.name ?? 'Otro mazo'),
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
    getOrCreate(slotsByDeck, s.deckId, () => [] as DeckSlotRecord[]).push(s);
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
      const neededByCard = sumSlotQuantities(slots);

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
  const neededByCard = sumSlotQuantities(slots);
  for (const s of slots) {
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
    getOrCreate(copiesByCard, copy.cardId, () => [] as PhysicalCopyRecord[]).push(copy);
  }

  const statusByCardId: Record<string, DeckCardPhysicalStatus> = {};
  for (const [cardId, needed] of neededByCard) {
    const copies = copiesByCard.get(cardId) ?? [];
    statusByCardId[cardId] = buildDeckCardStatus(cardId, needed, copies, deckId, deckNames);
  }

  return {
    deck,
    slots,
    cardsById,
    validity: buildValidityReport(deck, slots, cardNames),
    statusByCardId,
  };
}


export interface AddNewCardToDeckInput {
  deckId: string;
  zone: CardZone;
  quantity: number;
  name: string;
  aliases?: string[];
  defaultZone?: DefaultCardZone;
  mediaBlob?: Blob;
  physicalCopies?: number;
}

/**
 * Ítems 12/13: crea una carta NUEVA en la colección y la agrega a un mazo
 * en UNA sola transacción IDB (carta + media + slot + copias físicas +
 * bump de app_state). Todas las validaciones corren antes de cualquier
 * escritura y, ante cualquier fallo, la transacción se aborta: cero
 * registros, copias o slots. Si la carta ya existe (nombre o alias
 * normalizado ocupado) lanza DuplicateCardError sin crear nada; el flujo
 * de carta existente sigue siendo setDeckSlot/upsertCard.
 * Solo awaits IDB dentro de la transacción.
 */
export async function addNewCardToDeck(input: AddNewCardToDeckInput): Promise<CardRecord> {
  // Validaciones síncronas, antes de abrir la transacción (como upsertCard).
  const trimmedName = input.name.trim();
  const normalizedName = assertNonEmptyNormalized(trimmedName, 'Nombre de carta');
  const { aliases, normalizedAliases } = normalizeAliases(input.aliases ?? [], normalizedName);
  if (!ALLOWED_ZONES.has(input.zone)) {
    throw new Error('La zona del mazo no es válida.');
  }
  if (input.defaultZone !== undefined && input.defaultZone !== 'MAIN' && input.defaultZone !== 'EXTRA') {
    throw new Error('La zona por defecto no es válida.');
  }
  assertIntegerAtLeast(input.quantity, 1, 'La cantidad debe ser un entero >= 1.');
  const physicalCopies = input.physicalCopies ?? input.quantity;
  assertIntegerAtLeast(
    physicalCopies,
    0,
    'Las copias físicas deben ser un entero entre 0 y la cantidad del slot.',
  );
  if (physicalCopies > input.quantity) {
    throw new Error('Las copias físicas deben ser un entero entre 0 y la cantidad del slot.');
  }
  if (input.mediaBlob && input.mediaBlob.type !== 'image/jpeg') {
    throw new Error('Las fotos de cartas deben estar en formato image/jpeg.');
  }

  const db = await getDb();
  const now = Date.now();
  const cardId = generateId();
  const tx = db.transaction(
    ['decks', 'cards', 'card_media', 'deck_slots', 'physical_copies', 'app_state'],
    'readwrite',
  );

  let record: CardRecord;
  try {
    const deck = await assertDeckExists(tx.objectStore('decks'), input.deckId);

    if (input.quantity > MAX_COPIES_PER_ZONE) {
      throw new Error(
        `"${trimmedName}" excede el máximo de ${MAX_COPIES_PER_ZONE} copias en ${CARD_ZONE_LABELS[input.zone]}.`,
      );
    }
    if (deck.enforceLimits) {
      if (input.zone === 'EXTRA' || input.zone === 'SIDE') {
        const currentSlots = await tx.objectStore('deck_slots').index('by-deck').getAll(input.deckId);
        const zoneTotal = currentSlots
          .filter((s) => s.zone === input.zone)
          .reduce((sum, s) => sum + s.quantity, 0);
        if (zoneTotal + input.quantity > 15) {
          throw new Error(
            input.zone === 'EXTRA'
              ? 'Extra Deck no puede exceder 15 cartas con reglas activas.'
              : 'Side Deck no puede exceder 15 cartas con reglas activas.',
          );
        }
      }
    }

    // Nombre y alias deben estar libres en ambos índices (como upsertCard,
    // pero sin excepción por id: la carta es nueva).
    const cardsStore = tx.objectStore('cards');
    const nameIdx = cardsStore.index('by-normalizedName');
    const aliasIdx = cardsStore.index('by-normalizedAlias');
    for (const term of [normalizedName, ...normalizedAliases]) {
      const byName = await nameIdx.get(term);
      if (byName) throw new DuplicateCardError(byName, term);
      const byAlias = await aliasIdx.get(term);
      if (byAlias) throw new DuplicateCardError(byAlias, term);
    }

    // Recién aquí se escribe: carta, media, slot, copias en el mazo y bump.
    record = {
      id: cardId,
      name: trimmedName,
      normalizedName,
      aliases,
      normalizedAliases,
      defaultZone: input.defaultZone ?? 'MAIN',
      createdAt: now,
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

    await tx.objectStore('deck_slots').put({
      deckId: input.deckId,
      cardId,
      zone: input.zone,
      quantity: input.quantity,
    });

    const copiesStore = tx.objectStore('physical_copies');
    for (let k = 0; k < physicalCopies; k++) {
      await copiesStore.put({
        id: generateId(),
        cardId,
        locationDeckId: input.deckId,
        updatedAt: now,
      });
    }

    await bumpChangesInTx(tx.objectStore('app_state'));
    await tx.done;
  } catch (err) {
    // Atomicidad: cualquier fallo (validación o escritura) revierte todo.
    try {
      tx.abort();
    } catch {
      // La transacción ya terminó; no hay nada que revertir.
    }
    await tx.done.catch(() => {});
    throw err;
  }

  setFuzzyCache(null);
  broadcast({ type: 'cards-changed' });
  return record;
}
