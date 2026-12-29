import {
  DuplicateCardError,
  addPhysicalCopies,
  createDeck,
  listCardsWithLocations,
  listDecksWithSummaries,
  setDeckSlot,
  upsertCard,
} from '../core/db';
import { normalizeText } from '../core/normalize';
import type { CardZone } from '../core/types';

/**
 * Formato JSON para importar mazos (pensado para que otro agente lo genere):
 *
 * {
 *   "formato": "duel-vault-deck",
 *   "version": 1,
 *   "copiasFisicas": "coleccion",
 *   "mazos": [
 *     {
 *       "nombre": "Mi mazo",
 *       "main":  [{ "nombre": "Ash Blossom & Joyous Spring", "cantidad": 3 }],
 *       "extra": [{ "nombre": "Salamangreat Raging Phoenix", "cantidad": 1 }],
 *       "side":  [{ "nombre": "Nibiru, the Primal Being", "cantidad": 2 }]
 *     }
 *   ]
 * }
 *
 * copiasFisicas: "coleccion" (registra en tu colección las copias que
 * falten y las pone en el primer mazo que las necesita; las staples
 * compartidas no se duplican: el total físico es el máximo que pide un
 * solo mazo), "registrar" (igual que "coleccion") o "ninguna" (solo la
 * lista, sin copias físicas). También se aceptan claves en inglés
 * (name/quantity/mainDeck/extraDeck/sideDeck/decks) y un solo mazo sin
 * envolver en "mazos".
 */
export type ImportPhysicalMode = 'coleccion' | 'registrar' | 'ninguna';

export interface ImportDeckCard {
  name: string;
  nameEs?: string;
  quantity: number;
}

export interface ImportDeck {
  name: string;
  zones: Record<CardZone, ImportDeckCard[]>;
}

export interface ParsedDeckImport {
  physicalMode: ImportPhysicalMode;
  decks: ImportDeck[];
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function pick(record: Record<string, unknown>, keys: string[]): unknown {
  for (const key of keys) {
    if (record[key] !== undefined) return record[key];
  }
  return undefined;
}

function parseCards(value: unknown, zoneLabel: string): ImportDeckCard[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error(`La zona ${zoneLabel} debe ser una lista.`);
  const byName = new Map<string, ImportDeckCard>();
  for (const entry of value) {
    const record = asRecord(entry);
    const rawName = record ? pick(record, ['nombre', 'name', 'carta', 'card']) : entry;
    if (typeof rawName !== 'string' || !rawName.trim()) {
      throw new Error(`Hay una carta sin nombre en ${zoneLabel}.`);
    }
    const rawQty = record ? pick(record, ['cantidad', 'quantity', 'copias', 'count', 'qty']) : 1;
    const quantity = typeof rawQty === 'number' ? rawQty : Number(rawQty ?? 1);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 3) {
      throw new Error(
        `"${rawName.trim()}" tiene cantidad ${String(rawQty)} en ${zoneLabel}; debe ser 1, 2 o 3.`,
      );
    }
    const rawEs = record ? pick(record, ['nombreEs', 'nameEs', 'nombre_es']) : undefined;
    const key = normalizeText(rawName);
    const existing = byName.get(key);
    if (existing) {
      existing.quantity = Math.min(3, existing.quantity + quantity);
    } else {
      byName.set(key, {
        name: rawName.trim(),
        nameEs: typeof rawEs === 'string' && rawEs.trim() ? rawEs.trim() : undefined,
        quantity,
      });
    }
  }
  return [...byName.values()];
}

function parseDeck(value: unknown): ImportDeck {
  const record = asRecord(value);
  if (!record) throw new Error('Cada mazo debe ser un objeto JSON.');
  const rawName = pick(record, ['nombre', 'name', 'mazo', 'deck']);
  if (typeof rawName !== 'string' || !rawName.trim()) {
    throw new Error('Cada mazo necesita "nombre".');
  }
  return {
    name: rawName.trim(),
    zones: {
      MAIN: parseCards(pick(record, ['main', 'mainDeck', 'principal']), 'Main'),
      EXTRA: parseCards(pick(record, ['extra', 'extraDeck']), 'Extra'),
      SIDE: parseCards(pick(record, ['side', 'sideDeck', 'sideboard']), 'Side'),
    },
  };
}

export function parseDeckImportJson(text: string): ParsedDeckImport {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('El texto no es JSON válido. Revisa comas y llaves.');
  }
  const root = asRecord(parsed);
  if (!root) throw new Error('El JSON debe ser un objeto con "mazos".');
  const rawMode = pick(root, ['copiasFisicas', 'physicalCopies', 'fisicas']);
  const physicalMode: ImportPhysicalMode =
    rawMode === 'registrar' || rawMode === 'register'
      ? 'registrar'
      : rawMode === 'ninguna' || rawMode === 'none'
        ? 'ninguna'
        : 'coleccion';
  const rawDecks = pick(root, ['mazos', 'decks']);
  const decks = Array.isArray(rawDecks) ? rawDecks.map(parseDeck) : [parseDeck(root)];
  if (decks.length === 0) throw new Error('No hay mazos para importar.');
  return { physicalMode, decks };
}

export interface DeckImportResult {
  deckNames: string[];
  cardCount: number;
}

/**
 * Crea (o reusa por nombre) los mazos importados. Las cartas se buscan por
 * nombre o alias. Salvo "ninguna", las copias físicas que falten se
 * registran primero en la colección: el total físico de cada carta es el
 * máximo que pide un solo mazo, para que una staple compartida entre
 * varios mazos exista una sola vez y quede ubicada en el primer mazo que
 * la necesita; en los demás queda ausente con esa ubicación.
 */
export async function importDecks(parsed: ParsedDeckImport): Promise<DeckImportResult> {
  const existing = await listCardsWithLocations();
  const byNormalized = new Map<string, string>();
  const totalCopiesById = new Map<string, number>();
  for (const item of existing) {
    byNormalized.set(normalizeText(item.card.name), item.card.id);
    for (const alias of item.card.aliases) {
      byNormalized.set(normalizeText(alias), item.card.id);
    }
    totalCopiesById.set(item.card.id, item.totalCopies);
  }

  const resolveCardId = async (card: ImportDeckCard): Promise<string> => {
    const known =
      byNormalized.get(normalizeText(card.name)) ??
      (card.nameEs ? byNormalized.get(normalizeText(card.nameEs)) : undefined);
    if (known) return known;
    try {
      const created = await upsertCard({
        name: card.name,
        aliases: card.nameEs ? [card.nameEs] : [],
        addPhysicalCopies: 0,
      });
      byNormalized.set(normalizeText(created.name), created.id);
      totalCopiesById.set(created.id, 0);
      return created.id;
    } catch (err) {
      if (err instanceof DuplicateCardError) return err.existingCard.id;
      throw err;
    }
  };

  // Resolver todas las cartas y el máximo físico por carta antes de crear.
  const resolvedDecks: Array<{
    name: string;
    entries: Array<{ cardId: string; zone: CardZone; quantity: number }>;
  }> = [];
  const maxNeededByCard = new Map<string, number>();
  for (const deck of parsed.decks) {
    const entries: Array<{ cardId: string; zone: CardZone; quantity: number }> = [];
    const neededInDeck = new Map<string, number>();
    for (const zone of ['MAIN', 'EXTRA', 'SIDE'] as CardZone[]) {
      for (const card of deck.zones[zone]) {
        const cardId = await resolveCardId(card);
        entries.push({ cardId, zone, quantity: card.quantity });
        neededInDeck.set(cardId, (neededInDeck.get(cardId) ?? 0) + card.quantity);
      }
    }
    for (const [cardId, needed] of neededInDeck) {
      maxNeededByCard.set(cardId, Math.max(maxNeededByCard.get(cardId) ?? 0, needed));
    }
    resolvedDecks.push({ name: deck.name, entries });
  }

  if (parsed.physicalMode !== 'ninguna') {
    for (const [cardId, maxNeeded] of maxNeededByCard) {
      const missing = maxNeeded - (totalCopiesById.get(cardId) ?? 0);
      if (missing > 0) await addPhysicalCopies(cardId, missing);
    }
  }

  const existingDecks = await listDecksWithSummaries();
  const deckIdByName = new Map(
    existingDecks.map((item) => [normalizeText(item.deck.name), item.deck.id]),
  );

  const deckNames: string[] = [];
  let cardCount = 0;
  for (const deck of resolvedDecks) {
    let deckId = deckIdByName.get(normalizeText(deck.name));
    if (!deckId) {
      const created = await createDeck(deck.name);
      deckId = created.id;
      deckIdByName.set(normalizeText(created.name), created.id);
    }
    deckNames.push(deck.name);
    for (const entry of deck.entries) {
      const action =
        parsed.physicalMode === 'ninguna'
          ? { type: 'none' as const }
          : { type: 'pull-from-binder' as const, count: entry.quantity };
      await setDeckSlot(deckId, entry.cardId, entry.zone, entry.quantity, action);
      cardCount += entry.quantity;
    }
  }
  return { deckNames, cardCount };
}

export const DECK_IMPORT_EXAMPLE = `{
  "formato": "duel-vault-deck",
  "version": 1,
  "copiasFisicas": "coleccion",
  "mazos": [
    {
      "nombre": "Mi mazo principal",
      "main": [
        { "nombre": "Ash Blossom & Joyous Spring", "cantidad": 3 },
        { "nombre": "Nibiru, the Primal Being", "cantidad": 2 }
      ],
      "extra": [
        { "nombre": "Salamangreat Raging Phoenix", "cantidad": 1 }
      ],
      "side": [
        { "nombre": "Effect Veiler", "cantidad": 3 }
      ]
    }
  ]
}`;
