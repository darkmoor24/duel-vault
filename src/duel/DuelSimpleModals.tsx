import type React from 'react';
import { SwordsIcon } from '../shell/Icons';
import { CUBE_FACE_ROTATIONS, DieFaceSvg, type DuelSummaryStats } from './duelUi';
import { Coin3DView, ModalBackdrop, ModalHeader, useDragToTrigger } from './duelPrimitives';

/** Shared frame for the coin / dice drag-to-throw modals: header, stage, status, hint. */
function RandomizerShell({
  title,
  closeLabel,
  onClose,
  status,
  hint,
  children,
}: {
  title: string;
  closeLabel: string;
  onClose: () => void;
  status: string;
  hint: string;
  children: React.ReactNode;
}) {
  return (
    <ModalBackdrop onClose={onClose}>
      <div className="cyber-drawer w-full max-w-xs border border-zinc-700 rounded-2xl p-5 flex flex-col items-center gap-4">
        <ModalHeader title={title} closeLabel={closeLabel} onClose={onClose} compact />
        {children}
        <p className="text-sm font-black text-amber-300 h-5">{status}</p>
        <p className="text-[11px] font-semibold text-slate-400 text-center">{hint}</p>
      </div>
    </ModalBackdrop>
  );
}

export function CoinModal({
  onClose,
  coinSpinKey,
  coinFace,
  coinFlipping,
  onFlip,
}: {
  onClose: () => void;
  coinSpinKey: number;
  coinFace: 'Cara' | 'Cruz';
  coinFlipping: boolean;
  onFlip: () => void;
}) {
  const { offset, handlers } = useDragToTrigger(coinFlipping, onFlip, 44);

  return (
    <RandomizerShell
      title="Lanzar moneda"
      closeLabel="Cerrar moneda"
      onClose={onClose}
      status={coinFlipping ? 'Girando...' : coinSpinKey === 0 ? '' : coinFace.toUpperCase()}
      hint="Arrastra la moneda para lanzar"
    >
      <div
        {...handlers}
        className="coin-stage py-5 px-10 touch-none cursor-grab active:cursor-grabbing select-none"
      >
        <div
          className="coin-drag-rig coin-drag-transform"
          style={
            {
              '--drag-x': `${offset.x}px`,
              '--drag-y': `${offset.y}px`,
              '--drag-rot-x': `${-offset.y * 1.1}deg`,
              '--drag-rot-y': `${offset.x * 1.1}deg`,
            } as React.CSSProperties
          }
        >
          <Coin3DView spinKey={coinSpinKey} face={coinFace} />
        </div>
      </div>
    </RandomizerShell>
  );
}

export function DiceModal({
  onClose,
  diceRollKey,
  diceValue,
  diceRolling,
  onRoll,
}: {
  onClose: () => void;
  diceRollKey: number;
  diceValue: number;
  diceRolling: boolean;
  onRoll: () => void;
}) {
  const { offset, dragging, handlers } = useDragToTrigger(diceRolling, onRoll, 48);

  return (
    <RandomizerShell
      title="Lanzar dado - 6 caras"
      closeLabel="Cerrar dado"
      onClose={onClose}
      status={diceRolling ? 'Rodando...' : diceRollKey === 0 ? '' : `Resultado: ${diceValue}`}
      hint="Arrastra el dado para lanzar"
    >
      <div
        {...handlers}
        className="coin-stage flex flex-col items-center py-5 px-10 touch-none cursor-grab active:cursor-grabbing select-none"
      >
        <div
          className={`coin-drag-rig dice-drag-transform flex flex-col items-center ${
            dragging ? 'drag-no-transition' : ''
          }`}
          style={
            {
              '--drag-x': `${offset.x}px`,
              '--drag-y': `${offset.y}px`,
            } as React.CSSProperties
          }
        >
          <div
            className={`dice-cube-3d dice-cube-transform ${dragging ? 'drag-no-transition' : ''}`}
            style={
              {
                '--cube-rot-x': `${diceRollKey * 360 - offset.y * 1.4}deg`,
                '--cube-rot-y': `${diceRollKey * 360 + offset.x * 1.4}deg`,
                '--cube-face-rot': CUBE_FACE_ROTATIONS[diceValue] ?? CUBE_FACE_ROTATIONS[1],
              } as React.CSSProperties
            }
          >
            {[1, 2, 3, 4, 5, 6].map((face) => (
              <div key={face} className={`dice-cube-face dice-face-${face}`}>
                <DieFaceSvg value={face} />
              </div>
            ))}
          </div>
          <div
            key={`sh-${diceRollKey}`}
            className="w-14 h-2.5 rounded-full bg-zinc-400/30 blur-[2px] mt-5 animate-dice-shadow"
          />
        </div>
      </div>
    </RandomizerShell>
  );
}

export function DuelSummaryModal({
  summary,
  names,
  onClose,
}: {
  summary: DuelSummaryStats;
  names: [string, string];
  onClose: () => void;
}) {
  const j1 = names[0] || 'J1';
  const j2 = names[1] || 'J2';
  const winnerLabel =
    summary.lp[0] === summary.lp[1]
      ? 'Empate en LP'
      : summary.lp[0] > summary.lp[1]
        ? `Ventaja: ${j1}`
        : `Ventaja: ${j2}`;

  return (
    <ModalBackdrop onClose={onClose}>
      <div className="cyber-drawer w-full max-w-sm border border-zinc-700 rounded-2xl p-5 flex flex-col gap-4">
        <ModalHeader
          title="Resumen del Duelo"
          leading={<SwordsIcon className="w-5 h-5 text-amber-300" />}
          closeLabel="Cerrar resumen"
          onClose={onClose}
        />

        <div className="cyber-card rounded-xl p-3.5 flex flex-col gap-2 text-xs">
          <div className="flex items-center justify-between">
            <span className="text-slate-300 font-semibold">Turnos jugados</span>
            <span className="font-black text-slate-100 tabular-nums">{summary.turns}</span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-slate-300 font-semibold">Estado</span>
            <span className="font-black text-amber-300">{winnerLabel}</span>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5 text-xs">
          {[0, 1].map((idx) => (
            <div key={idx} className="cyber-card rounded-xl p-3 flex flex-col gap-1">
              <span className="font-black text-slate-100 truncate">{idx === 0 ? j1 : j2}</span>
              <span className="text-slate-300 tabular-nums">LP: {summary.lp[idx]}</span>
              <span className="text-rose-300 tabular-nums">Daño: -{summary.damageTaken[idx]}</span>
              <span className="text-emerald-300 tabular-nums">Salud: +{summary.healingDone[idx]}</span>
            </div>
          ))}
        </div>

        <button
          type="button"
          onClick={onClose}
          className="min-h-[44px] w-full py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-black active:scale-95 transition"
        >
          Cerrar y reiniciar panel
        </button>
      </div>
    </ModalBackdrop>
  );
}

const CONFIRM_COPY: Record<'undo' | 'reset' | 'finish', { title: string; body: string }> = {
  undo: {
    title: 'Deshacer última acción',
    body: '¿Revertir los LP al estado inmediatamente anterior?',
  },
  finish: {
    title: 'Finalizar duelo',
    body: 'Ningún jugador ha llegado a 0 LP. ¿Deseas finalizar el duelo actual y ver el resumen?',
  },
  reset: {
    title: 'Reiniciar marcador',
    body: '¿Restablecer ambos jugadores a 8000 LP, contadores en 0 y Turno 1 (DP)?',
  },
};

export function ConfirmModal({
  confirmAction,
  onCancel,
  onConfirm,
}: {
  confirmAction: 'undo' | 'reset' | 'finish';
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { title, body } = CONFIRM_COPY[confirmAction];

  return (
    <ModalBackdrop onClose={onCancel}>
      <div className="cyber-drawer w-full max-w-xs border border-zinc-700 rounded-2xl p-5 flex flex-col gap-4">
        <h2 className="font-black text-base text-white">{title}</h2>
        <p className="text-xs text-slate-300">{body}</p>
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="min-h-[44px] py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-xs font-bold text-slate-300 active:scale-95 transition"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={`min-h-[44px] py-2 rounded-xl text-xs font-black text-white active:scale-95 transition ${
              confirmAction === 'undo'
                ? 'bg-amber-600 hover:bg-amber-500'
                : 'bg-rose-600 hover:bg-rose-500'
            }`}
          >
            Confirmar
          </button>
        </div>
      </div>
    </ModalBackdrop>
  );
}
