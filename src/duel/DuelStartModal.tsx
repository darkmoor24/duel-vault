import { CloseIcon, CoinIcon, CounterCrystalIcon, SwordsIcon } from '../shell/Icons';
import type { DuelSessionState } from '../core/types';
import type { StartFlowState } from './duelUi';

export function DuelStartModal({
  startFlow,
  onChange,
  onClose,
  session,
  runStartDuelToss,
  finalizeStartDuel,
}: {
  startFlow: StartFlowState;
  onChange: (next: StartFlowState) => void;
  onClose: () => void;
  session: DuelSessionState;
  runStartDuelToss: (side: 'Cara' | 'Cruz', caller: 0 | 1) => unknown;
  finalizeStartDuel: (first: 0 | 1) => unknown;
}) {
  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !startFlow.flipping) onClose();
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
            onClick={() => onClose()}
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
                onClick={() => onClose()}
                className="py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-xs font-bold text-slate-300"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => onChange({ ...startFlow, step: 'call' })}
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
                    onClick={() => onChange({ ...startFlow, caller: idx as 0 | 1 })}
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
                {[-3, -2, -1, 0, 1, 2, 3].map((z) => (
                  <div
                    key={z}
                    className="coin-edge-layer"
                    style={{ transform: `translateZ(${z}px)` }}
                  />
                ))}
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
  );
}
