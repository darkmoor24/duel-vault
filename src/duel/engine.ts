import { defaultDuelSession, setAppState } from '../core/db';
import { generateId } from '../core/normalize';
import {
  MAX_HISTORY_ENTRIES,
  MAX_LP,
  MAX_LP_INPUT,
  type DuelAudioSettings,
  type DuelHistoryEntry,
  type DuelPhase,
  type DuelPlayerState,
  type DuelSessionState,
  type DuelTimerState,
} from '../core/types';

export const DUEL_PHASES: readonly DuelPhase[] = ['DP', 'SP', 'MP1', 'BP', 'MP2', 'EP'];
export const TURN_1_PHASES: readonly DuelPhase[] = ['DP', 'SP', 'MP1', 'EP'];

export const DRAW_PHASE_SECONDS = 15;
export const MAX_PLAYER_COUNTER = 99;

export const BAR_PALETTE: readonly string[] = [
  '#22d3ee',
  '#f43f5e',
  '#3b82f6',
  '#f59e0b',
  '#10b981',
  '#a855f7',
  '#ec4899',
  '#14b8a6',
  '#ef4444',
  '#eab308',
  '#6366f1',
  '#e2e8f0',
];

export const DEFAULT_DUEL_AUDIO: DuelAudioSettings = {
  damageMode: 'synth',
  damagePreset: 'cascade',
  healPreset: 'classic-up',
  damageDelayMs: 1500,
  muted: false,
};


export const MAX_DAMAGE_DELAY_MS = 3000;

/** Retraso visual del impacto: entero 0..3000; no-finito cae al default. */
export function clampDamageDelayMs(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return DEFAULT_DUEL_AUDIO.damageDelayMs;
  }
  return Math.max(0, Math.min(MAX_DAMAGE_DELAY_MS, Math.trunc(value)));
}

/**
 * Normaliza prefs de audio guardadas o editadas: modo solo custom/synth,
 * retraso clamp 0..3000, presets textuales y mute booleano. Lo inválido cae
 * al default en vez de propagarse a la UI o al motor de audio.
 */
export function sanitizeDuelAudioSettings(
  raw: Partial<DuelAudioSettings> | null | undefined,
): DuelAudioSettings {
  const preset = (value: unknown, fallback: string): string =>
    typeof value === 'string' && value.trim() !== '' ? value : fallback;
  return {
    damageMode: raw?.damageMode === 'custom' ? 'custom' : 'synth',
    damagePreset: preset(raw?.damagePreset, DEFAULT_DUEL_AUDIO.damagePreset),
    healPreset: preset(raw?.healPreset, DEFAULT_DUEL_AUDIO.healPreset),
    damageDelayMs: clampDamageDelayMs(raw?.damageDelayMs),
    muted: raw?.muted === true,
  };
}

const SESSION_LS_KEY = 'duel-vault-session-v2';
const AUDIO_LS_KEY = 'duel-vault-audio-v2';
const V1_LS_KEY = 'duel-state';

export function clampLp(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(MAX_LP, Math.trunc(n)));
}

export function sanitizeAmountInput(raw: string): number {
  const digits = raw.replace(/\D/g, '').slice(0, 5);
  if (!digits) return 0;
  const val = parseInt(digits, 10);
  if (!Number.isFinite(val) || val < 0) return 0;
  return Math.min(MAX_LP_INPUT, val);
}

function appendHistory(
  history: DuelHistoryEntry[],
  entry: DuelHistoryEntry,
): DuelHistoryEntry[] {
  const next = [...history, entry];
  return next.length > MAX_HISTORY_ENTRIES
    ? next.slice(next.length - MAX_HISTORY_ENTRIES)
    : next;
}

function clonePlayers(players: [DuelPlayerState, DuelPlayerState]): [DuelPlayerState, DuelPlayerState] {
  return [{ ...players[0] }, { ...players[1] }];
}

function applyLpChange(
  state: DuelSessionState,
  player: 0 | 1,
  amount: number,
  type: 'damage' | 'heal',
  now = Date.now(),
): DuelSessionState {
  const cleanAmt = Math.min(MAX_LP_INPUT, Math.max(0, Math.trunc(amount)));
  if (cleanAmt <= 0) return state;

  const before: [number, number] = [state.players[0].lp, state.players[1].lp];
  const players = clonePlayers(state.players);
  players[player].lp = clampLp(players[player].lp + (type === 'damage' ? -cleanAmt : cleanAmt));
  const after: [number, number] = [players[0].lp, players[1].lp];

  if (before[0] === after[0] && before[1] === after[1]) return state;

  return {
    ...state,
    players,
    history: appendHistory(state.history, {
      id: generateId(),
      type,
      player,
      before,
      after,
      turnNumber: state.turn.number,
      phase: state.turn.phase,
      timestamp: now,
    }),
  };
}

export function applyDamage(
  state: DuelSessionState,
  player: 0 | 1,
  amount: number,
  now = Date.now(),
): DuelSessionState {
  return applyLpChange(state, player, amount, 'damage', now);
}

export function applyHeal(
  state: DuelSessionState,
  player: 0 | 1,
  amount: number,
  now = Date.now(),
): DuelSessionState {
  return applyLpChange(state, player, amount, 'heal', now);
}

export function applyHalve(
  state: DuelSessionState,
  player: 0 | 1,
  now = Date.now(),
): DuelSessionState {
  const current = state.players[player].lp;
  if (current <= 0) return state;

  const nextVal = Math.ceil(current / 2);
  if (nextVal === current) return state;

  const before: [number, number] = [state.players[0].lp, state.players[1].lp];
  const players = clonePlayers(state.players);
  players[player].lp = nextVal;
  const after: [number, number] = [players[0].lp, players[1].lp];

  return {
    ...state,
    players,
    history: appendHistory(state.history, {
      id: generateId(),
      type: 'halve',
      player,
      before,
      after,
      turnNumber: state.turn.number,
      phase: state.turn.phase,
      timestamp: now,
    }),
  };
}

function resetDuelState(
  state: DuelSessionState,
  starter: 0 | 1,
  now = Date.now(),
): DuelSessionState {
  const before: [number, number] = [state.players[0].lp, state.players[1].lp];
  const players = clonePlayers(state.players);
  players[0].lp = 8000;
  players[1].lp = 8000;
  players[0].counter = 0;
  players[1].counter = 0;
  players[0].normalSummonUsed = false;
  players[1].normalSummonUsed = false;
  const after: [number, number] = [8000, 8000];

  return {
    ...state,
    players,
    turn: { number: 1, activePlayer: starter, phase: 'DP' },
    history: appendHistory(state.history, {
      id: generateId(),
      type: 'reset',
      player: 'both',
      before,
      after,
      turnNumber: state.turn.number,
      phase: state.turn.phase,
      timestamp: now,
    }),
  };
}

export function applyReset(state: DuelSessionState, now = Date.now()): DuelSessionState {
  return resetDuelState(state, 0, now);
}

export function startNewDuel(
  state: DuelSessionState,
  starter: 0 | 1,
  now = Date.now(),
): DuelSessionState {
  return resetDuelState(state, starter, now);
}

export function undoLastAction(state: DuelSessionState): DuelSessionState {
  if (state.history.length === 0) return state;
  const last = state.history[state.history.length - 1]!;
  const players = clonePlayers(state.players);
  players[0].lp = clampLp(last.before[0]);
  players[1].lp = clampLp(last.before[1]);
  return {
    ...state,
    players,
    history: state.history.slice(0, -1),
  };
}

/** Clones the players tuple, mutates one player in place, returns the new session. */
function updatePlayer(
  state: DuelSessionState,
  player: 0 | 1,
  mutate: (p: DuelPlayerState) => void,
): DuelSessionState {
  const players = clonePlayers(state.players);
  mutate(players[player]);
  return { ...state, players };
}

/** Sets a trimmed text field, or removes it when the trimmed value is empty. */
function applyTrimmedText(
  playerState: DuelPlayerState,
  key: 'name' | 'counterLabel',
  value: string,
  maxLen: number,
): void {
  const trimmed = value.trim().slice(0, maxLen);
  if (trimmed) {
    playerState[key] = trimmed;
  } else {
    delete playerState[key];
  }
}

export function setPlayerBarColor(
  state: DuelSessionState,
  player: 0 | 1,
  color: string,
): DuelSessionState {
  return updatePlayer(state, player, (p) => {
    p.barColor = color;
  });
}

export function setPlayerName(
  state: DuelSessionState,
  player: 0 | 1,
  name: string,
): DuelSessionState {
  return updatePlayer(state, player, (p) => applyTrimmedText(p, 'name', name, 20));
}

export function adjustPlayerCounter(
  state: DuelSessionState,
  player: 0 | 1,
  delta: number,
): DuelSessionState {
  return updatePlayer(state, player, (p) => {
    const curr = Number.isFinite(p.counter) ? Number(p.counter) : 0;
    p.counter = Math.max(0, Math.min(MAX_PLAYER_COUNTER, Math.trunc(curr + delta)));
  });
}

export function resetPlayerCounter(state: DuelSessionState, player: 0 | 1): DuelSessionState {
  return updatePlayer(state, player, (p) => {
    p.counter = 0;
  });
}

export function setPlayerCounterLabel(
  state: DuelSessionState,
  player: 0 | 1,
  label: string,
): DuelSessionState {
  return updatePlayer(state, player, (p) => applyTrimmedText(p, 'counterLabel', label, 16));
}

export function setPhase(state: DuelSessionState, phase: DuelPhase): DuelSessionState {
  return { ...state, turn: { ...state.turn, phase } };
}

export function setActivePlayer(state: DuelSessionState, activePlayer: 0 | 1): DuelSessionState {
  return { ...state, turn: { ...state.turn, activePlayer } };
}

export function endTurn(state: DuelSessionState): DuelSessionState {
  const nextPlayer = state.turn.activePlayer === 0 ? 1 : 0;
  const players = clonePlayers(state.players);
  // Al pasar el turno se desactivan ambas marcas: la del jugador que sale
  // se apaga en ese momento y la del que entra arranca disponible.
  players[0].normalSummonUsed = false;
  players[1].normalSummonUsed = false;
  return {
    ...state,
    players,
    turn: {
      number: state.turn.number + 1,
      activePlayer: nextPlayer,
      phase: 'DP',
    },
  };
}

/** Marca/desmarca que el jugador ya hizo su Normal Summon este turno. */
export function toggleNormalSummon(state: DuelSessionState, player: 0 | 1): DuelSessionState {
  return updatePlayer(state, player, (p) => {
    p.normalSummonUsed = !p.normalSummonUsed;
  });
}

export function advancePhase(state: DuelSessionState): DuelSessionState {
  const phases = state.turn.number === 1 ? TURN_1_PHASES : DUEL_PHASES;
  const idx = phases.indexOf(state.turn.phase);
  if (idx === -1 || idx === phases.length - 1) {
    return endTurn(state);
  }
  const nextPhase = phases[idx + 1]!;
  return { ...state, turn: { ...state.turn, phase: nextPhase } };
}

export function computeRemainingSec(timer: DuelTimerState, nowMs = Date.now()): number {
  const elapsedRunning =
    timer.running && timer.anchorMs !== null ? Math.max(0, nowMs - timer.anchorMs) : 0;
  const totalElapsedMs = Math.max(0, timer.accumulatedMs + elapsedRunning);
  const remainingMs = Math.max(0, timer.durationSec * 1000 - totalElapsedMs);
  return Math.ceil(remainingMs / 1000);
}

export function startTimer(timer: DuelTimerState, nowMs = Date.now()): DuelTimerState {
  if (timer.running) return timer;
  if (computeRemainingSec(timer, nowMs) <= 0) return timer;
  return {
    ...timer,
    running: true,
    anchorMs: nowMs,
  };
}

export function pauseTimer(timer: DuelTimerState, nowMs = Date.now()): DuelTimerState {
  if (!timer.running) return timer;
  const elapsed = timer.anchorMs !== null ? Math.max(0, nowMs - timer.anchorMs) : 0;
  return {
    ...timer,
    running: false,
    anchorMs: null,
    accumulatedMs: timer.accumulatedMs + elapsed,
  };
}

export function resetTimer(timer: DuelTimerState, durationSec?: number): DuelTimerState {
  return {
    ...timer,
    durationSec: durationSec ?? timer.durationSec,
    running: false,
    anchorMs: null,
    accumulatedMs: 0,
  };
}

export function setTimerEnabled(
  timer: DuelTimerState,
  enabled: boolean,
  nowMs = Date.now(),
): DuelTimerState {
  if (!enabled && timer.running) {
    return { ...pauseTimer(timer, nowMs), enabled: false };
  }
  return { ...timer, enabled };
}

function parseStoredPlayer(raw: unknown, fallback: DuelPlayerState): DuelPlayerState {
  const p = (raw ?? {}) as Partial<DuelPlayerState>;
  return {
    lp: clampLp(p.lp ?? 8000),
    barColor: p.barColor || fallback.barColor,
    ...(typeof p.name === 'string' && p.name.trim()
      ? { name: p.name.trim().slice(0, 20) }
      : {}),
    counter: Math.max(
      0,
      Math.min(MAX_PLAYER_COUNTER, Math.trunc(Number(p.counter) || 0)),
    ),
    ...(typeof p.counterLabel === 'string' && p.counterLabel.trim()
      ? { counterLabel: p.counterLabel.trim().slice(0, 16) }
      : {}),
    ...(p.normalSummonUsed === true ? { normalSummonUsed: true } : {}),
  };
}

export function loadDuelSessionFastSync(): DuelSessionState {
  const base = defaultDuelSession();
  if (typeof globalThis.localStorage === 'undefined') return base;
  try {
    const rawV2 = globalThis.localStorage.getItem(SESSION_LS_KEY);
    if (rawV2) {
      const parsed = JSON.parse(rawV2) as Partial<DuelSessionState>;
      if (Array.isArray(parsed.players) && parsed.players.length === 2) {
        return {
          players: [
            parseStoredPlayer(parsed.players[0], base.players[0]),
            parseStoredPlayer(parsed.players[1], base.players[1]),
          ],
          turn: parsed.turn ?? base.turn,
          history: Array.isArray(parsed.history) ? parsed.history.slice(-MAX_HISTORY_ENTRIES) : [],
          timer: parsed.timer ? { ...base.timer, ...parsed.timer } : base.timer,
        };
      }
    }
    const rawV1 = globalThis.localStorage.getItem(V1_LS_KEY);
    if (rawV1) {
      const parsedV1 = JSON.parse(rawV1) as { lp?: unknown[]; colors?: unknown[] };
      if (Array.isArray(parsedV1.lp) && parsedV1.lp.length === 2) {
        base.players[0].lp = clampLp(Number(parsedV1.lp[0]));
        base.players[1].lp = clampLp(Number(parsedV1.lp[1]));
      }
      if (Array.isArray(parsedV1.colors)) {
        if (typeof parsedV1.colors[0] === 'string') base.players[0].barColor = parsedV1.colors[0];
        if (typeof parsedV1.colors[1] === 'string') base.players[1].barColor = parsedV1.colors[1];
      }
    }
  } catch {
    // Corrupted snapshot falls back cleanly
  }
  return base;
}

export function loadDuelAudioFastSync(): DuelAudioSettings {
  if (typeof globalThis.localStorage === 'undefined') return { ...DEFAULT_DUEL_AUDIO };
  try {
    const raw = globalThis.localStorage.getItem(AUDIO_LS_KEY);
    if (raw) {
      return sanitizeDuelAudioSettings(JSON.parse(raw) as Partial<DuelAudioSettings>);
    }
  } catch {
    // Ignore
  }
  return { ...DEFAULT_DUEL_AUDIO };
}

export function persistDuelSessionFaultTolerant(session: DuelSessionState): void {
  try {
    globalThis.localStorage?.setItem(SESSION_LS_KEY, JSON.stringify(session));
  } catch {
    // Quota/private mode fallback
  }
  void setAppState({ key: 'duel_session', value: session, updatedAt: Date.now() }).catch(() => {});
}

export function persistDuelAudioFaultTolerant(audio: DuelAudioSettings): void {
  const clean = sanitizeDuelAudioSettings(audio);
  try {
    globalThis.localStorage?.setItem(AUDIO_LS_KEY, JSON.stringify(clean));
  } catch {
    // Ignore
  }
  void setAppState({ key: 'duel_audio', value: clean, updatedAt: Date.now() }).catch(() => {});
}
