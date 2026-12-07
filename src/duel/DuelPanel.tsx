import { useCallback, useEffect, useRef, useState } from 'react';
import { getAppState, onSyncEvent } from '../core/db';
import type { DuelAudioSettings, DuelPhase, DuelSessionState } from '../core/types';
import { DAMAGE_PRESETS, DuelAudioEngine, HEAL_PRESETS } from './audio';
import {
  advancePhase,
  applyDamage,
  applyHalve,
  applyHeal,
  applyReset,
  BAR_PALETTE,
  computeRemainingSec,
  DUEL_PHASES,
  endTurn,
  loadDuelAudioFastSync,
  loadDuelSessionFastSync,
  pauseTimer,
  persistDuelAudioFaultTolerant,
  persistDuelSessionFaultTolerant,
  resetTimer,
  sanitizeAmountInput,
  setActivePlayer,
  setPhase,
  setPlayerBarColor,
  setTimerEnabled,
  startTimer,
  undoLastAction,
} from './engine';

interface VfxState {
  shaking: boolean;
  flashing: boolean;
  slashing: boolean;
  floating: { type: 'damage' | 'heal'; text: string } | null;
}

const EMPTY_VFX: VfxState = {
  shaking: false,
  flashing: false,
  slashing: false,
  floating: null,
};

function formatClock(totalSec: number): string {
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function DuelPanel() {
  const [session, setSession] = useState<DuelSessionState>(() => loadDuelSessionFastSync());
  const [audioSettings, setAudioSettings] = useState<DuelAudioSettings>(() =>
    loadDuelAudioFastSync(),
  );
  const [shownLp, setShownLp] = useState<[number, number]>(() => [
    session.players[0].lp,
    session.players[1].lp,
  ]);
  const [vfx, setVfx] = useState<[VfxState, VfxState]>([EMPTY_VFX, EMPTY_VFX]);

  // Modals
  const [entryPlayer, setEntryPlayer] = useState<0 | 1 | null>(null);
  const [amountInput, setAmountInput] = useState('');
  const [useNativeInput, setUseNativeInput] = useState(false);
  const [colorPlayer, setColorPlayer] = useState<0 | 1 | null>(null);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

  // Tools: coin/dice, timer display, audio upload status
  const [coinResult, setCoinResult] = useState<string | null>(null);
  const [diceResult, setDiceResult] = useState<number | null>(null);
  const [remainingSec, setRemainingSec] = useState<number>(() =>
    computeRemainingSec(session.timer),
  );
  const [customAudioMeta, setCustomAudioMeta] = useState<{
    fileName: string;
    durationSec: number;
  } | null>(null);
  const [audioBlocked, setAudioBlocked] = useState(false);
  const [audioMsg, setAudioMsg] = useState('');

  const audioEngineRef = useRef<DuelAudioEngine | null>(null);
  if (!audioEngineRef.current) {
    audioEngineRef.current = new DuelAudioEngine();
  }
  const timerEndedRef = useRef(false);

  // Per-player cancellable handles
  const shownLpRef = useRef<[number, number]>(shownLp);
  shownLpRef.current = shownLp;
  const delayTimersRef = useRef<[number | null, number | null]>([null, null]);
  const rafHandlesRef = useRef<[number | null, number | null]>([null, null]);
  const vfxTimersRef = useRef<[number[], number[]]>([[], []]);

  const cancelPlayerVisuals = useCallback((p: 0 | 1) => {
    const dt = delayTimersRef.current[p];
    if (dt !== null) {
      window.clearTimeout(dt);
      delayTimersRef.current[p] = null;
    }
    const rf = rafHandlesRef.current[p];
    if (rf !== null) {
      cancelAnimationFrame(rf);
      rafHandlesRef.current[p] = null;
    }
    for (const tid of vfxTimersRef.current[p]) {
      window.clearTimeout(tid);
    }
    vfxTimersRef.current[p] = [];
    setVfx((prev) => {
      const next: [VfxState, VfxState] = [...prev];
      next[p] = EMPTY_VFX;
      return next;
    });
  }, []);

  const animateLp = useCallback((p: 0 | 1, from: number, to: number) => {
    if (rafHandlesRef.current[p] !== null) {
      cancelAnimationFrame(rafHandlesRef.current[p]!);
    }
    if (from === to) {
      setShownLp((prev) => {
        const next: [number, number] = [...prev];
        next[p] = to;
        return next;
      });
      return;
    }
    const start = performance.now();
    const step = (now: number) => {
      const progress = Math.min(1, (now - start) / 550);
      const val = Math.round(from + (to - from) * progress);
      setShownLp((prev) => {
        const next: [number, number] = [...prev];
        next[p] = val;
        return next;
      });
      if (progress < 1) {
        rafHandlesRef.current[p] = requestAnimationFrame(step);
      } else {
        rafHandlesRef.current[p] = null;
      }
    };
    rafHandlesRef.current[p] = requestAnimationFrame(step);
  }, []);

  const triggerCombatVfx = useCallback(
    (p: 0 | 1, type: 'damage' | 'heal', delta: number) => {
      const label = type === 'damage' ? `-${delta}` : `+${delta}`;
      setVfx((prev) => {
        const next: [VfxState, VfxState] = [...prev];
        next[p] = {
          shaking: type === 'damage',
          flashing: type === 'damage',
          slashing: type === 'damage',
          floating: delta > 0 ? { type, text: label } : null,
        };
        return next;
      });

      const t1 = window.setTimeout(() => {
        setVfx((prev) => {
          const next: [VfxState, VfxState] = [...prev];
          next[p] = { ...next[p], shaking: false, flashing: false, slashing: false };
          return next;
        });
      }, 550);
      const t2 = window.setTimeout(() => {
        setVfx((prev) => {
          const next: [VfxState, VfxState] = [...prev];
          next[p] = { ...next[p], floating: null };
          return next;
        });
      }, 1100);
      vfxTimersRef.current[p].push(t1, t2);
    },
    [],
  );

  // Hydrate from IndexedDB asynchronously without blocking first paint
  useEffect(() => {
    void audioEngineRef.current?.preloadCustomAudio().then((res) => {
      if (res.loaded && res.fileName && res.durationSec !== undefined) {
        setCustomAudioMeta({ fileName: res.fileName, durationSec: res.durationSec });
      }
    });
    void getAppState('duel_audio')
      .then((entry) => {
        if (entry?.key === 'duel_audio') {
          setAudioSettings(entry.value);
        }
      })
      .catch(() => {});
  }, []);

  // Cross-tab BroadcastChannel sync
  useEffect(() => {
    return onSyncEvent((msg) => {
      if (msg.type === 'duel-session-changed') {
        const fresh = loadDuelSessionFastSync();
        setSession(fresh);
        setShownLp([fresh.players[0].lp, fresh.players[1].lp]);
      }
    });
  }, []);

  // Timer tick & visibility audio resume
  useEffect(() => {
    const syncRemaining = () => {
      const rem = computeRemainingSec(session.timer);
      setRemainingSec(rem);
      if (session.timer.enabled && session.timer.running && rem === 0 && !timerEndedRef.current) {
        timerEndedRef.current = true;
        audioEngineRef.current?.playTimerEnd(audioSettings.muted);
      } else if (rem > 0) {
        timerEndedRef.current = false;
      }
    };
    syncRemaining();
    const id = window.setInterval(syncRemaining, 250);
    return () => window.clearInterval(id);
  }, [session.timer, audioSettings.muted]);

  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === 'visible') {
        setRemainingSec(computeRemainingSec(session.timer));
        void audioEngineRef.current?.ensureResumed().then((st) => {
          if (st === 'running') setAudioBlocked(false);
        });
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [session.timer]);

  useEffect(() => {
    return () => {
      cancelPlayerVisuals(0);
      cancelPlayerVisuals(1);
    };
  }, [cancelPlayerVisuals]);

  const commitSession = useCallback((next: DuelSessionState) => {
    setSession(next);
    persistDuelSessionFaultTolerant(next);
  }, []);

  const commitAudio = useCallback((next: DuelAudioSettings) => {
    setAudioSettings(next);
    persistDuelAudioFaultTolerant(next);
  }, []);

  const handleConfirmEntry = (mode: 'damage' | 'heal' | 'halve') => {
    if (entryPlayer === null) return;
    const p = entryPlayer;
    const beforeLp = session.players[p].lp;
    let next = session;

    if (mode === 'damage') {
      const amt = sanitizeAmountInput(amountInput);
      if (amt <= 0) return;
      next = applyDamage(session, p, amt);
    } else if (mode === 'heal') {
      const amt = sanitizeAmountInput(amountInput);
      if (amt <= 0) return;
      next = applyHeal(session, p, amt);
    } else {
      next = applyHalve(session, p);
      if (next === session) {
        setEntryPlayer(null);
        return;
      }
    }

    const afterLp = next.players[p].lp;
    const delta = Math.abs(beforeLp - afterLp);
    setEntryPlayer(null);
    cancelPlayerVisuals(p);
    commitSession(next);

    if (mode === 'heal') {
      const { blocked } = audioEngineRef.current!.playHeal(audioSettings);
      setAudioBlocked(blocked);
      triggerCombatVfx(p, 'heal', delta);
      animateLp(p, shownLpRef.current[p], afterLp);
      return;
    }

    const { usedCustom, blocked } = audioEngineRef.current!.playDamage(audioSettings);
    setAudioBlocked(blocked);
    const delay = usedCustom && audioSettings.damageDelayMs > 0 ? audioSettings.damageDelayMs : 0;

    if (delay > 0) {
      delayTimersRef.current[p] = window.setTimeout(() => {
        delayTimersRef.current[p] = null;
        triggerCombatVfx(p, 'damage', delta);
        animateLp(p, shownLpRef.current[p], afterLp);
      }, delay);
    } else {
      triggerCombatVfx(p, 'damage', delta);
      animateLp(p, shownLpRef.current[p], afterLp);
    }
  };

  const handleUndo = () => {
    const next = undoLastAction(session);
    if (next === session) return;
    cancelPlayerVisuals(0);
    cancelPlayerVisuals(1);
    commitSession(next);
    animateLp(0, shownLpRef.current[0], next.players[0].lp);
    animateLp(1, shownLpRef.current[1], next.players[1].lp);
  };

  const handleResetDuel = () => {
    cancelPlayerVisuals(0);
    cancelPlayerVisuals(1);
    const next = applyReset(session);
    commitSession(next);
    animateLp(0, shownLpRef.current[0], 8000);
    animateLp(1, shownLpRef.current[1], 8000);
    setConfirmReset(false);
    setToolsOpen(false);
  };

  const handlePhaseSelect = (phase: DuelPhase) => {
    audioEngineRef.current?.playPhaseTick(audioSettings.muted);
    commitSession(setPhase(session, phase));
  };

  const handleAdvancePhase = () => {
    audioEngineRef.current?.playPhaseTick(audioSettings.muted);
    commitSession(advancePhase(session));
  };

  const handleSwapTurn = () => {
    audioEngineRef.current?.playPhaseTick(audioSettings.muted);
    commitSession(endTurn(session));
  };

  const handleAudioUpload = async (file: File | undefined) => {
    if (!file || !audioEngineRef.current) return;
    setAudioMsg('');
    try {
      const res = await audioEngineRef.current.uploadCustomAudio(file);
      setCustomAudioMeta(res);
      commitAudio({ ...audioSettings, damageMode: 'custom' });
      setAudioMsg(`Audio guardado: ${res.fileName} (${res.durationSec}s)`);
    } catch (err) {
      setAudioMsg(err instanceof Error ? err.message : 'Error subiendo audio.');
    }
  };

  const renderPlayerHalf = (p: 0 | 1) => {
    const isTop = p === 1;
    const isActiveTurn = session.turn.activePlayer === p;
    const playerVfx = vfx[p];
    const lpDisplay = shownLp[p];
    const barColor = session.players[p].barColor;
    const pct = Math.min(100, (lpDisplay / 8000) * 100);

    return (
      <section
        key={p}
        onClick={() => {
          setAmountInput('');
          setEntryPlayer(p);
        }}
        className={`flex-1 relative overflow-hidden flex flex-col items-center justify-center gap-2.5 p-4 cursor-pointer transition-all duration-300 ${
          isTop ? 'rotate-180 bg-zinc-900/90' : 'bg-zinc-950'
        } ${
          isActiveTurn
            ? 'ring-2 ring-inset ring-amber-400/80 shadow-[inset_0_0_36px_rgba(245,158,11,0.16)]'
            : ''
        } ${playerVfx.shaking ? 'animate-duel-shake' : ''}`}
      >
        {playerVfx.flashing && (
          <div className="absolute inset-0 bg-red-600/40 pointer-events-none animate-damage-flash z-10" />
        )}
        {playerVfx.slashing && (
          <div className="absolute top-1/2 left-[-20%] w-[140%] h-1 bg-gradient-to-r from-transparent via-red-100 to-transparent shadow-[0_0_20px_#ff2222,0_0_8px_#ffffff] pointer-events-none animate-slash-cut z-20" />
        )}
        {playerVfx.floating && (
          <div
            className={`absolute top-[22%] font-black tracking-wider pointer-events-none z-30 text-3xl sm:text-4xl ${
              playerVfx.floating.type === 'damage'
                ? 'text-red-500 animate-float-damage'
                : 'text-emerald-400 animate-float-heal'
            }`}
          >
            {playerVfx.floating.text}
          </div>
        )}

        {/* Active Turn Badge */}
        <div className="flex items-center gap-2 relative z-10">
          <span className="text-xs font-semibold uppercase tracking-widest text-zinc-400">
            {p === 1 ? 'Jugador 2' : 'Jugador 1'}
          </span>
          {isActiveTurn && (
            <span className="text-xs px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-400/40 font-bold">
              TURNO {session.turn.number} · {session.turn.phase}
            </span>
          )}
        </div>

        {/* LP Digits */}
        <div
          className={`font-black tabular-nums tracking-tight text-6xl sm:text-7xl transition-colors duration-300 relative z-10 ${
            lpDisplay <= 2000 && lpDisplay > 0
              ? 'critical-lp'
              : lpDisplay === 0
                ? 'text-zinc-600'
                : 'text-zinc-100'
          }`}
        >
          {lpDisplay}
        </div>

        {/* Life Bar */}
        <div className="w-3/4 max-w-xs h-3 rounded-full bg-zinc-800 border border-zinc-700/80 overflow-hidden relative z-10">
          <div
            className="h-full transition-all duration-500"
            style={{ width: `${pct}%`, background: barColor }}
          />
        </div>

        {/* Color Selector Button */}
        <button
          onClick={(e) => {
            e.stopPropagation();
            setColorPlayer(p);
          }}
          aria-label={`Color de barra Jugador ${p + 1}`}
          className="w-8 h-8 rounded-full border-2 border-zinc-500 active:scale-90 transition relative z-10"
          style={{ background: barColor }}
        />
      </section>
    );
  };

  return (
    <div className="relative flex flex-col h-full w-full max-w-md mx-auto border-x border-zinc-800/50 overflow-hidden">
      {renderPlayerHalf(1)}
      {renderPlayerHalf(0)}

      {/* Center Turn / Phase / Tools Spine */}
      <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-30 w-[94%] max-w-[410px] bg-zinc-900/95 border border-zinc-700 rounded-2xl px-2 py-1.5 shadow-2xl flex items-center justify-between gap-1">
        <button
          onClick={handleSwapTurn}
          title="Cambiar turno"
          className="px-2 py-1 rounded-lg bg-amber-500/15 border border-amber-500/40 text-amber-300 text-xs font-extrabold shrink-0 active:scale-95"
        >
          T{session.turn.number}
        </button>

        <div className="flex items-center gap-0.5 overflow-x-auto no-scrollbar">
          {DUEL_PHASES.map((ph) => (
            <button
              key={ph}
              onClick={() => handlePhaseSelect(ph)}
              className={`px-1.5 py-1 rounded-md text-xs font-bold transition ${
                session.turn.phase === ph
                  ? 'bg-amber-500 text-zinc-950'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {ph}
            </button>
          ))}
        </div>

        <button
          onClick={handleAdvancePhase}
          aria-label="Siguiente fase"
          title="Siguiente fase"
          className="px-2 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-bold shrink-0"
        >
          ›
        </button>

        {session.timer.enabled && (
          <button
            onClick={() =>
              commitSession({
                ...session,
                timer: session.timer.running
                  ? pauseTimer(session.timer)
                  : startTimer(session.timer),
              })
            }
            className={`px-2 py-1 rounded-lg text-xs font-bold tabular-nums shrink-0 ${
              remainingSec <= 60
                ? 'bg-rose-600/30 text-rose-300'
                : session.timer.running
                  ? 'bg-emerald-600/20 text-emerald-300'
                  : 'bg-zinc-800 text-zinc-300'
            }`}
          >
            {formatClock(remainingSec)}
          </button>
        )}

        <button
          onClick={handleUndo}
          disabled={session.history.length === 0}
          aria-label="Deshacer último cambio"
          title="Deshacer"
          className="px-2 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 disabled:opacity-35 text-xs font-bold shrink-0"
        >
          ↶
        </button>

        <button
          onClick={() => {
            setConfirmReset(false);
            setToolsOpen(true);
          }}
          aria-label="Herramientas de mesa"
          title="Herramientas"
          className="px-2 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-bold shrink-0"
        >
          ⋯
        </button>
      </div>

      {/* Audio Blocked Banner */}
      {audioBlocked && (
        <button
          onClick={() => {
            void audioEngineRef.current?.ensureResumed().then((st) => {
              setAudioBlocked(st !== 'running');
            });
          }}
          className="absolute top-2 left-1/2 -translate-x-1/2 z-40 px-3 py-1 rounded-full bg-amber-950/95 border border-amber-500/60 text-amber-200 text-xs font-semibold shadow"
        >
          🔇 Audio silenciado por el sistema — toca para activar
        </button>
      )}

      {/* LP Entry Modal */}
      {entryPlayer !== null && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setEntryPlayer(null);
          }}
        >
          <div
            className={`w-full max-w-xs bg-zinc-900 border border-zinc-700 rounded-2xl p-4 shadow-2xl flex flex-col gap-3 ${
              entryPlayer === 1 ? 'rotate-180' : ''
            }`}
          >
            <div className="flex items-center justify-between text-xs text-zinc-400">
              <span className="font-semibold">
                Jugador {entryPlayer + 1} · {session.players[entryPlayer].lp} LP
              </span>
              <button
                onClick={() => setUseNativeInput((v) => !v)}
                className="underline text-zinc-300"
              >
                {useNativeInput ? 'Teclado app' : 'Teclado nativo'}
              </button>
            </div>

            {useNativeInput ? (
              <input
                type="number"
                inputMode="numeric"
                autoFocus
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value.replace(/\D/g, '').slice(0, 5))}
                placeholder="0"
                className="w-full text-center text-3xl font-bold tabular-nums rounded-xl p-2.5 bg-zinc-950 border border-zinc-700 outline-none focus:border-zinc-400"
              />
            ) : (
              <>
                <div className="w-full text-center text-3xl font-bold tabular-nums rounded-xl p-2.5 bg-zinc-950 border border-zinc-700 min-h-[3.2rem]">
                  {amountInput || '0'}
                </div>
                <div className="grid grid-cols-3 gap-1.5 text-sm font-bold">
                  {['7', '8', '9', '4', '5', '6', '1', '2', '3', '0', '00', '000'].map((k) => (
                    <button
                      key={k}
                      onClick={() =>
                        setAmountInput((prev) =>
                          prev.length + k.length <= 5 ? (prev === '0' ? k : prev + k) : prev,
                        )
                      }
                      className="py-2.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 active:scale-95"
                    >
                      {k}
                    </button>
                  ))}
                  <button
                    onClick={() => setAmountInput('')}
                    className="py-2 rounded-lg bg-zinc-950 text-zinc-400 text-xs font-semibold"
                  >
                    C
                  </button>
                  <button
                    onClick={() => setAmountInput((p) => p.slice(0, -1))}
                    className="py-2 rounded-lg bg-zinc-950 text-zinc-300 text-xs font-semibold"
                  >
                    ⌫
                  </button>
                  <button
                    onClick={() => handleConfirmEntry('halve')}
                    className="py-2 rounded-lg bg-zinc-800 text-amber-400 text-xs font-bold"
                  >
                    ÷2
                  </button>
                </div>
              </>
            )}

            <div className="grid grid-cols-2 gap-2.5">
              <button
                aria-label="Daño"
                title="Daño"
                onClick={() => handleConfirmEntry('damage')}
                className="py-3 rounded-xl bg-rose-600 hover:bg-rose-500 active:scale-95 text-white flex items-center justify-center"
              >
                <svg viewBox="0 0 24 24" className="w-8 h-8" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14.5 17.5 3 6V3h3l11.5 11.5"/><path d="M13 19l6-6"/><path d="M16 16l4 4"/><path d="M19 21l2-2"/></svg>
              </button>
              <button
                aria-label="Salud"
                title="Salud"
                onClick={() => handleConfirmEntry('heal')}
                className="py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 active:scale-95 text-white flex items-center justify-center"
              >
                <svg viewBox="0 0 24 24" className="w-8 h-8" fill="currentColor"><path d="M9 3h6v6h6v6h-6v6H9v-6H3V9h6z"/></svg>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bar Color Picker Modal */}
      {colorPlayer !== null && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setColorPlayer(null);
          }}
        >
          <div
            className={`w-full max-w-xs bg-zinc-900 border border-zinc-700 rounded-2xl p-4 flex flex-col gap-4 ${
              colorPlayer === 1 ? 'rotate-180' : ''
            }`}
          >
            <div className="grid grid-cols-6 gap-2.5">
              {BAR_PALETTE.map((c) => (
                <button
                  key={c}
                  aria-label={c}
                  onClick={() => {
                    commitSession(setPlayerBarColor(session, colorPlayer, c));
                    setColorPlayer(null);
                  }}
                  className={`aspect-square rounded-full border-2 active:scale-90 ${
                    session.players[colorPlayer].barColor === c ? 'border-white' : 'border-transparent'
                  }`}
                  style={{ background: c }}
                />
              ))}
            </div>
            <label className="flex items-center justify-between text-xs text-zinc-300">
              Rueda de color
              <input
                type="color"
                value={session.players[colorPlayer].barColor}
                onChange={(e) =>
                  commitSession(setPlayerBarColor(session, colorPlayer, e.target.value))
                }
                className="w-16 h-9 rounded-lg bg-transparent border border-zinc-600 cursor-pointer"
              />
            </label>
            <button
              onClick={() => setColorPlayer(null)}
              className="py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold"
            >
              Listo
            </button>
          </div>
        </div>
      )}

      {/* Table Tools Drawer */}
      {toolsOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setToolsOpen(false);
          }}
        >
          <div className="w-full max-w-md max-h-[88dvh] overflow-y-auto bg-zinc-900 border-t sm:border border-zinc-700 rounded-t-2xl sm:rounded-2xl p-5 flex flex-col gap-4 safe-pb text-xs">
            <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
              <h2 className="font-bold text-base">Herramientas de Duelo</h2>
              <button
                onClick={() => setToolsOpen(false)}
                className="px-3 py-1.5 rounded-lg bg-zinc-800 text-zinc-200"
              >
                Cerrar
              </button>
            </div>

            {/* Turno Activo Manual & Coin/Dice */}
            <div className="bg-zinc-950/70 border border-zinc-800 rounded-xl p-3 flex flex-col gap-2.5">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-zinc-300">Jugador en turno</span>
                <div className="flex gap-1.5">
                  {([0, 1] as const).map((p) => (
                    <button
                      key={p}
                      onClick={() => commitSession(setActivePlayer(session, p))}
                      className={`px-2.5 py-1 rounded-lg font-semibold ${
                        session.turn.activePlayer === p
                          ? 'bg-amber-500 text-zinc-950'
                          : 'bg-zinc-800 text-zinc-300'
                      }`}
                    >
                      J{p + 1}
                    </button>
                  ))}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2 pt-1">
                <button
                  onClick={() => {
                    audioEngineRef.current?.playRollSound(audioSettings.muted);
                    setCoinResult(Math.random() < 0.5 ? 'Cara' : 'Cruz');
                  }}
                  className="py-2 px-3 rounded-lg bg-zinc-800 hover:bg-zinc-700 font-semibold"
                >
                  🪙 Moneda {coinResult ? `· ${coinResult}` : ''}
                </button>
                <button
                  onClick={() => {
                    audioEngineRef.current?.playRollSound(audioSettings.muted);
                    setDiceResult(Math.floor(Math.random() * 6) + 1);
                  }}
                  className="py-2 px-3 rounded-lg bg-zinc-800 hover:bg-zinc-700 font-semibold"
                >
                  🎲 Dado D6 {diceResult ? `· ${diceResult}` : ''}
                </button>
              </div>
            </div>

            {/* Temporizador Opcional */}
            <div className="bg-zinc-950/70 border border-zinc-800 rounded-xl p-3 flex flex-col gap-2.5">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-zinc-300">Temporizador de ronda (opcional)</span>
                <button
                  onClick={() =>
                    commitSession({
                      ...session,
                      timer: setTimerEnabled(session.timer, !session.timer.enabled),
                    })
                  }
                  className={`px-2.5 py-1 rounded-lg font-semibold ${
                    session.timer.enabled
                      ? 'bg-emerald-600 text-white'
                      : 'bg-zinc-800 text-zinc-400'
                  }`}
                >
                  {session.timer.enabled ? 'Activo' : 'Desactivado'}
                </button>
              </div>
              {session.timer.enabled && (
                <div className="flex items-center justify-between gap-2">
                  <div className="flex gap-1">
                    {[40, 45, 50].map((min) => (
                      <button
                        key={min}
                        onClick={() =>
                          commitSession({
                            ...session,
                            timer: resetTimer(session.timer, min * 60),
                          })
                        }
                        className={`px-2 py-1 rounded bg-zinc-800 ${
                          session.timer.durationSec === min * 60 ? 'text-amber-400 font-bold' : ''
                        }`}
                      >
                        {min}m
                      </button>
                    ))}
                  </div>
                  <div className="flex gap-1.5">
                    <button
                      onClick={() =>
                        commitSession({
                          ...session,
                          timer: session.timer.running
                            ? pauseTimer(session.timer)
                            : startTimer(session.timer),
                        })
                      }
                      className="px-2.5 py-1 rounded bg-emerald-600 text-white font-semibold"
                    >
                      {session.timer.running ? 'Pausar' : 'Iniciar'}
                    </button>
                    <button
                      onClick={() =>
                        commitSession({ ...session, timer: resetTimer(session.timer) })
                      }
                      className="px-2.5 py-1 rounded bg-zinc-800 text-zinc-300"
                    >
                      Reset
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Audio & Delay */}
            <div className="bg-zinc-950/70 border border-zinc-800 rounded-xl p-3 flex flex-col gap-2.5">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-zinc-300">Sonidos y Delay de Daño</span>
                <button
                  onClick={() => commitAudio({ ...audioSettings, muted: !audioSettings.muted })}
                  className="px-2.5 py-1 rounded-lg bg-zinc-800 font-semibold"
                >
                  {audioSettings.muted ? '🔇 Silenciado' : '🔊 Activo'}
                </button>
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                <button
                  onClick={() => commitAudio({ ...audioSettings, damageMode: 'synth' })}
                  className={`py-1.5 rounded-lg font-semibold ${
                    audioSettings.damageMode === 'synth'
                      ? 'bg-amber-500 text-zinc-950'
                      : 'bg-zinc-800 text-zinc-300'
                  }`}
                >
                  Sintetizado (0 ms)
                </button>
                <button
                  disabled={!customAudioMeta}
                  onClick={() => commitAudio({ ...audioSettings, damageMode: 'custom' })}
                  className={`py-1.5 rounded-lg font-semibold disabled:opacity-40 ${
                    audioSettings.damageMode === 'custom'
                      ? 'bg-amber-500 text-zinc-950'
                      : 'bg-zinc-800 text-zinc-300'
                  }`}
                >
                  Audio propio
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <label className="flex flex-col gap-1 text-zinc-400">
                  Daño (synth)
                  <select
                    value={audioSettings.damagePreset}
                    onChange={(e) => {
                      const next = { ...audioSettings, damagePreset: e.target.value };
                      commitAudio(next);
                      audioEngineRef.current?.playDamage({ ...next, damageMode: 'synth' });
                    }}
                    className="bg-zinc-900 border border-zinc-700 rounded-lg px-2 py-1.5 text-zinc-200"
                  >
                    {DAMAGE_PRESETS.map((pr) => (
                      <option key={pr.id} value={pr.id}>
                        {pr.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-zinc-400">
                  Salud (synth)
                  <select
                    value={audioSettings.healPreset}
                    onChange={(e) => {
                      const next = { ...audioSettings, healPreset: e.target.value };
                      commitAudio(next);
                      audioEngineRef.current?.playHeal(next);
                    }}
                    className="bg-zinc-900 border border-zinc-700 rounded-lg px-2 py-1.5 text-zinc-200"
                  >
                    {HEAL_PRESETS.map((pr) => (
                      <option key={pr.id} value={pr.id}>
                        {pr.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <label className="flex flex-col gap-1 text-zinc-300 pt-1">
                <span>Subir audio de daño propio (≤ 5 MB, ≤ 10 s):</span>
                <input
                  type="file"
                  accept="audio/*"
                  onChange={(e) => {
                    void handleAudioUpload(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                  className="text-xs file:mr-2 file:py-1 file:px-2.5 file:rounded-lg file:border-0 file:bg-zinc-800 file:text-zinc-200"
                />
              </label>

              {customAudioMeta && (
                <div className="flex items-center justify-between text-zinc-400">
                  <span>
                    Actual: {customAudioMeta.fileName} ({customAudioMeta.durationSec}s)
                  </span>
                  <button
                    onClick={async () => {
                      await audioEngineRef.current?.removeCustomAudio();
                      setCustomAudioMeta(null);
                      commitAudio({ ...audioSettings, damageMode: 'synth' });
                    }}
                    className="text-rose-400 underline"
                  >
                    Quitar
                  </button>
                </div>
              )}

              {audioSettings.damageMode === 'custom' && (
                <label className="flex flex-col gap-1 text-zinc-300">
                  Delay visual tras iniciar audio: {(audioSettings.damageDelayMs / 1000).toFixed(1)} s
                  <input
                    type="range"
                    min={0}
                    max={3000}
                    step={100}
                    value={audioSettings.damageDelayMs}
                    onChange={(e) =>
                      commitAudio({ ...audioSettings, damageDelayMs: Number(e.target.value) })
                    }
                  />
                </label>
              )}

              {audioMsg && <p className="text-zinc-300">{audioMsg}</p>}
            </div>

            {/* Historial LP & Reinicio */}
            <div className="bg-zinc-950/70 border border-zinc-800 rounded-xl p-3 flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-zinc-300">
                  Historial LP ({session.history.length})
                </span>
                <button
                  disabled={session.history.length === 0}
                  onClick={handleUndo}
                  className="px-2.5 py-1 rounded bg-zinc-800 disabled:opacity-40 font-semibold"
                >
                  ↶ Deshacer
                </button>
              </div>
              <div className="max-h-28 overflow-y-auto flex flex-col gap-1 text-zinc-400">
                {session.history.length === 0 && <span>Sin cambios registrados.</span>}
                {[...session.history]
                  .reverse()
                  .slice(0, 15)
                  .map((h) => (
                    <div key={h.id} className="flex justify-between border-b border-zinc-900 pb-0.5">
                      <span>
                        T{h.turnNumber} {h.phase} · {h.player === 'both' ? 'Ambos' : `J${h.player + 1}`} (
                        {h.type})
                      </span>
                      <span className="tabular-nums text-zinc-200">
                        {h.player === 'both'
                          ? `${h.before[0]}/${h.before[1]} → 8000`
                          : `${h.before[h.player]} → ${h.after[h.player]}`}
                      </span>
                    </div>
                  ))}
              </div>
              {!confirmReset ? (
                <button
                  onClick={() => setConfirmReset(true)}
                  className="mt-1 py-2 rounded-xl bg-rose-950/60 border border-rose-700/50 text-rose-300 font-semibold"
                >
                  Reiniciar duelo (8000 LP)
                </button>
              ) : (
                <div className="grid grid-cols-2 gap-2 mt-1">
                  <button
                    onClick={() => setConfirmReset(false)}
                    className="py-2 rounded-xl bg-zinc-800 font-semibold"
                  >
                    Cancelar
                  </button>
                  <button
                    onClick={handleResetDuel}
                    className="py-2 rounded-xl bg-rose-600 text-white font-bold"
                  >
                    Confirmar reinicio
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
