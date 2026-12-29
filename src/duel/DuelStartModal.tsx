import { useEffect, useRef } from 'react';
import { SwordsIcon } from '../shell/Icons';
import type { DuelSessionState } from '../core/types';
import {
  dicePairSum,
  initialStartFlow,
  repeatStartDiceRound,
  type DicePair,
  type StartFlowState,
} from './duelUi';
import { duelSelectors } from './duelStore';
import { Dice3DView, ModalBackdrop, ModalHeader } from './duelPrimitives';

function PlayerDiceRow({
  name,
  pair,
  rollKey,
  active,
  rolling,
}: {
  name: string;
  pair: DicePair | null;
  rollKey: number;
  active: boolean;
  rolling: boolean;
}) {
  const values: DicePair = pair ?? [1, 6];
  return (
    <div
      aria-current={active ? 'true' : undefined}
      className={`rounded-2xl border px-3 py-2.5 ${
        active ? 'border-amber-400/70 bg-amber-500/10' : 'border-zinc-800 bg-zinc-950/60'
      }`}
    >
      <div className="flex items-center justify-between gap-3">
        <span className="min-w-0 truncate text-sm font-black text-slate-100">{name}</span>
        <span className="shrink-0 text-sm font-black tabular-nums text-amber-300">
          {pair ? `Suma: ${dicePairSum(pair)}` : rolling && active ? 'Rodando...' : 'Sin tirar'}
        </span>
      </div>
      <div className={`mt-1 flex justify-center gap-8 ${pair ? '' : 'opacity-40'}`}>
        <Dice3DView value={values[0]} rollKey={pair ? rollKey : 0} turnsOffset={0} small />
        <Dice3DView value={values[1]} rollKey={pair ? rollKey : 0} turnsOffset={1} small />
      </div>
      {pair && (
        <p className="text-center text-xs font-semibold tabular-nums text-slate-300">
          {pair[0]} + {pair[1]} = {dicePairSum(pair)}
        </p>
      )}
    </div>
  );
}

export function DuelStartModal({
  startFlow,
  onChange,
  onClose,
  session,
  runStartDiceRoll,
  finalizeStartDuel,
}: {
  startFlow: StartFlowState;
  onChange: (next: StartFlowState) => void;
  onClose: () => void;
  session: DuelSessionState;
  runStartDiceRoll: (player: 0 | 1) => unknown;
  finalizeStartDuel: (first: 0 | 1) => unknown;
}) {
  const names = [
    duelSelectors.playerLabel(session, 0),
    duelSelectors.playerLabel(session, 1),
  ] as const;
  const primaryRef = useRef<HTMLButtonElement | null>(null);
  const rolling = startFlow.step === 'roll' && startFlow.rolling;
  const focusKey = startFlow.step === 'roll' ? startFlow.turn : startFlow.step;

  useEffect(() => {
    primaryRef.current?.focus();
  }, [focusKey]);

  const status =
    startFlow.step === 'roll'
      ? startFlow.rolling
        ? `Rodando los dados de ${names[startFlow.turn]}...`
        : startFlow.turn === 0
          ? `Turno de ${names[0]}: tira dos dados.`
          : `${names[0]} sumó ${startFlow.rolls[0] ? dicePairSum(startFlow.rolls[0]) : 0}. Turno de ${names[1]}.`
      : startFlow.step === 'tie'
        ? `Empate a ${dicePairSum(startFlow.rolls[0])}. Se repite la tirada.`
        : startFlow.step === 'decide'
          ? `Ganó ${names[startFlow.winner]} con ${dicePairSum(startFlow.rolls[startFlow.winner])} contra ${dicePairSum(startFlow.rolls[startFlow.winner === 0 ? 1 : 0])}.`
          : '';

  return (
    <ModalBackdrop onClose={onClose} canDismiss={!rolling}>
      <div className="cyber-drawer w-full max-w-md border border-zinc-700 rounded-2xl p-5 flex flex-col gap-4 max-h-[calc(100dvh-1.5rem)] overflow-y-auto">
        <ModalHeader
          title="Iniciar Duelo"
          leading={<SwordsIcon className="w-5 h-5 text-amber-300" />}
          closeLabel="Cerrar inicio de duelo"
          onClose={onClose}
          closeDisabled={rolling}
        />

        {startFlow.step === 'confirm' ? (
          <div className="flex flex-col gap-4">
            <p className="text-sm text-slate-200">
              Hay un duelo en progreso. ¿Reiniciar LP a 8000, limpiar contadores y tirar los
              dados para decidir quién elige quién empieza?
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
                ref={primaryRef}
                type="button"
                onClick={() => onChange(initialStartFlow(false))}
                className="min-h-[44px] py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-black active:scale-95 transition"
              >
                Continuar
              </button>
            </div>
          </div>
        ) : (
          <>
            <p className="text-xs text-slate-300 text-center">
              Cada jugador tira dos dados. Gana la suma mayor; si empatan, se repite.
              {startFlow.round > 1 ? ` Ronda ${startFlow.round}.` : ''}
            </p>

            <div className="flex flex-col gap-2.5">
              {([0, 1] as const).map((idx) => (
                <PlayerDiceRow
                  key={idx}
                  name={names[idx]}
                  pair={startFlow.rolls[idx]}
                  rollKey={startFlow.rollKey}
                  active={startFlow.step === 'roll' && startFlow.turn === idx}
                  rolling={rolling}
                />
              ))}
            </div>

            <p
              role="status"
              aria-live="polite"
              className="text-center text-sm font-bold text-amber-200"
            >
              {status}
            </p>

            {startFlow.step === 'roll' && (
              <button
                ref={primaryRef}
                type="button"
                disabled={startFlow.rolling}
                onClick={() => runStartDiceRoll(startFlow.turn)}
                className="min-h-[48px] w-full rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 text-sm font-black active:scale-95 transition"
              >
                {startFlow.rolling ? 'Rodando...' : `Tirar dados de ${names[startFlow.turn]}`}
              </button>
            )}

            {startFlow.step === 'tie' && (
              <button
                ref={primaryRef}
                type="button"
                onClick={() => onChange(repeatStartDiceRound(startFlow))}
                className="min-h-[48px] w-full rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-sm font-black active:scale-95 transition"
              >
                Repetir tirada: empieza {names[0]}
              </button>
            )}

            {startFlow.step === 'decide' && (
              <div className="flex flex-col gap-2.5">
                <p className="text-center text-xs text-slate-300">
                  {names[startFlow.winner]} elige qué jugador va primero en el Turno 1:
                </p>
                <div className="grid grid-cols-2 gap-2.5 w-full">
                  {([0, 1] as const).map((idx) => (
                    <button
                      key={idx}
                      ref={idx === startFlow.winner ? primaryRef : undefined}
                      type="button"
                      onClick={() => finalizeStartDuel(idx)}
                      className={`min-h-[44px] py-2.5 rounded-xl font-black text-xs border transition active:scale-95 ${
                        startFlow.winner === idx
                          ? 'bg-amber-500 text-slate-950 border-amber-300'
                          : 'bg-zinc-900 border-zinc-700 text-slate-200 hover:bg-zinc-800'
                      }`}
                    >
                      Empieza {names[idx]}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </ModalBackdrop>
  );
}
