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

export function DuelPhaseBar({
  session,
  duelActive,
  isLandscapeLayout,
  dpRemainingSec,
  playerTimersRemaining,
  onAdvancePhase,
}: {
  session: DuelSessionState;
  duelActive: boolean;
  isLandscapeLayout: boolean;
  dpRemainingSec: number;
  playerTimersRemaining: [number, number];
  onAdvancePhase: () => unknown;
}) {
  const isDp = session.turn.phase === 'DP';
  const fullPhase = PHASE_FULL_LABELS[session.turn.phase];

  return (
    <div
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
        {/* Larger Clean Turn & Phase Circle (NO inner player color) + Optional Global Player Clocks */}
        <div className={`flex items-center gap-2.5 ${isLandscapeLayout ? 'flex-col' : 'flex-row min-w-0'}`}>
          <div
            className="w-12 h-12 sm:w-14 sm:h-14 rounded-full border-2 border-zinc-500/75 bg-zinc-950/95 shadow-[0_0_16px_rgba(0,0,0,0.65)] flex flex-col items-center justify-center leading-tight shrink-0"
            title={`Turno ${session.turn.number} · ${fullPhase}`}
          >
            <span className="text-xs sm:text-sm font-black text-white tabular-nums">
              T{session.turn.number}
            </span>
            <span className="text-[9px] font-bold text-zinc-300 text-center px-1 leading-none">
              {session.turn.activePlayer === 0 ? 'J1' : 'J2'}
            </span>
          </div>

          <div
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

        {/* Single Cyclic Phase Button */}
        <button
          type="button"
          disabled={!duelActive}
          onClick={onAdvancePhase}
          aria-label="Siguiente fase"
          title="Siguiente fase"
          className="px-3.5 py-2 rounded-full bg-zinc-900 border border-zinc-600 hover:bg-zinc-800 disabled:opacity-35 text-slate-100 text-xs font-black tracking-wide flex items-center gap-1.5 shrink-0 active:scale-95 transition"
        >
          <span>Siguiente fase</span>
          <ChevronRightIcon className="w-4 h-4 text-amber-300" />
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
  dockRotation,
  onStartOrFinishDuel,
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
  dockRotation: 0 | 180;
  onStartOrFinishDuel: () => unknown;
  onCoin: () => unknown;
  onDice: () => unknown;
  onUndo: () => unknown;
  onReset: () => unknown;
  onOpenTools: () => unknown;
}) {
  return (
    <footer className="shrink-0 z-20 px-2 py-1.5">
      <div
        style={{ transform: dockRotation ? `rotate(${dockRotation}deg)` : undefined }}
        className="cyber-dock max-w-3xl mx-auto rounded-2xl px-2.5 py-1.5 flex items-center justify-between gap-1.5 overflow-x-auto no-scrollbar transition-transform duration-300"
      >
        {/* Iniciar Duelo -> Finalizar duelo */}
        <button
          type="button"
          onClick={onStartOrFinishDuel}
          className={`px-3 py-1.5 rounded-xl border text-xs font-black flex items-center gap-1.5 shrink-0 transition ${
            duelActive
              ? 'bg-rose-500/20 border-rose-400/50 hover:border-rose-300 text-rose-100'
              : 'bg-amber-500/20 border-amber-400/50 hover:border-amber-300 text-amber-100'
          }`}
        >
          <SwordsIcon className={`w-4 h-4 ${duelActive ? 'text-rose-300' : 'text-amber-300'}`} />
          <span>{duelActive ? 'Finalizar duelo' : 'Iniciar'}</span>
        </button>

        {/* Lanzar moneda & Lanzar dado */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onCoin}
            aria-label="Lanzar moneda"
            title="Lanzar moneda"
            className="cyber-ring-btn-sm"
          >
            <span className="w-9 h-9 rounded-full bg-zinc-950/90 flex items-center justify-center text-amber-300">
              <CoinIcon className="w-4 h-4" />
            </span>
          </button>

          <button
            type="button"
            onClick={onDice}
            aria-label="Lanzar dado"
            title="Lanzar dado"
            className="cyber-ring-btn-sm"
          >
            <span className="w-9 h-9 rounded-full bg-zinc-950/90 flex items-center justify-center text-slate-200">
              <DiceIcon className="w-4 h-4" />
            </span>
          </button>
        </div>

        {/* Undo & Reset */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            disabled={!duelActive || session.history.length === 0}
            onClick={() => onUndo()}
            aria-label="Deshacer"
            title="Deshacer"
            className="cyber-ring-btn-sm disabled:opacity-35"
          >
            <span className="w-9 h-9 rounded-full bg-zinc-950/90 flex items-center justify-center text-slate-200">
              <UndoIcon className="w-4 h-4" />
            </span>
          </button>

          <button
            type="button"
            disabled={!duelActive}
            onClick={() => onReset()}
            aria-label="Reiniciar LP"
            title="Reiniciar"
            className="cyber-ring-btn-sm disabled:opacity-35"
          >
            <span className="w-9 h-9 rounded-full bg-zinc-950/90 flex items-center justify-center text-rose-300">
              <ResetIcon className="w-4 h-4" />
            </span>
          </button>
        </div>

        {/* Mute + Opciones de Duelo */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => commitAudio({ ...audio, muted: !audio.muted })}
            aria-label={audio.muted ? 'Activar sonido' : 'Silenciar'}
            title={audio.muted ? 'Silenciado' : 'Sonido activo'}
            className="cyber-ring-btn-sm"
          >
            <span
              className={`w-9 h-9 rounded-full bg-zinc-950/90 flex items-center justify-center ${
                audio.muted ? 'text-rose-400' : 'text-emerald-300'
              }`}
            >
              {audio.muted ? <SoundOffIcon className="w-4 h-4" /> : <SoundOnIcon className="w-4 h-4" />}
            </span>
          </button>

          <button
            type="button"
            onClick={() => onOpenTools()}
            aria-label="Opciones de duelo"
            title="Opciones de duelo"
            className="px-3 h-9 rounded-full border bg-zinc-950/90 border-zinc-700 hover:border-zinc-500 text-slate-200 flex items-center gap-1.5 text-xs font-bold transition"
          >
            <ToolsSlidersIcon className="w-4 h-4 shrink-0 text-amber-300" />
            <span className="hidden sm:inline">Opciones</span>
          </button>
        </div>
      </div>
    </footer>
  );
}
