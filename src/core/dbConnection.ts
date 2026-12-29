import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import {
  MAX_LP,
  type AppStateEntry,
  type CardMediaRecord,
  type CardRecord,
  type CardZone,
  type DeckRecord,
  type DeckSlotRecord,
  type DuelSessionState,
  type FuzzyCardIndexEntry,
  type MediaAssetRecord,
  type MetaState,
  type PhysicalCopyRecord,
} from './types';

const DB_NAME = 'duel-vault-db';
const DB_VERSION = 1;
export const ALLOWED_AUDIO_MIMES = new Set<string>([
  'audio/mpeg',
  'audio/wav',
  'audio/mp4',
  'audio/x-m4a',
  'audio/aac',
]);
export const ALLOWED_ZONES = new Set<string>(['MAIN', 'EXTRA', 'SIDE']);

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

export interface DuelVaultDBSchema extends DBSchema {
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

export function getFuzzyCache(): FuzzyCardIndexEntry[] | null {
  return fuzzyCache;
}

export function setFuzzyCache(next: FuzzyCardIndexEntry[] | null): void {
  fuzzyCache = next;
}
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

export function broadcast(msg: SyncMessage): void {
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

export function createDefaultMeta(): MetaState {
  return { changesSinceBackup: 0 };
}

export async function bumpChangesInTx(store: {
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

/* ------------------------------------------------------------------ */
/* Helpers compartidos por dbCards / dbDecks / dbBackup (solo IDB).    */
/* ------------------------------------------------------------------ */

/** Cursor IDB mínimo que usan los helpers: borrar o actualizar en bucle. */
interface IndexCursor {
  readonly value: unknown;
  delete(): Promise<void>;
  update(value: unknown): Promise<unknown>;
  continue(): Promise<IndexCursor | null>;
}

/** Índice IDB en modo lectura/escritura: los helpers solo usan openCursor. */
interface AnyReadWriteIndex {
  openCursor(query?: IDBValidKey | IDBKeyRange | null): Promise<IndexCursor | null>;
}

/** Borra todos los registros que casan con `key` en el índice dado. */
export async function deleteAllByIndex(index: AnyReadWriteIndex, key: IDBValidKey): Promise<void> {
  let cursor = await index.openCursor(key);
  while (cursor) {
    await cursor.delete();
    cursor = await cursor.continue();
  }
}

/** Aplica `update` a todos los registros que casan con `key` en el índice dado. */
export async function updateAllByIndex<T>(
  index: AnyReadWriteIndex,
  key: IDBValidKey,
  update: (value: T) => T,
): Promise<void> {
  let cursor = await index.openCursor(key);
  while (cursor) {
    await cursor.update(update(cursor.value as T));
    cursor = await cursor.continue();
  }
}

type StoreGetter<T> = { get(id: string): Promise<T | undefined> };

/** Devuelve el mazo o lanza con `message` si no existe. */
export async function assertDeckExists(
  decksStore: StoreGetter<DeckRecord>,
  deckId: string,
  message = 'El mazo no existe.',
): Promise<DeckRecord> {
  const deck = await decksStore.get(deckId);
  if (!deck) throw new Error(message);
  return deck;
}

/** Devuelve la carta o lanza con `message` si no existe. */
export async function assertCardExists(
  cardsStore: StoreGetter<CardRecord>,
  cardId: string,
  message = 'La carta no existe.',
): Promise<CardRecord> {
  const card = await cardsStore.get(cardId);
  if (!card) throw new Error(message);
  return card;
}

/** Valida que `value` sea entero >= `min`, o lanza con `message`. */
export function assertIntegerAtLeast(value: number, min: number, message: string): void {
  if (!Number.isInteger(value) || value < min) {
    throw new Error(message);
  }
}

/** Devuelve el valor asociado a `key`, creándolo con `create` si no existe. */
export function getOrCreate<K, V>(map: Map<K, V>, key: K, create: () => V): V {
  let value = map.get(key);
  if (value === undefined) {
    value = create();
    map.set(key, value);
  }
  return value;
}

/** Mueve las primeras `count` copias de `copies` a `toDeckId` (misma tx). */
export async function moveCopiesTo(
  copiesStore: { put(value: PhysicalCopyRecord): Promise<unknown> },
  copies: PhysicalCopyRecord[],
  count: number,
  toDeckId: string,
  now: number,
): Promise<void> {
  for (let k = 0; k < count; k++) {
    const copy = copies[k];
    if (copy) {
      await copiesStore.put({ ...copy, locationDeckId: toDeckId, updatedAt: now });
    }
  }
}

export interface DeckPhysicalNeed {
  needed: number;
  present: number;
  missing: number;
}

/**
 * Necesidad física de una carta en un mazo: suma de todas sus zonas.
 * Una carta puede pedir 3 en Main y 3 en Side, así que necesita 6 copias
 * físicas en ese mazo; el tope de 3 es por zona, no por ubicación.
 */
export async function getDeckPhysicalNeedInTx(
  slotsByDeck: { getAll(query: string): Promise<DeckSlotRecord[]> },
  copiesByCardLocation: {
    getAll(query: [string, string]): Promise<PhysicalCopyRecord[]>;
  },
  deckId: string,
  cardId: string,
): Promise<DeckPhysicalNeed> {
  const [slots, presentCopies] = await Promise.all([
    slotsByDeck.getAll(deckId),
    copiesByCardLocation.getAll([cardId, deckId]),
  ]);
  const needed = slots
    .filter((slot) => slot.cardId === cardId)
    .reduce((sum, slot) => sum + slot.quantity, 0);
  const present = presentCopies.length;
  return { needed, present, missing: Math.max(0, needed - present) };
}

/** Rechaza si meter `count` copias físicas excede lo que el mazo necesita. */
export function assertPhysicalCapacity(
  need: DeckPhysicalNeed,
  count: number,
  deckName: string,
): void {
  if (count <= need.missing) return;
  if (need.needed === 0) {
    throw new Error(
      `Primero agrega la carta a la lista de ${deckName}; sin eso no se guardan copias físicas ahí.`,
    );
  }
  throw new Error(
    `${deckName} necesita ${need.needed} copia(s) de esta carta, ya tiene ${need.present} y faltan ${need.missing}; no se pueden meter ${count}.`,
  );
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

type AppStateStoreRW = {
  get(key: string): Promise<AppStateEntry | undefined>;
  put(value: AppStateEntry): Promise<unknown>;
};

function parseV1State(raw: string | null): { lp?: unknown; colors?: unknown } | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as { lp?: unknown; colors?: unknown };
  } catch {
    return null;
  }
}

/** Migra la sesión v1 (LP + colores) si hay datos y aún no hay sesión guardada.
 *  Solo awaits IDB: seguro dentro de la transacción activa. */
async function migrateV1SessionInTx(
  store: AppStateStoreRW,
  parsedV1: { lp?: unknown; colors?: unknown } | null,
): Promise<boolean> {
  if (!parsedV1 || !Array.isArray(parsedV1.lp) || parsedV1.lp.length !== 2) return false;
  const existingSession = await store.get('duel_session');
  if (existingSession) return false;

  const clampLp = (v: unknown, fallback: number): number => {
    const n = typeof v === 'number' ? Math.trunc(v) : Number.NaN;
    if (!Number.isFinite(n) || n < 0) return fallback;
    return Math.min(MAX_LP, n);
  };
  const validColor = (c: unknown, fallback: string): string =>
    typeof c === 'string' && /^#[0-9a-fA-F]{6}$/.test(c) ? c : fallback;

  const base = defaultDuelSession();
  const colors = Array.isArray(parsedV1.colors) ? parsedV1.colors : [];
  base.players[0] = {
    lp: clampLp(parsedV1.lp[0], 8000),
    barColor: validColor(colors[0], base.players[0].barColor),
  };
  base.players[1] = {
    lp: clampLp(parsedV1.lp[1], 8000),
    barColor: validColor(colors[1], base.players[1].barColor),
  };
  await store.put({ key: 'duel_session', value: base, updatedAt: Date.now() });
  return true;
}

export async function migrateFromV1LocalStorage(): Promise<{ migrated: boolean }> {
  const db = await getDb();
  const raw = typeof globalThis.localStorage !== 'undefined'
    ? globalThis.localStorage.getItem('duel-state')
    : null;
  const parsedV1 = parseV1State(raw);

  const tx = db.transaction('app_state', 'readwrite');
  const metaEntry = await tx.store.get('meta');
  const metaVal = metaEntry?.key === 'meta' ? metaEntry.value : createDefaultMeta();
  if (metaVal.migratedFrom === 'v1') {
    await tx.done;
    return { migrated: false };
  }

  const migratedSession = await migrateV1SessionInTx(tx.store, parsedV1);

  await tx.store.put({
    key: 'meta',
    value: { ...metaVal, migratedFrom: 'v1' },
    updatedAt: Date.now(),
  });
  await tx.done;
  return { migrated: migratedSession };
}

