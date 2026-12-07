import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DRAW_PHASE_SECONDS,
  DUEL_PHASES,
  adjustPlayerCounter,
  advancePhase,
  applyDamage,
  applyHalve,
  applyHeal,
  applyReset,
  computeRemainingSec,
  endTurn,
  loadDuelAudioFastSync,
  loadDuelSessionFastSync,
  pauseTimer,
  persistDuelAudioFaultTolerant,
  persistDuelSessionFaultTolerant,
  sanitizeAmountInput,
  setPhase,
  setPlayerName,
  startNewDuel,
  undoLastAction,
} from './engine';
import { DuelAudioEngine } from './audio';
import { MAX_LP_INPUT, type DuelAudioSettings, type DuelPhase, type DuelSessionState } from '../core/types';
import {
  ChevronRightIcon,
  CoinIcon,
  CounterCrystalIcon,
  DiceIcon,
  EditPencilIcon,
  FlipOrientationIcon,
  MenuIcon,
  MinusIcon,
  PlusIcon,
  ResetIcon,
  SoundOffIcon,
  SoundOnIcon,
  SwordsIcon,
  ToolsSlidersIcon,
  UndoIcon,
} from '../shell/Icons';
import {
  CROSS_LAYOUTS,
  SHARD_LAYOUTS,
  formatTimerClock,
  loadRecentNicknames,
  saveRecentNickname,
  type CombatVfxState,
  type CounterSparkState,
  type StartFlowState,
} from './duelUi';
import { CoinModal, ConfirmModal, DiceModal } from './DuelSimpleModals';
import { DuelToolsDrawer } from './DuelToolsDrawer';
import { DuelCounterModal, DuelLpModal, DuelProfileModal } from './DuelPlayerModals';
import { DuelStartModal } from './DuelStartModal';

export interface DuelPanelProps {
  onOpenMenu: () => void;
  hasSettingsAlert?: boolean;
}
export function DuelPanel({ onOpenMenu, hasSettingsAlert = false }: DuelPanelProps) {
  const [session, setSession] = useState<DuelSessionState>(() => loadDuelSessionFastSync());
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
  const [flipTopPlayer, setFlipTopPlayer] = useState(false);

  // VFX states
  const [vfx, setVfx] = useState<[CombatVfxState | null, CombatVfxState | null]>([null, null]);
  const [shaking, setShaking] = useState<[boolean, boolean]>([false, false]);
  const [counterSpark, setCounterSpark] = useState<[CounterSparkState | null, CounterSparkState | null]>([
    null,
    null,
  ]);
  const [duelStartBannerKey, setDuelStartBannerKey] = useState(0);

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

  // Round timer & Draw Phase 25s timer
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

  // Round timer loop
  useEffect(() => {
    if (!session.timer.enabled) {
      setTimerRemainingSec(session.timer.durationSec);
      timerEndedBeepRef.current = false;
      return;
    }
    const syncClock = () => {
      const rem = computeRemainingSec(session.timer);
      setTimerRemainingSec(rem);
      if (rem === 0 && session.timer.running && !timerEndedBeepRef.current) {
        timerEndedBeepRef.current = true;
        audioEngineRef.current?.playTimerEnd(audioRef.current.muted);
        commitSession({ ...session, timer: pauseTimer(session.timer) });
      }
      if (rem > 0) {
        timerEndedBeepRef.current = false;
      }
    };
    syncClock();
    if (!session.timer.running) return;
    const id = window.setInterval(syncClock, 250);
    return () => window.clearInterval(id);
  }, [session, commitSession]);

  // Draw Phase 25s reminder -> auto SP
  const restartDrawPhaseClock = useCallback(() => {
    dpDeadlineRef.current = Date.now() + DRAW_PHASE_SECONDS * 1000;
    dpAutoFiredRef.current = false;
    setDpRemainingSec(DRAW_PHASE_SECONDS);
  }, []);

  useEffect(() => {
    if (session.turn.phase !== 'DP') {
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
        audioEngineRef.current?.playDrawReminderDone(audioRef.current.muted);
        setSession((curr) => {
          if (curr.turn.phase !== 'DP') return curr;
          const next = setPhase(curr, 'SP');
          persistDuelSessionFaultTolerant(next);
          return next;
        });
      }
    };

    tickDp();
    const id = window.setInterval(tickDp, 250);
    return () => window.clearInterval(id);
  }, [session.turn.number, session.turn.activePlayer, session.turn.phase]);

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

  const handleApplyLpAction = (kind: 'damage' | 'heal' | 'halve') => {
    if (modalPlayer === null) return;
    const idx = modalPlayer;
    const amount = sanitizeAmountInput(inputVal);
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

  // Turn & Phase Handlers
  const handleSelectPhase = (p: DuelPhase) => {
    void audioEngineRef.current?.ensureResumed();
    audioEngineRef.current?.playPhaseTick(audio.muted);
    if (p === 'DP') {
      restartDrawPhaseClock();
    }
    commitSession(setPhase(session, p));
  };

  const handleAdvancePhase = () => {
    void audioEngineRef.current?.ensureResumed();
    audioEngineRef.current?.playPhaseTick(audio.muted);
    const next = advancePhase(session);
    if (next.turn.phase === 'DP') {
      restartDrawPhaseClock();
    }
    commitSession(next);
  };

  const handleEndTurn = () => {
    void audioEngineRef.current?.ensureResumed();
    audioEngineRef.current?.playPhaseTick(audio.muted);
    restartDrawPhaseClock();
    commitSession(endTurn(session));
  };

  // Undo & Reset with Confirmation
  const isDuelDirty = useMemo(() => {
    return (
      session.players[0].lp !== 8000 ||
      session.players[1].lp !== 8000 ||
      (session.players[0].counter ?? 0) !== 0 ||
      (session.players[1].counter ?? 0) !== 0 ||
      session.turn.number > 1 ||
      session.turn.phase !== 'DP' ||
      session.history.length > 0
    );
  }, [session]);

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
    restartDrawPhaseClock();
    commitSession(next);
    animateLp(0, 8000, 360);
    animateLp(1, 8000, 360);
    setConfirmAction(null);
  };

  // Start Duel Flow
  const openStartDuelFlow = () => {
    void audioEngineRef.current?.ensureResumed();
    setStartFlow({
      step: isDuelDirty ? 'confirm' : 'call',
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
    const next = startNewDuel(session, starter);
    restartDrawPhaseClock();
    commitSession(next);
    animateLp(0, 8000, 320);
    animateLp(1, 8000, 320);
    setStartFlow(null);
    audioEngineRef.current?.playDuelStartSound(audio.muted);
    setDuelStartBannerKey(Date.now());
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
    window.setTimeout(() => setDiceRolling(false), 850);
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

  const renderPlayerStage = (idx: 0 | 1) => {
    const player = session.players[idx];
    const lpValue = displayLp[idx];
    const isActive = session.turn.activePlayer === idx;
    const isCritical = lpValue <= 2000;
    const lpPercent = Math.max(0, Math.min(100, (lpValue / 8000) * 100));
    const rotated = !isLandscapeLayout && idx === 1 && flipTopPlayer;
    const activeVfx = vfx[idx];
    const spark = counterSpark[idx];
    const countVal = player.counter ?? 0;
    const countLabel = player.counterLabel || 'Cont.';
    const defaultName = idx === 0 ? 'Jugador 1' : 'Jugador 2';
    const playerLabel = idx === 0 ? 'J1' : 'J2';
    const damageSeverity = player.lp <= 2000 ? 3 : player.lp < 5000 ? 2 : player.lp < 8000 ? 1 : 0;

    return (
      <section
        key={idx}
        onClick={() => openLpModal(idx)}
        style={{ '--p-color': player.barColor } as React.CSSProperties}
        className={`relative flex-1 min-h-0 min-w-0 cyber-panel flex flex-col justify-between p-3 sm:p-4 overflow-hidden cursor-pointer select-none transition-shadow duration-300 ${
          isActive ? 'player-active-highlight' : 'opacity-90'
        } ${shaking[idx] ? 'animate-arena-shake' : ''} ${rotated ? 'rotate-180' : ''}`}
      >
        {/* Active Turn Animated Player-Color Accent Rail + Corner Brackets */}
        {isActive && (
          <>
            <div
              className="pointer-events-none absolute inset-x-0 top-0 h-[3px] animate-edge-shimmer"
              style={{
                backgroundImage: `linear-gradient(90deg, transparent, ${player.barColor}, #fef08a, ${player.barColor}, transparent)`,
              }}
            />
            <div
              className="pointer-events-none absolute top-2 left-2 w-3.5 h-3.5 border-t-2 border-l-2 rounded-tl animate-bracket-breath"
              style={{ borderColor: player.barColor }}
            />
            <div
              className="pointer-events-none absolute top-2 right-2 w-3.5 h-3.5 border-t-2 border-r-2 rounded-tr animate-bracket-breath"
              style={{ borderColor: player.barColor }}
            />
            <div
              className="pointer-events-none absolute bottom-2 left-2 w-3.5 h-3.5 border-b-2 border-l-2 rounded-bl animate-bracket-breath"
              style={{ borderColor: player.barColor }}
            />
            <div
              className="pointer-events-none absolute bottom-2 right-2 w-3.5 h-3.5 border-b-2 border-r-2 rounded-br animate-bracket-breath"
              style={{ borderColor: player.barColor }}
            />
          </>
        )}

        {/* Persistent Progressive Wall Cracks based on LP Loss */}
        {damageSeverity > 0 && (
          <svg
            viewBox="0 0 200 120"
            preserveAspectRatio="none"
            className={`pointer-events-none absolute inset-0 w-full h-full ${
              damageSeverity === 3 ? 'animate-fissure-critical' : ''
            }`}
            style={{
              opacity: damageSeverity === 1 ? 0.25 : damageSeverity === 2 ? 0.5 : 0.72,
            }}
            aria-hidden="true"
          >
            <path
              d="M12 18 L34 32 L26 48 L52 60"
              fill="none"
              stroke={damageSeverity === 3 ? '#fb7185' : '#94a3b8'}
              strokeWidth="1.2"
              strokeLinecap="round"
            />
            {damageSeverity >= 2 && (
              <path
                d="M178 14 L152 34 L164 49 L136 68 M34 32 L54 24"
                fill="none"
                stroke={damageSeverity === 3 ? '#f43f5e' : '#cbd5e1'}
                strokeWidth="1.35"
                strokeLinecap="round"
              />
            )}
            {damageSeverity >= 3 && (
              <path
                d="M92 8 L104 34 L88 58 L112 82 L98 108 M152 34 L126 30"
                fill="none"
                stroke="#f43f5e"
                strokeWidth="1.6"
                strokeLinecap="round"
              />
            )}
          </svg>
        )}

        {/* Transient Damage VFX: Crack Spread + Falling Wall Shards (NO rings) */}
        {activeVfx?.type === 'damage' && (
          <div key={activeVfx.key} className="pointer-events-none absolute inset-0 z-20 overflow-hidden">
            <div className="absolute inset-0 bg-gradient-to-b from-rose-600/35 via-rose-500/20 to-transparent animate-damage-flash" />
            <svg viewBox="0 0 200 120" preserveAspectRatio="none" className="absolute inset-0 w-full h-full">
              <path
                d="M100 14 L86 38 L108 54 L90 78 L106 104"
                fill="none"
                stroke="#fda4af"
                strokeWidth="2.1"
                strokeLinecap="round"
                className="animate-crack-spread"
              />
              <path
                d="M86 38 L58 50 L44 68 M108 54 L142 62 L158 84"
                fill="none"
                stroke="#fb7185"
                strokeWidth="1.6"
                strokeLinecap="round"
                className="animate-crack-spread"
              />
            </svg>
            {SHARD_LAYOUTS.map((shard, sIdx) => (
              <svg
                key={sIdx}
                viewBox="0 0 16 16"
                style={
                  {
                    top: shard.top,
                    left: shard.left,
                    width: shard.size,
                    height: shard.size,
                    animationDelay: shard.delay,
                    '--shard-x': shard.x,
                    '--shard-rot': shard.rot,
                  } as React.CSSProperties
                }
                className="absolute opacity-0 animate-shard-fall drop-shadow-[0_2px_4px_rgba(0,0,0,0.85)]"
                aria-hidden="true"
              >
                <polygon points="2,1 14,4 11,14 3,11" fill="#e2e8f0" stroke="#475569" strokeWidth="1" />
              </svg>
            ))}
            <div className="absolute left-1/2 top-1/2 font-black text-2xl sm:text-3xl text-rose-300 drop-shadow-[0_2px_10px_rgba(244,63,94,0.9)] animate-float-damage tabular-nums">
              -{activeVfx.amount}
            </div>
          </div>
        )}

        {/* Transient Heal VFX: Smooth Fade-in Rising Green Crosses (NO rings) */}
        {activeVfx?.type === 'heal' && (
          <div key={activeVfx.key} className="pointer-events-none absolute inset-0 z-20 overflow-hidden">
            <div className="absolute inset-0 bg-gradient-to-t from-emerald-500/30 via-emerald-400/12 to-transparent animate-heal-shimmer" />
            {CROSS_LAYOUTS.map((cross, cIdx) => (
              <svg
                key={cIdx}
                viewBox="0 0 24 24"
                style={{ left: cross.left, bottom: cross.bottom, animationDelay: cross.delay }}
                className={`absolute ${cross.size} text-emerald-300 opacity-0 animate-cross-float-up drop-shadow-[0_0_8px_rgba(52,211,153,0.8)]`}
                aria-hidden="true"
              >
                <path fill="currentColor" d="M9.5 3h5v6.5H21v5h-6.5V21h-5v-6.5H3v-5h6.5z" />
              </svg>
            ))}
            <div className="absolute left-1/2 top-1/2 font-black text-2xl sm:text-3xl text-emerald-300 drop-shadow-[0_2px_10px_rgba(16,185,129,0.9)] animate-float-heal tabular-nums">
              +{activeVfx.amount}
            </div>
          </div>
        )}

        {/* Top Row: Identity Badge + Generic Player Counter (offset left in portrait top or when menu icon sits top-left) */}
        <div
          className={`relative z-10 flex items-center justify-between gap-2 ${
            !isLandscapeLayout && idx === 1 && !flipTopPlayer
              ? 'pl-11'
              : isLandscapeLayout && idx === 0
                ? 'pl-11'
                : ''
          }`}
        >
          <button
            type="button"
            onClick={(e) => openProfileModal(idx, e)}
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-950/70 border border-cyan-400/25 hover:border-cyan-300/60 transition-colors max-w-[58%]"
          >
            <span
              className="w-2.5 h-2.5 rounded-full shrink-0"
              style={{
                backgroundColor: player.barColor,
                boxShadow: `0 0 8px ${player.barColor}`,
              }}
            />
            <span className="text-[11px] font-black tracking-wider text-cyan-200 shrink-0">
              {playerLabel}
            </span>
            <span className="text-xs font-semibold text-slate-200 truncate">
              {player.name || defaultName}
            </span>
            <EditPencilIcon className="w-3 h-3 text-slate-400 shrink-0" />
          </button>

          {/* Generic 1-Tap Counter Widget (Independent of Active Turn) */}
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative flex items-center rounded-full bg-slate-950/80 border border-cyan-400/30 p-0.5 shadow-sm shrink-0"
          >
            {spark && (
              <span
                key={spark.key}
                className={`pointer-events-none absolute -top-4 right-2 text-xs font-black tabular-nums ${
                  spark.delta >= 0 ? 'text-cyan-300 animate-spark-up' : 'text-amber-300 animate-spark-down'
                }`}
              >
                {spark.delta >= 0 ? `+${spark.delta}` : spark.delta}
              </span>
            )}
            <button
              type="button"
              onClick={(e) => handleAdjustCounter(idx, -1, e)}
              disabled={countVal <= 0}
              aria-label={`Restar contador ${playerLabel}`}
              className="w-7 h-7 rounded-full flex items-center justify-center text-slate-300 hover:bg-slate-800 active:scale-90 disabled:opacity-35 transition"
            >
              <MinusIcon className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={(e) => openCounterModal(idx, e)}
              className="px-2 h-7 flex items-center gap-1 text-cyan-100 hover:text-amber-200 transition-colors"
              title="Configurar contador"
            >
              <CounterCrystalIcon className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
              <span className="text-[10px] font-bold text-slate-300 hidden sm:inline max-w-[60px] truncate">
                {countLabel}
              </span>
              <span
                key={`${idx}-${countVal}`}
                className="text-xs font-black tabular-nums text-white animate-counter-pop"
              >
                {countVal}
              </span>
            </button>

            <button
              type="button"
              onClick={(e) => handleAdjustCounter(idx, 1, e)}
              aria-label={`Sumar contador ${playerLabel}`}
              className="w-7 h-7 rounded-full flex items-center justify-center text-cyan-200 hover:bg-cyan-500/20 active:scale-90 transition"
            >
              <PlusIcon className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Center LP Readout */}
        <div className="relative z-10 flex flex-col items-center justify-center my-auto py-1">
          <span
            className={`font-black tabular-nums tracking-tight leading-none ${
              isShortViewport ? 'text-5xl sm:text-6xl' : 'text-6xl sm:text-7xl md:text-8xl'
            } ${isCritical ? 'critical-lp' : 'text-white drop-shadow-[0_4px_16px_rgba(0,0,0,0.65)]'}`}
          >
            {lpValue}
          </span>
        </div>

        {/* Bottom Player Health Bar */}
        <div className="relative z-10 w-full max-w-md mx-auto">
          <div className="h-2 w-full rounded-full bg-slate-950/90 border border-slate-800/80 overflow-hidden">
            <div
              className="h-full rounded-full transition-all duration-300"
              style={{
                width: `${lpPercent}%`,
                backgroundColor: isCritical ? '#f43f5e' : player.barColor,
                boxShadow: `0 0 12px ${isCritical ? '#f43f5e' : player.barColor}`,
              }}
            />
          </div>
        </div>
      </section>
    );
  };

  const isDp = session.turn.phase === 'DP';
  const activeColor = session.players[session.turn.activePlayer].barColor;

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
        <span className="w-9 h-9 text-cyan-200">
          <MenuIcon className="w-5 h-5" />
        </span>
        {hasSettingsAlert && (
          <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-amber-400 border border-[#060e24]" />
        )}
      </button>

      {/* Main Split Arena */}
      <div
        className={`flex-1 min-h-0 flex ${
          isLandscapeLayout ? 'flex-row' : 'flex-col'
        } relative overflow-hidden`}
      >
        {renderPlayerStage(orderedPlayers[0])}

        {/* Center Beam + Informational Gold Turn Medallion + Phase Controls */}
        <div
          className={`relative z-20 shrink-0 flex items-center justify-center ${
            isLandscapeLayout
              ? 'w-20 md:w-24 flex-col py-2 px-1 bg-slate-950/85 border-x border-cyan-400/20'
              : 'h-12 w-full flex-row px-2 bg-slate-950/85 border-y border-cyan-400/20'
          }`}
        >
          {/* Decorative beam */}
          <div
            className={`pointer-events-none absolute ${
              isLandscapeLayout ? 'inset-y-0 left-1/2 -translate-x-1/2 cyber-beam-v' : 'inset-x-0 top-1/2 -translate-y-1/2 cyber-beam-h'
            }`}
          />

          <div
            className={`relative z-10 flex items-center gap-1.5 ${
              isLandscapeLayout ? 'flex-col' : 'flex-row w-full justify-between'
            }`}
          >
            {/* Informational Gold Turn Medallion */}
            <div
              className="cyber-medallion rounded-full px-2.5 py-1 flex items-center gap-1.5 text-slate-950 font-black text-[11px] tracking-tight shrink-0"
              title="Turno y jugador activo"
            >
              <span
                className="w-2.5 h-2.5 rounded-full border border-slate-950/50 shrink-0"
                style={{ backgroundColor: activeColor }}
              />
              <span>T{session.turn.number}</span>
              <span className="opacity-80">{session.turn.activePlayer === 0 ? 'J1' : 'J2'}</span>
              {isDp && (
                <span className="ml-0.5 px-1.5 py-0.2 rounded-full bg-slate-950/85 text-amber-300 text-[10px] tabular-nums">
                  {dpRemainingSec}s
                </span>
              )}
            </div>

            {/* Phase Selector Strip */}
            <div
              className={`flex items-center gap-1 overflow-x-auto no-scrollbar ${
                isLandscapeLayout ? 'flex-col' : 'flex-row'
              }`}
            >
              {DUEL_PHASES.map((phase) => {
                const current = session.turn.phase === phase;
                return (
                  <button
                    key={phase}
                    type="button"
                    onClick={() => handleSelectPhase(phase)}
                    className={`px-2 py-1 rounded-lg text-[10px] sm:text-[11px] font-black tracking-wide transition-all shrink-0 ${
                      current
                        ? 'bg-cyan-400 text-slate-950 shadow-[0_0_12px_rgba(34,211,238,0.65)]'
                        : 'bg-slate-900/90 text-slate-400 border border-slate-800 hover:text-cyan-200'
                    }`}
                  >
                    {phase}
                  </button>
                );
              })}
            </div>

            {/* Next Phase / End Turn Actions */}
            <div className={`flex items-center gap-1 shrink-0 ${isLandscapeLayout ? 'flex-col' : 'flex-row'}`}>
              <button
                type="button"
                onClick={handleAdvancePhase}
                aria-label="Siguiente fase"
                title="Siguiente fase"
                className="px-2 py-1 rounded-lg bg-slate-900 border border-cyan-400/35 text-cyan-200 hover:bg-cyan-500/20 text-[10px] font-bold flex items-center gap-0.5"
              >
                <span className="hidden sm:inline">Fase</span>
                <ChevronRightIcon className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={handleEndTurn}
                className="px-2 py-1 rounded-lg bg-amber-500/20 border border-amber-400/45 text-amber-200 hover:bg-amber-500/30 text-[10px] font-black tracking-wide"
              >
                Fin
              </button>
            </div>
          </div>
        </div>

        {renderPlayerStage(orderedPlayers[1])}
      </div>

      {/* Bottom Cyber-Arena Action Dock */}
      <footer className="shrink-0 z-20 px-2 py-1.5">
        <div className="cyber-dock max-w-3xl mx-auto rounded-2xl px-2 py-1.5 flex items-center justify-between gap-1 overflow-x-auto no-scrollbar">
          {/* Iniciar Duelo */}
          <button
            type="button"
            onClick={openStartDuelFlow}
            className="px-2.5 py-1.5 rounded-xl bg-gradient-to-r from-cyan-500/25 to-amber-500/25 border border-cyan-400/45 hover:border-amber-300/70 text-cyan-100 text-xs font-black flex items-center gap-1.5 shrink-0 transition"
          >
            <SwordsIcon className="w-4 h-4 text-amber-300" />
            <span>Iniciar</span>
          </button>

          {/* Moneda 3D & Dado 3D */}
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                setCoinModalOpen(true);
                triggerStandaloneCoin();
              }}
              aria-label="Lanzar moneda"
              title="Moneda"
              className="cyber-ring-btn-sm"
            >
              <span className="w-9 h-9 rounded-full bg-slate-950/90 flex items-center justify-center text-amber-300">
                <CoinIcon className="w-4 h-4" />
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                setDiceModalOpen(true);
                triggerStandaloneDice();
              }}
              aria-label="Lanzar dado"
              title="Dado"
              className="cyber-ring-btn-sm"
            >
              <span className="w-9 h-9 rounded-full bg-slate-950/90 flex items-center justify-center text-cyan-300">
                <DiceIcon className="w-4 h-4" />
              </span>
            </button>
          </div>

          {/* Undo & Reset (Confirmations) */}
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={session.history.length === 0}
              onClick={() => setConfirmAction('undo')}
              aria-label="Deshacer"
              title="Deshacer"
              className="cyber-ring-btn-sm disabled:opacity-35"
            >
              <span className="w-9 h-9 rounded-full bg-slate-950/90 flex items-center justify-center text-slate-200">
                <UndoIcon className="w-4 h-4" />
              </span>
            </button>

            <button
              type="button"
              onClick={() => setConfirmAction('reset')}
              aria-label="Reiniciar LP"
              title="Reiniciar"
              className="cyber-ring-btn-sm"
            >
              <span className="w-9 h-9 rounded-full bg-slate-950/90 flex items-center justify-center text-rose-300">
                <ResetIcon className="w-4 h-4" />
              </span>
            </button>
          </div>

          {/* Mute + Portrait Flip + Optional Round Timer Badge / Tools */}
          <div className="flex items-center gap-1.5 shrink-0">
            {!isLandscapeLayout && (
              <button
                type="button"
                onClick={() => setFlipTopPlayer((f) => !f)}
                aria-label="Voltear panel superior"
                title="Voltear J2"
                className={`cyber-ring-btn-sm ${flipTopPlayer ? 'cyber-ring-active' : ''}`}
              >
                <span className="w-9 h-9 rounded-full bg-slate-950/90 flex items-center justify-center text-cyan-200">
                  <FlipOrientationIcon className="w-4 h-4" />
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={() => commitAudio({ ...audio, muted: !audio.muted })}
              aria-label={audio.muted ? 'Activar sonido' : 'Silenciar'}
              title={audio.muted ? 'Silenciado' : 'Sonido activo'}
              className="cyber-ring-btn-sm"
            >
              <span
                className={`w-9 h-9 rounded-full bg-slate-950/90 flex items-center justify-center ${
                  audio.muted ? 'text-rose-400' : 'text-emerald-300'
                }`}
              >
                {audio.muted ? <SoundOffIcon className="w-4 h-4" /> : <SoundOnIcon className="w-4 h-4" />}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setToolsOpen(true)}
              aria-label="Herramientas de duelo"
              title="Herramientas y temporizador"
              className={`px-2.5 h-9 rounded-full border flex items-center gap-1.5 text-xs font-bold transition ${
                session.timer.enabled
                  ? 'bg-amber-500/15 border-amber-400/50 text-amber-200'
                  : 'bg-slate-950/90 border-cyan-400/30 text-cyan-200 hover:border-cyan-300/60'
              }`}
            >
              <ToolsSlidersIcon className="w-4 h-4 shrink-0" />
              {session.timer.enabled && (
                <span className="tabular-nums text-[11px] font-black">
                  {formatTimerClock(timerRemainingSec)}
                </span>
              )}
            </button>
          </div>
        </div>
      </footer>

      {/* Animated Non-Blocking Duel Start Banner Sweep */}
      {duelStartBannerKey > 0 && (
        <div
          key={duelStartBannerKey}
          onAnimationEnd={() => setDuelStartBannerKey(0)}
          className="pointer-events-none fixed inset-x-4 top-1/2 -translate-y-1/2 z-50 flex justify-center"
        >
          <div className="cyber-drawer border border-amber-400/70 rounded-2xl px-6 py-4 text-center shadow-[0_0_40px_rgba(245,158,11,0.45)] animate-duel-start-sweep max-w-md w-full">
            <p className="text-[11px] font-black tracking-[0.25em] uppercase text-amber-300">
              INICIO DE DUELO
            </p>
            <p className="text-sm sm:text-base font-bold text-white mt-1">
              Inicia {session.turn.activePlayer === 0 ? session.players[0].name || 'J1' : session.players[1].name || 'J2'} · Roben mano inicial
            </p>
          </div>
        </div>
      )}

      {modalPlayer !== null && (
        <DuelLpModal
          player={modalPlayer}
          onClose={() => setModalPlayer(null)}
          session={session}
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

      {toolsOpen && (
        <DuelToolsDrawer
          onClose={() => setToolsOpen(false)}
          session={session}
          commitSession={commitSession}
          timerRemainingSec={timerRemainingSec}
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
