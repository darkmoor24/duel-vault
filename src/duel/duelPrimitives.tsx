import type React from 'react';
import { useRef, useState } from 'react';
import { CloseIcon, CoinIcon, CounterCrystalIcon } from '../shell/Icons';
import { CUBE_FACE_ROTATIONS, DieFaceSvg } from './duelUi';

const COIN_EDGE_SLICES = [-5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5] as const;

export function ModalBackdrop({
  onClose,
  canDismiss = true,
  zClass = 'z-50',
  children,
}: {
  onClose: () => void;
  canDismiss?: boolean;
  align?: 'center' | 'sheet';
  zClass?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      className={`fixed inset-0 ${zClass} bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4`}
      onClick={(e) => {
        if (canDismiss && e.target === e.currentTarget) onClose();
      }}
    >
      {children}
    </div>
  );
}

export function ModalHeader({
  title,
  leading,
  closeLabel,
  onClose,
  compact = false,
  closeDisabled = false,
}: {
  title: React.ReactNode;
  leading?: React.ReactNode;
  closeLabel: string;
  onClose: () => void;
  compact?: boolean;
  closeDisabled?: boolean;
}) {
  return (
    <div
      className={`w-full flex items-center justify-between ${
        compact ? '' : 'border-b border-zinc-800 pb-3'
      }`}
    >
      <div className="flex items-center gap-2 min-w-0">
        {leading}
        <h2 className="font-black text-sm sm:text-base text-slate-100 truncate">{title}</h2>
      </div>
      <button
        type="button"
        onClick={onClose}
        disabled={closeDisabled}
        aria-label={closeLabel}
        className="cyber-ring-btn-sm min-w-[44px] min-h-[44px] flex items-center justify-center shrink-0 active:scale-95 transition disabled:opacity-40"
      >
        <span className="w-9 h-9 rounded-full bg-zinc-900 flex items-center justify-center text-slate-300 hover:text-white">
          <CloseIcon className="w-4 h-4" />
        </span>
      </button>
    </div>
  );
}

export function ModalCloseButton({
  label,
  onClose,
}: {
  label: string;
  onClose: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClose}
      aria-label={label}
      className="cyber-ring-btn-sm"
    >
      <span className="w-8 h-8 rounded-full bg-slate-900 flex items-center justify-center text-slate-300">
        <CloseIcon className="w-4 h-4" />
      </span>
    </button>
  );
}

export function IconRingButton({
  id,
  onClick,
  label,
  disabled = false,
  iconColorClass = 'text-slate-200',
  rotationDeg = 0,
  children,
}: {
  id?: string;
  onClick: () => void;
  label: string;
  disabled?: boolean;
  iconColorClass?: string;
  rotationDeg?: number;
  children: React.ReactNode;
}) {
  return (
    <button
      id={id}
      type="button"
      disabled={disabled}
      onClick={onClick}
      aria-label={label}
      title={label}
      className="cyber-ring-btn-sm min-w-[44px] min-h-[44px] disabled:opacity-35 active:scale-95 transition"
    >
      <span
        className={`w-10 h-10 rounded-full bg-zinc-950/90 flex items-center justify-center ${iconColorClass}`}
      >
        <span
          data-rot={rotationDeg}
          className="inline-flex transition-transform duration-300"
        >
          {children}
        </span>
      </span>
    </button>
  );
}

export function useDragToTrigger(
  disabled: boolean,
  onTrigger: () => void,
  maxOffset = 46,
  threshold = 24,
) {
  const startRef = useRef<{ x: number; y: number } | null>(null);
  const [offset, setOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);

  const handlers = {
    onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => {
      if (disabled) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      startRef.current = { x: e.clientX, y: e.clientY };
      setDragging(true);
    },
    onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => {
      if (!startRef.current || disabled) return;
      const dx = Math.max(-maxOffset, Math.min(maxOffset, e.clientX - startRef.current.x));
      const dy = Math.max(-maxOffset, Math.min(maxOffset, e.clientY - startRef.current.y));
      setOffset({ x: dx, y: dy });
    },
    onPointerUp: () => {
      if (!startRef.current) return;
      const dist = Math.hypot(offset.x, offset.y);
      startRef.current = null;
      setDragging(false);
      setOffset({ x: 0, y: 0 });
      if (dist >= threshold && !disabled) {
        onTrigger();
      }
    },
    onPointerCancel: () => {
      startRef.current = null;
      setDragging(false);
      setOffset({ x: 0, y: 0 });
    },
  };

  return { offset, dragging, handlers };
}

export function Coin3DView({
  spinKey,
  face,
  sizeClass = 'w-28 h-28',
}: {
  spinKey: number;
  face: 'Cara' | 'Cruz';
  sizeClass?: string;
}) {
  return (
    <div
      key={spinKey}
      className={`coin-3d ${sizeClass} ${
        spinKey === 0 ? 'coin-idle' : face === 'Cara' ? 'animate-coin-cara' : 'animate-coin-cruz'
      }`}
    >
      <div className="coin-face coin-rim-gold flex flex-col items-center justify-center text-slate-950 font-black">
        <CoinIcon className="w-8 h-8" />
        <span className="text-xs tracking-[0.2em] uppercase mt-1">Cara</span>
      </div>
      {COIN_EDGE_SLICES.map((z) => (
        <div
          key={z}
          className="coin-edge-layer coin-edge-z"
          style={{ '--coin-edge-z': `${z}px` } as React.CSSProperties}
        />
      ))}
      <div className="coin-face coin-face-back coin-rim-silver flex flex-col items-center justify-center text-slate-950 font-black">
        <CounterCrystalIcon className="w-8 h-8" />
        <span className="text-xs tracking-[0.2em] uppercase mt-1">Cruz</span>
      </div>
    </div>
  );
}


export function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/** Dado 3D reutilizable: el del dock y los dos dados de inicio. */
export function Dice3DView({
  value,
  rollKey,
  turnsOffset = 0,
  dragOffset,
  dragging = false,
  small = false,
}: {
  value: number;
  rollKey: number;
  turnsOffset?: number;
  dragOffset?: { x: number; y: number };
  dragging?: boolean;
  small?: boolean;
}) {
  const turns = rollKey + turnsOffset;
  return (
    <div className="coin-stage flex flex-col items-center" aria-hidden="true">
      <div
        className={`dice-cube-3d dice-cube-transform ${small ? 'dice-cube-small' : ''} ${
          dragging ? 'drag-no-transition' : ''
        }`}
        style={
          {
            '--cube-rot-x': `${turns * 360 - (dragOffset?.y ?? 0) * 1.4}deg`,
            '--cube-rot-y': `${(turns + (turnsOffset % 2)) * 360 + (dragOffset?.x ?? 0) * 1.4}deg`,
            '--cube-face-rot': CUBE_FACE_ROTATIONS[value] ?? CUBE_FACE_ROTATIONS[1],
          } as React.CSSProperties
        }
      >
        {[1, 2, 3, 4, 5, 6].map((face) => (
          <div key={face} className={`dice-cube-face dice-face-${face}`}>
            <DieFaceSvg value={face} className={small ? 'w-12 h-12' : 'w-16 h-16'} />
          </div>
        ))}
      </div>
      <div
        key={`sh-${rollKey}-${turnsOffset}`}
        className="w-14 h-2.5 rounded-full bg-zinc-400/30 blur-[2px] mt-5 animate-dice-shadow"
      />
    </div>
  );
}
