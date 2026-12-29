import type React from 'react';
import {
  ChevronRightIcon,
  CoinIcon,
  DiceIcon,
  ResetIcon,
  SoundOffIcon,
  SoundOnIcon,
  SwordsIcon,
  TimerIcon,
  ToolsSlidersIcon,
  UndoIcon,
} from '../shell/Icons';
import type { DuelAudioSettings, DuelSessionState } from '../core/types';
import { PHASE_FULL_LABELS, formatTimerClock } from './duelUi';
import { IconRingButton } from './duelPrimitives';

/** One cluster of dock buttons (coin/dice, undo/reset, mute/options). */
function DockGroup({ children }: { children: React.ReactNode }) {
  return <div className="flex items-center gap-1.5 shrink-0">{children}</div>;
}

export function DuelPhaseBar({
  session,
  duelActive,
  isLandscapeLayout,
  dpRemainingSec,
  playerTimersRemaining,
  onAdvancePhase,
  onStartOrFinishDuel,
}: {
  session: DuelSessionState;
  duelActive: boolean;
  isLandscapeLayout: boolean;
  dpRemainingSec: number;
  playerTimersRemaining: [number, number];
  onAdvancePhase: () => unknown;
  onStartOrFinishDuel: () => unknown;
}) {
  const isDp = session.turn.phase === 'DP';
  const fullPhase = PHASE_FULL_LABELS[session.turn.phase];

  return (
    <div
      id="duel-phase-bar"
      className={`relative z-20 shrink-0 flex items-center justify-center ${
        isLandscapeLayout
          ? 'w-28 md:w-32 flex-col py-3 px-2 bg-zinc-950/90 border-x border-zinc-800'
          : 'min-h-14 w-full flex-row px-3 py-1.5 bg-zinc-950/90 border-y border-zinc-800'
      }`}
    >
      {/* Decorative beam */}
      <div
        className={`pointer-events-none absolute ${
          isLandscapeLayout
            ? 'inset-y-0 left-1/2 -translate-x-1/2 cyber-beam-v'
            : 'inset-x-0 top-1/2 -translate-y-1/2 cyber-beam-h'
        }`}
      />

      <div
        className={`relative z-10 flex items-center gap-2 ${
          isLandscapeLayout ? 'flex-col justify-center text-center' : 'flex-row w-full justify-between'
        }`}
      >
        {/* Large Turn & Phase Medallion Button (Start / Finish Duel) */}
        <div className={`flex items-center gap-2.5 ${isLandscapeLayout ? 'flex-col' : 'flex-row min-w-0'}`}>
          <button
            id="duel-turn-circle"
            type="button"
            onClick={onStartOrFinishDuel}
            aria-label={duelActive ? 'Finalizar duelo' : 'Iniciar duelo'}
            title={duelActive ? `Finalizar duelo · Turno ${session.turn.number} · ${fullPhase}` : 'Iniciar duelo'}
            className={`w-24 h-24 sm:w-28 sm:h-28 ${
              isLandscapeLayout ? '-mx-4' : '-my-4'
            } relative z-30 rounded-full border-2 bg-zinc-950 shadow-[0_0_24px_rgba(0,0,0,0.85)] flex flex-col items-center justify-center leading-tight shrink-0 active:scale-95 transition ${
              duelActive
                ? 'border-zinc-400/80 hover:border-rose-400/80'
                : 'border-amber-400/70 hover:border-amber-300'
            }`}
          >
            {duelActive ? (
              <>
                <span className="text-2xl sm:text-3xl font-black text-white tabular-nums">
                  T{session.turn.number}
                </span>
                <span className="text-sm sm:text-base font-bold text-amber-300 text-center px-1 leading-none mt-0.5">
                  {session.turn.activePlayer === 0 ? 'J1' : 'J2'}
                </span>
              </>
            ) : (
              <>
                <SwordsIcon className="w-8 h-8 text-amber-300" />
                <span className="text-xs sm:text-sm font-black tracking-wider uppercase text-amber-200 mt-0.5">
                  Iniciar
                </span>
              </>
            )}
          </button>

          <div
            id="duel-phase-status"
            className={`flex flex-col px-2.5 py-1 rounded-lg bg-zinc-950/95 border border-zinc-800/80 ${
              isLandscapeLayout ? 'items-center' : 'items-start min-w-0'
            }`}
          >
            <span className="text-xs sm:text-sm font-black tracking-wide text-slate-100 truncate">
              {duelActive ? fullPhase : 'Listo para duelo'}
            </span>
            <div className="flex items-center gap-1.5 flex-wrap">
              {duelActive && isDp && (
                <span className="px-2 py-0.5 rounded-full bg-amber-500/20 border border-amber-400/50 text-amber-200 text-[10px] font-black tabular-nums">
                  {dpRemainingSec}s
                </span>
              )}
              {session.timer.enabled && (
                <span
                  className="px-2 py-0.5 rounded-full border border-zinc-700 bg-zinc-900 text-zinc-200 text-[10px] font-black tabular-nums flex items-center gap-1.5"
                  title="Tiempo global por jugador"
                >
                  <TimerIcon className="w-3 h-3 text-amber-300 shrink-0" />
                  <span className={session.turn.activePlayer === 0 && duelActive ? 'text-amber-300' : 'text-zinc-400'}>
                    J1 {formatTimerClock(playerTimersRemaining[0])}
                  </span>
                  <span className="text-zinc-600">·</span>
                  <span className={session.turn.activePlayer === 1 && duelActive ? 'text-amber-300' : 'text-zinc-400'}>
                    J2 {formatTimerClock(playerTimersRemaining[1])}
                  </span>
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Single Cyclic Phase Button (Mobile 44px touch target) */}
        <button
          id="duel-next-phase-btn"
          type="button"
          disabled={!duelActive}
          onClick={onAdvancePhase}
          aria-label="Siguiente fase"
          title="Siguiente fase"
          className="min-h-[56px] px-6 py-3.5 rounded-full bg-zinc-900 border border-zinc-600 hover:bg-zinc-800 disabled:opacity-35 text-slate-100 text-base sm:text-lg font-black tracking-wide flex items-center gap-2 shrink-0 active:scale-95 transition"
        >
          <span>Siguiente fase</span>
          <ChevronRightIcon className="w-6 h-6 text-amber-300" />
        </button>
      </div>
    </div>
  );
}

export function DuelDock({
  session,
  audio,
  commitAudio,
  duelActive,
  dockIconRotation,
  onCoin,
  onDice,
  onUndo,
  onReset,
  onOpenTools,
}: {
  session: DuelSessionState;
  audio: DuelAudioSettings;
  commitAudio: (next: DuelAudioSettings) => void;
  duelActive: boolean;
  dockIconRotation: 0 | 90 | 180 | 270;
  onCoin: () => unknown;
  onDice: () => unknown;
  onUndo: () => unknown;
  onReset: () => unknown;
  onOpenTools: () => unknown;
}) {
  return (
    <footer id="duel-dock" className="shrink-0 z-20 px-3 pt-1.5 pb-4 sm:py-2 flex justify-center">
      <div className="cyber-dock inline-flex items-center gap-1.5 rounded-2xl px-2 py-1.5 overflow-x-auto no-scrollbar max-w-full">

        {/* Lanzar moneda & Lanzar dado */}
        <DockGroup>
          <IconRingButton
            id="duel-coin-btn"
            onClick={() => onCoin()}
            label="Lanzar moneda"
            iconColorClass="text-amber-300"
            rotationDeg={dockIconRotation}
          >
            <CoinIcon className="w-4 h-4" />
          </IconRingButton>
          <IconRingButton
            id="duel-dice-btn"
            onClick={() => onDice()}
            label="Lanzar dado"
            rotationDeg={dockIconRotation}
          >
            <DiceIcon className="w-4 h-4" />
          </IconRingButton>
        </DockGroup>

        {/* Undo & Reset */}
        <DockGroup>
          <IconRingButton
            id="duel-undo-btn"
            onClick={() => onUndo()}
            label="Deshacer"
            disabled={!duelActive || session.history.length === 0}
            rotationDeg={dockIconRotation}
          >
            <UndoIcon className="w-4 h-4" />
          </IconRingButton>
          <IconRingButton
            id="duel-reset-btn"
            onClick={() => onReset()}
            label="Reiniciar LP"
            disabled={!duelActive}
            iconColorClass="text-rose-300"
            rotationDeg={dockIconRotation}
          >
            <ResetIcon className="w-4 h-4" />
          </IconRingButton>
        </DockGroup>

        {/* Mute + Opciones de Duelo */}
        <DockGroup>
          <IconRingButton
            id="duel-mute-btn"
            onClick={() => commitAudio({ ...audio, muted: !audio.muted })}
            label={audio.muted ? 'Activar sonido' : 'Silenciar'}
            iconColorClass={audio.muted ? 'text-rose-400' : 'text-emerald-300'}
            rotationDeg={dockIconRotation}
          >
            {audio.muted ? <SoundOffIcon className="w-4 h-4" /> : <SoundOnIcon className="w-4 h-4" />}
          </IconRingButton>
          <IconRingButton
            id="duel-options-btn"
            onClick={() => onOpenTools()}
            label="Opciones de duelo"
            iconColorClass="text-amber-300"
            rotationDeg={dockIconRotation}
          >
            <ToolsSlidersIcon className="w-4 h-4 shrink-0" />
          </IconRingButton>
        </DockGroup>
      </div>
    </footer>
  );
}
