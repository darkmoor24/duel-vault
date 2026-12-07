import { openDB, type DBSchema, type IDBPDatabase, type IDBPTransaction } from 'idb';
import {
  assertNonEmptyNormalized,
  fuzzySearchCards,
  generateId,
  normalizeAliases,
  normalizeText,
} from './normalize';
import {
  BINDER_LOCATION,
  CURRENT_BACKUP_VERSION,
  MAX_CUSTOM_AUDIO_BYTES,
  MAX_CUSTOM_AUDIO_DURATION_SEC,
  MAX_LP,
  type AllowedAudioMime,
  type AppStateEntry,
  type AssembleMove,
  type AssemblePlan,
  type AssembleUnfulfilled,
  type BackupManifest,
  type CardMediaRecord,
  type CardRecord,
  type CardZone,
  type CopyAction,
  type DeckCardPhysicalStatus,
  type DeckRecord,
  type DeckSlotRecord,
  type DeckValidityReport,
  type DefaultCardZone,
  type DuelSessionState,
  type FuzzyCardIndexEntry,
  type FuzzySearchMatch,
  type MediaAssetRecord,
  type MetaState,
  type PhysicalCopyRecord,
} from './types';
import { createStoreZip, readStoreZip } from './zip';

const DB_NAME = 'duel-vault-db';
const DB_VERSION = 1;
const ALLOWED_AUDIO_MIMES = new Set<string>([
  'audio/mpeg',
  'audio/wav',
  'audio/mp4',
  'audio/x-m4a',
  'audio/aac',
]);
const ALLOWED_ZONES = new Set<string>(['MAIN', 'EXTRA', 'SIDE']);

export class DuplicateCardError extends Error {
  readonly existingCard: CardRecord;
  constructor(existingCard: CardRecord, matchedTerm: string) {
    super(`La carta "${matchedTerm}" ya existe en tu colección como "${existingCard.name}".`);
    this.name = 'DuplicateCardError';
    this.existingCard = existingCard;
  }
}

export class AssembleDriftError extends Error {
  constructor() {
    super('El inventario cambió desde la vista previa. Recalcula antes de armar el mazo.');
    this.name = 'AssembleDriftError';
  }
}

interface DuelVaultDBSchema extends DBSchema {
  cards: {
    key: string;
    value: CardRecord;
    indexes: {
      'by-normalizedName': string;
      'by-normalizedAlias': string;
    };
  };
  card_media: {
    key: string;
    value: CardMediaRecord;
  };
  physical_copies: {
    key: string;
    value: PhysicalCopyRecord;
    indexes: {
      'by-card': string;
      'by-location': string;
      'by-card-location': [string, string];
    };
  };
  decks: {
    key: string;
    value: DeckRecord;
    indexes: {
      'by-nameKey': string;
    };
  };
  deck_slots: {
    key: [string, string, CardZone];
    value: DeckSlotRecord;
    indexes: {
      'by-deck': string;
      'by-card': string;
    };
  };
  media_assets: {
    key: string;
    value: MediaAssetRecord;
  };
  app_state: {
    key: string;
    value: AppStateEntry;
  };
}

let dbPromise: Promise<IDBPDatabase<DuelVaultDBSchema>> | null = null;
let fuzzyCache: FuzzyCardIndexEntry[] | null = null;
const versionChangeListeners = new Set<() => void>();
const syncListeners = new Set<(event: SyncMessage) => void>();

export type SyncMessage =
  | { type: 'cards-changed' }
  | { type: 'duel-session-changed' }
  | { type: 'backup-imported' };

let channel: BroadcastChannel | null = null;

function getSyncChannel(): BroadcastChannel | null {
  if (typeof BroadcastChannel === 'undefined') return null;
  if (!channel) {
    channel = new BroadcastChannel('duel-vault-sync');
    channel.onmessage = (ev: MessageEvent<SyncMessage>) => {
      const msg = ev.data;
      if (msg?.type === 'cards-changed' || msg?.type === 'backup-imported') {
        fuzzyCache = null;
      }
      for (const listener of syncListeners) {
        listener(msg);
      }
    };
  }
  return channel;
}

function broadcast(msg: SyncMessage): void {
  try {
    getSyncChannel()?.postMessage(msg);
  } catch {
    // Ignore closed channel
  }
}

export function onDbVersionChange(cb: () => void): () => void {
  versionChangeListeners.add(cb);
  return () => versionChangeListeners.delete(cb);
}

export function onSyncEvent(cb: (msg: SyncMessage) => void): () => void {
  getSyncChannel();
  syncListeners.add(cb);
  return () => syncListeners.delete(cb);
}

export async function getDb(): Promise<IDBPDatabase<DuelVaultDBSchema>> {
  getSyncChannel();
  if (!dbPromise) {
    dbPromise = openDB<DuelVaultDBSchema>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        const cards = db.createObjectStore('cards', { keyPath: 'id' });
        cards.createIndex('by-normalizedName', 'normalizedName', { unique: true });
        cards.createIndex('by-normalizedAlias', 'normalizedAliases', { multiEntry: true });

        db.createObjectStore('card_media', { keyPath: 'cardId' });

        const copies = db.createObjectStore('physical_copies', { keyPath: 'id' });
        copies.createIndex('by-card', 'cardId');
        copies.createIndex('by-location', 'locationDeckId');
        copies.createIndex('by-card-location', ['cardId', 'locationDeckId']);

        const decks = db.createObjectStore('decks', { keyPath: 'id' });
        decks.createIndex('by-nameKey', 'nameKey', { unique: true });

        const slots = db.createObjectStore('deck_slots', {
          keyPath: ['deckId', 'cardId', 'zone'],
        });
        slots.createIndex('by-deck', 'deckId');
        slots.createIndex('by-card', 'cardId');

        db.createObjectStore('media_assets', { keyPath: 'id' });
        db.createObjectStore('app_state', { keyPath: 'key' });
      },
      blocking() {
        if (dbPromise) {
          void dbPromise.then((conn) => conn.close());
          dbPromise = null;
        }
        for (const cb of versionChangeListeners) cb();
      },
      terminated() {
        dbPromise = null;
      },
    });
  }
  return dbPromise;
}

export async function resetDbConnectionForTests(): Promise<void> {
  if (dbPromise) {
    const conn = await dbPromise.catch(() => null);
    conn?.close();
    dbPromise = null;
  }
  fuzzyCache = null;
}

export function defaultDuelSession(): DuelSessionState {
  return {
    players: [
      { lp: 8000, barColor: '#22d3ee', counter: 0 },
      { lp: 8000, barColor: '#f43f5e', counter: 0 },
    ],
    turn: { number: 1, activePlayer: 0, phase: 'DP' },
    history: [],
    timer: {
      enabled: false,
      durationSec: 40 * 60,
      anchorMs: null,
      accumulatedMs: 0,
      running: false,
    },
  };
}

function createDefaultMeta(): MetaState {
  return { changesSinceBackup: 0 };
}

async function bumpChangesInTx(store: {
  get(key: 'meta'): Promise<AppStateEntry | undefined>;
  put(value: AppStateEntry): Promise<unknown>;
}): Promise<void> {
  const existing = await store.get('meta');
  const prev = existing?.key === 'meta' ? existing.value : createDefaultMeta();
  await store.put({
    key: 'meta',
    value: { ...prev, changesSinceBackup: prev.changesSinceBackup + 1 },
    updatedAt: Date.now(),
  });
}

export async function getAppState<K extends AppStateEntry['key']>(
  key: K,
): Promise<Extract<AppStateEntry, { key: K }> | null> {
  const db = await getDb();
  const entry = await db.get('app_state', key);
  return (entry as Extract<AppStateEntry, { key: K }> | undefined) ?? null;
}

export async function setAppState(entry: AppStateEntry): Promise<void> {
  const db = await getDb();
  await db.put('app_state', entry);
  if (entry.key === 'duel_session') {
    broadcast({ type: 'duel-session-changed' });
  }
}

export async function migrateFromV1LocalStorage(): Promise<{ migrated: boolean }> {
  const db = await getDb();
  const raw = typeof globalThis.localStorage !== 'undefined'
    ? globalThis.localStorage.getItem('duel-state')
    : null;

  let parsedV1: { lp?: unknown; colors?: unknown } | null = null;
  if (raw) {
    try {
      parsedV1 = JSON.parse(raw) as { lp?: unknown; colors?: unknown };
    } catch {
      parsedV1 = null;
    }
  }

  const tx = db.transaction('app_state', 'readwrite');
  const metaEntry = await tx.store.get('meta');
  const metaVal = metaEntry?.key === 'meta' ? metaEntry.value : createDefaultMeta();
  if (metaVal.migratedFrom === 'v1') {
    await tx.done;
    return { migrated: false };
  }

  let migratedSession = false;
  if (parsedV1 && Array.isArray(parsedV1.lp) && parsedV1.lp.length === 2) {
    const existingSession = await tx.store.get('duel_session');
    if (!existingSession) {
      const base = defaultDuelSession();
      const clampLp = (v: unknown, fallback: number): number => {
        const n = typeof v === 'number' ? Math.trunc(v) : Number.NaN;
        if (!Number.isFinite(n) || n < 0) return fallback;
        return Math.min(MAX_LP, n);
      };
      const validColor = (c: unknown, fallback: string): string =>
        typeof c === 'string' && /^#[0-9a-fA-F]{6}$/.test(c) ? c : fallback;

      const colors = Array.isArray(parsedV1.colors) ? parsedV1.colors : [];
      base.players[0] = {
        lp: clampLp(parsedV1.lp[0], 8000),
        barColor: validColor(colors[0], base.players[0].barColor),
      };
      base.players[1] = {
        lp: clampLp(parsedV1.lp[1], 8000),
        barColor: validColor(colors[1], base.players[1].barColor),
      };
      await tx.store.put({ key: 'duel_session', value: base, updatedAt: Date.now() });
      migratedSession = true;
    }
  }

  await tx.store.put({
    key: 'meta',
    value: { ...metaVal, migratedFrom: 'v1' },
    updatedAt: Date.now(),
  });
  await tx.done;
  return { migrated: migratedSession };
}

export async function getFuzzyCardIndex(): Promise<FuzzyCardIndexEntry[]> {
  if (fuzzyCache) return fuzzyCache;
  const db = await getDb();
  const all = await db.getAll('cards');
  fuzzyCache = all.map((c) => ({
    id: c.id,
    name: c.name,
    normalizedName: c.normalizedName,
    aliases: c.aliases,
    normalizedAliases: c.normalizedAliases,
  }));
  return fuzzyCache;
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

  fuzzyCache = null;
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

  fuzzyCache = null;
  broadcast({ type: 'cards-changed' });
}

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

export async function saveCustomAudioAsset(
  blob: Blob,
  fileName: string,
  durationSec: number,
  id = 'damage-sfx',
): Promise<MediaAssetRecord> {
  if (blob.size <= 0 || blob.size > MAX_CUSTOM_AUDIO_BYTES) {
    throw new Error('El audio debe pesar entre 1 byte y 5 MB.');
  }
  if (!Number.isFinite(durationSec) || durationSec <= 0 || durationSec > MAX_CUSTOM_AUDIO_DURATION_SEC) {
    throw new Error(`El audio personalizado no puede durar más de ${MAX_CUSTOM_AUDIO_DURATION_SEC} segundos.`);
  }
  if (!ALLOWED_AUDIO_MIMES.has(blob.type)) {
    throw new Error(`Formato de audio no compatible (${blob.type || 'desconocido'}). Usa MP3, WAV o M4A.`);
  }

  const db = await getDb();
  const record: MediaAssetRecord = {
    id,
    blob,
    mimeType: blob.type as AllowedAudioMime,
    fileName: fileName.trim() || 'custom-sfx',
    durationSec,
    updatedAt: Date.now(),
  };
  const tx = db.transaction(['media_assets', 'app_state'], 'readwrite');
  await tx.objectStore('media_assets').put(record);
  await bumpChangesInTx(tx.objectStore('app_state'));
  await tx.done;
  return record;
}

export interface PreparedBackup {
  blob: Blob;
  fileName: string;
  sizeBytes: number;
  cardCount: number;
  deckCount: number;
  mediaCount: number;
}

export async function prepareBackupZip(options: {
  includeMedia: boolean;
  recordTimestamp?: boolean;
}): Promise<PreparedBackup> {
  const db = await getDb();
  const tx = db.transaction(
    ['cards', 'card_media', 'physical_copies', 'decks', 'deck_slots', 'media_assets', 'app_state'],
    'readonly',
  );
  const cards = await tx.objectStore('cards').getAll();
  const physicalCopies = await tx.objectStore('physical_copies').getAll();
  const decks = await tx.objectStore('decks').getAll();
  const deckSlots = await tx.objectStore('deck_slots').getAll();
  const appState = await tx.objectStore('app_state').getAll();
  const cardMediaRows = options.includeMedia ? await tx.objectStore('card_media').getAll() : [];
  const mediaAssetsRows = options.includeMedia ? await tx.objectStore('media_assets').getAll() : [];
  await tx.done;

  const entries: Array<{ name: string; data: Uint8Array }> = [];
  const cardMediaMeta: BackupManifest['cardMediaMeta'] = [];
  const mediaAssetsMeta: BackupManifest['mediaAssetsMeta'] = [];

  for (const media of cardMediaRows) {
    const path = `media/${media.cardId}.jpg`;
    const buf = new Uint8Array(await media.blob.arrayBuffer());
    entries.push({ name: path, data: buf });
    cardMediaMeta.push({
      cardId: media.cardId,
      path,
      mimeType: media.mimeType,
      updatedAt: media.updatedAt,
    });
  }

  for (const asset of mediaAssetsRows) {
    const path = `audio/${asset.id}.bin`;
    const buf = new Uint8Array(await asset.blob.arrayBuffer());
    entries.push({ name: path, data: buf });
    mediaAssetsMeta.push({
      id: asset.id,
      path,
      mimeType: asset.mimeType,
      fileName: asset.fileName,
      durationSec: asset.durationSec,
      updatedAt: asset.updatedAt,
    });
  }

  const now = Date.now();
  const manifest: BackupManifest = {
    backupVersion: CURRENT_BACKUP_VERSION,
    exportedAt: now,
    cards,
    physicalCopies,
    decks,
    deckSlots,
    appState,
    cardMediaMeta,
    mediaAssetsMeta,
  };

  entries.unshift({
    name: 'manifest.json',
    data: new TextEncoder().encode(JSON.stringify(manifest)),
  });

  const zipBytes = createStoreZip(entries);
  const blob = new Blob([zipBytes.buffer.slice(zipBytes.byteOffset, zipBytes.byteOffset + zipBytes.byteLength) as ArrayBuffer], {
    type: 'application/zip',
  });

  if (options.recordTimestamp !== false) {
    const metaTx = db.transaction('app_state', 'readwrite');
    const existingMeta = await metaTx.store.get('meta');
    const prevMeta = existingMeta?.key === 'meta' ? existingMeta.value : createDefaultMeta();
    await metaTx.store.put({
      key: 'meta',
      value: { ...prevMeta, lastBackupAt: now, changesSinceBackup: 0 },
      updatedAt: now,
    });
    await metaTx.done;
  }

  const dateTag = new Date(now).toISOString().slice(0, 10);
  return {
    blob,
    fileName: `duel-vault-backup-${dateTag}.zip`,
    sizeBytes: blob.size,
    cardCount: cards.length,
    deckCount: decks.length,
    mediaCount: cardMediaMeta.length + mediaAssetsMeta.length,
  };
}

function validateManifestForRestore(raw: unknown): BackupManifest {
  if (!raw || typeof raw !== 'object') {
    throw new Error('manifest.json inválido.');
  }
  const m = raw as BackupManifest;
  if (!Number.isInteger(m.backupVersion) || m.backupVersion < 1) {
    throw new Error('backupVersion inválido.');
  }
  if (m.backupVersion > CURRENT_BACKUP_VERSION) {
    throw new Error(
      `El respaldo es versión ${m.backupVersion}, más nueva que la soportada (${CURRENT_BACKUP_VERSION}). Actualiza la app primero.`,
    );
  }
  if (
    !Array.isArray(m.cards) ||
    !Array.isArray(m.physicalCopies) ||
    !Array.isArray(m.decks) ||
    !Array.isArray(m.deckSlots) ||
    !Array.isArray(m.appState) ||
    !Array.isArray(m.cardMediaMeta) ||
    !Array.isArray(m.mediaAssetsMeta)
  ) {
    throw new Error('Estructura de manifest.json incompleta.');
  }

  const seenCardNorms = new Set<string>();
  const cardIds = new Set<string>();
  for (const c of m.cards) {
    if (!c || typeof c.id !== 'string' || typeof c.name !== 'string') {
      throw new Error('Carta inválida en respaldo.');
    }
    const norm = assertNonEmptyNormalized(c.name, 'Carta en respaldo');
    const { normalizedAliases } = normalizeAliases(Array.isArray(c.aliases) ? c.aliases : [], norm);
    for (const term of [norm, ...normalizedAliases]) {
      if (seenCardNorms.has(term)) {
        throw new Error(`Nombre o alias duplicado en respaldo: "${term}".`);
      }
      seenCardNorms.add(term);
    }
    if (c.defaultZone !== 'MAIN' && c.defaultZone !== 'EXTRA') {
      throw new Error('Zona por defecto inválida en respaldo.');
    }
    cardIds.add(c.id);
  }

  const seenDeckKeys = new Set<string>();
  const deckIds = new Set<string>();
  for (const d of m.decks) {
    if (!d || typeof d.id !== 'string' || typeof d.name !== 'string') {
      throw new Error('Mazo inválido en respaldo.');
    }
    const key = assertNonEmptyNormalized(d.name, 'Mazo en respaldo');
    if (seenDeckKeys.has(key)) {
      throw new Error(`Nombre de mazo duplicado en respaldo: "${d.name}".`);
    }
    seenDeckKeys.add(key);
    deckIds.add(d.id);
  }

  for (const copy of m.physicalCopies) {
    if (!cardIds.has(copy.cardId)) {
      throw new Error('Copia física huérfana en respaldo.');
    }
    if (copy.locationDeckId !== BINDER_LOCATION && !deckIds.has(copy.locationDeckId)) {
      throw new Error('Ubicación de copia física inexistente en respaldo.');
    }
  }

  for (const slot of m.deckSlots) {
    if (!deckIds.has(slot.deckId) || !cardIds.has(slot.cardId)) {
      throw new Error('Slot de mazo huérfano en respaldo.');
    }
    if (!ALLOWED_ZONES.has(slot.zone) || !Number.isInteger(slot.quantity) || slot.quantity < 1) {
      throw new Error('Cantidad o zona inválida en slot del respaldo.');
    }
  }

  for (const cm of m.cardMediaMeta) {
    if (cm.mimeType !== 'image/jpeg') {
      throw new Error(`MIME de imagen no permitido en respaldo: "${String(cm.mimeType)}".`);
    }
  }

  for (const ma of m.mediaAssetsMeta) {
    if (!ALLOWED_AUDIO_MIMES.has(ma.mimeType) || ma.durationSec > MAX_CUSTOM_AUDIO_DURATION_SEC) {
      throw new Error(`Audio no válido o restringido en respaldo: "${String(ma.mimeType)}".`);
    }
  }

  return m;
}

export interface RestoreBackupResult {
  safetyBackup: PreparedBackup;
  restoredCards: number;
  restoredDecks: number;
}

export async function importBackupZip(zipBytes: Uint8Array): Promise<RestoreBackupResult> {
  // 1. Desempaquetar, validar y preparar Blobs ANTES de abrir la transacción IDB
  const archive = readStoreZip(zipBytes);
  const manifestBytes = archive.get('manifest.json');
  if (!manifestBytes) {
    throw new Error('El archivo ZIP no contiene manifest.json.');
  }
  let rawManifest: unknown;
  try {
    rawManifest = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(manifestBytes));
  } catch {
    throw new Error('manifest.json no es JSON UTF-8 válido.');
  }

  const manifest = validateManifestForRestore(rawManifest);

  const restoredCardMedia: CardMediaRecord[] = [];
  for (const meta of manifest.cardMediaMeta) {
    const fileData = archive.get(meta.path);
    if (!fileData) {
      throw new Error(`Falta archivo de imagen en respaldo: ${meta.path}`);
    }
    restoredCardMedia.push({
      cardId: meta.cardId,
      blob: new Blob(
        [fileData.buffer.slice(fileData.byteOffset, fileData.byteOffset + fileData.byteLength) as ArrayBuffer],
        { type: 'image/jpeg' },
      ),
      mimeType: 'image/jpeg',
      updatedAt: meta.updatedAt,
    });
  }

  const restoredMediaAssets: MediaAssetRecord[] = [];
  for (const meta of manifest.mediaAssetsMeta) {
    const fileData = archive.get(meta.path);
    if (!fileData) {
      throw new Error(`Falta archivo de audio en respaldo: ${meta.path}`);
    }
    const blob = new Blob(
      [fileData.buffer.slice(fileData.byteOffset, fileData.byteOffset + fileData.byteLength) as ArrayBuffer],
      { type: meta.mimeType },
    );
    if (blob.size > MAX_CUSTOM_AUDIO_BYTES) {
      throw new Error(`Audio en respaldo supera el límite de 5 MB (${meta.fileName}).`);
    }
    restoredMediaAssets.push({
      id: meta.id,
      blob,
      mimeType: meta.mimeType,
      fileName: meta.fileName,
      durationSec: meta.durationSec,
      updatedAt: meta.updatedAt,
    });
  }

  // 2. Respaldo automático previo ANTES de reemplazar
  const safetyBackup = await prepareBackupZip({ includeMedia: true, recordTimestamp: false });

  // 3. Reemplazar todo en UNA sola transacción readwrite (cero awaits no-IDB dentro)
  const db = await getDb();
  const tx = db.transaction(
    ['cards', 'card_media', 'physical_copies', 'decks', 'deck_slots', 'media_assets', 'app_state'],
    'readwrite',
  );
  await tx.objectStore('cards').clear();
  await tx.objectStore('card_media').clear();
  await tx.objectStore('physical_copies').clear();
  await tx.objectStore('decks').clear();
  await tx.objectStore('deck_slots').clear();
  await tx.objectStore('media_assets').clear();
  await tx.objectStore('app_state').clear();

  for (const c of manifest.cards) {
    const norm = normalizeText(c.name);
    const { aliases, normalizedAliases } = normalizeAliases(c.aliases ?? [], norm);
    await tx.objectStore('cards').put({
      ...c,
      name: c.name.trim(),
      normalizedName: norm,
      aliases,
      normalizedAliases,
    });
  }
  for (const d of manifest.decks) {
    await tx.objectStore('decks').put({
      ...d,
      name: d.name.trim(),
      nameKey: normalizeText(d.name),
    });
  }
  for (const p of manifest.physicalCopies) await tx.objectStore('physical_copies').put(p);
  for (const s of manifest.deckSlots) await tx.objectStore('deck_slots').put(s);
  for (const cm of restoredCardMedia) await tx.objectStore('card_media').put(cm);
  for (const ma of restoredMediaAssets) await tx.objectStore('media_assets').put(ma);
  for (const st of manifest.appState) await tx.objectStore('app_state').put(st);

  await tx.done;
  fuzzyCache = null;
  broadcast({ type: 'backup-imported' });

  return {
    safetyBackup,
    restoredCards: manifest.cards.length,
    restoredDecks: manifest.decks.length,
  };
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

export async function getCustomAudioAsset(id = 'damage-sfx'): Promise<MediaAssetRecord | null> {
  const db = await getDb();
  const row = await db.get('media_assets', id);
  return row ?? null;
}

export async function deleteCustomAudioAsset(id = 'damage-sfx'): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(['media_assets', 'app_state'], 'readwrite');
  await tx.objectStore('media_assets').delete(id);
  await bumpChangesInTx(tx.objectStore('app_state'));
  await tx.done;
}
