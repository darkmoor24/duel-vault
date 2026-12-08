import { useRef, useState } from 'react';
import { CloseIcon, CoinIcon, CounterCrystalIcon, SwordsIcon } from '../shell/Icons';
import { CUBE_FACE_ROTATIONS, DieFaceSvg, type DuelSummaryStats } from './duelUi';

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
  const dragStartRef = useRef<{ x: number; y: number } | null>(null);
  const [dragOffset, setDragOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (coinFlipping) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStartRef.current = { x: e.clientX, y: e.clientY };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStartRef.current || coinFlipping) return;
    const dx = Math.max(-44, Math.min(44, e.clientX - dragStartRef.current.x));
    const dy = Math.max(-44, Math.min(44, e.clientY - dragStartRef.current.y));
    setDragOffset({ x: dx, y: dy });
  };

  const handlePointerUp = () => {
    if (!dragStartRef.current) return;
    const dist = Math.hypot(dragOffset.x, dragOffset.y);
    dragStartRef.current = null;
    setDragOffset({ x: 0, y: 0 });
    if (dist >= 24 && !coinFlipping) {
      onFlip();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="cyber-drawer w-full max-w-xs border border-zinc-700 rounded-2xl p-5 flex flex-col items-center gap-4">
        <div className="w-full flex items-center justify-between">
          <h2 className="font-black text-sm text-slate-100">Lanzar moneda</h2>
          <button
            type="button"
            onClick={() => onClose()}
            aria-label="Cerrar moneda"
            className="cyber-ring-btn-sm"
          >
            <span className="w-8 h-8 rounded-full bg-zinc-900 flex items-center justify-center text-slate-300">
              <CloseIcon className="w-4 h-4" />
            </span>
          </button>
        </div>

        <div
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          style={{
            transform: `translate3d(${dragOffset.x}px, ${dragOffset.y}px, 0) rotateX(${-dragOffset.y * 0.7}deg) rotateY(${dragOffset.x * 0.7}deg)`,
          }}
          className="coin-stage py-4 px-8 touch-none cursor-grab active:cursor-grabbing select-none transition-transform duration-150"
        >
          <div
            key={coinSpinKey}
            className={`coin-3d w-28 h-28 ${
              coinFace === 'Cara' ? 'animate-coin-cara' : 'animate-coin-cruz'
            }`}
          >
            <div className="coin-face coin-rim-gold flex flex-col items-center justify-center text-slate-950 font-black">
              <CoinIcon className="w-8 h-8" />
              <span className="text-xs tracking-[0.2em] uppercase mt-1">Cara</span>
            </div>
            {[-3, -2, -1, 0, 1, 2, 3].map((z) => (
              <div
                key={z}
                className="coin-edge-layer"
                style={{ transform: `translateZ(${z}px)` }}
              />
            ))}
            <div className="coin-face coin-face-back coin-rim-silver flex flex-col items-center justify-center text-slate-950 font-black">
              <CounterCrystalIcon className="w-8 h-8" />
              <span className="text-xs tracking-[0.2em] uppercase mt-1">Cruz</span>
            </div>
          </div>
        </div>

        <p className="text-sm font-black text-amber-300 h-5">
          {coinFlipping ? 'Girando...' : coinFace.toUpperCase()}
        </p>

        <p className="text-[11px] font-semibold text-slate-400 text-center">
          Arrastra la moneda para lanzar
        </p>
      </div>
    </div>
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
  const dragStartRef = useRef<{ x: number; y: number } | null>(null);
  const [dragOffset, setDragOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (diceRolling) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStartRef.current = { x: e.clientX, y: e.clientY };
    setDragging(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStartRef.current || diceRolling) return;
    const dx = Math.max(-48, Math.min(48, e.clientX - dragStartRef.current.x));
    const dy = Math.max(-48, Math.min(48, e.clientY - dragStartRef.current.y));
    setDragOffset({ x: dx, y: dy });
  };

  const handlePointerUp = () => {
    if (!dragStartRef.current) return;
    const dist = Math.hypot(dragOffset.x, dragOffset.y);
    dragStartRef.current = null;
    setDragging(false);
    setDragOffset({ x: 0, y: 0 });
    if (dist >= 24 && !diceRolling) {
      onRoll();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="cyber-drawer w-full max-w-xs border border-zinc-700 rounded-2xl p-5 flex flex-col items-center gap-4">
        <div className="w-full flex items-center justify-between">
          <h2 className="font-black text-sm text-slate-100">Lanzar dado - 6 caras</h2>
          <button
            type="button"
            onClick={() => onClose()}
            aria-label="Cerrar dado"
            className="cyber-ring-btn-sm"
          >
            <span className="w-8 h-8 rounded-full bg-zinc-900 flex items-center justify-center text-slate-300">
              <CloseIcon className="w-4 h-4" />
            </span>
          </button>
        </div>

        <div
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          style={{
            transform: `translate3d(${dragOffset.x}px, ${dragOffset.y}px, 0)`,
          }}
          className="coin-stage flex flex-col items-center py-5 px-10 touch-none cursor-grab active:cursor-grabbing select-none transition-transform duration-150"
        >
          <div
            className="dice-cube-3d"
            style={{
              transition: dragging ? 'none' : undefined,
              transform: `rotateX(${diceRollKey * 360 - dragOffset.y * 1.4}deg) rotateY(${diceRollKey * 360 + dragOffset.x * 1.4}deg) ${
                CUBE_FACE_ROTATIONS[diceValue] ?? CUBE_FACE_ROTATIONS[1]
              }`,
            }}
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

        <p className="text-sm font-black text-amber-300 h-5">
          {diceRolling ? 'Rodando...' : `Resultado: ${diceValue}`}
        </p>

        <p className="text-[11px] font-semibold text-slate-400 text-center">
          Arrastra el dado para lanzar
        </p>
      </div>
    </div>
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
    <div
      className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="cyber-drawer w-full max-w-sm border border-cyan-400/35 rounded-2xl p-5 flex flex-col gap-4">
        <div className="flex items-center justify-between border-b border-cyan-400/15 pb-3">
          <div className="flex items-center gap-2">
            <SwordsIcon className="w-5 h-5 text-amber-300" />
            <h2 className="font-black text-base text-white">Resumen del Duelo</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar resumen"
            className="cyber-ring-btn-sm"
          >
            <span className="w-8 h-8 rounded-full bg-slate-900 flex items-center justify-center text-slate-300">
              <CloseIcon className="w-4 h-4" />
            </span>
          </button>
        </div>

        <div className="cyber-card rounded-xl p-3.5 flex flex-col gap-2 text-xs">
          <div className="flex items-center justify-between">
            <span className="text-slate-300 font-semibold">Turnos jugados</span>
            <span className="font-black text-cyan-200 tabular-nums">{summary.turns}</span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-slate-300 font-semibold">Estado</span>
            <span className="font-black text-amber-300">{winnerLabel}</span>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5 text-xs">
          {[0, 1].map((idx) => (
            <div key={idx} className="cyber-card rounded-xl p-3 flex flex-col gap-1">
              <span className="font-black text-cyan-200 truncate">{idx === 0 ? j1 : j2}</span>
              <span className="text-slate-300 tabular-nums">LP: {summary.lp[idx]}</span>
              <span className="text-rose-300 tabular-nums">Daño: -{summary.damageTaken[idx]}</span>
              <span className="text-emerald-300 tabular-nums">Salud: +{summary.healingDone[idx]}</span>
            </div>
          ))}
        </div>

        <button
          type="button"
          onClick={onClose}
          className="w-full py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-black"
        >
          Cerrar y reiniciar panel
        </button>
      </div>
    </div>
  );
}

export function ConfirmModal({
  confirmAction,
  onCancel,
  onConfirm,
}: {
  confirmAction: 'undo' | 'reset';
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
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
            onClick={() => onCancel()}
            className="py-2 rounded-xl bg-slate-900 border border-slate-700 text-xs font-bold text-slate-300"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={`py-2 rounded-xl text-xs font-black text-white ${
              confirmAction === 'reset' ? 'bg-rose-600 hover:bg-rose-500' : 'bg-cyan-600 hover:bg-cyan-500'
            }`}
          >
            Confirmar
          </button>
        </div>
      </div>
    </div>
  );
}
