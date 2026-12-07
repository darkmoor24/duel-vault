import {
  ChevronRightIcon,
  CoinIcon,
  DiceIcon,
  FlipOrientationIcon,
  ResetIcon,
  SoundOffIcon,
  SoundOnIcon,
  SwordsIcon,
  ToolsSlidersIcon,
  UndoIcon,
} from '../shell/Icons';
import type { DuelAudioSettings, DuelPhase, DuelSessionState } from '../core/types';
import { DUEL_PHASES } from './engine';
import { formatTimerClock } from './duelUi';

export function DuelPhaseBar({
  session,
  isLandscapeLayout,
  dpRemainingSec,
  onSelectPhase,
  onAdvancePhase,
  onEndTurn,
}: {
  session: DuelSessionState;
  isLandscapeLayout: boolean;
  dpRemainingSec: number;
  onSelectPhase: (phase: DuelPhase) => unknown;
  onAdvancePhase: () => unknown;
  onEndTurn: () => unknown;
}) {
  const isDp = session.turn.phase === 'DP';
  const activeColor = session.players[session.turn.activePlayer].barColor;
  return (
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
                onClick={() => onSelectPhase(phase)}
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
            onClick={onAdvancePhase}
            aria-label="Siguiente fase"
            title="Siguiente fase"
            className="px-2 py-1 rounded-lg bg-slate-900 border border-cyan-400/35 text-cyan-200 hover:bg-cyan-500/20 text-[10px] font-bold flex items-center gap-0.5"
          >
            <span className="hidden sm:inline">Fase</span>
            <ChevronRightIcon className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onEndTurn}
            className="px-2 py-1 rounded-lg bg-amber-500/20 border border-amber-400/45 text-amber-200 hover:bg-amber-500/30 text-[10px] font-black tracking-wide"
          >
            Fin
          </button>
        </div>
      </div>
    </div>
  );
}

export function DuelDock({
  session,
  audio,
  commitAudio,
  isLandscapeLayout,
  flipTopPlayer,
  timerRemainingSec,
  onStartDuel,
  onCoin,
  onDice,
  onUndo,
  onReset,
  onToggleFlip,
  onOpenTools,
}: {
  session: DuelSessionState;
  audio: DuelAudioSettings;
  commitAudio: (next: DuelAudioSettings) => void;
  isLandscapeLayout: boolean;
  flipTopPlayer: boolean;
  timerRemainingSec: number;
  onStartDuel: () => unknown;
  onCoin: () => unknown;
  onDice: () => unknown;
  onUndo: () => unknown;
  onReset: () => unknown;
  onToggleFlip: () => unknown;
  onOpenTools: () => unknown;
}) {
  return (
    <footer className="shrink-0 z-20 px-2 py-1.5">
      <div className="cyber-dock max-w-3xl mx-auto rounded-2xl px-2 py-1.5 flex items-center justify-between gap-1 overflow-x-auto no-scrollbar">
        {/* Iniciar Duelo */}
        <button
          type="button"
          onClick={onStartDuel}
          className="px-2.5 py-1.5 rounded-xl bg-gradient-to-r from-cyan-500/25 to-amber-500/25 border border-cyan-400/45 hover:border-amber-300/70 text-cyan-100 text-xs font-black flex items-center gap-1.5 shrink-0 transition"
        >
          <SwordsIcon className="w-4 h-4 text-amber-300" />
          <span>Iniciar</span>
        </button>

        {/* Moneda 3D & Dado 3D */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onCoin}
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
            onClick={onDice}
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
            onClick={() => onUndo()}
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
            onClick={() => onReset()}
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
              onClick={() => onToggleFlip()}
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
            onClick={() => onOpenTools()}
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
  );
}
