import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  AssembleDriftError,
  DuplicateCardError,
  addPhysicalCopies,
  movePhysicalCopies,
  createDeck,
  deleteCard,
  deleteDeck,
  executeAssembleDeck,
  getAppState,
  getDb,
  getDeckPhysicalStatus,
  getDeckValidity,
  importBackupZip,
  listCardsWithLocations,
  migrateFromV1LocalStorage,
  prepareBackupZip,
  previewAssembleDeck,
  resetDbConnectionForTests,
  saveCustomAudioAsset,
  searchCardsFuzzy,
  setDeckEnforceLimits,
  setDeckSlot,
  upsertCard,
} from '../src/core/db';
import { BINDER_LOCATION } from '../src/core/types';
import { createStoreZip, readStoreZip } from '../src/core/zip';

async function clearDatabase(): Promise<void> {
  await resetDbConnectionForTests();
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase('duel-vault-db');
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
    req.onblocked = () => resolve();
  });
}

describe('core-storage invariants', () => {
  beforeEach(async () => {
    await clearDatabase();
  });

  afterEach(async () => {
    await resetDbConnectionForTests();
  });

  it('rejects empty normalized names and detects bilingual alias duplicates', async () => {
    await expect(upsertCard({ name: '   ' })).rejects.toThrow();
    await expect(upsertCard({ name: '---!!!' })).rejects.toThrow();

    const ash = await upsertCard({
      name: 'Ash Blossom & Joyous Spring',
      aliases: ['Flor de Ceniza & Primavera Feliz'],
      addPhysicalCopies: 2,
    });

    await expect(
      upsertCard({ name: 'flor de ceniza y primavera feliz' }),
    ).resolves.toBeTruthy();

    await expect(
      upsertCard({ name: 'Flor de Ceniza & Primavera Feliz' }),
    ).rejects.toBeInstanceOf(DuplicateCardError);

    const hits = await searchCardsFuzzy('flor de ceniza');
    expect(hits[0]?.id).toBe(ash.id);
    expect(hits[0]?.matchedText).toBe('Flor de Ceniza & Primavera Feliz');
    expect(hits[0]?.aliases).toEqual(['Flor de Ceniza & Primavera Feliz']);
  });

  it('solo la misma carta casa con score 1: una carta distinta parecida no debe auto-vincularse', async () => {
    // "Dark Magician Girl" es otra carta distinta, pero su nombre empieza
    // por "Dark Magician" y el fuzzy le da ~0.97 (>= 0.78). Con el umbral
    // viejo, escanear un Dark Magician auto-vinculaba a Dark Magician Girl.
    // El vínculo automático del escáner solo debe dispararse con score 1
    // (misma carta: nombre canónico o alias exacto, normalizado).
    const dm = await upsertCard({ name: 'Dark Magician' });
    const dmg = await upsertCard({ name: 'Dark Magician Girl' });
    const hits = await searchCardsFuzzy('Dark Magician');
    const byId = new Map(hits.map((h) => [h.id, h]));
    expect(byId.get(dm.id)?.score).toBe(1);
    const dmgScore = byId.get(dmg.id)?.score ?? 0;
    expect(dmgScore).toBeLessThan(1);
    expect(dmgScore).toBeGreaterThanOrEqual(0.78);
    // Y la misma carta por su alias ES también casa con 1.
    const nibiru = await upsertCard({
      name: 'Nibiru, the Primal Being',
      aliases: ['Nibiru, el Ser Primigenio'],
    });
    const nHits = await searchCardsFuzzy('Nibiru, el Ser Primigenio');
    expect(nHits[0]?.id).toBe(nibiru.id);
    expect(nHits[0]?.score).toBe(1);
  });

  it('enforces unique case-insensitive deck names', async () => {
    await createDeck('Fire Kings');
    await expect(createDeck('  fire kings  ')).rejects.toThrow(/Ya existe/);
  });

  it('enforces hard limits (Extra<=15, Side<=15, max 3 por zona) while keeping Main 40-60 as soft validity', async () => {
    const deck = await createDeck('Main Test', { enforceLimits: true });
    const staple = await upsertCard({ name: 'Infinite Impermanence' });

    await setDeckSlot(deck.id, staple.id, 'MAIN', 3);
    await setDeckSlot(deck.id, staple.id, 'SIDE', 3);

    // 3 Main + 3 Side es válido: el máximo es por zona, no combinado.
    await expect(setDeckSlot(deck.id, staple.id, 'SIDE', 4)).rejects.toThrow(/excede el máximo de 3 copias en Side Deck/);
    await expect(setDeckSlot(deck.id, staple.id, 'MAIN', 4)).rejects.toThrow(/excede el máximo de 3 copias en Main Deck/);

    // Main < 40 is allowed as a write, reported via soft validity
    const validity = await getDeckValidity(deck.id);
    expect(validity.valid).toBe(false);
    expect(validity.mainCount).toBe(3);
    expect(validity.sideCount).toBe(3);
    expect(validity.violations.some((v) => v.includes('Main Deck incompleto'))).toBe(true);

    // Extra > 15 hard-fails when enforceLimits=true
    for (let i = 1; i <= 15; i++) {
      const ex = await upsertCard({ name: `Extra Monster ${i}`, defaultZone: 'EXTRA' });
      await setDeckSlot(deck.id, ex.id, 'EXTRA', 1);
    }
    const extra16 = await upsertCard({ name: 'Extra Monster 16', defaultZone: 'EXTRA' });
    await expect(setDeckSlot(deck.id, extra16.id, 'EXTRA', 1)).rejects.toThrow(/Extra Deck no puede exceder 15/);
  });

  it('allows enabling enforceLimits on an invalid casual deck without deleting cards and allows reducing violations', async () => {
    const deck = await createDeck('Casual Deck', { enforceLimits: false });
    const card = await upsertCard({ name: 'Blue-Eyes White Dragon' });
    await expect(setDeckSlot(deck.id, card.id, 'MAIN', 4)).rejects.toThrow(/máximo de 3/);
    // Exceso histórico sembrado directo en IDB, como vendría de un respaldo viejo.
    const db = await getDb();
    await db.put('deck_slots', { deckId: deck.id, cardId: card.id, zone: 'MAIN', quantity: 5 });
    const casualReport = await getDeckValidity(deck.id);
    expect(casualReport.violations.some((v) => v.includes('5/3 copias en Main Deck'))).toBe(true);
    await setDeckSlot(deck.id, card.id, 'MAIN', 5);
    await setDeckSlot(deck.id, card.id, 'MAIN', 4);
    await db.put('deck_slots', { deckId: deck.id, cardId: card.id, zone: 'MAIN', quantity: 5 });

    const report = await setDeckEnforceLimits(deck.id, true);
    expect(report.valid).toBe(false);
    expect(report.violations.some((v) => v.includes('5/3 copias'))).toBe(true);

    // Increasing violation fails, reducing succeeds
    await expect(setDeckSlot(deck.id, card.id, 'MAIN', 6)).rejects.toThrow(/excede el máximo/);
    await setDeckSlot(deck.id, card.id, 'MAIN', 3);
    const updated = await getDeckValidity(deck.id);
    expect(updated.violations.some((v) => v.includes('copias'))).toBe(false);
  });

  it('releases surplus physical copies back to binder on slot decrease and deck delete, and cascades card delete', async () => {
    const deckA = await createDeck('Fire Kings');
    const deckB = await createDeck('Branded');
    const ash = await upsertCard({ name: 'Ash Blossom', addPhysicalCopies: 3 });

    await setDeckSlot(deckA.id, ash.id, 'MAIN', 3, { type: 'pull-from-binder', count: 3 });
    // Reduce slot in deckA from 3 to 1 -> 2 copies automatically return to binder
    await setDeckSlot(deckA.id, ash.id, 'MAIN', 1);

    await setDeckSlot(deckB.id, ash.id, 'MAIN', 3);
    const statusB = await getDeckPhysicalStatus(deckB.id);
    const ashStatus = statusB.find((s) => s.cardId === ash.id);
    expect(ashStatus?.inBinder).toBe(2);
    expect(ashStatus?.elsewhere).toEqual([{ deckId: deckA.id, deckName: 'Fire Kings', count: 1 }]);
    expect(ashStatus?.notOwned).toBe(0);

    // Delete deckA -> its 1 copy returns to binder
    await deleteDeck(deckA.id);
    const db = await getDb();
    const copies = await db.getAllFromIndex('physical_copies', 'by-card', ash.id);
    expect(copies.every((c) => c.locationDeckId === BINDER_LOCATION)).toBe(true);

    // Cascade delete card removes copies & slots
    await deleteCard(ash.id);
    expect((await db.getAll('physical_copies')).length).toBe(0);
    expect((await db.getAll('deck_slots')).length).toBe(0);
  });

  it('computes assemble preview and aborts execution if inventory drifts mid-flight', async () => {
    const deckA = await createDeck('Deck A');
    const deckB = await createDeck('Deck B');
    const veiler = await upsertCard({ name: 'Effect Veiler', addPhysicalCopies: 2 });

    await setDeckSlot(deckA.id, veiler.id, 'MAIN', 2, { type: 'pull-from-binder', count: 2 });
    await setDeckSlot(deckB.id, veiler.id, 'MAIN', 3);

    const plan = await previewAssembleDeck(deckB.id);
    expect(plan.moves).toEqual([
      {
        cardId: veiler.id,
        cardName: 'Effect Veiler',
        fromDeckId: deckA.id,
        fromLabel: 'Deck A',
        count: 2,
      },
    ]);
    expect(plan.unfulfilled).toEqual([
      { cardId: veiler.id, cardName: 'Effect Veiler', missingCount: 1 },
    ]);

    // Drift: add another copy before executing with stale fingerprint
    await upsertCard({
      id: veiler.id,
      name: veiler.name,
      addPhysicalCopies: 1,
      copyLocationDeckId: BINDER_LOCATION,
    });

    await expect(executeAssembleDeck(deckB.id, plan.fingerprint)).rejects.toBeInstanceOf(
      AssembleDriftError,
    );

    // Fresh preview & execute succeeds cleanly inside one IDB transaction
    const freshPlan = await previewAssembleDeck(deckB.id);
    await executeAssembleDeck(deckB.id, freshPlan.fingerprint);
    const statusAfter = await getDeckPhysicalStatus(deckB.id);
    expect(statusAfter[0]?.present).toBe(3);
  });

  it('validates custom audio size and <=10s duration', async () => {
    const validMp3 = new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/mpeg' });
    await expect(saveCustomAudioAsset(validMp3, 'hit.mp3', 1.8)).resolves.toMatchObject({
      id: 'damage-sfx',
      durationSec: 1.8,
    });

    await expect(saveCustomAudioAsset(validMp3, 'long.mp3', 10.5)).rejects.toThrow(/10 segundos/);
    const big = new Blob([new Uint8Array(5 * 1024 * 1024 + 10)], { type: 'audio/mpeg' });
    await expect(saveCustomAudioAsset(big, 'huge.mp3', 2)).rejects.toThrow(/5 MB/);
  });

  it('prepares ZIP backup, restores atomically, and rejects future versions or SVG MIME', async () => {
    const jpegBlob = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], { type: 'image/jpeg' });
    const deck = await createDeck('Backup Deck');
    const card = await upsertCard({
      name: 'Mirror Force',
      mediaBlob: jpegBlob,
      addPhysicalCopies: 1,
    });
    await setDeckSlot(deck.id, card.id, 'MAIN', 1, { type: 'pull-from-binder', count: 1 });

    const prepared = await prepareBackupZip({ includeMedia: true });
    expect(prepared.cardCount).toBe(1);
    expect(prepared.deckCount).toBe(1);
    expect(prepared.mediaCount).toBe(1);

    // Wipe DB then restore from ZIP
    await deleteCard(card.id);
    await deleteDeck(deck.id);
    const zipBytes = new Uint8Array(await prepared.blob.arrayBuffer());
    const restoreRes = await importBackupZip(zipBytes);
    expect(restoreRes.restoredCards).toBe(1);
    expect(restoreRes.restoredDecks).toBe(1);

    // Reject future backupVersion
    const files = readStoreZip(zipBytes);
    const manifest = JSON.parse(new TextDecoder().decode(files.get('manifest.json')));
    manifest.backupVersion = 99;
    files.set('manifest.json', new TextEncoder().encode(JSON.stringify(manifest)));
    const futureZip = createStoreZip(
      Array.from(files.entries()).map(([name, data]) => ({ name, data })),
    );
    await expect(importBackupZip(futureZip)).rejects.toThrow(/más nueva/);

    // Reject malicious image/svg+xml MIME
    manifest.backupVersion = 1;
    manifest.cardMediaMeta[0].mimeType = 'image/svg+xml';
    files.set('manifest.json', new TextEncoder().encode(JSON.stringify(manifest)));
    const svgZip = createStoreZip(
      Array.from(files.entries()).map(([name, data]) => ({ name, data })),
    );
    await expect(importBackupZip(svgZip)).rejects.toThrow(/MIME de imagen no permitido/);
  });

  it('ítem 15: sin mínimo 40 en Main no es válido ni listo; Extra/Side opcionales sin mínimo', async () => {
    const deck = await createDeck('Listo Test', { enforceLimits: true });
    for (let i = 1; i <= 39; i++) {
      const card = await upsertCard({ name: `Filler Card ${i}` });
      await setDeckSlot(deck.id, card.id, 'MAIN', 1);
    }
    let report = await getDeckValidity(deck.id);
    expect(report.mainCount).toBe(39);
    expect(report.valid).toBe(false);
    expect(report.readyToPlay).toBe(false);

    const fortieth = await upsertCard({ name: 'Filler Card 40' });
    await setDeckSlot(deck.id, fortieth.id, 'MAIN', 1);
    report = await getDeckValidity(deck.id);
    expect(report.extraCount).toBe(0);
    expect(report.sideCount).toBe(0);
    expect(report.valid).toBe(true);
    expect(report.readyToPlay).toBe(true);

    for (let i = 41; i <= 61; i++) {
      const card = await upsertCard({ name: `Filler Card ${i}` });
      await setDeckSlot(deck.id, card.id, 'MAIN', 1);
    }
    report = await getDeckValidity(deck.id);
    expect(report.valid).toBe(false);
    expect(report.readyToPlay).toBe(false);
    expect(report.violations.some((v) => v.includes('máximo de 60'))).toBe(true);
  });

  it('ítem 15: en modo casual el mínimo 40 también manda para listo, sin violaciones de reglas', async () => {
    const deck = await createDeck('Casual Listo', { enforceLimits: false });
    for (let i = 1; i <= 39; i++) {
      const card = await upsertCard({ name: `Casual Filler ${i}` });
      await setDeckSlot(deck.id, card.id, 'MAIN', 1);
    }
    let report = await getDeckValidity(deck.id);
    expect(report.violations).toEqual([]);
    expect(report.valid).toBe(false);
    expect(report.readyToPlay).toBe(false);

    const fortieth = await upsertCard({ name: 'Casual Filler 40' });
    await setDeckSlot(deck.id, fortieth.id, 'MAIN', 1);
    report = await getDeckValidity(deck.id);
    expect(report.valid).toBe(true);
    expect(report.readyToPlay).toBe(true);
  });

  it('físicas: no entran a un mazo más de las que su lista necesita (3 Main + 3 Side = 6)', async () => {
    const deckA = await createDeck('Origen Staples');
    const deckB = await createDeck('Destino Staples');
    const ash = await upsertCard({ name: 'Ash Blossom Staple', addPhysicalCopies: 6 });
    await setDeckSlot(deckA.id, ash.id, 'MAIN', 3, { type: 'pull-from-binder', count: 3 });
    await setDeckSlot(deckB.id, ash.id, 'MAIN', 3);
    await setDeckSlot(deckB.id, ash.id, 'SIDE', 3);

    await expect(movePhysicalCopies(ash.id, deckA.id, deckB.id, 4)).rejects.toThrow(/Solo hay 3/);
    await expect(addPhysicalCopies(ash.id, 7, deckB.id)).rejects.toThrow(/faltan 6/);
    expect(await movePhysicalCopies(ash.id, deckA.id, deckB.id, 2)).toBe(2);

    const statusA = (await getDeckPhysicalStatus(deckA.id)).find((s) => s.cardId === ash.id);
    const statusB = (await getDeckPhysicalStatus(deckB.id)).find((s) => s.cardId === ash.id);
    expect(statusA?.present).toBe(1);
    expect(statusA?.needed).toBe(3);
    expect(statusB?.present).toBe(2);
    expect(statusB?.needed).toBe(6);

    const noSlot = await createDeck('Sin Slot');
    await expect(movePhysicalCopies(ash.id, BINDER_LOCATION, noSlot.id, 1)).rejects.toThrow(/Primero agrega/);
    await expect(addPhysicalCopies(ash.id, 1, noSlot.id)).rejects.toThrow(/Primero agrega/);
    await expect(
      upsertCard({ name: 'Carta Sin Slot', addPhysicalCopies: 1, copyLocationDeckId: noSlot.id }),
    ).rejects.toThrow(/Primero agrega/);
    const db = await getDb();
    expect((await db.getAll('cards')).some((c) => c.name === 'Carta Sin Slot')).toBe(false);
  });

  it('ítem 5 core: la ubicación sin mazo se etiqueta Colección', async () => {
    const card = await upsertCard({ name: 'Binder Card', addPhysicalCopies: 1 });
    const summaries = await listCardsWithLocations();
    const summary = summaries.find((s) => s.card.id === card.id);
    expect(summary?.locations).toEqual([
      { deckId: BINDER_LOCATION, label: 'Colección', count: 1 },
    ]);

    const deck = await createDeck('Assemble Label');
    await setDeckSlot(deck.id, card.id, 'MAIN', 1);
    const plan = await previewAssembleDeck(deck.id);
    expect(plan.moves[0]?.fromLabel).toBe('Colección');
  });

  it('migrates v1 localStorage duel-state idempotently without deleting original key', async () => {
    const store = new Map<string, string>();
    store.set('duel-state', JSON.stringify({ lp: [4200, 8000], colors: ['#ef4444', '#3b82f6'] }));
    (globalThis as unknown as { localStorage: Storage }).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
      clear: () => store.clear(),
      key: (i: number) => Array.from(store.keys())[i] ?? null,
      get length() {
        return store.size;
      },
    };

    const first = await migrateFromV1LocalStorage();
    expect(first.migrated).toBe(true);
    const second = await migrateFromV1LocalStorage();
    expect(second.migrated).toBe(false);

    const session = await getAppState('duel_session');
    const migratedSession =
      session?.value && 'players' in session.value ? session.value : null;
    expect(migratedSession?.players[0].lp).toBe(4200);
    expect(migratedSession?.players[0].barColor).toBe('#ef4444');
    expect(store.get('duel-state')).toBeTruthy();
  });
});
