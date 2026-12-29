import type {
  DuelAudioSettings,
  DuelSessionState,
  DuelSnapshotState,
  DuelTimerState,
} from '../core/types';
import { defaultDuelSession } from '../core/db';
import {
  applyReset,
  loadDuelAudioFastSync,
  loadDuelSnapshotFastSync,
  resetTimer,
} from './engine';
import {
  loadDuelLayout,
  loadRecentNicknames,
  type CombatVfxState,
  type CounterSparkState,
  type DuelLayoutPrefs,
  type StartFlowState,
} from './duelUi';

export type ActiveDuelModal =
  | { kind: 'lp'; player: 0 | 1; inputVal: string }
  | { kind: 'profile'; player: 0 | 1; draft: string }
  | { kind: 'counter'; player: 0 | 1; draft: string }
  | { kind: 'coin'; face: 'Cara' | 'Cruz'; spinKey: number; flipping: boolean }
  | { kind: 'dice'; value: number; rollKey: number; rolling: boolean }
  | { kind: 'confirm'; action: 'undo' | 'reset' | 'finish' }
  | { kind: 'start'; flow: StartFlowState };

export interface DuelStoreState {
  session: DuelSessionState;
  audio: DuelAudioSettings;
  layout: DuelLayoutPrefs;
  duelActive: boolean;
  initialDrawOpen: boolean;
  playerTimers: [DuelTimerState, DuelTimerState];
  snapshotSavedAt: number;
  restoredTimersPaused: boolean;
  summaryOpen: boolean;
  toolsOpen: boolean;
  activeModal: ActiveDuelModal | null;
  vfx: [CombatVfxState | null, CombatVfxState | null];
  shaking: [boolean, boolean];
  counterSpark: [CounterSparkState | null, CounterSparkState | null];
  recentNicknames: string[];
  customAudioName: string | null;
  audioStatusMsg: string;
}

export type DuelAction =
  | { type: 'SESSION_SET'; session: DuelSessionState }
  | { type: 'AUDIO_SET'; audio: DuelAudioSettings }
  | { type: 'LAYOUT_SET'; layout: DuelLayoutPrefs }
  | { type: 'DUEL_ACTIVE_SET'; active: boolean }
  | { type: 'INITIAL_DRAW_SET'; open: boolean }
  | { type: 'PLAYER_TIMERS_SET'; timers: [DuelTimerState, DuelTimerState] }
  | { type: 'SNAPSHOT_SAVED_AT_SET'; savedAt: number }
  | { type: 'SNAPSHOT_RESTORE'; snapshot: DuelSnapshotState }
  | { type: 'RESTORED_TIMERS_PAUSED_SET'; paused: boolean }
  | { type: 'SUMMARY_SET'; open: boolean }
  | { type: 'TOOLS_SET'; open: boolean }
  | { type: 'MODAL_OPEN'; modal: ActiveDuelModal }
  | { type: 'MODAL_UPDATE'; updater: (prev: ActiveDuelModal | null) => ActiveDuelModal | null }
  | { type: 'MODAL_CLOSE' }
  | { type: 'VFX_SET'; player: 0 | 1; vfx: CombatVfxState | null }
  | { type: 'VFX_CLEAR_IF_KEY'; player: 0 | 1; key: number }
  | { type: 'SHAKING_SET'; player: 0 | 1; shaking: boolean }
  | { type: 'SPARK_SET'; player: 0 | 1; spark: CounterSparkState | null }
  | { type: 'SPARK_CLEAR_IF_KEY'; player: 0 | 1; key: number }
  | { type: 'NICKNAMES_SET'; names: string[] }
  | { type: 'CUSTOM_AUDIO_SET'; name: string | null }
  | { type: 'AUDIO_MSG_SET'; msg: string };

export function createInitialDuelStoreState(): DuelStoreState {
  const snapshot = loadDuelSnapshotFastSync();
  const loaded = snapshot?.session;
  const restoreActive = Boolean(snapshot?.duelActive && loaded);
  const session =
    restoreActive && loaded
      ? loaded
      : { ...applyReset(loaded ?? defaultDuelSession()), history: [] };
  const baseTimer = resetTimer(session.timer, session.timer.durationSec);
  return {
    session,
    audio: loadDuelAudioFastSync(),
    layout: loadDuelLayout(),
    duelActive: restoreActive,
    initialDrawOpen: Boolean(
      restoreActive &&
        snapshot?.initialDrawOpen &&
        session.turn.number === 1 &&
        session.turn.phase === 'DP',
    ),
    playerTimers:
      restoreActive && snapshot ? snapshot.playerTimers : [baseTimer, { ...baseTimer }],
    snapshotSavedAt: snapshot?.savedAt ?? 0,
    restoredTimersPaused: Boolean(restoreActive && snapshot?.timersWereRunning),
    summaryOpen: false,
    toolsOpen: false,
    activeModal: null,
    vfx: [null, null],
    shaking: [false, false],
    counterSpark: [null, null],
    recentNicknames: loadRecentNicknames(),
    customAudioName: null,
    audioStatusMsg: '',
  };
}

function updateTuple<T>(tuple: [T, T], idx: 0 | 1, value: T): [T, T] {
  return idx === 0 ? [value, tuple[1]] : [tuple[0], value];
}

export function duelReducer(state: DuelStoreState, action: DuelAction): DuelStoreState {
  switch (action.type) {
    case 'SESSION_SET':
      return { ...state, session: action.session };
    case 'AUDIO_SET':
      return { ...state, audio: action.audio };
    case 'LAYOUT_SET':
      return { ...state, layout: action.layout };
    case 'DUEL_ACTIVE_SET':
      return { ...state, duelActive: action.active };
    case 'INITIAL_DRAW_SET':
      return { ...state, initialDrawOpen: action.open };
    case 'PLAYER_TIMERS_SET':
      return { ...state, playerTimers: action.timers };
    case 'SNAPSHOT_SAVED_AT_SET':
      return { ...state, snapshotSavedAt: action.savedAt };
    case 'SNAPSHOT_RESTORE':
      return {
        ...state,
        session: action.snapshot.session,
        duelActive: action.snapshot.duelActive,
        initialDrawOpen: Boolean(
          action.snapshot.duelActive &&
            action.snapshot.initialDrawOpen &&
            action.snapshot.session.turn.number === 1 &&
            action.snapshot.session.turn.phase === 'DP',
        ),
        playerTimers: action.snapshot.playerTimers,
        snapshotSavedAt: action.snapshot.savedAt,
        restoredTimersPaused: Boolean(
          action.snapshot.duelActive && action.snapshot.timersWereRunning,
        ),
        activeModal: null,
        summaryOpen: false,
        toolsOpen: false,
      };
    case 'RESTORED_TIMERS_PAUSED_SET':
      return { ...state, restoredTimersPaused: action.paused };
    case 'SUMMARY_SET':
      return { ...state, summaryOpen: action.open };
    case 'TOOLS_SET':
      return { ...state, toolsOpen: action.open };
    case 'MODAL_OPEN':
      return { ...state, activeModal: action.modal };
    case 'MODAL_UPDATE':
      return { ...state, activeModal: action.updater(state.activeModal) };
    case 'MODAL_CLOSE':
      return { ...state, activeModal: null };
    case 'VFX_SET':
      return { ...state, vfx: updateTuple(state.vfx, action.player, action.vfx) };
    case 'VFX_CLEAR_IF_KEY':
      if (state.vfx[action.player]?.key !== action.key) return state;
      return { ...state, vfx: updateTuple(state.vfx, action.player, null) };
    case 'SHAKING_SET':
      return { ...state, shaking: updateTuple(state.shaking, action.player, action.shaking) };
    case 'SPARK_SET':
      return { ...state, counterSpark: updateTuple(state.counterSpark, action.player, action.spark) };
    case 'SPARK_CLEAR_IF_KEY':
      if (state.counterSpark[action.player]?.key !== action.key) return state;
      return { ...state, counterSpark: updateTuple(state.counterSpark, action.player, null) };
    case 'NICKNAMES_SET':
      return { ...state, recentNicknames: action.names };
    case 'CUSTOM_AUDIO_SET':
      return { ...state, customAudioName: action.name };
    case 'AUDIO_MSG_SET':
      return { ...state, audioStatusMsg: action.msg };
    default:
      return state;
  }
}

export const duelSelectors = {
  playerLabel: (session: DuelSessionState, idx: 0 | 1): string =>
    session.players[idx].name || (idx === 0 ? 'J1' : 'J2'),
  anyoneZeroLp: (session: DuelSessionState): boolean =>
    session.players[0].lp === 0 || session.players[1].lp === 0,
};
