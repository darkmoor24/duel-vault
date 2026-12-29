import { ML_BASE } from '../core/mlAssets';
import {
  findSetCodeMatches,
  normalizeCodeQuery,
  normalizeSetCode,
  normalizeText,
  type SetCodeEntry,
  type SetCodeRow,
} from '../core/normalize';
import {
  defaultZoneForCardType,
  type CardRecord,
  type DefaultCardZone,
} from '../core/types';

export interface CatalogCard {
  id: number;
  name: string;
  nameEs: string | null;
  type: string;
  frame: string;
  race: string | null;
  attribute: string | null;
  level: number | null;
  rank: number | null;
  link: number | null;
  linkmarkers: string[] | null;
  atk: number | null;
  def: number | null;
  archetype: string | null;
  desc: string;
  imageId: number;
  imageUrl: string | null;
  normalizedName: string;
  normalizedNameEs: string;
}

export interface CardCatalog {
  generatedAt: string;
  count: number;
  cards: CatalogCard[];
  byId: Map<number, CatalogCard>;
  frames: string[];
  types: string[];
  attributes: string[];
  archetypes: string[];
}

export type CatalogSort = 'name' | 'atk' | 'def' | 'level';

export interface CatalogFilters {
  query?: string;
  frame?: string;
  type?: string;
  attribute?: string;
  archetype?: string;
  level?: number | null;
  atkMin?: number | null;
  atkMax?: number | null;
  defMin?: number | null;
  defMax?: number | null;
  onlyOwned?: boolean;
  ownedCatalogIds?: ReadonlySet<number>;
  codeCardIds?: ReadonlySet<number> | null;
  sort?: CatalogSort;
}

export interface CatalogSearchResult {
  total: number;
  cards: CatalogCard[];
}

const EXPECTED_COLS = [
  'id',
  'name',
  'name_es',
  'type',
  'frame',
  'race',
  'attribute',
  'level',
  'rank',
  'link',
  'linkmarkers',
  'atk',
  'def',
  'archetype',
  'desc',
  'image_id',
] as const;

const DICT_COLS = ['type', 'frame', 'race', 'attribute', 'archetype'] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nullableNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function nullableString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null;
}

function dictString(
  dictionaries: Record<string, string[]>,
  col: (typeof DICT_COLS)[number],
  value: unknown,
): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') return nullableString(value);
  if (typeof value !== 'number' || !Number.isInteger(value)) return null;
  return dictionaries[col]?.[value] ?? null;
}

/** Convierte el JSON compacto generado por ml/build_card_catalog.py. */
export function parseCardCatalog(raw: unknown): CardCatalog {
  if (!isRecord(raw)) throw new Error('El catálogo de cartas no tiene un formato válido.');
  if (raw.v !== 1) throw new Error('La versión del catálogo de cartas no es compatible.');
  if (!Array.isArray(raw.cols) || !Array.isArray(raw.cards) || !isRecord(raw.dict)) {
    throw new Error('El catálogo de cartas está incompleto. Vuelve a generarlo.');
  }
  const cols = raw.cols.map(String);
  for (const col of EXPECTED_COLS) {
    if (!cols.includes(col)) {
      throw new Error(`Al catálogo de cartas le falta la columna ${col}. Vuelve a generarlo.`);
    }
  }
  if (typeof raw.count !== 'number' || raw.count !== raw.cards.length) {
    throw new Error('El conteo del catálogo de cartas no coincide. Vuelve a generarlo.');
  }

  const dictionaries: Record<string, string[]> = {};
  for (const col of DICT_COLS) {
    const values = raw.dict[col];
    if (!Array.isArray(values) || values.some((v) => typeof v !== 'string')) {
      throw new Error('El catálogo de cartas está incompleto. Vuelve a generarlo.');
    }
    dictionaries[col] = values as string[];
  }

  const at = (row: unknown[], col: (typeof EXPECTED_COLS)[number]): unknown =>
    row[cols.indexOf(col)];
  const imageBase = nullableString(raw.image_base);
  const cards: CatalogCard[] = [];
  const byId = new Map<number, CatalogCard>();

  for (const rawRow of raw.cards) {
    if (!Array.isArray(rawRow) || rawRow.length !== cols.length) {
      throw new Error('El catálogo de cartas trae una fila dañada. Vuelve a generarlo.');
    }
    const id = at(rawRow, 'id');
    const name = nullableString(at(rawRow, 'name'));
    const type = dictString(dictionaries, 'type', at(rawRow, 'type'));
    const frame = dictString(dictionaries, 'frame', at(rawRow, 'frame'));
    const desc = at(rawRow, 'desc');
    const imageId = at(rawRow, 'image_id');
    if (
      typeof id !== 'number' ||
      !Number.isInteger(id) ||
      !name ||
      !type ||
      !frame ||
      typeof desc !== 'string' ||
      typeof imageId !== 'number' ||
      !Number.isInteger(imageId)
    ) {
      throw new Error('El catálogo de cartas trae una carta incompleta. Vuelve a generarlo.');
    }
    if (byId.has(id)) {
      throw new Error('El catálogo de cartas trae ids repetidos. Vuelve a generarlo.');
    }
    const nameEs = nullableString(at(rawRow, 'name_es'));
    const markers = at(rawRow, 'linkmarkers');
    const card: CatalogCard = {
      id,
      name,
      nameEs,
      type,
      frame,
      race: dictString(dictionaries, 'race', at(rawRow, 'race')),
      attribute: dictString(dictionaries, 'attribute', at(rawRow, 'attribute')),
      level: nullableNumber(at(rawRow, 'level')),
      rank: nullableNumber(at(rawRow, 'rank')),
      link: nullableNumber(at(rawRow, 'link')),
      linkmarkers: Array.isArray(markers)
        ? markers.filter((m): m is string => typeof m === 'string')
        : null,
      atk: nullableNumber(at(rawRow, 'atk')),
      def: nullableNumber(at(rawRow, 'def')),
      archetype: dictString(dictionaries, 'archetype', at(rawRow, 'archetype')),
      desc,
      imageId,
      imageUrl: imageBase ? `${imageBase}${imageId}.jpg` : null,
      normalizedName: normalizeText(name),
      normalizedNameEs: nameEs ? normalizeText(nameEs) : '',
    };
    cards.push(card);
    byId.set(id, card);
  }

  const facet = (values: Array<string | null>): string[] =>
    Array.from(new Set(values.filter((v): v is string => Boolean(v)))).sort((a, b) =>
      a.localeCompare(b),
    );

  return {
    generatedAt: typeof raw.generated_at === 'string' ? raw.generated_at : '',
    count: cards.length,
    cards,
    byId,
    frames: facet(cards.map((c) => c.frame)),
    types: facet(cards.map((c) => c.type)),
    attributes: facet(cards.map((c) => c.attribute)),
    archetypes: facet(cards.map((c) => c.archetype)),
  };
}

let catalogPromise: Promise<CardCatalog> | null = null;

/** Une el manifiesto v2 con sus partes en el formato v1 que parsea
 * parseCardCatalog. El catálogo va partido en archivos de ~1.5 MB porque
 * un solo JSON de 6.2 MB no se puede publicar por el conector (413). */
export function mergeCatalogParts(manifest: unknown, parts: unknown[]): unknown {
  if (!isRecord(manifest) || manifest.v !== 2 || !Array.isArray(manifest.parts)) {
    throw new Error('El catálogo de cartas no tiene un formato válido.');
  }
  const cards: unknown[] = [];
  for (const part of parts) {
    if (!isRecord(part) || !Array.isArray(part.cards)) {
      throw new Error('Una parte del catálogo de cartas está incompleta. Vuelve a generarlo.');
    }
    cards.push(...part.cards);
  }
  return { ...manifest, v: 1, cards };
}

async function fetchCatalogJson(file: string): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(`${ML_BASE}${file}`);
  } catch {
    throw new Error(
      'No se pudo leer el catálogo de cartas. Revisa que esté instalado.',
    );
  }
  if (!response.ok) {
    throw new Error(
      'El catálogo de cartas no está instalado. Genera el catálogo y vuelve a desplegar la app.',
    );
  }
  return response.json();
}

/** Carga perezosa: solo al abrir el creador. Queda en memoria y en la
 * caché runtime del service worker; nunca se precachea. */
export function loadCardCatalog(force = false): Promise<CardCatalog> {
  if (force) catalogPromise = null;
  if (!catalogPromise) {
    catalogPromise = (async () => {
      const manifest = await fetchCatalogJson('card_catalog.json');
      if (isRecord(manifest) && manifest.v === 2 && Array.isArray(manifest.parts)) {
        const files = manifest.parts.map((part) =>
          isRecord(part) && typeof part.file === 'string' ? part.file : '',
        );
        if (files.some((file) => !/^card_catalog_\d+\.json$/.test(file))) {
          throw new Error('El catálogo de cartas no tiene un formato válido.');
        }
        const parts = await Promise.all(files.map((file) => fetchCatalogJson(file)));
        return parseCardCatalog(mergeCatalogParts(manifest, parts));
      }
      return parseCardCatalog(manifest);
    })().catch((err: unknown) => {
      catalogPromise = null;
      throw err;
    });
  }
  return catalogPromise;
}

let setCodesPromise: Promise<SetCodeEntry[] | null> | null = null;

/** Set codes locales, solo cuando la búsqueda parece un código. */
export function loadCatalogSetCodes(): Promise<SetCodeEntry[] | null> {
  if (!setCodesPromise) {
    setCodesPromise = (async () => {
      try {
        const response = await fetch(`${ML_BASE}set_codes.json`);
        if (!response.ok) return null;
        const rows = (await response.json()) as SetCodeRow[];
        if (!Array.isArray(rows)) return null;
        return rows
          .filter(
            (row): row is SetCodeRow =>
              Array.isArray(row) &&
              typeof row[0] === 'string' &&
              typeof row[1] === 'number' &&
              typeof row[2] === 'string',
          )
          .map(([code, cardId, name]) => ({
            code,
            norm: normalizeSetCode(code),
            cardId,
            name,
          }));
      } catch {
        return null;
      }
    })();
  }
  return setCodesPromise;
}

export function looksLikeSetCode(query: string): boolean {
  const code = normalizeCodeQuery(query);
  return /^[A-Z0-9]{2,}-/.test(code) || /^[A-Z]{2,}\d/.test(code);
}

export function catalogIdsForSetCodeQuery(
  query: string,
  entries: readonly SetCodeEntry[],
): Set<number> {
  return new Set(
    findSetCodeMatches(normalizeSetCode(query), entries, 200).map((entry) => entry.cardId),
  );
}

function nameScore(query: string, target: string): number {
  if (!query || !target) return 0;
  if (target === query) return 100;
  if (target.startsWith(query)) return 90;
  const words = target.split(' ');
  if (words.some((word) => word.startsWith(query))) return 80;
  if (target.includes(query)) return 70;
  const tokens = query.split(' ').filter(Boolean);
  if (tokens.length > 1 && tokens.every((token) => target.includes(token))) return 60;
  return 0;
}

function queryScore(card: CatalogCard, query: string, codeCardIds?: ReadonlySet<number> | null): number {
  const trimmed = query.trim();
  if (!trimmed) return 1;
  if (/^\d+$/.test(trimmed)) {
    const id = String(card.id);
    if (id === trimmed) return 110;
    if (id.startsWith(trimmed)) return 95;
  }
  if (codeCardIds?.has(card.id)) return 105;
  const normalized = normalizeText(trimmed);
  return Math.max(nameScore(normalized, card.normalizedName), nameScore(normalized, card.normalizedNameEs));
}

function inRange(value: number | null, min?: number | null, max?: number | null): boolean {
  if (min === null || min === undefined) {
    if (max === null || max === undefined) return true;
  }
  if (value === null || value < 0) return false;
  if (min !== null && min !== undefined && value < min) return false;
  if (max !== null && max !== undefined && value > max) return false;
  return true;
}

function cardLevelValue(card: CatalogCard): number | null {
  return card.level ?? card.rank ?? card.link;
}

function compareNullableDesc(a: number | null, b: number | null): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return b - a;
}

/** Búsqueda lineal sobre el catálogo ya parseado; renderiza solo `limit`. */
export function searchCatalog(
  catalog: CardCatalog,
  filters: CatalogFilters,
  limit = 60,
  offset = 0,
): CatalogSearchResult {
  const scored: Array<{ card: CatalogCard; score: number }> = [];
  for (const card of catalog.cards) {
    if (filters.frame && card.frame !== filters.frame) continue;
    if (filters.type && card.type !== filters.type) continue;
    if (filters.attribute && card.attribute !== filters.attribute) continue;
    if (
      filters.archetype &&
      normalizeText(card.archetype ?? '') !== normalizeText(filters.archetype)
    ) {
      continue;
    }
    if (
      filters.level !== null &&
      filters.level !== undefined &&
      cardLevelValue(card) !== filters.level
    ) {
      continue;
    }
    if (!inRange(card.atk, filters.atkMin, filters.atkMax)) continue;
    if (!inRange(card.def, filters.defMin, filters.defMax)) continue;
    if (filters.onlyOwned && !filters.ownedCatalogIds?.has(card.id)) continue;
    const score = queryScore(card, filters.query ?? '', filters.codeCardIds);
    if (score <= 0) continue;
    scored.push({ card, score });
  }

  const sort = filters.sort ?? 'name';
  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (sort === 'atk') {
      const byAtk = compareNullableDesc(a.card.atk, b.card.atk);
      if (byAtk !== 0) return byAtk;
    } else if (sort === 'def') {
      const byDef = compareNullableDesc(a.card.def, b.card.def);
      if (byDef !== 0) return byDef;
    } else if (sort === 'level') {
      const byLevel = compareNullableDesc(cardLevelValue(a.card), cardLevelValue(b.card));
      if (byLevel !== 0) return byLevel;
    }
    return a.card.name.localeCompare(b.card.name);
  });

  return {
    total: scored.length,
    cards: scored.slice(offset, offset + Math.max(0, limit)).map((entry) => entry.card),
  };
}

export interface CollectionMatchIndex {
  byNormalizedName: Map<string, CardRecord[]>;
  byNormalizedAlias: Map<string, CardRecord[]>;
}

export function buildCollectionMatchIndex(records: readonly CardRecord[]): CollectionMatchIndex {
  const byNormalizedName = new Map<string, CardRecord[]>();
  const byNormalizedAlias = new Map<string, CardRecord[]>();
  const push = (map: Map<string, CardRecord[]>, key: string, record: CardRecord) => {
    if (!key) return;
    const list = map.get(key);
    if (list) list.push(record);
    else map.set(key, [record]);
  };
  for (const record of records) {
    push(byNormalizedName, record.normalizedName, record);
    for (const alias of record.normalizedAliases) push(byNormalizedAlias, alias, record);
  }
  return { byNormalizedName, byNormalizedAlias };
}

export type CatalogCollectionMatch =
  | { status: 'matched'; record: CardRecord; via: 'name' | 'alias' }
  | { status: 'new' }
  | { status: 'conflict'; records: CardRecord[] };

/** Casa catálogo↔colección sin esquema nuevo. Si inglés y español apuntan
 * a registros distintos no se adivina: se bloquea con aviso. */
export function matchCatalogCard(
  card: CatalogCard,
  index: CollectionMatchIndex,
): CatalogCollectionMatch {
  const english = [
    ...(index.byNormalizedName.get(card.normalizedName) ?? []),
    ...(index.byNormalizedAlias.get(card.normalizedName) ?? []),
  ];
  const spanish = card.normalizedNameEs
    ? [
        ...(index.byNormalizedName.get(card.normalizedNameEs) ?? []),
        ...(index.byNormalizedAlias.get(card.normalizedNameEs) ?? []),
      ]
    : [];
  const unique = Array.from(new Map([...english, ...spanish].map((r) => [r.id, r])).values());
  if (unique.length === 0) return { status: 'new' };
  if (unique.length > 1) return { status: 'conflict', records: unique };
  const record = unique[0]!;
  return {
    status: 'matched',
    record,
    via: record.normalizedName === card.normalizedName ? 'name' : 'alias',
  };
}

export function defaultZoneForCatalogCard(card: CatalogCard): DefaultCardZone {
  return defaultZoneForCardType(card.frame || card.type);
}

export function catalogDisplayName(card: CatalogCard): string {
  return card.nameEs ?? card.name;
}

export function formatCatalogStat(value: number | null): string {
  if (value === null) return '—';
  if (value < 0) return '?';
  return String(value);
}

const FRAME_LABELS: Record<string, string> = {
  normal: 'Monstruo Normal',
  effect: 'Monstruo de Efecto',
  ritual: 'Monstruo de Ritual',
  fusion: 'Monstruo de Fusión',
  synchro: 'Monstruo de Sincronía',
  xyz: 'Monstruo Xyz',
  link: 'Monstruo de Enlace',
  spell: 'Carta Mágica',
  trap: 'Carta Trampa',
  token: 'Ficha',
  skill: 'Carta de Habilidad',
  normal_pendulum: 'Monstruo Péndulo Normal',
  effect_pendulum: 'Monstruo Péndulo de Efecto',
  ritual_pendulum: 'Monstruo Péndulo de Ritual',
  fusion_pendulum: 'Monstruo Péndulo de Fusión',
  synchro_pendulum: 'Monstruo Péndulo de Sincronía',
  xyz_pendulum: 'Monstruo Péndulo Xyz',
};

export function catalogFrameLabel(frame: string): string {
  return FRAME_LABELS[frame] ?? frame;
}

const ATTRIBUTE_LABELS: Record<string, string> = {
  DARK: 'OSCURIDAD',
  LIGHT: 'LUZ',
  EARTH: 'TIERRA',
  WATER: 'AGUA',
  FIRE: 'FUEGO',
  WIND: 'VIENTO',
  DIVINE: 'DIVINIDAD',
};

export function catalogAttributeLabel(attribute: string | null): string | null {
  if (!attribute) return null;
  return ATTRIBUTE_LABELS[attribute] ?? attribute;
}

export function catalogLevelLabel(card: CatalogCard): string | null {
  if (card.link !== null) return `Enlace ${card.link}`;
  if (card.rank !== null) return `Rango ${card.rank}`;
  if (card.level !== null) return `Nivel ${card.level}`;
  return null;
}

const ILLUSTRATIONS_KEY = 'duel-vault-online-illustrations-v1';

/** Ajuste visible de ilustraciones en línea. Activado por defecto, pero
 * ninguna imagen se pide hasta buscar/ver una carta sin foto propia. */
export function loadOnlineIllustrationsEnabled(): boolean {
  try {
    return globalThis.localStorage?.getItem(ILLUSTRATIONS_KEY) !== '0';
  } catch {
    return true;
  }
}

export function saveOnlineIllustrationsEnabled(enabled: boolean): void {
  try {
    globalThis.localStorage?.setItem(ILLUSTRATIONS_KEY, enabled ? '1' : '0');
  } catch {
    // Sin almacenamiento, el ajuste dura esta sesión.
  }
}
