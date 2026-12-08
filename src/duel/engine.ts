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

export function applyDamage(
  state: DuelSessionState,
  player: 0 | 1,
  amount: number,
  now = Date.now(),
): DuelSessionState {
  const cleanAmt = Math.min(MAX_LP_INPUT, Math.max(0, Math.trunc(amount)));
  if (cleanAmt <= 0) return state;

  const before: [number, number] = [state.players[0].lp, state.players[1].lp];
  const players = clonePlayers(state.players);
  players[player].lp = clampLp(players[player].lp - cleanAmt);
  const after: [number, number] = [players[0].lp, players[1].lp];

  if (before[0] === after[0] && before[1] === after[1]) return state;

  return {
    ...state,
    players,
    history: appendHistory(state.history, {
      id: generateId(),
      type: 'damage',
      player,
      before,
      after,
      turnNumber: state.turn.number,
      phase: state.turn.phase,
      timestamp: now,
    }),
  };
}

export function applyHeal(
  state: DuelSessionState,
  player: 0 | 1,
  amount: number,
  now = Date.now(),
): DuelSessionState {
  const cleanAmt = Math.min(MAX_LP_INPUT, Math.max(0, Math.trunc(amount)));
  if (cleanAmt <= 0) return state;

  const before: [number, number] = [state.players[0].lp, state.players[1].lp];
  const players = clonePlayers(state.players);
  players[player].lp = clampLp(players[player].lp + cleanAmt);
  const after: [number, number] = [players[0].lp, players[1].lp];

  if (before[0] === after[0] && before[1] === after[1]) return state;

  return {
    ...state,
    players,
    history: appendHistory(state.history, {
      id: generateId(),
      type: 'heal',
      player,
      before,
      after,
      turnNumber: state.turn.number,
      phase: state.turn.phase,
      timestamp: now,
    }),
  };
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

export function applyReset(state: DuelSessionState, now = Date.now()): DuelSessionState {
  const before: [number, number] = [state.players[0].lp, state.players[1].lp];
  const players = clonePlayers(state.players);
  players[0].lp = 8000;
  players[1].lp = 8000;
  players[0].counter = 0;
  players[1].counter = 0;
  const after: [number, number] = [8000, 8000];

  return {
    ...state,
    players,
    turn: { number: 1, activePlayer: 0, phase: 'DP' },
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

export function startNewDuel(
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

export function setPlayerBarColor(
  state: DuelSessionState,
  player: 0 | 1,
  color: string,
): DuelSessionState {
  const players = clonePlayers(state.players);
  players[player].barColor = color;
  return { ...state, players };
}

export function setPlayerName(
  state: DuelSessionState,
  player: 0 | 1,
  name: string,
): DuelSessionState {
  const players = clonePlayers(state.players);
  const trimmed = name.trim().slice(0, 20);
  if (trimmed) {
    players[player].name = trimmed;
  } else {
    delete players[player].name;
  }
  return { ...state, players };
}

export function adjustPlayerCounter(
  state: DuelSessionState,
  player: 0 | 1,
  delta: number,
): DuelSessionState {
  const players = clonePlayers(state.players);
  const curr = Number.isFinite(players[player].counter) ? Number(players[player].counter) : 0;
  const next = Math.max(0, Math.min(MAX_PLAYER_COUNTER, Math.trunc(curr + delta)));
  players[player].counter = next;
  return { ...state, players };
}

export function resetPlayerCounter(state: DuelSessionState, player: 0 | 1): DuelSessionState {
  const players = clonePlayers(state.players);
  players[player].counter = 0;
  return { ...state, players };
}

export function setPlayerCounterLabel(
  state: DuelSessionState,
  player: 0 | 1,
  label: string,
): DuelSessionState {
  const players = clonePlayers(state.players);
  const trimmed = label.trim().slice(0, 16);
  if (trimmed) {
    players[player].counterLabel = trimmed;
  } else {
    delete players[player].counterLabel;
  }
  return { ...state, players };
}

export function setPhase(state: DuelSessionState, phase: DuelPhase): DuelSessionState {
  return { ...state, turn: { ...state.turn, phase } };
}

export function setActivePlayer(state: DuelSessionState, activePlayer: 0 | 1): DuelSessionState {
  return { ...state, turn: { ...state.turn, activePlayer } };
}

export function endTurn(state: DuelSessionState): DuelSessionState {
  return {
    ...state,
    turn: {
      number: state.turn.number + 1,
      activePlayer: state.turn.activePlayer === 0 ? 1 : 0,
      phase: 'DP',
    },
  };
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
            {
              lp: clampLp(parsed.players[0]?.lp ?? 8000),
              barColor: parsed.players[0]?.barColor || base.players[0].barColor,
              ...(typeof parsed.players[0]?.name === 'string' && parsed.players[0].name.trim()
                ? { name: parsed.players[0].name.trim().slice(0, 20) }
                : {}),
              counter: Math.max(
                0,
                Math.min(MAX_PLAYER_COUNTER, Math.trunc(Number(parsed.players[0]?.counter) || 0)),
              ),
              ...(typeof parsed.players[0]?.counterLabel === 'string' &&
              parsed.players[0].counterLabel.trim()
                ? { counterLabel: parsed.players[0].counterLabel.trim().slice(0, 16) }
                : {}),
            },
            {
              lp: clampLp(parsed.players[1]?.lp ?? 8000),
              barColor: parsed.players[1]?.barColor || base.players[1].barColor,
              ...(typeof parsed.players[1]?.name === 'string' && parsed.players[1].name.trim()
                ? { name: parsed.players[1].name.trim().slice(0, 20) }
                : {}),
              counter: Math.max(
                0,
                Math.min(MAX_PLAYER_COUNTER, Math.trunc(Number(parsed.players[1]?.counter) || 0)),
              ),
              ...(typeof parsed.players[1]?.counterLabel === 'string' &&
              parsed.players[1].counterLabel.trim()
                ? { counterLabel: parsed.players[1].counterLabel.trim().slice(0, 16) }
                : {}),
            },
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
      return { ...DEFAULT_DUEL_AUDIO, ...(JSON.parse(raw) as Partial<DuelAudioSettings>) };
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
  try {
    globalThis.localStorage?.setItem(AUDIO_LS_KEY, JSON.stringify(audio));
  } catch {
    // Ignore
  }
  void setAppState({ key: 'duel_audio', value: audio, updatedAt: Date.now() }).catch(() => {});
}
