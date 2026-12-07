import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DRAW_PHASE_SECONDS,
  DUEL_PHASES,
  BAR_PALETTE,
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
  resetPlayerCounter,
  resetTimer,
  sanitizeAmountInput,
  setActivePlayer,
  setPhase,
  setPlayerBarColor,
  setPlayerCounterLabel,
  setPlayerName,
  startNewDuel,
  startTimer,
  undoLastAction,
} from './engine';
import { DAMAGE_PRESETS, DuelAudioEngine, HEAL_PRESETS } from './audio';
import { MAX_LP_INPUT, type DuelAudioSettings, type DuelPhase, type DuelSessionState } from '../core/types';
import {
  CheckIcon,
  ChevronRightIcon,
  CloseIcon,
  CoinIcon,
  CounterCrystalIcon,
  DiceIcon,
  EditPencilIcon,
  FlipOrientationIcon,
  MenuIcon,
  MinusIcon,
  PlusIcon,
  ResetIcon,
  ShuffleIcon,
  SoundOffIcon,
  SoundOnIcon,
  SwordsIcon,
  TimerIcon,
  ToolsSlidersIcon,
  UndoIcon,
} from '../shell/Icons';

export interface DuelPanelProps {
  onOpenMenu: () => void;
  hasSettingsAlert?: boolean;
}

interface CombatVfxState {
  key: number;
  type: 'damage' | 'heal';
  amount: number;
}

interface CounterSparkState {
  key: number;
  delta: number;
}

const RECENT_NICKNAMES_KEY = 'duel-vault-recent-nicknames-v1';
const RANDOM_CALLSIGNS = ['Kaelen', 'Lyra', 'Orion', 'Vex', 'Nyx', 'Solaris', 'Draco', 'Astra'];
const COUNTER_PRESETS = ['Contador', 'Hechizo', 'Carga', 'Energía'];

const SHARD_LAYOUTS = [
  { top: '26%', left: '28%', x: '-14px', rot: '-68deg', delay: '0ms', size: 10 },
  { top: '34%', left: '48%', x: '10px', rot: '75deg', delay: '45ms', size: 12 },
  { top: '42%', left: '66%', x: '18px', rot: '54deg', delay: '25ms', size: 9 },
  { top: '48%', left: '36%', x: '-8px', rot: '-92deg', delay: '70ms', size: 11 },
  { top: '52%', left: '56%', x: '14px', rot: '88deg', delay: '95ms', size: 8 },
  { top: '38%', left: '22%', x: '-18px', rot: '-52deg', delay: '110ms', size: 10 },
];

const CROSS_LAYOUTS = [
  { left: '20%', bottom: '20%', delay: '0ms', size: 'w-5 h-5' },
  { left: '34%', bottom: '12%', delay: '120ms', size: 'w-6 h-6' },
  { left: '50%', bottom: '24%', delay: '60ms', size: 'w-4 h-4' },
  { left: '66%', bottom: '14%', delay: '180ms', size: 'w-6 h-6' },
  { left: '78%', bottom: '22%', delay: '90ms', size: 'w-5 h-5' },
  { left: '42%', bottom: '32%', delay: '220ms', size: 'w-4 h-4' },
];

function formatTimerClock(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function loadRecentNicknames(): string[] {
  if (typeof globalThis.localStorage === 'undefined') return [];
  try {
    const raw = globalThis.localStorage.getItem(RECENT_NICKNAMES_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr)
      ? arr.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).slice(0, 6)
      : [];
  } catch {
    return [];
  }
}

function saveRecentNickname(name: string): string[] {
  const clean = name.trim().slice(0, 20);
  const prev = loadRecentNicknames().filter((item) => item.toLowerCase() !== clean.toLowerCase());
  const next = clean ? [clean, ...prev].slice(0, 6) : prev;
  try {
    globalThis.localStorage?.setItem(RECENT_NICKNAMES_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
  return next;
}

const DieFaceSvg: React.FC<{ value: number }> = ({ value }) => {
  const pips: Record<number, Array<[number, number]>> = {
    1: [[12, 12]],
    2: [
      [7, 7],
      [17, 17],
    ],
    3: [
      [7, 7],
      [12, 12],
      [17, 17],
    ],
    4: [
      [7, 7],
      [17, 7],
      [7, 17],
      [17, 17],
    ],
    5: [
      [7, 7],
      [17, 7],
      [12, 12],
      [7, 17],
      [17, 17],
    ],
    6: [
      [7, 6.5],
      [17, 6.5],
      [7, 12],
      [17, 12],
      [7, 17.5],
      [17, 17.5],
    ],
  };
  const coords = pips[value] ?? pips[1]!;
  return (
    <svg viewBox="0 0 24 24" className="w-16 h-16" aria-hidden="true">
      <rect
        x="2"
        y="2"
        width="20"
        height="20"
        rx="4"
        fill="#0f1f48"
        stroke="#38bdf8"
        strokeWidth="1.5"
      />
      {coords.map(([cx, cy], idx) => (
        <circle key={idx} cx={cx} cy={cy} r="2" fill="#f8fafc" />
      ))}
    </svg>
  );
};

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

  const [startFlow, setStartFlow] = useState<null | {
    step: 'confirm' | 'call' | 'result';
    caller: 0 | 1;
    calledSide: 'Cara' | 'Cruz';
    outcome: 'Cara' | 'Cruz';
    winner: 0 | 1;
    flipKey: number;
    flipping: boolean;
  }>(null);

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

      {/* PLAYER-COLORED LP CALCULATOR MODAL (Compact 2-Column Landscape Support) */}
      {modalPlayer !== null && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setModalPlayer(null);
          }}
        >
          <div
            style={{ '--p-color': session.players[modalPlayer].barColor } as React.CSSProperties}
            className="cyber-drawer w-full max-w-md sm:landscape:max-w-2xl md:max-w-lg max-h-[92dvh] overflow-y-auto border-t sm:border rounded-t-2xl sm:rounded-2xl p-4 safe-pb"
          >
            <div className="flex items-center justify-between border-b border-cyan-400/15 pb-2.5 mb-3">
              <div className="flex items-center gap-2">
                <span
                  className="w-3 h-3 rounded-full"
                  style={{
                    backgroundColor: session.players[modalPlayer].barColor,
                    boxShadow: `0 0 10px ${session.players[modalPlayer].barColor}`,
                  }}
                />
                <h2 className="font-black text-sm tracking-wide text-slate-100">
                  {modalPlayer === 0 ? 'J1' : 'J2'} ·{' '}
                  {session.players[modalPlayer].name ||
                    (modalPlayer === 0 ? 'Jugador 1' : 'Jugador 2')}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setModalPlayer(null)}
                aria-label="Cerrar calculadora"
                className="cyber-ring-btn-sm"
              >
                <span className="w-8 h-8 rounded-full bg-slate-900 flex items-center justify-center text-slate-300">
                  <CloseIcon className="w-4 h-4" />
                </span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:landscape:grid-cols-2 md:grid-cols-2 gap-3 items-stretch">
              {/* Left Column: Readout + Actions */}
              <div className="flex flex-col justify-between gap-2.5">
                <div
                  className="cyber-card rounded-xl p-3 text-right border"
                  style={{ borderColor: `${session.players[modalPlayer].barColor}66` }}
                >
                  <div className="text-[11px] text-slate-400 font-semibold">
                    Actual: <span className="tabular-nums text-slate-200">{session.players[modalPlayer].lp} LP</span>
                  </div>
                  <div className="text-3xl sm:text-4xl font-black tabular-nums text-white mt-0.5">
                    {inputVal}
                  </div>
                </div>

                {/* Quick Amount Chips */}
                <div className="grid grid-cols-4 gap-1.5">
                  {['500', '1000', '2000', '4000'].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setInputVal(preset)}
                      className="py-1.5 rounded-lg bg-slate-900/90 border border-cyan-400/25 hover:border-cyan-300/60 text-xs font-bold tabular-nums text-cyan-200"
                    >
                      {preset}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={sanitizeAmountInput(inputVal) <= 0}
                    onClick={() => handleApplyLpAction('damage')}
                    className="py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-40 text-white font-black text-sm flex items-center justify-center gap-1.5 shadow-lg shadow-rose-950/50"
                  >
                    <MinusIcon className="w-4 h-4" />
                    <span>Daño</span>
                  </button>
                  <button
                    type="button"
                    disabled={sanitizeAmountInput(inputVal) <= 0}
                    onClick={() => handleApplyLpAction('heal')}
                    className="py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white font-black text-sm flex items-center justify-center gap-1.5 shadow-lg shadow-emerald-950/50"
                  >
                    <PlusIcon className="w-4 h-4" />
                    <span>Salud</span>
                  </button>
                </div>

                <button
                  type="button"
                  disabled={session.players[modalPlayer].lp === 0}
                  onClick={() => handleApplyLpAction('halve')}
                  className="py-2 rounded-xl bg-amber-500/20 border border-amber-400/45 hover:bg-amber-500/30 disabled:opacity-35 text-amber-200 font-bold text-xs tabular-nums"
                >
                  Mitad (→ {Math.ceil(session.players[modalPlayer].lp / 2)})
                </button>
              </div>

              {/* Right Column: Compact 4x4 Numeric Pad */}
              <div className="grid grid-cols-3 gap-1.5">
                {['7', '8', '9', '4', '5', '6', '1', '2', '3', '0', '00', '000'].map((key) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => handleKeyPress(key)}
                    className="h-11 rounded-xl bg-slate-900/90 border border-slate-700/80 hover:border-cyan-400/50 active:scale-95 text-base font-black tabular-nums text-slate-100 transition"
                  >
                    {key}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => handleKeyPress('C')}
                  className="h-10 rounded-xl bg-slate-800/90 border border-slate-700 text-xs font-black text-rose-300 active:scale-95"
                >
                  Limpiar
                </button>
                <button
                  type="button"
                  onClick={() => handleKeyPress('BACK')}
                  className="col-span-2 h-10 rounded-xl bg-slate-800/90 border border-slate-700 text-xs font-black text-slate-200 active:scale-95"
                >
                  Borrar dígito
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* PLAYER PROFILE MODAL (NICKNAME + COLOR) */}
      {profilePlayer !== null && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setProfilePlayer(null);
          }}
        >
          <div className="cyber-drawer w-full max-w-md border-t sm:border border-cyan-400/30 rounded-t-2xl sm:rounded-2xl p-5 flex flex-col gap-4 safe-pb">
            <div className="flex items-center justify-between border-b border-cyan-400/15 pb-3">
              <h2 className="font-black text-base text-slate-100">
                Perfil {profilePlayer === 0 ? 'Jugador 1 (J1)' : 'Jugador 2 (J2)'}
              </h2>
              <button
                type="button"
                onClick={() => setProfilePlayer(null)}
                aria-label="Cerrar perfil"
                className="cyber-ring-btn-sm"
              >
                <span className="w-8 h-8 rounded-full bg-slate-900 flex items-center justify-center text-slate-300">
                  <CloseIcon className="w-4 h-4" />
                </span>
              </button>
            </div>

            <div className="flex flex-col gap-2">
              <label className="text-xs font-semibold text-cyan-200">Nombre / Apodo</label>
              <div className="flex gap-2">
                <input
                  type="text"
                  maxLength={20}
                  value={nameDraft}
                  onChange={(e) => setNameDraft(e.target.value)}
                  placeholder={profilePlayer === 0 ? 'Jugador 1' : 'Jugador 2'}
                  className="flex-1 text-sm rounded-xl px-3 py-2 bg-slate-950/80 border border-cyan-500/30 text-white outline-none focus:border-cyan-400"
                />
                <button
                  type="button"
                  onClick={() => {
                    const pick =
                      RANDOM_CALLSIGNS[Math.floor(Math.random() * RANDOM_CALLSIGNS.length)] ?? 'Kaelen';
                    setNameDraft(pick);
                  }}
                  title="Nombre aleatorio"
                  aria-label="Nombre aleatorio"
                  className="px-3 rounded-xl bg-slate-900 border border-cyan-500/30 text-cyan-200 hover:border-cyan-300 flex items-center justify-center"
                >
                  <ShuffleIcon className="w-4 h-4" />
                </button>
              </div>
              {recentNicknames.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {recentNicknames.map((nick) => (
                    <button
                      key={nick}
                      type="button"
                      onClick={() => setNameDraft(nick)}
                      className="px-2.5 py-1 rounded-full bg-slate-900 border border-slate-700 text-[11px] text-slate-300 hover:border-cyan-400/50 hover:text-cyan-100"
                    >
                      {nick}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="flex flex-col gap-2">
              <label className="text-xs font-semibold text-cyan-200">Color del Jugador</label>
              <div className="grid grid-cols-6 gap-2.5">
                {BAR_PALETTE.map((hex) => {
                  const selected = session.players[profilePlayer].barColor === hex;
                  return (
                    <button
                      key={hex}
                      type="button"
                      aria-label={`Color ${hex}`}
                      onClick={() => commitSession(setPlayerBarColor(session, profilePlayer, hex))}
                      className={`h-9 rounded-xl border-2 transition flex items-center justify-center ${
                        selected ? 'border-white scale-105' : 'border-slate-800 hover:scale-105'
                      }`}
                      style={{
                        backgroundColor: hex,
                        boxShadow: selected ? `0 0 14px ${hex}` : undefined,
                      }}
                    >
                      {selected && <CheckIcon className="w-4 h-4 text-slate-950" />}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => savePlayerProfile('')}
                className="px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-xs font-semibold text-slate-300"
              >
                Usar predeterminado
              </button>
              <button
                type="button"
                onClick={() => savePlayerProfile(nameDraft)}
                className="px-4 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-black"
              >
                Guardar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* GENERIC PLAYER COUNTER POPOVER MODAL */}
      {counterPlayer !== null && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setCounterPlayer(null);
          }}
        >
          <div className="cyber-drawer w-full max-w-sm border-t sm:border border-cyan-400/30 rounded-t-2xl sm:rounded-2xl p-5 flex flex-col gap-4 safe-pb">
            <div className="flex items-center justify-between border-b border-cyan-400/15 pb-3">
              <div className="flex items-center gap-2">
                <CounterCrystalIcon className="w-5 h-5 text-cyan-300" />
                <h2 className="font-black text-base text-slate-100">
                  Contador · {counterPlayer === 0 ? 'J1' : 'J2'}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setCounterPlayer(null)}
                aria-label="Cerrar contador"
                className="cyber-ring-btn-sm"
              >
                <span className="w-8 h-8 rounded-full bg-slate-900 flex items-center justify-center text-slate-300">
                  <CloseIcon className="w-4 h-4" />
                </span>
              </button>
            </div>

            <div className="flex flex-col gap-2">
              <label className="text-xs font-semibold text-cyan-200">Etiqueta del contador</label>
              <input
                type="text"
                maxLength={16}
                value={counterLabelDraft}
                onChange={(e) => {
                  const val = e.target.value;
                  setCounterLabelDraft(val);
                  commitSession(setPlayerCounterLabel(session, counterPlayer, val));
                }}
                placeholder="Contador"
                className="text-sm rounded-xl px-3 py-2 bg-slate-950/80 border border-cyan-500/30 text-white outline-none focus:border-cyan-400"
              />
              <div className="flex flex-wrap gap-1.5">
                {COUNTER_PRESETS.map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => {
                      setCounterLabelDraft(tag);
                      commitSession(setPlayerCounterLabel(session, counterPlayer, tag));
                    }}
                    className={`px-2.5 py-1 rounded-full text-xs font-semibold border ${
                      counterLabelDraft === tag
                        ? 'bg-cyan-500/20 border-cyan-400 text-cyan-100'
                        : 'bg-slate-900 border-slate-700 text-slate-300'
                    }`}
                  >
                    {tag}
                  </button>
                ))}
              </div>
            </div>

            <div className="cyber-card rounded-xl p-4 flex flex-col items-center gap-3">
              <div className="text-4xl font-black tabular-nums text-white">
                {session.players[counterPlayer].counter ?? 0}
              </div>
              <div className="grid grid-cols-4 gap-2 w-full">
                {[-3, -1, 1, 3].map((step) => (
                  <button
                    key={step}
                    type="button"
                    onClick={() => handleAdjustCounter(counterPlayer, step)}
                    className={`py-2 rounded-xl font-black text-xs border ${
                      step < 0
                        ? 'bg-slate-900 border-slate-700 text-slate-200'
                        : 'bg-cyan-500/20 border-cyan-400/50 text-cyan-100'
                    }`}
                  >
                    {step > 0 ? `+${step}` : step}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => {
                  commitSession(resetPlayerCounter(session, counterPlayer));
                  audioEngineRef.current?.playCounterTick(audio.muted, -1);
                }}
                className="w-full py-2 rounded-xl bg-rose-500/15 border border-rose-400/35 text-rose-200 text-xs font-bold"
              >
                Reiniciar a 0
              </button>
            </div>
          </div>
        </div>
      )}

      {/* INICIAR DUELO FLOW MODAL (Single-Player Face Choice + 3D Coin) */}
      {startFlow && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget && !startFlow.flipping) setStartFlow(null);
          }}
        >
          <div className="cyber-drawer w-full max-w-md border border-cyan-400/35 rounded-2xl p-5 flex flex-col gap-4">
            <div className="flex items-center justify-between border-b border-cyan-400/15 pb-3">
              <div className="flex items-center gap-2">
                <SwordsIcon className="w-5 h-5 text-amber-300" />
                <h2 className="font-black text-base text-white">Iniciar Duelo</h2>
              </div>
              <button
                type="button"
                onClick={() => setStartFlow(null)}
                aria-label="Cerrar inicio de duelo"
                className="cyber-ring-btn-sm"
              >
                <span className="w-8 h-8 rounded-full bg-slate-900 flex items-center justify-center text-slate-300">
                  <CloseIcon className="w-4 h-4" />
                </span>
              </button>
            </div>

            {startFlow.step === 'confirm' && (
              <div className="flex flex-col gap-4">
                <p className="text-sm text-slate-200">
                  Hay un duelo en progreso. ¿Reiniciar LP a 8000, limpiar contadores y sortear quién inicia?
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setStartFlow(null)}
                    className="py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-xs font-bold text-slate-300"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    onClick={() => setStartFlow({ ...startFlow, step: 'call' })}
                    className="py-2.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-black"
                  >
                    Continuar
                  </button>
                </div>
              </div>
            )}

            {startFlow.step === 'call' && (
              <div className="flex flex-col gap-4">
                <div className="flex flex-col gap-2">
                  <span className="text-xs font-semibold text-cyan-200">¿Quién canta la moneda?</span>
                  <div className="grid grid-cols-2 gap-2">
                    {[0, 1].map((idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => setStartFlow({ ...startFlow, caller: idx as 0 | 1 })}
                        className={`py-2 px-3 rounded-xl border text-xs font-bold transition ${
                          startFlow.caller === idx
                            ? 'bg-cyan-500/20 border-cyan-400 text-cyan-100'
                            : 'bg-slate-900 border-slate-800 text-slate-400'
                        }`}
                      >
                        {idx === 0 ? session.players[0].name || 'J1' : session.players[1].name || 'J2'}
                      </button>
                    ))}
                  </div>
                </div>

                <p className="text-xs text-slate-300 text-center">
                  El jugador elegido escoge qué cara quiere; el rival toma automáticamente la opuesta.
                </p>

                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => runStartDuelToss('Cara', startFlow.caller)}
                    className="py-3.5 rounded-xl cyber-medallion text-slate-950 font-black text-sm hover:brightness-105 active:scale-95 transition"
                  >
                    CARA
                  </button>
                  <button
                    type="button"
                    onClick={() => runStartDuelToss('Cruz', startFlow.caller)}
                    className="py-3.5 rounded-xl bg-gradient-to-br from-cyan-400 to-blue-600 border border-cyan-200/60 text-slate-950 font-black text-sm hover:brightness-105 active:scale-95 transition shadow-[0_0_18px_rgba(34,211,238,0.4)]"
                  >
                    CRUZ
                  </button>
                </div>
              </div>
            )}

            {startFlow.step === 'result' && (
              <div className="flex flex-col items-center gap-4 py-1">
                <div className="coin-stage py-2">
                  <div
                    key={startFlow.flipKey}
                    className={`coin-3d w-24 h-24 ${
                      startFlow.outcome === 'Cara' ? 'animate-coin-cara' : 'animate-coin-cruz'
                    }`}
                  >
                    <div className="coin-face cyber-gold-coin flex flex-col items-center justify-center text-slate-950 font-black">
                      <CoinIcon className="w-7 h-7" />
                      <span className="text-xs tracking-wider uppercase mt-0.5">Cara</span>
                    </div>
                    <div className="coin-face coin-face-back bg-gradient-to-br from-cyan-300 to-blue-700 border-2 border-cyan-100/75 shadow-[0_0_20px_rgba(34,211,238,0.65)] flex flex-col items-center justify-center text-slate-950 font-black">
                      <CounterCrystalIcon className="w-7 h-7" />
                      <span className="text-xs tracking-wider uppercase mt-0.5">Cruz</span>
                    </div>
                  </div>
                </div>

                {startFlow.flipping ? (
                  <p className="text-sm font-bold text-cyan-200">Lanzando moneda...</p>
                ) : (
                  <>
                    <div className="text-center">
                      <p className="text-base font-black text-amber-300">
                        Salió {startFlow.outcome.toUpperCase()} · ¡Ganó{' '}
                        {startFlow.winner === 0
                          ? session.players[0].name || 'J1'
                          : session.players[1].name || 'J2'}
                        !
                      </p>
                      <p className="text-xs text-slate-300 mt-1">
                        El ganador elige qué jugador va primero en el Turno 1:
                      </p>
                    </div>
                    <div className="grid grid-cols-2 gap-2.5 w-full">
                      <button
                        type="button"
                        onClick={() => finalizeStartDuel(0)}
                        className={`py-2.5 rounded-xl font-black text-xs border transition ${
                          startFlow.winner === 0
                            ? 'bg-amber-500 text-slate-950 border-amber-300'
                            : 'bg-slate-900 border-cyan-400/35 text-cyan-100 hover:bg-slate-800'
                        }`}
                      >
                        Empieza {session.players[0].name || 'J1'}
                      </button>
                      <button
                        type="button"
                        onClick={() => finalizeStartDuel(1)}
                        className={`py-2.5 rounded-xl font-black text-xs border transition ${
                          startFlow.winner === 1
                            ? 'bg-amber-500 text-slate-950 border-amber-300'
                            : 'bg-slate-900 border-cyan-400/35 text-cyan-100 hover:bg-slate-800'
                        }`}
                      >
                        Empieza {session.players[1].name || 'J2'}
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* STANDALONE 3D COIN MODAL */}
      {coinModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setCoinModalOpen(false);
          }}
        >
          <div className="cyber-drawer w-full max-w-xs border border-cyan-400/30 rounded-2xl p-5 flex flex-col items-center gap-4">
            <div className="w-full flex items-center justify-between">
              <h2 className="font-black text-sm text-slate-100">Moneda 3D</h2>
              <button
                type="button"
                onClick={() => setCoinModalOpen(false)}
                aria-label="Cerrar moneda"
                className="cyber-ring-btn-sm"
              >
                <span className="w-8 h-8 rounded-full bg-slate-900 flex items-center justify-center text-slate-300">
                  <CloseIcon className="w-4 h-4" />
                </span>
              </button>
            </div>

            <div className="coin-stage py-3">
              <div
                key={coinSpinKey}
                className={`coin-3d w-24 h-24 ${
                  coinFace === 'Cara' ? 'animate-coin-cara' : 'animate-coin-cruz'
                }`}
              >
                <div className="coin-face cyber-gold-coin flex flex-col items-center justify-center text-slate-950 font-black">
                  <CoinIcon className="w-7 h-7" />
                  <span className="text-xs tracking-wider uppercase mt-0.5">Cara</span>
                </div>
                <div className="coin-face coin-face-back bg-gradient-to-br from-cyan-300 to-blue-700 border-2 border-cyan-100/75 shadow-[0_0_20px_rgba(34,211,238,0.65)] flex flex-col items-center justify-center text-slate-950 font-black">
                  <CounterCrystalIcon className="w-7 h-7" />
                  <span className="text-xs tracking-wider uppercase mt-0.5">Cruz</span>
                </div>
              </div>
            </div>

            <p className="text-sm font-black text-amber-300 h-5">
              {coinFlipping ? 'Girando...' : coinFace.toUpperCase()}
            </p>

            <button
              type="button"
              disabled={coinFlipping}
              onClick={triggerStandaloneCoin}
              className="w-full py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-black text-xs"
            >
              Lanzar de nuevo
            </button>
          </div>
        </div>
      )}

      {/* STANDALONE 3D BOUNCING DIE MODAL */}
      {diceModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setDiceModalOpen(false);
          }}
        >
          <div className="cyber-drawer w-full max-w-xs border border-cyan-400/30 rounded-2xl p-5 flex flex-col items-center gap-4">
            <div className="w-full flex items-center justify-between">
              <h2 className="font-black text-sm text-slate-100">Dado D6</h2>
              <button
                type="button"
                onClick={() => setDiceModalOpen(false)}
                aria-label="Cerrar dado"
                className="cyber-ring-btn-sm"
              >
                <span className="w-8 h-8 rounded-full bg-slate-900 flex items-center justify-center text-slate-300">
                  <CloseIcon className="w-4 h-4" />
                </span>
              </button>
            </div>

            <div className="flex flex-col items-center py-3">
              <div key={diceRollKey} className="animate-dice-bounce">
                <DieFaceSvg value={diceValue} />
              </div>
              <div
                key={`sh-${diceRollKey}`}
                className="w-12 h-2.5 rounded-full bg-cyan-400/30 blur-[2px] mt-3 animate-dice-shadow"
              />
            </div>

            <p className="text-sm font-black text-cyan-200 h-5">
              {diceRolling ? 'Rodando...' : `Resultado: ${diceValue}`}
            </p>

            <button
              type="button"
              disabled={diceRolling}
              onClick={triggerStandaloneDice}
              className="w-full py-2.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 disabled:opacity-50 text-slate-950 font-black text-xs"
            >
              Lanzar dado
            </button>
          </div>
        </div>
      )}

      {/* UNDO / RESET CONFIRMATION MODAL */}
      {confirmAction && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setConfirmAction(null);
          }}
        >
          <div className="cyber-drawer w-full max-w-xs border border-cyan-400/30 rounded-2xl p-5 flex flex-col gap-4">
            <h2 className="font-black text-base text-white">
              {confirmAction === 'undo' ? 'Deshacer última acción' : 'Reiniciar marcador'}
            </h2>
            <p className="text-xs text-slate-300">
              {confirmAction === 'undo'
                ? '¿Revertir los LP al estado inmediatamente anterior?'
                : '¿Restablecer ambos jugadores a 8000 LP, contadores en 0 y Turno 1 (DP)?'}
            </p>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setConfirmAction(null)}
                className="py-2 rounded-xl bg-slate-900 border border-slate-700 text-xs font-bold text-slate-300"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={confirmAction === 'undo' ? executeUndo : executeReset}
                className={`py-2 rounded-xl text-xs font-black text-white ${
                  confirmAction === 'reset' ? 'bg-rose-600 hover:bg-rose-500' : 'bg-cyan-600 hover:bg-cyan-500'
                }`}
              >
                Confirmar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* HERRAMIENTAS DE DUELO DRAWER (Timer + Turn Override + Audio + History) */}
      {toolsOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setToolsOpen(false);
          }}
        >
          <div className="cyber-drawer w-full max-w-md sm:max-w-lg max-h-[90dvh] overflow-y-auto border-t sm:border border-cyan-400/30 rounded-t-2xl sm:rounded-2xl p-5 flex flex-col gap-4 safe-pb">
            <div className="flex items-center justify-between border-b border-cyan-400/15 pb-3">
              <div className="flex items-center gap-2">
                <ToolsSlidersIcon className="w-5 h-5 text-cyan-300" />
                <h2 className="font-black text-base text-white">Herramientas de Duelo</h2>
              </div>
              <button
                type="button"
                onClick={() => setToolsOpen(false)}
                aria-label="Cerrar herramientas"
                className="cyber-ring-btn-sm"
              >
                <span className="w-8 h-8 rounded-full bg-slate-900 flex items-center justify-center text-slate-300">
                  <CloseIcon className="w-4 h-4" />
                </span>
              </button>
            </div>

            {/* Optional Round Timer */}
            <section className="cyber-card rounded-xl p-4 flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <TimerIcon className="w-4 h-4 text-amber-300" />
                  <h3 className="text-sm font-bold text-cyan-100">Temporizador de Ronda (Opcional)</h3>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const nextEnabled = !session.timer.enabled;
                    const nextTimer = nextEnabled
                      ? { ...session.timer, enabled: true }
                      : { ...pauseTimer(session.timer), enabled: false };
                    commitSession({ ...session, timer: nextTimer });
                  }}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-bold border ${
                    session.timer.enabled
                      ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                      : 'bg-slate-900 border-slate-700 text-slate-400'
                  }`}
                >
                  {session.timer.enabled ? 'Activado' : 'Desactivado'}
                </button>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-2xl font-black tabular-nums text-white">
                  {formatTimerClock(timerRemainingSec)}
                </span>
                <div className="flex items-center gap-1.5">
                  {[40, 45, 50].map((mins) => {
                    const sec = mins * 60;
                    const activePreset = session.timer.durationSec === sec;
                    return (
                      <button
                        key={mins}
                        type="button"
                        onClick={() => {
                          commitSession({
                            ...session,
                            timer: { ...resetTimer(session.timer, sec), enabled: true },
                          });
                        }}
                        className={`px-2.5 py-1 rounded-lg text-xs font-bold border ${
                          activePreset
                            ? 'bg-cyan-500/20 border-cyan-400 text-cyan-100'
                            : 'bg-slate-900 border-slate-700 text-slate-300'
                        }`}
                      >
                        {mins}m
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    if (session.timer.running) {
                      commitSession({ ...session, timer: pauseTimer(session.timer) });
                    } else {
                      const base = session.timer.enabled
                        ? session
                        : { ...session, timer: { ...session.timer, enabled: true } };
                      commitSession({ ...base, timer: startTimer(base.timer) });
                    }
                  }}
                  className="py-2 rounded-xl bg-cyan-500/20 border border-cyan-400/50 text-cyan-100 text-xs font-bold"
                >
                  {session.timer.running ? 'Pausar' : 'Iniciar reloj'}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    commitSession({
                      ...session,
                      timer: resetTimer(session.timer, session.timer.durationSec),
                    })
                  }
                  className="py-2 rounded-xl bg-slate-900 border border-slate-700 text-slate-300 text-xs font-bold"
                >
                  Reiniciar tiempo
                </button>
              </div>
            </section>

            {/* Manual Active Player Switch */}
            <section className="cyber-card rounded-xl p-4 flex flex-col gap-2">
              <h3 className="text-sm font-bold text-cyan-100">Jugador en Turno (Manual)</h3>
              <div className="grid grid-cols-2 gap-2">
                {([0, 1] as const).map((idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => commitSession(setActivePlayer(session, idx))}
                    className={`py-2 rounded-xl border text-xs font-bold ${
                      session.turn.activePlayer === idx
                        ? 'bg-cyan-500/20 border-cyan-400 text-cyan-100'
                        : 'bg-slate-900 border-slate-800 text-slate-400'
                    }`}
                  >
                    {idx === 0 ? session.players[0].name || 'J1' : session.players[1].name || 'J2'}
                  </button>
                ))}
              </div>
            </section>

            {/* Audio & Damage Delay */}
            <section className="cyber-card rounded-xl p-4 flex flex-col gap-3">
              <h3 className="text-sm font-bold text-cyan-100">Audio y Sincronización VFX</h3>

              <div className="grid grid-cols-2 gap-2">
                <div className="flex flex-col gap-1">
                  <label className="text-[11px] text-slate-400">Efecto Daño</label>
                  <select
                    value={audio.damagePreset}
                    onChange={(e) =>
                      commitAudio({ ...audio, damageMode: 'synth', damagePreset: e.target.value })
                    }
                    className="rounded-lg px-2 py-1.5 bg-slate-950 border border-cyan-500/30 text-xs text-slate-100 outline-none"
                  >
                    {DAMAGE_PRESETS.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex flex-col gap-1">
                  <label className="text-[11px] text-slate-400">Efecto Salud</label>
                  <select
                    value={audio.healPreset}
                    onChange={(e) => commitAudio({ ...audio, healPreset: e.target.value })}
                    className="rounded-lg px-2 py-1.5 bg-slate-950 border border-cyan-500/30 text-xs text-slate-100 outline-none"
                  >
                    {HEAL_PRESETS.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex flex-col gap-1">
                <div className="flex justify-between text-[11px] text-slate-300">
                  <span>Retraso visual daño</span>
                  <span className="tabular-nums font-bold">{audio.damageDelayMs} ms</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={3000}
                  step={100}
                  value={audio.damageDelayMs}
                  onChange={(e) =>
                    commitAudio({ ...audio, damageDelayMs: Number(e.target.value) })
                  }
                  className="accent-cyan-400"
                />
              </div>

              <div className="flex flex-col gap-2 pt-1 border-t border-cyan-400/10">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs text-slate-300 truncate">
                    {customAudioName ? `Audio propio: ${customAudioName}` : 'Audio de daño personalizado'}
                  </span>
                  {customAudioName && (
                    <button
                      type="button"
                      onClick={() => {
                        void audioEngineRef.current?.removeCustomAudio();
                        setCustomAudioName(null);
                        commitAudio({ ...audio, damageMode: 'synth' });
                        setAudioStatusMsg('Audio personalizado eliminado.');
                      }}
                      className="text-[11px] text-rose-300 underline shrink-0"
                    >
                      Quitar
                    </button>
                  )}
                </div>
                <input
                  type="file"
                  accept="audio/*"
                  onChange={(e) => {
                    void handleCustomAudioUpload(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                  className="text-xs file:mr-2 file:py-1.5 file:px-3 file:rounded-lg file:border file:border-cyan-500/30 file:bg-slate-900 file:text-cyan-100"
                />
                {customAudioName && (
                  <button
                    type="button"
                    onClick={() =>
                      commitAudio({
                        ...audio,
                        damageMode: audio.damageMode === 'custom' ? 'synth' : 'custom',
                      })
                    }
                    className="text-xs text-cyan-300 underline text-left"
                  >
                    Modo actual: {audio.damageMode === 'custom' ? 'Audio propio' : 'Sintetizador'} (tocar para cambiar)
                  </button>
                )}
                {audioStatusMsg && <p className="text-xs text-cyan-200">{audioStatusMsg}</p>}
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    void audioEngineRef.current?.ensureResumed();
                    audioEngineRef.current?.playDamage(audio);
                  }}
                  className="py-1.5 rounded-lg bg-rose-500/20 border border-rose-400/40 text-rose-200 text-xs font-bold"
                >
                  Probar Daño
                </button>
                <button
                  type="button"
                  onClick={() => {
                    void audioEngineRef.current?.ensureResumed();
                    audioEngineRef.current?.playHeal(audio);
                  }}
                  className="py-1.5 rounded-lg bg-emerald-500/20 border border-emerald-400/40 text-emerald-200 text-xs font-bold"
                >
                  Probar Salud
                </button>
              </div>
            </section>

            {/* LP History Log */}
            <section className="cyber-card rounded-xl p-4 flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-cyan-100">Historial de LP</h3>
                <span className="text-[11px] text-slate-400 tabular-nums">
                  {session.history.length} mov.
                </span>
              </div>
              {session.history.length === 0 ? (
                <p className="text-xs text-slate-500">Sin movimientos registrados aún.</p>
              ) : (
                <div className="max-h-40 overflow-y-auto space-y-1.5 pr-1">
                  {[...session.history].reverse().map((item) => (
                    <div
                      key={item.id}
                      className="text-[11px] px-2.5 py-1.5 rounded-lg bg-slate-950/80 border border-slate-800/80 flex items-center justify-between gap-2 tabular-nums"
                    >
                      <span className="text-cyan-300 font-bold">
                        T{item.turnNumber} {item.phase}
                      </span>
                      <span className="text-slate-300 truncate">
                        {item.player === 'both'
                          ? `J1 ${item.before[0]}→${item.after[0]} · J2 ${item.before[1]}→${item.after[1]}`
                          : `J${item.player + 1}: ${item.before[item.player]} → ${item.after[item.player]}`}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
