import React, { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import {
  DEFAULT_DUEL_AUDIO,
  DRAW_PHASE_SECONDS,
  adjustPlayerCounter,
  advancePhase,
  applyDamage,
  applyHalve,
  applyHeal,
  applyReset,
  computeRemainingSec,
  createDuelSnapshot,
  loadDuelSnapshotFromIdb,
  pauseTimer,
  persistDuelAudioFaultTolerant,
  persistDuelSnapshotFaultTolerant,
  requestPersistentStorage,
  shouldRestoreDuelSnapshot,
  clampDamageDelayMs,
  sanitizeDuelAudioSettings,
  resetTimer,
  sanitizeAmountInput,
  setPhase,
  setPlayerName,
  startNewDuel,
  startTimer,
  toggleNormalSummon,
  undoLastAction,
} from './engine';
import { DuelAudioEngine } from './audio';
import { MAX_LP_INPUT, type DuelAudioSettings, type DuelSessionState, type DuelTimerState } from '../core/types';
import { MenuIcon } from '../shell/Icons';
import {
  DEFAULT_DUEL_LAYOUT,
  applyStartDiceRoll,
  computeDuelSummary,
  damageVfxShakes,
  getDuelBackgroundClass,
  getDuelBackgroundToneClass,
  initialStartFlow,
  rollDicePair,
  rollFairCoin,
  rollFairDie,
  saveDuelLayout,
  saveRecentNickname,
  type DuelLayoutPrefs,
  isFlippedOrientationAngle,
  orderedPlayersFor,
} from './duelUi';
import {
  createInitialDuelStoreState,
  duelReducer,
  duelSelectors,
  type ActiveDuelModal,
} from './duelStore';
import { CoinModal, ConfirmModal, DiceModal, DuelSummaryModal } from './DuelSimpleModals';
import { DuelToolsDrawer } from './DuelToolsDrawer';
import { DuelCounterModal, DuelLpModal, DuelProfileModal } from './DuelPlayerModals';
import { DuelStartModal } from './DuelStartModal';
import { DuelDock, DuelPhaseBar } from './DuelHud';
import { PlayerStage } from './PlayerStage';
import { prefersReducedMotion } from './duelPrimitives';

export interface DuelPanelProps {
  onOpenMenu: () => void;
  hasSettingsAlert?: boolean;
}

/** Clears one per-player timeout slot (and nulls it) if a timer is pending. */
function clearTimeoutSlot(slots: [number | null, number | null], idx: 0 | 1): void {
  if (slots[idx] !== null) {
    window.clearTimeout(slots[idx]!);
    slots[idx] = null;
  }
}

/** Clears one per-player animation-frame slot (and nulls it) if a frame is pending. */
function clearRafSlot(slots: [number | null, number | null], idx: 0 | 1): void {
  if (slots[idx] !== null) {
    cancelAnimationFrame(slots[idx]!);
    slots[idx] = null;
  }
}

export function DuelPanel({ onOpenMenu, hasSettingsAlert = false }: DuelPanelProps) {
  const [state, dispatch] = useReducer(duelReducer, undefined, createInitialDuelStoreState);
  const {
    session,
    audio,
    layout,
    duelActive,
    initialDrawOpen,
    playerTimers,
    snapshotSavedAt,
    restoredTimersPaused,
    summaryOpen,
    toolsOpen,
    activeModal,
    vfx,
    shaking,
    counterSpark,
    recentNicknames,
    customAudioName,
    audioStatusMsg,
  } = state;

  // High-frequency animation / viewport / clock states kept local to avoid reducer churn at 60fps
  const [displayLp, setDisplayLp] = useState<[number, number]>([
    session.players[0].lp,
    session.players[1].lp,
  ]);
  const displayLpRef = useRef<[number, number]>(displayLp);
  displayLpRef.current = displayLp;

  const [isLandscapeLayout, setIsLandscapeLayout] = useState<boolean>(() =>
    typeof window !== 'undefined'
      ? window.matchMedia('(min-width: 768px), ((orientation: landscape) and (min-width: 540px))').matches
      : false,
  );
  const [isShortViewport, setIsShortViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.matchMedia('(max-height: 500px)').matches : false,
  );
  const [isFlippedOrientation, setIsFlippedOrientation] = useState<boolean>(() =>
    typeof window !== 'undefined'
      ? isFlippedOrientationAngle(window.screen?.orientation?.angle ?? 0)
      : false,
  );

  const [playerTimersRemaining, setPlayerTimersRemaining] = useState<[number, number]>(() => [
    computeRemainingSec(playerTimers[0]),
    computeRemainingSec(playerTimers[1]),
  ]);
  const [timerRemainingSec, setTimerRemainingSec] = useState<number>(() =>
    computeRemainingSec(session.timer),
  );
  const timerEndedBeepRef = useRef(false);

  const [dpRemainingSec, setDpRemainingSec] = useState<number>(() =>
    session.turn.phase === 'DP' ? DRAW_PHASE_SECONDS : 0,
  );
  const dpDeadlineRef = useRef<number | null>(
    session.turn.phase === 'DP' ? Date.now() + DRAW_PHASE_SECONDS * 1000 : null,
  );
  const dpAutoFiredRef = useRef(false);

  const audioEngineRef = useRef<DuelAudioEngine | null>(null);
  if (!audioEngineRef.current) {
    audioEngineRef.current = new DuelAudioEngine();
  }

  const delayTimersRef = useRef<[number | null, number | null]>([null, null]);
  const rafHandlesRef = useRef<[number | null, number | null]>([null, null]);
  const vfxTimersRef = useRef<[number | null, number | null]>([null, null]);
  const shakeTimersRef = useRef<[number | null, number | null]>([null, null]);

  const audioRef = useRef(audio);
  audioRef.current = audio;
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const duelActiveRef = useRef(duelActive);
  duelActiveRef.current = duelActive;
  const initialDrawRef = useRef(initialDrawOpen);
  initialDrawRef.current = initialDrawOpen;
  const playerTimersRef = useRef(playerTimers);
  playerTimersRef.current = playerTimers;
  const snapshotSavedAtRef = useRef(snapshotSavedAt);
  snapshotSavedAtRef.current = Math.max(snapshotSavedAtRef.current, snapshotSavedAt);
  const localChangesRef = useRef(false);
  const hydrationDoneRef = useRef(false);

  useEffect(() => {
    const mqLayout = window.matchMedia(
      '(min-width: 768px), ((orientation: landscape) and (min-width: 540px))',
    );
    const mqShort = window.matchMedia('(max-height: 500px)');
    const onChange = () => {
      setIsLandscapeLayout(mqLayout.matches);
      setIsShortViewport(mqShort.matches);
      setIsFlippedOrientation(
        isFlippedOrientationAngle(window.screen?.orientation?.angle ?? 0),
      );
    };
    onChange();
    mqLayout.addEventListener('change', onChange);
    mqShort.addEventListener('change', onChange);
    window.screen?.orientation?.addEventListener?.('change', onChange);
    window.addEventListener('orientationchange', onChange);
    return () => {
      mqLayout.removeEventListener('change', onChange);
      mqShort.removeEventListener('change', onChange);
      window.screen?.orientation?.removeEventListener?.('change', onChange);
      window.removeEventListener('orientationchange', onChange);
    };
  }, []);

  useEffect(() => {
    void audioEngineRef.current?.preloadCustomAudio().then((res) => {
      if (res.loaded && res.fileName) {
        dispatch({ type: 'CUSTOM_AUDIO_SET', name: res.fileName });
      }
    });
  }, []);

  const persistCurrentSnapshot = useCallback(
    (overrides?: {
      session?: DuelSessionState;
      duelActive?: boolean;
      initialDrawOpen?: boolean;
      playerTimers?: [DuelTimerState, DuelTimerState];
    }) => {
      const snapshot = createDuelSnapshot({
        session: overrides?.session ?? sessionRef.current,
        duelActive: overrides?.duelActive ?? duelActiveRef.current,
        initialDrawOpen: overrides?.initialDrawOpen ?? initialDrawRef.current,
        playerTimers: overrides?.playerTimers ?? playerTimersRef.current,
      });
      snapshotSavedAtRef.current = snapshot.savedAt;
      dispatch({ type: 'SNAPSHOT_SAVED_AT_SET', savedAt: snapshot.savedAt });
      persistDuelSnapshotFaultTolerant(snapshot);
      return snapshot;
    },
    [],
  );

  const commitSession = useCallback(
    (
      next: DuelSessionState,
      overrides?: {
        duelActive?: boolean;
        initialDrawOpen?: boolean;
        playerTimers?: [DuelTimerState, DuelTimerState];
      },
    ) => {
      localChangesRef.current = true;
      sessionRef.current = next;
      dispatch({ type: 'SESSION_SET', session: next });
      if (overrides?.playerTimers) {
        playerTimersRef.current = overrides.playerTimers;
        dispatch({ type: 'PLAYER_TIMERS_SET', timers: overrides.playerTimers });
      }
      if (overrides?.duelActive !== undefined) {
        duelActiveRef.current = overrides.duelActive;
        dispatch({ type: 'DUEL_ACTIVE_SET', active: overrides.duelActive });
      }
      if (overrides?.initialDrawOpen !== undefined) {
        initialDrawRef.current = overrides.initialDrawOpen;
        dispatch({ type: 'INITIAL_DRAW_SET', open: overrides.initialDrawOpen });
      }
      if (next.timer.running) {
        dispatch({ type: 'RESTORED_TIMERS_PAUSED_SET', paused: false });
      }
      persistCurrentSnapshot({ session: next, ...overrides });
    },
    [persistCurrentSnapshot],
  );


  // Arranque rápido desde localStorage (store) y reconciliación con
  // IndexedDB: si localStorage se perdió, IDB trae el duelo; si el
  // usuario ya tocó algo, una foto vieja nunca pisa el estado nuevo.
  useEffect(() => {
    requestPersistentStorage();
    let cancelled = false;
    void loadDuelSnapshotFromIdb().then((candidate) => {
      hydrationDoneRef.current = true;
      if (cancelled) return;
      if (
        !shouldRestoreDuelSnapshot(
          candidate,
          snapshotSavedAtRef.current,
          localChangesRef.current,
        )
      ) {
        return;
      }
      sessionRef.current = candidate.session;
      duelActiveRef.current = candidate.duelActive;
      initialDrawRef.current = candidate.initialDrawOpen;
      playerTimersRef.current = candidate.playerTimers;
      snapshotSavedAtRef.current = candidate.savedAt;
      setDisplayLp([candidate.session.players[0].lp, candidate.session.players[1].lp]);
      setPlayerTimersRemaining([
        computeRemainingSec(candidate.playerTimers[0]),
        computeRemainingSec(candidate.playerTimers[1]),
      ]);
      setTimerRemainingSec(computeRemainingSec(candidate.session.timer));
      dpDeadlineRef.current = null;
      dpAutoFiredRef.current = false;
      dispatch({ type: 'SNAPSHOT_RESTORE', snapshot: candidate });
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Flush al ocultar/cerrar y checkpoint mientras el reloj corre, para
  // que un reinicio brusco pierda como mucho unos segundos de reloj.
  useEffect(() => {
    const flush = () => {
      if (!hydrationDoneRef.current && !localChangesRef.current) return;
      persistCurrentSnapshot();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', flush);
    window.addEventListener('beforeunload', flush);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', flush);
      window.removeEventListener('beforeunload', flush);
    };
  }, [persistCurrentSnapshot]);

  useEffect(() => {
    if (!duelActive || !session.timer.enabled || !session.timer.running) return;
    const id = window.setInterval(() => persistCurrentSnapshot(), 5000);
    return () => window.clearInterval(id);
  }, [duelActive, session.timer.enabled, session.timer.running, persistCurrentSnapshot]);

  const commitAudio = useCallback((next: DuelAudioSettings) => {
    const clean = sanitizeDuelAudioSettings(next);
    dispatch({ type: 'AUDIO_SET', audio: clean });
    persistDuelAudioFaultTolerant(clean);
  }, []);

  const updateLayout = useCallback((next: DuelLayoutPrefs) => {
    dispatch({ type: 'LAYOUT_SET', layout: next });
    saveDuelLayout(next);
  }, []);

  const cancelPlayerVisuals = useCallback((idx: 0 | 1) => {
    clearTimeoutSlot(delayTimersRef.current, idx);
    clearRafSlot(rafHandlesRef.current, idx);
    clearTimeoutSlot(vfxTimersRef.current, idx);
    clearTimeoutSlot(shakeTimersRef.current, idx);
  }, []);

  const cancelAllPlayerVisuals = useCallback(() => {
    cancelPlayerVisuals(0);
    cancelPlayerVisuals(1);
  }, [cancelPlayerVisuals]);

  useEffect(() => {
    return () => {
      cancelAllPlayerVisuals();
    };
  }, [cancelAllPlayerVisuals]);

  const animateLp = useCallback((idx: 0 | 1, targetLp: number, durationMs = 520) => {
    clearRafSlot(rafHandlesRef.current, idx);
    const startVal = displayLpRef.current[idx];
    if (startVal === targetLp) return;
    const startTs = performance.now();

    const step = (now: number) => {
      const progress = Math.min(1, (now - startTs) / durationMs);
      const eased = 1 - Math.pow(1 - progress, 3);
      const current = Math.round(startVal + (targetLp - startVal) * eased);
      setDisplayLp((prev) => (idx === 0 ? [current, prev[1]] : [prev[0], current]));
      if (progress < 1) {
        rafHandlesRef.current[idx] = requestAnimationFrame(step);
      } else {
        rafHandlesRef.current[idx] = null;
      }
    };
    rafHandlesRef.current[idx] = requestAnimationFrame(step);
  }, []);

  const animateBothLp = useCallback(
    (targetLp: number, durationMs: number) => {
      animateLp(0, targetLp, durationMs);
      animateLp(1, targetLp, durationMs);
    },
    [animateLp],
  );

  /** Clears the flipping/rolling flag of a coin/dice modal once its animation ends. */
  const scheduleRandomizerStop = useCallback((kind: 'coin' | 'dice', delayMs: number) => {
    window.setTimeout(() => {
      dispatch({
        type: 'MODAL_UPDATE',
        updater: (prev) => {
          if (prev?.kind === 'coin' && kind === 'coin') return { ...prev, flipping: false };
          if (prev?.kind === 'dice' && kind === 'dice') return { ...prev, rolling: false };
          return prev;
        },
      });
    }, delayMs);
  }, []);

  /**
   * Patches the active modal's draft fields, but only when it is the expected
   * kind — modal inputs use this so a stale update can't touch another modal.
   */
  function patchActiveModal<K extends ActiveDuelModal['kind']>(
    kind: K,
    patch: Partial<Omit<Extract<ActiveDuelModal, { kind: K }>, 'kind'>>,
  ): void {
    dispatch({
      type: 'MODAL_UPDATE',
      updater: (prev) =>
        prev?.kind === kind
          ? ({ ...prev, ...patch } as Extract<ActiveDuelModal, { kind: K }>)
          : prev,
    });
  }

  const triggerCombatVfx = useCallback(
    (idx: 0 | 1, type: 'damage' | 'heal' | 'halve', amount: number) => {
      clearTimeoutSlot(vfxTimersRef.current, idx);
      clearTimeoutSlot(shakeTimersRef.current, idx);
      const key = Date.now() + idx;
      dispatch({ type: 'VFX_SET', player: idx, vfx: { key, type, amount } });

      if ((type === 'damage' || type === 'halve') && damageVfxShakes(layout.damageVfx)) {
        dispatch({ type: 'SHAKING_SET', player: idx, shaking: true });
        shakeTimersRef.current[idx] = window.setTimeout(() => {
          dispatch({ type: 'SHAKING_SET', player: idx, shaking: false });
        }, 400);
      }
      vfxTimersRef.current[idx] = window.setTimeout(() => {
        dispatch({ type: 'VFX_CLEAR_IF_KEY', player: idx, key });
      }, 1300);
    },
    [layout.damageVfx],
  );

  // Per-player global timer sync
  useEffect(() => {
    if (!session.timer.enabled) {
      setPlayerTimersRemaining([session.timer.durationSec, session.timer.durationSec]);
      setTimerRemainingSec(session.timer.durationSec);
      timerEndedBeepRef.current = false;
      return;
    }
    const syncClock = () => {
      const activeIdx = session.turn.activePlayer;
      const r0 = computeRemainingSec(playerTimers[0]);
      const r1 = computeRemainingSec(playerTimers[1]);
      setPlayerTimersRemaining([r0, r1]);
      setTimerRemainingSec(activeIdx === 0 ? r0 : r1);
      const activeRem = activeIdx === 0 ? r0 : r1;
      if (activeRem === 0 && session.timer.enabled && session.timer.running && duelActive && !timerEndedBeepRef.current) {
        timerEndedBeepRef.current = true;
        audioEngineRef.current?.playTimerEnd(audioRef.current.muted);
        commitSession(
          { ...session, timer: pauseTimer(session.timer) },
          {
            playerTimers: [
              pauseTimer(playerTimers[0]),
              pauseTimer(playerTimers[1]),
            ],
          },
        );
      }
      if (activeRem > 0) timerEndedBeepRef.current = false;
    };
    syncClock();
    if (!duelActive || !session.timer.enabled || !session.timer.running) return;
    const id = window.setInterval(syncClock, 250);
    return () => window.clearInterval(id);
  }, [duelActive, session, playerTimers, commitSession]);

  // Draw Phase 15s countdown -> auto SP / T1 MP1
  const restartDrawPhaseClock = useCallback(() => {
    dpDeadlineRef.current = Date.now() + DRAW_PHASE_SECONDS * 1000;
    dpAutoFiredRef.current = false;
    setDpRemainingSec(DRAW_PHASE_SECONDS);
    audioEngineRef.current?.playPhaseAlert(audioRef.current.muted);
  }, []);

  useEffect(() => {
    if (!duelActive || session.turn.phase !== 'DP') {
      dpDeadlineRef.current = null;
      dpAutoFiredRef.current = false;
      setDpRemainingSec(0);
      return;
    }
    if (dpDeadlineRef.current === null) {
      dpDeadlineRef.current = Date.now() + DRAW_PHASE_SECONDS * 1000;
      dpAutoFiredRef.current = false;
    }

    const tickDp = () => {
      if (dpDeadlineRef.current === null) return;
      const msLeft = dpDeadlineRef.current - Date.now();
      setDpRemainingSec(Math.max(0, Math.ceil(msLeft / 1000)));
      if (msLeft <= 0 && !dpAutoFiredRef.current) {
        dpAutoFiredRef.current = true;
        audioEngineRef.current?.playPhaseAlert(audioRef.current.muted);
        const curr = sessionRef.current;
        if (curr.turn.phase === 'DP') {
          commitSession(setPhase(curr, curr.turn.number === 1 ? 'MP1' : 'SP'), {
            initialDrawOpen: false,
          });
        }
      }
    };

    tickDp();
    const id = window.setInterval(tickDp, 250);
    return () => window.clearInterval(id);
  }, [duelActive, session.turn.number, session.turn.activePlayer, session.turn.phase, commitSession]);

  // LP Keypad Handlers
  const handleKeyPress = (key: string) => {
    dispatch({
      type: 'MODAL_UPDATE',
      updater: (prev) => {
        if (!prev || prev.kind !== 'lp') return prev;
        if (key === 'C') return { ...prev, inputVal: '0' };
        if (key === 'BACK') {
          return { ...prev, inputVal: prev.inputVal.length <= 1 ? '0' : prev.inputVal.slice(0, -1) };
        }
        const candidate = prev.inputVal === '0' ? key : `${prev.inputVal}${key}`;
        const num = parseInt(candidate, 10);
        if (!Number.isFinite(num) || num > MAX_LP_INPUT) return prev;
        return { ...prev, inputVal: String(num) };
      },
    });
  };

  const handleApplyLpAction = (kind: 'damage' | 'heal' | 'halve', overrideAmount?: number) => {
    if (!activeModal || activeModal.kind !== 'lp') return;
    const idx = activeModal.player;
    const amount =
      overrideAmount !== undefined
        ? Math.min(MAX_LP_INPUT, Math.max(0, Math.trunc(overrideAmount)))
        : sanitizeAmountInput(activeModal.inputVal);
    if (kind !== 'halve' && amount <= 0) return;

    cancelPlayerVisuals(idx);
    const nextState =
      kind === 'damage'
        ? applyDamage(session, idx, amount)
        : kind === 'heal'
          ? applyHeal(session, idx, amount)
          : applyHalve(session, idx);

    const beforeLp = session.players[idx].lp;
    const targetLp = nextState.players[idx].lp;
    const delta = Math.abs(beforeLp - targetLp);
    commitSession(nextState);
    dispatch({ type: 'MODAL_CLOSE' });

    if (kind === 'heal') {
      audioEngineRef.current?.playHeal(audio);
      animateLp(idx, targetLp, 560);
      triggerCombatVfx(idx, 'heal', delta);
      return;
    }

    const played = audioEngineRef.current?.playDamage(audio);
    const vfxKind: 'damage' | 'halve' = kind === 'halve' ? 'halve' : 'damage';
    // El retraso solo sincroniza con el audio propio que REALMENTE sonó:
    // si el preload no cargó (fallback synth), está en synth o en mute,
    // usedCustom es false y el impacto va inmediato.
    const visualDelay = played?.usedCustom ? clampDamageDelayMs(audio.damageDelayMs) : 0;
    const runImpact = () => {
      animateLp(idx, targetLp, 520);
      triggerCombatVfx(idx, vfxKind, delta);
      if (targetLp === 0) {
        window.setTimeout(() => dispatch({ type: 'SUMMARY_SET', open: true }), 950);
      }
    };
    if (visualDelay === 0) {
      runImpact();
    } else {
      delayTimersRef.current[idx] = window.setTimeout(() => {
        delayTimersRef.current[idx] = null;
        runImpact();
      }, visualDelay);
    }
  };

  const handleAdjustCounter = (idx: 0 | 1, delta: number, e?: React.MouseEvent) => {
    e?.stopPropagation();
    void audioEngineRef.current?.ensureResumed();
    const next = adjustPlayerCounter(session, idx, delta);
    if (next === session) return;
    commitSession(next);
    audioEngineRef.current?.playCounterTick(audio.muted, delta);
    const key = Date.now() + idx;
    dispatch({ type: 'SPARK_SET', player: idx, spark: { key, delta } });
    window.setTimeout(() => dispatch({ type: 'SPARK_CLEAR_IF_KEY', player: idx, key }), 680);
  };

  const handleAdvancePhase = () => {
    if (!duelActive) return;
    void audioEngineRef.current?.ensureResumed();
    audioEngineRef.current?.playPhaseTick(audio.muted);
    const next = advancePhase(session);
    let nextPlayerTimers: [DuelTimerState, DuelTimerState] | undefined;
    if (next.turn.activePlayer !== session.turn.activePlayer && next.timer.enabled && next.timer.running) {
      const nextActive = next.turn.activePlayer;
      nextPlayerTimers =
        nextActive === 0
          ? [startTimer(playerTimers[0]), pauseTimer(playerTimers[1])]
          : [pauseTimer(playerTimers[0]), startTimer(playerTimers[1])];
    }
    if (next.turn.phase === 'DP') restartDrawPhaseClock();
    commitSession(next, { playerTimers: nextPlayerTimers });
  };

  const executeUndo = () => {
    if (session.history.length === 0) return;
    cancelAllPlayerVisuals();
    const next = undoLastAction(session);
    commitSession(next);
    animateLp(0, next.players[0].lp, 340);
    animateLp(1, next.players[1].lp, 340);
    dispatch({ type: 'MODAL_CLOSE' });
  };

  const executeReset = () => {
    cancelAllPlayerVisuals();
    const next = applyReset(session);
    const timers: [DuelTimerState, DuelTimerState] = [
      resetTimer(next.timer, next.timer.durationSec),
      resetTimer(next.timer, next.timer.durationSec),
    ];
    restartDrawPhaseClock();
    commitSession(next, {
      duelActive: false,
      initialDrawOpen: false,
      playerTimers: timers,
    });
    dispatch({ type: 'RESTORED_TIMERS_PAUSED_SET', paused: false });
    animateBothLp(8000, 360);
    dispatch({ type: 'MODAL_CLOSE' });
  };

  const openStartDuelFlow = () => {
    void audioEngineRef.current?.ensureResumed();
    dispatch({
      type: 'MODAL_OPEN',
      modal: { kind: 'start', flow: initialStartFlow(duelActive) },
    });
  };

  const runStartDiceRoll = (player: 0 | 1) => {
    if (
      activeModal?.kind !== 'start' ||
      activeModal.flow.step !== 'roll' ||
      activeModal.flow.turn !== player ||
      activeModal.flow.rolling
    ) {
      return;
    }
    void audioEngineRef.current?.ensureResumed();
    const flow = activeModal.flow;
    const pair = rollDicePair();
    const rollKey = flow.rollKey + 1;
    audioEngineRef.current?.playDiceRollSound(audio.muted);
    dispatch({
      type: 'MODAL_UPDATE',
      updater: (prev) =>
        prev?.kind === 'start' && prev.flow.step === 'roll' && prev.flow.turn === player
          ? {
              ...prev,
              flow: {
                ...prev.flow,
                rolling: true,
                rollKey,
                rolls:
                  player === 0
                    ? [pair, prev.flow.rolls[1]]
                    : [prev.flow.rolls[0], pair],
              },
            }
          : prev,
    });
    window.setTimeout(
      () => {
        dispatch({
          type: 'MODAL_UPDATE',
          updater: (prev) => {
            if (
              prev?.kind !== 'start' ||
              prev.flow.step !== 'roll' ||
              prev.flow.rollKey !== rollKey ||
              !prev.flow.rolling
            ) {
              return prev;
            }
            const beforeRoll = {
              ...prev.flow,
              rolling: false,
              rolls:
                player === 0
                  ? ([null, prev.flow.rolls[1]] as const)
                  : ([prev.flow.rolls[0], null] as const),
            };
            return { ...prev, flow: applyStartDiceRoll(beforeRoll, player, pair) };
          },
        });
      },
      prefersReducedMotion() ? 0 : 1450,
    );
  };

  const finalizeStartDuel = (starter: 0 | 1) => {
    cancelAllPlayerVisuals();
    let next = startNewDuel(session, starter);
    const baseTimer = resetTimer(next.timer, next.timer.durationSec);
    let timers: [DuelTimerState, DuelTimerState];
    if (next.timer.enabled) {
      const runningTimer = startTimer({ ...baseTimer, enabled: true });
      next = { ...next, timer: runningTimer };
      timers =
        starter === 0
          ? [runningTimer, { ...baseTimer, enabled: true }]
          : [{ ...baseTimer, enabled: true }, runningTimer];
    } else {
      timers = [baseTimer, { ...baseTimer }];
    }
    restartDrawPhaseClock();
    commitSession(next, {
      duelActive: true,
      initialDrawOpen: true,
      playerTimers: timers,
    });
    animateBothLp(8000, 320);
    dispatch({ type: 'MODAL_CLOSE' });
    audioEngineRef.current?.playDuelStartSound(audio.muted);
  };

  const triggerStandaloneCoin = () => {
    void audioEngineRef.current?.ensureResumed();
    const face = rollFairCoin();
    audioEngineRef.current?.playCoinFlipSound(audio.muted);
    dispatch({
      type: 'MODAL_UPDATE',
      updater: (prev) =>
        prev?.kind === 'coin'
          ? { ...prev, face, spinKey: prev.spinKey + 1, flipping: true }
          : prev,
    });
    scheduleRandomizerStop('coin', 1050);
  };

  const triggerStandaloneDice = () => {
    void audioEngineRef.current?.ensureResumed();
    const value = rollFairDie();
    audioEngineRef.current?.playDiceRollSound(audio.muted);
    dispatch({
      type: 'MODAL_UPDATE',
      updater: (prev) =>
        prev?.kind === 'dice'
          ? { ...prev, value, rollKey: prev.rollKey + 1, rolling: true }
          : prev,
    });
    scheduleRandomizerStop('dice', 1450);
  };

  const savePlayerProfile = (nameVal: string) => {
    if (!activeModal || activeModal.kind !== 'profile') return;
    const trimmed = nameVal.trim().slice(0, 20);
    commitSession(setPlayerName(session, activeModal.player, trimmed));
    if (trimmed) {
      dispatch({ type: 'NICKNAMES_SET', names: saveRecentNickname(trimmed) });
    }
    dispatch({ type: 'MODAL_CLOSE' });
  };

  const handleCustomAudioUpload = async (file: File | undefined) => {
    if (!file || !audioEngineRef.current) return;
    dispatch({ type: 'AUDIO_MSG_SET', msg: 'Procesando audio...' });
    try {
      const info = await audioEngineRef.current.uploadCustomAudio(file);
      dispatch({ type: 'CUSTOM_AUDIO_SET', name: info.fileName });
      commitAudio({ ...audio, damageMode: 'custom' });
      dispatch({ type: 'AUDIO_MSG_SET', msg: `Audio guardado: ${info.fileName} (${info.durationSec}s)` });
    } catch (err) {
      dispatch({
        type: 'AUDIO_MSG_SET',
        msg: err instanceof Error ? err.message : 'No se pudo cargar el audio.',
      });
    }
  };

  const handleResetAllOptions = () => {
    updateLayout(DEFAULT_DUEL_LAYOUT);
    const baseTimer = { ...resetTimer(session.timer, 180), enabled: false };
    commitSession(
      { ...session, timer: baseTimer },
      { playerTimers: [baseTimer, { ...baseTimer }] },
    );
    void audioEngineRef.current?.removeCustomAudio();
    dispatch({ type: 'CUSTOM_AUDIO_SET', name: null });
    commitAudio({ ...DEFAULT_DUEL_AUDIO, damageDelayMs: 0 });
    dispatch({ type: 'AUDIO_MSG_SET', msg: 'Opciones restablecidas a valores por defecto.' });
  };

  const handleStartOrFinishDuel = () => {
    if (!duelActive) {
      openStartDuelFlow();
      return;
    }
    if (duelSelectors.anyoneZeroLp(session)) {
      dispatch({ type: 'SUMMARY_SET', open: true });
    } else {
      dispatch({ type: 'MODAL_OPEN', modal: { kind: 'confirm', action: 'finish' } });
    }
  };

  const orderedPlayers = orderedPlayersFor(isLandscapeLayout, isFlippedOrientation);

  const handleToggleNormalSummon = (idx: 0 | 1, e?: React.MouseEvent) => {
    e?.stopPropagation();
    commitSession(toggleNormalSummon(session, idx));
  };
  const renderPlayerStage = (idx: 0 | 1) => (
    <PlayerStage
      idx={idx}
      session={session}
      duelActive={duelActive}
      lpValue={displayLp[idx]}
      isShortViewport={isShortViewport}
      contentRotation={layout.playerRotations[idx]}
      activeVfx={vfx[idx]}
      damageVfx={layout.damageVfx}
      healVfx={layout.healVfx}
      spark={counterSpark[idx]}
      shaking={shaking[idx]}
      onOpenLp={() => {
        void audioEngineRef.current?.ensureResumed();
        dispatch({ type: 'MODAL_OPEN', modal: { kind: 'lp', player: idx, inputVal: '0' } });
      }}
      onOpenProfile={(e) => {
        e.stopPropagation();
        dispatch({
          type: 'MODAL_OPEN',
          modal: { kind: 'profile', player: idx, draft: session.players[idx].name ?? '' },
        });
      }}
      onOpenCounter={(e) => {
        e.stopPropagation();
        dispatch({
          type: 'MODAL_OPEN',
          modal: {
            kind: 'counter',
            player: idx,
            draft: session.players[idx].counterLabel ?? 'Contador',
          },
        });
      }}
      onAdjustCounter={(delta, e) => handleAdjustCounter(idx, delta, e)}
      onToggleNormalSummon={(e) => handleToggleNormalSummon(idx, e)}
    />
  );

  const renderDock = () => (
    <DuelDock
      session={session}
      audio={audio}
      commitAudio={commitAudio}
      duelActive={duelActive}
      dockIconRotation={layout.dockIconRotation}
      onCoin={() =>
        dispatch({
          type: 'MODAL_OPEN',
          modal: { kind: 'coin', face: 'Cara', spinKey: 0, flipping: false },
        })
      }
      onDice={() =>
        dispatch({
          type: 'MODAL_OPEN',
          modal: { kind: 'dice', value: 6, rollKey: 0, rolling: false },
        })
      }
      onUndo={() => dispatch({ type: 'MODAL_OPEN', modal: { kind: 'confirm', action: 'undo' } })}
      onReset={() => dispatch({ type: 'MODAL_OPEN', modal: { kind: 'confirm', action: 'reset' } })}
      onOpenTools={() => dispatch({ type: 'TOOLS_SET', open: true })}
    />
  );

  const closeModal = () => dispatch({ type: 'MODAL_CLOSE' });

  return (
    <div
      id="duel-arena"
      className={`flex-1 relative flex flex-col min-h-0 ${getDuelBackgroundClass(
        layout.background,
      )} overflow-hidden safe-pt safe-pb safe-pl safe-pr`}
    >
      <div className={`arena-tone-overlay ${getDuelBackgroundToneClass(layout.backgroundTone)}`} aria-hidden="true" />
      {/* Floating Offcanvas Menu Trigger (Always fixed at top-left, 44px touch target) */}
      <button
        id="duel-menu-btn"
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onOpenMenu();
        }}
        aria-label="Abrir menú"
        className="cyber-ring-btn min-w-[44px] min-h-[44px] absolute top-2.5 left-2.5 z-30 active:scale-95 transition"
      >
        <span className="w-10 h-10 text-slate-200">
          <MenuIcon className="w-5 h-5" />
        </span>
        {hasSettingsAlert && (
          <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-amber-400 border border-[#090b10]" />
        )}
      </button>

      {layout.dockPosition === 'top' && <div className="pl-12">{renderDock()}</div>}

      <div
        className={`flex-1 min-h-0 flex ${
          isLandscapeLayout ? 'flex-row' : 'flex-col'
        } relative overflow-hidden`}
      >
        {renderPlayerStage(orderedPlayers[0])}
        <DuelPhaseBar
          session={session}
          duelActive={duelActive}
          isLandscapeLayout={isLandscapeLayout}
          dpRemainingSec={dpRemainingSec}
          playerTimersRemaining={playerTimersRemaining}
          onAdvancePhase={handleAdvancePhase}
          onStartOrFinishDuel={handleStartOrFinishDuel}
        />
        {renderPlayerStage(orderedPlayers[1])}
      </div>

      {layout.dockPosition === 'bottom' && renderDock()}

      {duelActive && restoredTimersPaused && (
        <div className="absolute left-1/2 top-16 z-40 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 rounded-2xl border border-amber-400/60 bg-slate-950/95 p-3 shadow-xl flex items-center gap-3">
          <p className="flex-1 text-xs font-semibold text-amber-100">
            Duelo recuperado. Los relojes quedaron pausados para que el reinicio no te
            quite tiempo.
          </p>
          <button
            type="button"
            onClick={() => {
              dispatch({ type: 'RESTORED_TIMERS_PAUSED_SET', paused: false });
              if (!session.timer.enabled) {
                persistCurrentSnapshot();
                return;
              }
              const act = session.turn.activePlayer;
              const timers: [DuelTimerState, DuelTimerState] = [
                act === 0
                  ? startTimer({ ...playerTimers[0], enabled: true })
                  : pauseTimer(playerTimers[0]),
                act === 1
                  ? startTimer({ ...playerTimers[1], enabled: true })
                  : pauseTimer(playerTimers[1]),
              ];
              commitSession(
                { ...session, timer: startTimer({ ...session.timer, enabled: true }) },
                { playerTimers: timers },
              );
            }}
            className="min-h-[44px] shrink-0 rounded-xl bg-amber-500 px-3 text-xs font-black text-slate-950"
          >
            {session.timer.enabled ? 'Reanudar duelo' : 'Entendido'}
          </button>
        </div>
      )}

      {initialDrawOpen && duelActive && session.turn.number === 1 && session.turn.phase === 'DP' && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="cyber-drawer border border-amber-400/60 rounded-2xl p-6 text-center shadow-[0_0_40px_rgba(245,158,11,0.35)] max-w-sm w-full flex flex-col items-center gap-4">
            <p className="text-[11px] font-black tracking-[0.25em] uppercase text-amber-300">
              Draw Phase Inicial
            </p>
            <p className="text-sm sm:text-base font-bold text-white">
              Inicia {duelSelectors.playerLabel(session, session.turn.activePlayer)} · Ambos jugadores roban mano inicial
            </p>
            <div className="w-20 h-20 rounded-full border-2 border-amber-400/70 bg-zinc-950 flex items-center justify-center">
              <span className="text-2xl font-black tabular-nums text-amber-300">
                {dpRemainingSec}s
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                void audioEngineRef.current?.ensureResumed();
                audioEngineRef.current?.playPhaseTick(audio.muted);
                commitSession(setPhase(session, 'MP1'), { initialDrawOpen: false });
              }}
              className="min-h-[44px] w-full py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-black tracking-wide active:scale-95 transition"
            >
              Pasar a Turno 1 · Main Phase 1
            </button>
          </div>
        </div>
      )}

      {activeModal?.kind === 'lp' && (
        <DuelLpModal
          player={activeModal.player}
          onClose={closeModal}
          session={session}
          inputVal={activeModal.inputVal}
          setInputVal={(val) => patchActiveModal('lp', { inputVal: val })}
          handleApplyLpAction={handleApplyLpAction}
          handleKeyPress={handleKeyPress}
        />
      )}

      {activeModal?.kind === 'profile' && (
        <DuelProfileModal
          player={activeModal.player}
          onClose={closeModal}
          session={session}
          commitSession={commitSession}
          nameDraft={activeModal.draft}
          setNameDraft={(draft) => patchActiveModal('profile', { draft })}
          recentNicknames={recentNicknames}
          savePlayerProfile={savePlayerProfile}
        />
      )}

      {activeModal?.kind === 'counter' && (
        <DuelCounterModal
          player={activeModal.player}
          onClose={closeModal}
          session={session}
          commitSession={commitSession}
          counterLabelDraft={activeModal.draft}
          setCounterLabelDraft={(draft) => patchActiveModal('counter', { draft })}
          handleAdjustCounter={handleAdjustCounter}
          audio={audio}
          audioEngineRef={audioEngineRef}
        />
      )}

      {activeModal?.kind === 'start' && (
        <DuelStartModal
          startFlow={activeModal.flow}
          onChange={(flow) => patchActiveModal('start', { flow })}
          onClose={closeModal}
          session={session}
          runStartDiceRoll={runStartDiceRoll}
          finalizeStartDuel={finalizeStartDuel}
        />
      )}

      {activeModal?.kind === 'coin' && (
        <CoinModal
          onClose={closeModal}
          coinSpinKey={activeModal.spinKey}
          coinFace={activeModal.face}
          coinFlipping={activeModal.flipping}
          onFlip={triggerStandaloneCoin}
        />
      )}

      {activeModal?.kind === 'dice' && (
        <DiceModal
          onClose={closeModal}
          diceRollKey={activeModal.rollKey}
          diceValue={activeModal.value}
          diceRolling={activeModal.rolling}
          onRoll={triggerStandaloneDice}
        />
      )}

      {activeModal?.kind === 'confirm' && (
        <ConfirmModal
          confirmAction={activeModal.action}
          onCancel={closeModal}
          onConfirm={() => {
            if (activeModal.action === 'undo') {
              executeUndo();
            } else if (activeModal.action === 'finish') {
              closeModal();
              dispatch({ type: 'SUMMARY_SET', open: true });
            } else {
              executeReset();
            }
          }}
        />
      )}

      {summaryOpen && (
        <DuelSummaryModal
          summary={computeDuelSummary(session)}
          names={[duelSelectors.playerLabel(session, 0), duelSelectors.playerLabel(session, 1)]}
          onClose={() => {
            dispatch({ type: 'SUMMARY_SET', open: false });
            executeReset();
          }}
        />
      )}

      {toolsOpen && (
        <DuelToolsDrawer
          onClose={() => dispatch({ type: 'TOOLS_SET', open: false })}
          session={session}
          commitSession={(next) => {
            let timers: [DuelTimerState, DuelTimerState] | undefined;
            if (next.timer.durationSec !== session.timer.durationSec || (!next.timer.running && !next.timer.enabled)) {
              const base = resetTimer(next.timer, next.timer.durationSec);
              timers = [base, { ...base }];
            } else if (next.timer.running !== session.timer.running) {
              const act = next.turn.activePlayer;
              timers = [
                act === 0 && next.timer.running
                  ? startTimer({ ...playerTimers[0], enabled: true })
                  : pauseTimer(playerTimers[0]),
                act === 1 && next.timer.running
                  ? startTimer({ ...playerTimers[1], enabled: true })
                  : pauseTimer(playerTimers[1]),
              ];
            }
            commitSession(next, { playerTimers: timers });
          }}
          timerRemainingSec={timerRemainingSec}
          onResetTimers={() => {
            const base = resetTimer(session.timer, session.timer.durationSec);
            commitSession(
              { ...session, timer: base },
              { playerTimers: [base, { ...base }] },
            );
          }}
          playerRotations={layout.playerRotations}
          onChangePlayerRotation={(idx, deg) => {
            const nextRot: [0 | 90 | 180 | 270, 0 | 90 | 180 | 270] = [...layout.playerRotations];
            nextRot[idx] = deg;
            updateLayout({ ...layout, playerRotations: nextRot });
          }}
          dockPosition={layout.dockPosition}
          onChangeDockPosition={(dockPosition) => updateLayout({ ...layout, dockPosition })}
          dockIconRotation={layout.dockIconRotation}
          onChangeDockIconRotation={(dockIconRotation) =>
            updateLayout({ ...layout, dockIconRotation })
          }
          background={layout.background}
          onChangeBackground={(background) => updateLayout({ ...layout, background })}
          backgroundTone={layout.backgroundTone}
          onChangeBackgroundTone={(backgroundTone) => updateLayout({ ...layout, backgroundTone })}
          damageVfx={layout.damageVfx}
          onChangeDamageVfx={(damageVfx) => updateLayout({ ...layout, damageVfx })}
          healVfx={layout.healVfx}
          onChangeHealVfx={(healVfx) => updateLayout({ ...layout, healVfx })}
          audio={audio}
          commitAudio={commitAudio}
          customAudioName={customAudioName}
          setCustomAudioName={(name) => dispatch({ type: 'CUSTOM_AUDIO_SET', name })}
          audioStatusMsg={audioStatusMsg}
          setAudioStatusMsg={(msg) => dispatch({ type: 'AUDIO_MSG_SET', msg })}
          audioEngineRef={audioEngineRef}
          handleCustomAudioUpload={handleCustomAudioUpload}
          onResetAllOptions={handleResetAllOptions}
        />
      )}
    </div>
  );
}
