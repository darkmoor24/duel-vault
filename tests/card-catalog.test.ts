import { describe, expect, it } from 'vitest';
import type { CardRecord } from '../src/core/types';
import {
  buildCollectionMatchIndex,
  catalogIdsForSetCodeQuery,
  loadOnlineIllustrationsEnabled,
  matchCatalogCard,
  mergeCatalogParts,
  parseCardCatalog,
  saveOnlineIllustrationsEnabled,
  searchCatalog,
} from '../src/vault/cardCatalog';

const rawCatalog = {
  v: 1,
  generated_at: '2026-12-28',
  count: 3,
  image_base: 'https://images.example.test/small/',
  cols: [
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
  ],
  dict: {
    type: ['Effect Monster', 'XYZ Monster', 'Spell Card'],
    frame: ['effect', 'xyz', 'spell'],
    race: ['Zombie', 'Dragon', 'Quick-Play'],
    attribute: ['DARK', 'LIGHT'],
    archetype: ['Regenesis'],
  },
  cards: [
    [
      96540807,
      'Regenesis Warrior',
      'Guerrero Regénesis',
      0,
      0,
      0,
      0,
      4,
      null,
      null,
      null,
      1800,
      1200,
      0,
      'Texto de prueba.',
      96540807,
    ],
    [
      95169481,
      'Diamond Dire Wolf',
      null,
      1,
      1,
      1,
      0,
      null,
      4,
      null,
      null,
      2000,
      1200,
      null,
      'Texto Xyz.',
      95169481,
    ],
    [
      27204311,
      'Nibiru, the Primal Being',
      'Nibiru, el Ser Primigenio',
      0,
      0,
      1,
      1,
      11,
      null,
      null,
      null,
      3000,
      600,
      null,
      'Texto Nibiru.',
      27204311,
    ],
  ],
};

function record(
  id: string,
  name: string,
  normalizedName: string,
  aliases: string[] = [],
  normalizedAliases: string[] = [],
): CardRecord {
  return {
    id,
    name,
    normalizedName,
    aliases,
    normalizedAliases,
    defaultZone: 'MAIN',
    createdAt: 1,
    updatedAt: 1,
  };
}

describe('catálogo de cartas', () => {
  it('parsea tuplas, diccionarios, rango Xyz y URL desde la cabecera', () => {
    const catalog = parseCardCatalog(rawCatalog);
    expect(catalog.count).toBe(3);
    expect(catalog.byId.get(96540807)).toMatchObject({
      nameEs: 'Guerrero Regénesis',
      frame: 'effect',
      attribute: 'DARK',
      archetype: 'Regenesis',
      imageUrl: 'https://images.example.test/small/96540807.jpg',
    });
    expect(catalog.byId.get(95169481)).toMatchObject({ level: null, rank: 4 });
    expect(catalog.archetypes).toEqual(['Regenesis']);
  });

  it('une el manifiesto v2 con sus partes', () => {
    const { cards, ...manifest } = rawCatalog;
    const merged = mergeCatalogParts(
      { ...manifest, v: 2, parts: [{ file: 'card_catalog_0.json', count: 2 }, { file: 'card_catalog_1.json', count: 1 }] },
      [{ cards: cards.slice(0, 2) }, { cards: cards.slice(2) }],
    );
    expect(parseCardCatalog(merged).count).toBe(3);
    expect(() => mergeCatalogParts({ v: 2, parts: [] }, [{ cards: 'no' }])).toThrow(/parte/);
  });

  it('rechaza versión, conteo y filas dañadas', () => {
    expect(() => parseCardCatalog({ ...rawCatalog, v: 2 })).toThrow(/versión/);
    expect(() => parseCardCatalog({ ...rawCatalog, count: 2 })).toThrow(/conteo/);
    expect(() =>
      parseCardCatalog({ ...rawCatalog, cards: [[1, 'Rota']] }),
    ).toThrow();
  });

  it('busca por español sin acentos, passcode, código y filtros', () => {
    const catalog = parseCardCatalog(rawCatalog);
    expect(searchCatalog(catalog, { query: 'guerrero regenesis' }).cards[0]?.id).toBe(
      96540807,
    );
    expect(searchCatalog(catalog, { query: '95169' }).cards[0]?.id).toBe(95169481);
    const codeIds = catalogIdsForSetCodeQuery('SR14-SP042', [
      {
        code: 'SR14-EN042',
        norm: 'SR14-042',
        cardId: 95169481,
        name: 'Diamond Dire Wolf',
      },
    ]);
    expect(searchCatalog(catalog, { query: 'SR14-SP042', codeCardIds: codeIds }).cards[0]?.id).toBe(
      95169481,
    );
    expect(
      searchCatalog(catalog, {
        frame: 'effect',
        attribute: 'LIGHT',
        level: 11,
        atkMin: 2500,
        defMax: 1000,
      }).cards.map((card) => card.id),
    ).toEqual([27204311]);
    expect(searchCatalog(catalog, { archetype: 'regenesis' }).total).toBe(1);
    expect(
      searchCatalog(catalog, {
        onlyOwned: true,
        ownedCatalogIds: new Set([27204311]),
      }).cards.map((card) => card.id),
    ).toEqual([27204311]);
  });

  it('casa por nombre/alias y bloquea conflictos EN/ES', () => {
    const catalog = parseCardCatalog(rawCatalog);
    const warrior = catalog.byId.get(96540807)!;
    const byAlias = buildCollectionMatchIndex([
      record('a', 'Mi Guerrero', 'mi guerrero', ['Guerrero Regénesis'], ['guerrero regenesis']),
    ]);
    expect(matchCatalogCard(warrior, byAlias)).toMatchObject({
      status: 'matched',
      via: 'alias',
    });

    const conflict = buildCollectionMatchIndex([
      record('a', 'Regenesis Warrior', 'regenesis warrior'),
      record('b', 'Guerrero Regénesis', 'guerrero regenesis'),
    ]);
    expect(matchCatalogCard(warrior, conflict).status).toBe('conflict');
    expect(matchCatalogCard(warrior, buildCollectionMatchIndex([]))).toEqual({
      status: 'new',
    });
  });

  it('guarda el ajuste de ilustraciones en línea', () => {
    const store = new Map<string, string>();
    const prev = globalThis.localStorage;
    Object.defineProperty(globalThis, 'localStorage', {
      value: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => void store.set(key, value),
      },
      configurable: true,
    });
    try {
      expect(loadOnlineIllustrationsEnabled()).toBe(true);
      saveOnlineIllustrationsEnabled(false);
      expect(loadOnlineIllustrationsEnabled()).toBe(false);
      saveOnlineIllustrationsEnabled(true);
      expect(loadOnlineIllustrationsEnabled()).toBe(true);
    } finally {
      Object.defineProperty(globalThis, 'localStorage', {
        value: prev,
        configurable: true,
      });
    }
  });
});
