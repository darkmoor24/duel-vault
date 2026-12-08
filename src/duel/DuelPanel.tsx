import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  DRAW_PHASE_SECONDS,
  adjustPlayerCounter,
  advancePhase,
  applyDamage,
  applyHalve,
  applyHeal,
  applyReset,
  computeRemainingSec,
  loadDuelAudioFastSync,
  loadDuelSessionFastSync,
  pauseTimer,
  persistDuelAudioFaultTolerant,
  persistDuelSessionFaultTolerant,
  resetTimer,
  sanitizeAmountInput,
  setPhase,
  setPlayerName,
  startNewDuel,
  startTimer,
  undoLastAction,
} from './engine';
import { DuelAudioEngine } from './audio';
import { MAX_LP_INPUT, type DuelAudioSettings, type DuelSessionState, type DuelTimerState } from '../core/types';
import { MenuIcon } from '../shell/Icons';
import {
  computeDuelSummary,
  loadRecentNicknames,
  saveRecentNickname,
  type CombatVfxState,
  type CounterSparkState,
  type StartFlowState,
} from './duelUi';
import { CoinModal, ConfirmModal, DiceModal, DuelSummaryModal } from './DuelSimpleModals';
import { DuelToolsDrawer } from './DuelToolsDrawer';
import { DuelCounterModal, DuelLpModal, DuelProfileModal } from './DuelPlayerModals';
import { DuelStartModal } from './DuelStartModal';
import { DuelDock, DuelPhaseBar } from './DuelHud';
import { PlayerStage } from './PlayerStage';

export interface DuelPanelProps {
  onOpenMenu: () => void;
  hasSettingsAlert?: boolean;
}
export function DuelPanel({ onOpenMenu, hasSettingsAlert = false }: DuelPanelProps) {
  const [session, setSession] = useState<DuelSessionState>(() => {
    const loaded = loadDuelSessionFastSync();
    return { ...applyReset(loaded), history: [] };
  });
  const [audio, setAudio] = useState<DuelAudioSettings>(() => loadDuelAudioFastSync());

  const [displayLp, setDisplayLp] = useState<[number, number]>([
    session.players[0].lp,
    session.players[1].lp,
  ]);
  const displayLpRef = useRef<[number, number]>(displayLp);
  displayLpRef.current = displayLp;

  const [isLandscapeLayout, setIsLandscapeLayout] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.matchMedia('(min-width: 768px), ((orientation: landscape) and (min-width: 540px))')
      .matches;
  });
  const [isShortViewport, setIsShortViewport] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.matchMedia('(max-height: 500px)').matches;
  });
  const [playerRotations, setPlayerRotations] = useState<[0 | 90 | 180 | 270, 0 | 90 | 180 | 270]>(() => {
    try {
      const raw = globalThis.localStorage?.getItem('duel-vault-layout-v1');
      if (raw) {
        const parsed = JSON.parse(raw) as { p?: [number, number] };
        if (Array.isArray(parsed.p) && parsed.p.length === 2) {
          const valid = (v: number): 0 | 90 | 180 | 270 =>
            v === 90 || v === 180 || v === 270 ? v : 0;
          return [valid(parsed.p[0]), valid(parsed.p[1])];
        }
      }
    } catch {
      // Ignore storage errors
    }
    return [0, 0];
  });
  const [dockRotation, setDockRotation] = useState<0 | 180>(() => {
    try {
      const raw = globalThis.localStorage?.getItem('duel-vault-layout-v1');
      if (raw) {
        const parsed = JSON.parse(raw) as { d?: number };
        if (parsed.d === 180) return 180;
      }
    } catch {
      // Ignore storage errors
    }
    return 0;
  });

  const persistLayout = useCallback(
    (p: [0 | 90 | 180 | 270, 0 | 90 | 180 | 270], d: 0 | 180) => {
      try {
        globalThis.localStorage?.setItem('duel-vault-layout-v1', JSON.stringify({ p, d }));
      } catch {
        // Ignore storage errors
      }
    },
    [],
  );

  // VFX states
  const [vfx, setVfx] = useState<[CombatVfxState | null, CombatVfxState | null]>([null, null]);
  const [shaking, setShaking] = useState<[boolean, boolean]>([false, false]);
  const [counterSpark, setCounterSpark] = useState<[CounterSparkState | null, CounterSparkState | null]>([
    null,
    null,
  ]);
  const [initialDrawOpen, setInitialDrawOpen] = useState(false);

  // Modals & Drawers
  const [modalPlayer, setModalPlayer] = useState<0 | 1 | null>(null);
  const [inputVal, setInputVal] = useState('0');
  const [profilePlayer, setProfilePlayer] = useState<0 | 1 | null>(null);
  const [nameDraft, setNameDraft] = useState('');
  const [recentNicknames, setRecentNicknames] = useState<string[]>(() => loadRecentNicknames());
  const [counterPlayer, setCounterPlayer] = useState<0 | 1 | null>(null);
  const [counterLabelDraft, setCounterLabelDraft] = useState('');

  const [confirmAction, setConfirmAction] = useState<null | 'undo' | 'reset'>(null);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [audioStatusMsg, setAudioStatusMsg] = useState('');
  const [customAudioName, setCustomAudioName] = useState<string | null>(null);

  // Standalone Coin / Die & Start Duel flow
  const [coinModalOpen, setCoinModalOpen] = useState(false);
  const [coinFace, setCoinFace] = useState<'Cara' | 'Cruz'>('Cara');
  const [coinSpinKey, setCoinSpinKey] = useState(0);
  const [coinFlipping, setCoinFlipping] = useState(false);

  const [diceModalOpen, setDiceModalOpen] = useState(false);
  const [diceValue, setDiceValue] = useState(6);
  const [diceRollKey, setDiceRollKey] = useState(0);
  const [diceRolling, setDiceRolling] = useState(false);

  const [startFlow, setStartFlow] = useState<StartFlowState | null>(null);
  const [duelActive, setDuelActive] = useState(false);
  const [summaryOpen, setSummaryOpen] = useState(false);

  // Global per-player timers & Draw Phase 25s timer
  const [playerTimers, setPlayerTimers] = useState<[DuelTimerState, DuelTimerState]>(() => [
    { ...session.timer, running: false, anchorMs: null, accumulatedMs: 0 },
    { ...session.timer, running: false, anchorMs: null, accumulatedMs: 0 },
  ]);
  const [playerTimersRemaining, setPlayerTimersRemaining] = useState<[number, number]>(() => [
    session.timer.durationSec,
    session.timer.durationSec,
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

  useEffect(() => {
    const mqLayout = window.matchMedia(
      '(min-width: 768px), ((orientation: landscape) and (min-width: 540px))',
    );
    const mqShort = window.matchMedia('(max-height: 500px)');
    const onChange = () => {
      setIsLandscapeLayout(mqLayout.matches);
      setIsShortViewport(mqShort.matches);
    };
    onChange();
    mqLayout.addEventListener('change', onChange);
    mqShort.addEventListener('change', onChange);
    return () => {
      mqLayout.removeEventListener('change', onChange);
      mqShort.removeEventListener('change', onChange);
    };
  }, []);

  useEffect(() => {
    void audioEngineRef.current?.preloadCustomAudio().then((res) => {
      if (res.loaded && res.fileName) {
        setCustomAudioName(res.fileName);
      }
    });
  }, []);

  const commitSession = useCallback((next: DuelSessionState) => {
    setSession(next);
    persistDuelSessionFaultTolerant(next);
  }, []);

  const commitAudio = useCallback((next: DuelAudioSettings) => {
    setAudio(next);
    persistDuelAudioFaultTolerant(next);
  }, []);

  const cancelPlayerVisuals = useCallback((idx: 0 | 1) => {
    if (delayTimersRef.current[idx] !== null) {
      window.clearTimeout(delayTimersRef.current[idx]!);
      delayTimersRef.current[idx] = null;
    }
    if (rafHandlesRef.current[idx] !== null) {
      cancelAnimationFrame(rafHandlesRef.current[idx]!);
      rafHandlesRef.current[idx] = null;
    }
    if (vfxTimersRef.current[idx] !== null) {
      window.clearTimeout(vfxTimersRef.current[idx]!);
      vfxTimersRef.current[idx] = null;
    }
    if (shakeTimersRef.current[idx] !== null) {
      window.clearTimeout(shakeTimersRef.current[idx]!);
      shakeTimersRef.current[idx] = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      cancelPlayerVisuals(0);
      cancelPlayerVisuals(1);
    };
  }, [cancelPlayerVisuals]);

  const animateLp = useCallback(
    (idx: 0 | 1, targetLp: number, durationMs = 520) => {
      if (rafHandlesRef.current[idx] !== null) {
        cancelAnimationFrame(rafHandlesRef.current[idx]!);
      }
      const startVal = displayLpRef.current[idx];
      if (startVal === targetLp) return;
      const startTs = performance.now();

      const step = (now: number) => {
        const progress = Math.min(1, (now - startTs) / durationMs);
        const eased = 1 - Math.pow(1 - progress, 3);
        const current = Math.round(startVal + (targetLp - startVal) * eased);
        setDisplayLp((prev) => {
          const next: [number, number] = [...prev];
          next[idx] = current;
          return next;
        });
        if (progress < 1) {
          rafHandlesRef.current[idx] = requestAnimationFrame(step);
        } else {
          rafHandlesRef.current[idx] = null;
        }
      };
      rafHandlesRef.current[idx] = requestAnimationFrame(step);
    },
    [],
  );

  const triggerCombatVfx = useCallback((idx: 0 | 1, type: 'damage' | 'heal', amount: number) => {
    if (vfxTimersRef.current[idx] !== null) {
      window.clearTimeout(vfxTimersRef.current[idx]!);
    }
    if (shakeTimersRef.current[idx] !== null) {
      window.clearTimeout(shakeTimersRef.current[idx]!);
    }
    const key = Date.now() + idx;
    setVfx((prev) => {
      const next: [CombatVfxState | null, CombatVfxState | null] = [...prev];
      next[idx] = { key, type, amount };
      return next;
    });
    if (type === 'damage') {
      setShaking((prev) => {
        const next: [boolean, boolean] = [...prev];
        next[idx] = true;
        return next;
      });
      shakeTimersRef.current[idx] = window.setTimeout(() => {
        setShaking((prev) => {
          const next: [boolean, boolean] = [...prev];
          next[idx] = false;
          return next;
        });
      }, 400);
    }
    vfxTimersRef.current[idx] = window.setTimeout(() => {
      setVfx((prev) => {
        if (prev[idx]?.key !== key) return prev;
        const next: [CombatVfxState | null, CombatVfxState | null] = [...prev];
        next[idx] = null;
        return next;
      });
    }, 1300);
  }, []);

  // Per-player global timer sync (only active player ticks while duelActive && timer.enabled && timer.running)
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
        setPlayerTimers((prev) => [pauseTimer(prev[0]), pauseTimer(prev[1])]);
        commitSession({ ...session, timer: pauseTimer(session.timer) });
      }
      if (activeRem > 0) {
        timerEndedBeepRef.current = false;
      }
    };
    syncClock();
    if (!duelActive || !session.timer.enabled || !session.timer.running) return;
    const id = window.setInterval(syncClock, 250);
    return () => window.clearInterval(id);
  }, [duelActive, session, playerTimers, commitSession]);

  // Draw Phase 25s reminder -> auto SP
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
      const secLeft = Math.max(0, Math.ceil(msLeft / 1000));
      setDpRemainingSec(secLeft);
      if (msLeft <= 0 && !dpAutoFiredRef.current) {
        dpAutoFiredRef.current = true;
        audioEngineRef.current?.playPhaseAlert(audioRef.current.muted);
        setInitialDrawOpen(false);
        setSession((curr) => {
          if (curr.turn.phase !== 'DP') return curr;
          const nextPhase = curr.turn.number === 1 ? 'MP1' : 'SP';
          const next = setPhase(curr, nextPhase);
          persistDuelSessionFaultTolerant(next);
          return next;
        });
      }
    };

    tickDp();
    const id = window.setInterval(tickDp, 250);
    return () => window.clearInterval(id);
  }, [duelActive, session.turn.number, session.turn.activePlayer, session.turn.phase]);

  // LP Keypad Handlers
  const openLpModal = (idx: 0 | 1) => {
    void audioEngineRef.current?.ensureResumed();
    setModalPlayer(idx);
    setInputVal('0');
  };

  const handleKeyPress = (key: string) => {
    if (key === 'C') {
      setInputVal('0');
      return;
    }
    if (key === 'BACK') {
      setInputVal((prev) => (prev.length <= 1 ? '0' : prev.slice(0, -1)));
      return;
    }
    setInputVal((prev) => {
      const candidate = prev === '0' ? key : `${prev}${key}`;
      const num = parseInt(candidate, 10);
      if (!Number.isFinite(num) || num > MAX_LP_INPUT) return prev;
      return String(num);
    });
  };

  const handleApplyLpAction = (kind: 'damage' | 'heal' | 'halve', overrideAmount?: number) => {
    if (modalPlayer === null) return;
    if (kind === 'damage' && session.turn.phase !== 'BP') return;
    const idx = modalPlayer;
    const amount = overrideAmount !== undefined ? Math.min(MAX_LP_INPUT, Math.max(0, Math.trunc(overrideAmount))) : sanitizeAmountInput(inputVal);
    if (kind !== 'halve' && amount <= 0) return;

    cancelPlayerVisuals(idx);
    let nextState: DuelSessionState;
    if (kind === 'damage') {
      nextState = applyDamage(session, idx, amount);
    } else if (kind === 'heal') {
      nextState = applyHeal(session, idx, amount);
    } else {
      nextState = applyHalve(session, idx);
    }

    const beforeLp = session.players[idx].lp;
    const targetLp = nextState.players[idx].lp;
    const delta = Math.abs(beforeLp - targetLp);
    commitSession(nextState);
    setModalPlayer(null);

    if (kind === 'heal') {
      audioEngineRef.current?.playHeal(audio);
      animateLp(idx, targetLp, 560);
      triggerCombatVfx(idx, 'heal', delta);
      return;
    }

    // Damage or Halve
    audioEngineRef.current?.playDamage(audio);
    const visualDelay = Math.max(0, audio.damageDelayMs);
    if (visualDelay === 0) {
      animateLp(idx, targetLp, 520);
      triggerCombatVfx(idx, 'damage', delta);
    } else {
      delayTimersRef.current[idx] = window.setTimeout(() => {
        delayTimersRef.current[idx] = null;
        animateLp(idx, targetLp, 520);
        triggerCombatVfx(idx, 'damage', delta);
      }, visualDelay);
    }
  };

  // Counter Handlers (Independent of Turn)
  const handleAdjustCounter = (idx: 0 | 1, delta: number, e?: React.MouseEvent) => {
    e?.stopPropagation();
    void audioEngineRef.current?.ensureResumed();
    const next = adjustPlayerCounter(session, idx, delta);
    commitSession(next);
    audioEngineRef.current?.playCounterTick(audio.muted, delta);
    const key = Date.now() + idx;
    setCounterSpark((prev) => {
      const arr: [CounterSparkState | null, CounterSparkState | null] = [...prev];
      arr[idx] = { key, delta };
      return arr;
    });
    window.setTimeout(() => {
      setCounterSpark((prev) => {
        if (prev[idx]?.key !== key) return prev;
        const arr: [CounterSparkState | null, CounterSparkState | null] = [...prev];
        arr[idx] = null;
        return arr;
      });
    }, 680);
  };

  // Turn & Phase Handlers (Single Cyclic Button — global player clocks do NOT reset on phase/turn)
  const handleAdvancePhase = () => {
    if (!duelActive) return;
    void audioEngineRef.current?.ensureResumed();
    audioEngineRef.current?.playPhaseTick(audio.muted);
    const next = advancePhase(session);
    if (next.turn.activePlayer !== session.turn.activePlayer && next.timer.enabled && next.timer.running) {
      const nextActive = next.turn.activePlayer;
      setPlayerTimers((prev) =>
        nextActive === 0
          ? [startTimer(prev[0]), pauseTimer(prev[1])]
          : [pauseTimer(prev[0]), startTimer(prev[1])],
      );
    }
    if (next.turn.phase === 'DP') {
      restartDrawPhaseClock();
    }
    commitSession(next);
  };

  const executeUndo = () => {
    if (session.history.length === 0) return;
    cancelPlayerVisuals(0);
    cancelPlayerVisuals(1);
    const next = undoLastAction(session);
    commitSession(next);
    animateLp(0, next.players[0].lp, 340);
    animateLp(1, next.players[1].lp, 340);
    setConfirmAction(null);
  };

  const executeReset = () => {
    cancelPlayerVisuals(0);
    cancelPlayerVisuals(1);
    const next = applyReset(session);
    setPlayerTimers([
      resetTimer(next.timer, next.timer.durationSec),
      resetTimer(next.timer, next.timer.durationSec),
    ]);
    restartDrawPhaseClock();
    commitSession(next);
    animateLp(0, 8000, 360);
    animateLp(1, 8000, 360);
    setDuelActive(false);
    setConfirmAction(null);
  };

  // Start Duel Flow (only ask confirm if a duel is actually active)
  const openStartDuelFlow = () => {
    void audioEngineRef.current?.ensureResumed();
    setStartFlow({
      step: duelActive ? 'confirm' : 'call',
      caller: 0,
      calledSide: 'Cara',
      outcome: 'Cara',
      winner: 0,
      flipKey: 0,
      flipping: false,
    });
  };

  const runStartDuelToss = (calledSide: 'Cara' | 'Cruz', caller: 0 | 1) => {
    void audioEngineRef.current?.ensureResumed();
    const outcome: 'Cara' | 'Cruz' = Math.random() < 0.5 ? 'Cara' : 'Cruz';
    const winner: 0 | 1 = outcome === calledSide ? caller : caller === 0 ? 1 : 0;
    const flipKey = Date.now();
    audioEngineRef.current?.playCoinFlipSound(audio.muted);
    setStartFlow({
      step: 'result',
      caller,
      calledSide,
      outcome,
      winner,
      flipKey,
      flipping: true,
    });
    window.setTimeout(() => {
      setStartFlow((curr) => (curr && curr.flipKey === flipKey ? { ...curr, flipping: false } : curr));
    }, 1050);
  };

  const finalizeStartDuel = (starter: 0 | 1) => {
    cancelPlayerVisuals(0);
    cancelPlayerVisuals(1);
    let next = startNewDuel(session, starter);
    const baseTimer = resetTimer(next.timer, next.timer.durationSec);
    if (next.timer.enabled) {
      const runningTimer = startTimer({ ...baseTimer, enabled: true });
      next = { ...next, timer: runningTimer };
      setPlayerTimers(
        starter === 0
          ? [runningTimer, { ...baseTimer, enabled: true }]
          : [{ ...baseTimer, enabled: true }, runningTimer],
      );
    } else {
      setPlayerTimers([baseTimer, baseTimer]);
    }
    restartDrawPhaseClock();
    commitSession(next);
    animateLp(0, 8000, 320);
    animateLp(1, 8000, 320);
    setStartFlow(null);
    setDuelActive(true);
    setInitialDrawOpen(true);
    audioEngineRef.current?.playDuelStartSound(audio.muted);
  };

  // Standalone Coin & Die
  const triggerStandaloneCoin = () => {
    void audioEngineRef.current?.ensureResumed();
    const res: 'Cara' | 'Cruz' = Math.random() < 0.5 ? 'Cara' : 'Cruz';
    const nextKey = coinSpinKey + 1;
    setCoinFace(res);
    setCoinSpinKey(nextKey);
    setCoinFlipping(true);
    audioEngineRef.current?.playCoinFlipSound(audio.muted);
    window.setTimeout(() => setCoinFlipping(false), 1050);
  };

  const triggerStandaloneDice = () => {
    void audioEngineRef.current?.ensureResumed();
    const res = 1 + Math.floor(Math.random() * 6);
    const nextKey = diceRollKey + 1;
    setDiceValue(res);
    setDiceRollKey(nextKey);
    setDiceRolling(true);
    audioEngineRef.current?.playDiceRollSound(audio.muted);
    window.setTimeout(() => setDiceRolling(false), 1450);
  };

  // Profile Modal Handlers
  const openProfileModal = (idx: 0 | 1, e: React.MouseEvent) => {
    e.stopPropagation();
    setProfilePlayer(idx);
    setNameDraft(session.players[idx].name ?? '');
  };

  const savePlayerProfile = (nameVal: string) => {
    if (profilePlayer === null) return;
    const trimmed = nameVal.trim().slice(0, 20);
    const next = setPlayerName(session, profilePlayer, trimmed);
    commitSession(next);
    if (trimmed) {
      setRecentNicknames(saveRecentNickname(trimmed));
    }
    setProfilePlayer(null);
  };

  // Counter Modal Handlers
  const openCounterModal = (idx: 0 | 1, e: React.MouseEvent) => {
    e.stopPropagation();
    setCounterPlayer(idx);
    setCounterLabelDraft(session.players[idx].counterLabel ?? 'Contador');
  };

  // Upload Custom Audio
  const handleCustomAudioUpload = async (file: File | undefined) => {
    if (!file || !audioEngineRef.current) return;
    setAudioStatusMsg('Procesando audio...');
    try {
      const info = await audioEngineRef.current.uploadCustomAudio(file);
      setCustomAudioName(info.fileName);
      commitAudio({ ...audio, damageMode: 'custom' });
      setAudioStatusMsg(`Audio guardado: ${info.fileName} (${info.durationSec}s)`);
    } catch (err) {
      setAudioStatusMsg(err instanceof Error ? err.message : 'No se pudo cargar el audio.');
    }
  };

  // Player order in DOM:
  // In portrait: J2 is top (flex-col order), J1 is bottom.
  // In landscape: J1 is left, J2 is right.
  const orderedPlayers: readonly [0 | 1, 0 | 1] = isLandscapeLayout ? [0, 1] : [1, 0];

  const renderPlayerStage = (idx: 0 | 1) => (
    <PlayerStage
      idx={idx}
      session={session}
      duelActive={duelActive}
      lpValue={displayLp[idx]}
      isShortViewport={isShortViewport}
      contentRotation={playerRotations[idx]}
      activeVfx={vfx[idx]}
      spark={counterSpark[idx]}
      shaking={shaking[idx]}
      onOpenLp={() => openLpModal(idx)}
      onOpenProfile={(e) => openProfileModal(idx, e)}
      onOpenCounter={(e) => openCounterModal(idx, e)}
      onAdjustCounter={(delta, e) => handleAdjustCounter(idx, delta, e)}
    />
  );

  return (
    <div className="flex-1 relative flex flex-col min-h-0 cyber-arena-bg cyber-hex-mesh overflow-hidden safe-pt safe-pb safe-pl safe-pr">
      {/* Floating Offcanvas Menu Trigger */}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onOpenMenu();
        }}
        aria-label="Abrir menú"
        className="cyber-ring-btn absolute top-2.5 left-2.5 z-30"
      >
        <span className="w-9 h-9 text-slate-200">
          <MenuIcon className="w-5 h-5" />
        </span>
        {hasSettingsAlert && (
          <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-amber-400 border border-[#090b10]" />
        )}
      </button>

      {/* Main Split Arena */}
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
        />

        {renderPlayerStage(orderedPlayers[1])}
      </div>

      <DuelDock
        session={session}
        audio={audio}
        commitAudio={commitAudio}
        duelActive={duelActive}
        dockRotation={dockRotation}
        onStartOrFinishDuel={() => {
          if (duelActive) {
            setSummaryOpen(true);
          } else {
            openStartDuelFlow();
          }
        }}
        onCoin={() => {
          setCoinModalOpen(true);
          triggerStandaloneCoin();
        }}
        onDice={() => {
          setDiceModalOpen(true);
          triggerStandaloneDice();
        }}
        onUndo={() => setConfirmAction('undo')}
        onReset={() => setConfirmAction('reset')}
        onOpenTools={() => setToolsOpen(true)}
      />

      {/* Initial Draw Phase Modal (Stays open until 25s expires or user advances to T1 Main Phase 1) */}
      {initialDrawOpen && duelActive && session.turn.number === 1 && session.turn.phase === 'DP' && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="cyber-drawer border border-amber-400/60 rounded-2xl p-6 text-center shadow-[0_0_40px_rgba(245,158,11,0.35)] max-w-sm w-full flex flex-col items-center gap-4">
            <p className="text-[11px] font-black tracking-[0.25em] uppercase text-amber-300">
              Draw Phase Inicial
            </p>
            <p className="text-sm sm:text-base font-bold text-white">
              Inicia {session.turn.activePlayer === 0 ? session.players[0].name || 'J1' : session.players[1].name || 'J2'} · Ambos jugadores roban mano inicial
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
                setInitialDrawOpen(false);
                commitSession(setPhase(session, 'MP1'));
              }}
              className="w-full py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-black tracking-wide transition"
            >
              Pasar a Turno 1 · Main Phase 1
            </button>
          </div>
        </div>
      )}

      {modalPlayer !== null && (
        <DuelLpModal
          player={modalPlayer}
          onClose={() => setModalPlayer(null)}
          session={session}
          isBattlePhase={session.turn.phase === 'BP'}
          inputVal={inputVal}
          setInputVal={setInputVal}
          handleApplyLpAction={handleApplyLpAction}
          handleKeyPress={handleKeyPress}
        />
      )}

      {profilePlayer !== null && (
        <DuelProfileModal
          player={profilePlayer}
          onClose={() => setProfilePlayer(null)}
          session={session}
          commitSession={commitSession}
          nameDraft={nameDraft}
          setNameDraft={setNameDraft}
          recentNicknames={recentNicknames}
          savePlayerProfile={savePlayerProfile}
        />
      )}

      {counterPlayer !== null && (
        <DuelCounterModal
          player={counterPlayer}
          onClose={() => setCounterPlayer(null)}
          session={session}
          commitSession={commitSession}
          counterLabelDraft={counterLabelDraft}
          setCounterLabelDraft={setCounterLabelDraft}
          handleAdjustCounter={handleAdjustCounter}
          audio={audio}
          audioEngineRef={audioEngineRef}
        />
      )}

      {startFlow && (
        <DuelStartModal
          startFlow={startFlow}
          onChange={setStartFlow}
          onClose={() => setStartFlow(null)}
          session={session}
          runStartDuelToss={runStartDuelToss}
          finalizeStartDuel={finalizeStartDuel}
        />
      )}
      {coinModalOpen && (
        <CoinModal
          onClose={() => setCoinModalOpen(false)}
          coinSpinKey={coinSpinKey}
          coinFace={coinFace}
          coinFlipping={coinFlipping}
          onFlip={triggerStandaloneCoin}
        />
      )}
      {diceModalOpen && (
        <DiceModal
          onClose={() => setDiceModalOpen(false)}
          diceRollKey={diceRollKey}
          diceValue={diceValue}
          diceRolling={diceRolling}
          onRoll={triggerStandaloneDice}
        />
      )}
      {confirmAction && (
        <ConfirmModal
          confirmAction={confirmAction}
          onCancel={() => setConfirmAction(null)}
          onConfirm={confirmAction === 'undo' ? executeUndo : executeReset}
        />
      )}

      {summaryOpen && (
        <DuelSummaryModal
          summary={computeDuelSummary(session)}
          names={[session.players[0].name || 'J1', session.players[1].name || 'J2']}
          onClose={() => {
            setSummaryOpen(false);
            executeReset();
          }}
        />
      )}

      {toolsOpen && (
        <DuelToolsDrawer
          onClose={() => setToolsOpen(false)}
          session={session}
          commitSession={(next) => {
            commitSession(next);
            if (next.timer.durationSec !== session.timer.durationSec || (!next.timer.running && !next.timer.enabled)) {
              const base = resetTimer(next.timer, next.timer.durationSec);
              setPlayerTimers([base, base]);
            } else if (next.timer.running !== session.timer.running) {
              const act = next.turn.activePlayer;
              setPlayerTimers((prev) => [
                act === 0 && next.timer.running ? startTimer(prev[0]) : pauseTimer(prev[0]),
                act === 1 && next.timer.running ? startTimer(prev[1]) : pauseTimer(prev[1]),
              ]);
            }
          }}
          timerRemainingSec={timerRemainingSec}
          onResetTimers={() => {
            const base = resetTimer(session.timer, session.timer.durationSec);
            setPlayerTimers([base, base]);
            commitSession({ ...session, timer: base });
          }}
          playerRotations={playerRotations}
          onChangePlayerRotation={(idx, deg) => {
            setPlayerRotations((prev) => {
              const next: [0 | 90 | 180 | 270, 0 | 90 | 180 | 270] = [...prev];
              next[idx] = deg;
              persistLayout(next, dockRotation);
              return next;
            });
          }}
          dockRotation={dockRotation}
          onChangeDockRotation={(deg) => {
            setDockRotation(deg);
            persistLayout(playerRotations, deg);
          }}
          audio={audio}
          commitAudio={commitAudio}
          customAudioName={customAudioName}
          setCustomAudioName={setCustomAudioName}
          audioStatusMsg={audioStatusMsg}
          setAudioStatusMsg={setAudioStatusMsg}
          audioEngineRef={audioEngineRef}
          handleCustomAudioUpload={handleCustomAudioUpload}
        />
      )}
    </div>
  );
}
