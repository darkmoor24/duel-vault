export const BINDER_LOCATION = '__BINDER__';
export const CURRENT_BACKUP_VERSION = 1;
export const MAX_LP = 999_999;
export const MAX_LP_INPUT = 99_999;
export const MAX_HISTORY_ENTRIES = 50;
export const MAX_CUSTOM_AUDIO_BYTES = 5 * 1024 * 1024;
export const MAX_CUSTOM_AUDIO_DURATION_SEC = 10;

export type CardZone = 'MAIN' | 'EXTRA' | 'SIDE';
export type DefaultCardZone = 'MAIN' | 'EXTRA';
export type DuelPhase = 'DP' | 'SP' | 'MP1' | 'BP' | 'MP2' | 'EP';

export interface CardRecord {
  id: string;
  name: string;
  normalizedName: string;
  aliases: string[];
  normalizedAliases: string[];
  defaultZone: DefaultCardZone;
  notes?: string;
  createdAt: number;
  updatedAt: number;
}

export interface CardMediaRecord {
  cardId: string;
  blob: Blob;
  mimeType: 'image/jpeg';
  updatedAt: number;
}

export interface PhysicalCopyRecord {
  id: string;
  cardId: string;
  locationDeckId: string;
  updatedAt: number;
}

export interface DeckRecord {
  id: string;
  name: string;
  nameKey: string;
  enforceLimits: boolean;
  maxCopiesPerCard: number;
  createdAt: number;
  updatedAt: number;
}

export interface DeckSlotRecord {
  deckId: string;
  cardId: string;
  zone: CardZone;
  quantity: number;
}

export type AllowedAudioMime =
  | 'audio/mpeg'
  | 'audio/wav'
  | 'audio/mp4'
  | 'audio/x-m4a'
  | 'audio/aac';

export interface MediaAssetRecord {
  id: string;
  blob: Blob;
  mimeType: AllowedAudioMime;
  fileName: string;
  durationSec: number;
  updatedAt: number;
}

export interface DuelPlayerState {
  lp: number;
  barColor: string;
  name?: string;
  counter?: number;
  counterLabel?: string;
  normalSummonUsed?: boolean;
}

export interface DuelTurnState {
  number: number;
  activePlayer: 0 | 1;
  phase: DuelPhase;
}

export interface DuelTimerState {
  enabled: boolean;
  durationSec: number;
  anchorMs: number | null;
  accumulatedMs: number;
  running: boolean;
}

export interface DuelHistoryEntry {
  id: string;
  type: 'damage' | 'heal' | 'halve' | 'reset';
  player: 0 | 1 | 'both';
  before: [number, number];
  after: [number, number];
  turnNumber: number;
  phase: DuelPhase;
  timestamp: number;
}

export interface DuelSessionState {
  players: [DuelPlayerState, DuelPlayerState];
  turn: DuelTurnState;
  history: DuelHistoryEntry[];
  timer: DuelTimerState;
}

export interface DuelAudioSettings {
  damageMode: 'custom' | 'synth';
  damagePreset: string;
  healPreset: string;
  damageDelayMs: number;
  muted: boolean;
}

export interface MetaState {
  migratedFrom?: 'v1';
  lastBackupAt?: number;
  changesSinceBackup: number;
  recentNicknames?: string[];
}

export interface LicensePayload {
  id: string;
  tier: 'pro';
  issuedAt: string;
  label?: string;
}

export interface LicenseState {
  token: string;
  payload: LicensePayload;
  activatedAt: number;
}

export type AppStateEntry =
  | { key: 'duel_session'; value: DuelSessionState; updatedAt: number }
  | { key: 'duel_audio'; value: DuelAudioSettings; updatedAt: number }
  | { key: 'meta'; value: MetaState; updatedAt: number }
  | { key: 'license'; value: LicenseState; updatedAt: number };

export interface DeckValidityReport {
  valid: boolean;
  mainCount: number;
  extraCount: number;
  sideCount: number;
  violations: string[];
}

export interface ElsewhereDeckLocation {
  deckId: string;
  deckName: string;
  count: number;
}

export interface DeckCardPhysicalStatus {
  cardId: string;
  needed: number;
  present: number;
  inBinder: number;
  elsewhere: ElsewhereDeckLocation[];
  notOwned: number;
}

export interface AssembleMove {
  cardId: string;
  cardName: string;
  fromDeckId: string;
  fromLabel: string;
  count: number;
}

export interface AssembleUnfulfilled {
  cardId: string;
  cardName: string;
  missingCount: number;
}

export interface AssemblePlan {
  deckId: string;
  fingerprint: string;
  moves: AssembleMove[];
  unfulfilled: AssembleUnfulfilled[];
}

export interface FuzzyCardIndexEntry {
  id: string;
  name: string;
  normalizedName: string;
  aliases: string[];
  normalizedAliases: string[];
}

export interface FuzzySearchMatch {
  id: string;
  name: string;
  score: number;
  matchedText: string;
  /** Alias guardados de la carta (p. ej. nombres en español); el primero es
   * el que el usuario escribió primero y suele ser su nombre ES preferido. */
  aliases: string[];
}

export type CopyAction =
  | { type: 'none' }
  | { type: 'add-new-copies'; count: number }
  | { type: 'pull-from-binder'; count: number };

export interface BackupManifest {
  backupVersion: number;
  exportedAt: number;
  cards: CardRecord[];
  physicalCopies: PhysicalCopyRecord[];
  decks: DeckRecord[];
  deckSlots: DeckSlotRecord[];
  appState: AppStateEntry[];
  cardMediaMeta: Array<{
    cardId: string;
    path: string;
    mimeType: 'image/jpeg';
    updatedAt: number;
  }>;
  mediaAssetsMeta: Array<{
    id: string;
    path: string;
    mimeType: AllowedAudioMime;
    fileName: string;
    durationSec: number;
    updatedAt: number;
  }>;
}
