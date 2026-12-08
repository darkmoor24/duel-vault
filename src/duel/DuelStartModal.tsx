import { SwordsIcon } from '../shell/Icons';
import type { DuelSessionState } from '../core/types';
import type { StartFlowState } from './duelUi';
import { duelSelectors } from './duelStore';
import { Coin3DView, ModalBackdrop, ModalHeader } from './duelPrimitives';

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
  const j1 = duelSelectors.playerLabel(session, 0);
  const j2 = duelSelectors.playerLabel(session, 1);

  return (
    <ModalBackdrop onClose={onClose} canDismiss={!startFlow.flipping}>
      <div className="cyber-drawer w-full max-w-md border border-zinc-700 rounded-2xl p-5 flex flex-col gap-4">
        <ModalHeader
          title="Iniciar Duelo"
          leading={<SwordsIcon className="w-5 h-5 text-amber-300" />}
          closeLabel="Cerrar inicio de duelo"
          onClose={onClose}
        />

        {startFlow.step === 'confirm' && (
          <div className="flex flex-col gap-4">
            <p className="text-sm text-slate-200">
              Hay un duelo en progreso. ¿Reiniciar LP a 8000, limpiar contadores y sortear quién inicia?
            </p>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] py-2.5 rounded-xl bg-zinc-900 border border-zinc-700 text-xs font-bold text-slate-300 active:scale-95 transition"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => onChange({ ...startFlow, step: 'call' })}
                className="min-h-[44px] py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-black active:scale-95 transition"
              >
                Continuar
              </button>
            </div>
          </div>
        )}

        {startFlow.step === 'call' && (
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-2">
              <span className="text-xs font-semibold text-slate-300">¿Quién canta la moneda?</span>
              <div className="grid grid-cols-2 gap-2">
                {([0, 1] as const).map((idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => onChange({ ...startFlow, caller: idx })}
                    className={`min-h-[44px] py-2 px-3 rounded-xl border text-xs font-bold transition active:scale-95 ${
                      startFlow.caller === idx
                        ? 'bg-amber-500/20 border-amber-400 text-amber-100'
                        : 'bg-zinc-900 border-zinc-800 text-slate-400'
                    }`}
                  >
                    {idx === 0 ? j1 : j2}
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
                className="min-h-[48px] py-3.5 rounded-xl cyber-medallion text-slate-950 font-black text-sm hover:brightness-105 active:scale-95 transition"
              >
                CARA
              </button>
              <button
                type="button"
                onClick={() => runStartDuelToss('Cruz', startFlow.caller)}
                className="min-h-[48px] py-3.5 rounded-xl bg-gradient-to-br from-slate-300 to-slate-500 border border-slate-200/70 text-slate-950 font-black text-sm hover:brightness-105 active:scale-95 transition"
              >
                CRUZ
              </button>
            </div>
          </div>
        )}

        {startFlow.step === 'result' && (
          <div className="flex flex-col items-center gap-4 py-1">
            <div className="coin-stage py-3">
              <Coin3DView
                spinKey={startFlow.flipKey}
                face={startFlow.outcome}
                sizeClass="w-24 h-24"
              />
            </div>

            {startFlow.flipping ? (
              <p className="text-sm font-bold text-amber-200">Lanzando moneda...</p>
            ) : (
              <>
                <div className="text-center">
                  <p className="text-base font-black text-amber-300">
                    Salió {startFlow.outcome.toUpperCase()} · ¡Ganó{' '}
                    {startFlow.winner === 0 ? j1 : j2}!
                  </p>
                  <p className="text-xs text-slate-300 mt-1">
                    El ganador elige qué jugador va primero en el Turno 1:
                  </p>
                </div>
                <div className="grid grid-cols-2 gap-2.5 w-full">
                  {([0, 1] as const).map((idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => finalizeStartDuel(idx)}
                      className={`min-h-[44px] py-2.5 rounded-xl font-black text-xs border transition active:scale-95 ${
                        startFlow.winner === idx
                          ? 'bg-amber-500 text-slate-950 border-amber-300'
                          : 'bg-zinc-900 border-zinc-700 text-slate-200 hover:bg-zinc-800'
                      }`}
                    >
                      Empieza {idx === 0 ? j1 : j2}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </ModalBackdrop>
  );
}
