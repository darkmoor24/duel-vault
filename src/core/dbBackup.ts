import {
  assertNonEmptyNormalized,
  normalizeAliases,
  normalizeText,
} from './normalize';
import {
  BINDER_LOCATION,
  CURRENT_BACKUP_VERSION,
  MAX_CUSTOM_AUDIO_BYTES,
  MAX_COPIES_PER_ZONE,
  MAX_CUSTOM_AUDIO_DURATION_SEC,
  type AllowedAudioMime,
  type BackupManifest,
  type CardMediaRecord,
  type MediaAssetRecord,
} from './types';
import { createStoreZip, readStoreZip } from './zip';
import {
  ALLOWED_AUDIO_MIMES,
  ALLOWED_ZONES,
  broadcast,
  bumpChangesInTx,
  createDefaultMeta,
  getDb,
  setFuzzyCache,
} from './dbConnection';

/** Blob -> bytes (para meter binarios en el ZIP). */
async function blobToBytes(blob: Blob): Promise<Uint8Array> {
  return new Uint8Array(await blob.arrayBuffer());
}

/** Bytes de un archivo del ZIP -> Blob con su MIME. */
function blobFromBytes(data: Uint8Array, type: string): Blob {
  return new Blob(
    [data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer],
    { type },
  );
}

/** Archivo del ZIP o error si falta. */
function requireArchiveFile(
  archive: Map<string, Uint8Array>,
  path: string,
  kind: 'imagen' | 'audio',
): Uint8Array {
  const fileData = archive.get(path);
  if (!fileData) {
    throw new Error(`Falta archivo de ${kind} en respaldo: ${path}`);
  }
  return fileData;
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
    const buf = await blobToBytes(media.blob);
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
    const buf = await blobToBytes(asset.blob);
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
  const blob = blobFromBytes(zipBytes, 'application/zip');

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
    if (cardIds.has(c.id)) throw new Error('Id de carta duplicado en respaldo.');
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
    if (deckIds.has(d.id)) throw new Error('Id de mazo duplicado en respaldo.');
    deckIds.add(d.id);
  }

  const copyIds = new Set<string>();
  for (const copy of m.physicalCopies) {
    if (!copy || typeof copy.id !== 'string' || copyIds.has(copy.id)) {
      throw new Error('Id de copia física duplicado o inválido en respaldo.');
    }
    copyIds.add(copy.id);
    if (!cardIds.has(copy.cardId)) {
      throw new Error('Copia física huérfana en respaldo.');
    }
    if (copy.locationDeckId !== BINDER_LOCATION && !deckIds.has(copy.locationDeckId)) {
      throw new Error('Ubicación de copia física inexistente en respaldo.');
    }
  }

  const slotKeys = new Set<string>();
  for (const slot of m.deckSlots) {
    const slotKey = `${slot.deckId}:${slot.cardId}:${slot.zone}`;
    if (slotKeys.has(slotKey)) {
      throw new Error('Slot duplicado en respaldo.');
    }
    slotKeys.add(slotKey);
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
    const fileData = requireArchiveFile(archive, meta.path, 'imagen');
    restoredCardMedia.push({
      cardId: meta.cardId,
      blob: blobFromBytes(fileData, 'image/jpeg'),
      mimeType: 'image/jpeg',
      updatedAt: meta.updatedAt,
    });
  }

  const restoredMediaAssets: MediaAssetRecord[] = [];
  for (const meta of manifest.mediaAssetsMeta) {
    const fileData = requireArchiveFile(archive, meta.path, 'audio');
    const blob = blobFromBytes(fileData, meta.mimeType);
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
      maxCopiesPerCard: MAX_COPIES_PER_ZONE,
    });
  }
  for (const p of manifest.physicalCopies) await tx.objectStore('physical_copies').put(p);
  for (const s of manifest.deckSlots) await tx.objectStore('deck_slots').put(s);
  for (const cm of restoredCardMedia) await tx.objectStore('card_media').put(cm);
  for (const ma of restoredMediaAssets) await tx.objectStore('media_assets').put(ma);
  for (const st of manifest.appState) await tx.objectStore('app_state').put(st);

  await tx.done;
  setFuzzyCache(null);
  broadcast({ type: 'backup-imported' });

  return {
    safetyBackup,
    restoredCards: manifest.cards.length,
    restoredDecks: manifest.decks.length,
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
