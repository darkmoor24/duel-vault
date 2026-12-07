import { CloseIcon, CoinIcon, CounterCrystalIcon } from '../shell/Icons';
import { DieFaceSvg } from './duelUi';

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
  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="cyber-drawer w-full max-w-xs border border-cyan-400/30 rounded-2xl p-5 flex flex-col items-center gap-4">
        <div className="w-full flex items-center justify-between">
          <h2 className="font-black text-sm text-slate-100">Moneda 3D</h2>
          <button
            type="button"
            onClick={() => onClose()}
            aria-label="Cerrar moneda"
            className="cyber-ring-btn-sm"
          >
            <span className="w-8 h-8 rounded-full bg-slate-900 flex items-center justify-center text-slate-300">
              <CloseIcon className="w-4 h-4" />
            </span>
          </button>
        </div>

        <div className="coin-stage py-3">
          <div
            key={coinSpinKey}
            className={`coin-3d w-24 h-24 ${
              coinFace === 'Cara' ? 'animate-coin-cara' : 'animate-coin-cruz'
            }`}
          >
            <div className="coin-face cyber-gold-coin flex flex-col items-center justify-center text-slate-950 font-black">
              <CoinIcon className="w-7 h-7" />
              <span className="text-xs tracking-wider uppercase mt-0.5">Cara</span>
            </div>
            <div className="coin-face coin-face-back bg-gradient-to-br from-cyan-300 to-blue-700 border-2 border-cyan-100/75 shadow-[0_0_20px_rgba(34,211,238,0.65)] flex flex-col items-center justify-center text-slate-950 font-black">
              <CounterCrystalIcon className="w-7 h-7" />
              <span className="text-xs tracking-wider uppercase mt-0.5">Cruz</span>
            </div>
          </div>
        </div>

        <p className="text-sm font-black text-amber-300 h-5">
          {coinFlipping ? 'Girando...' : coinFace.toUpperCase()}
        </p>

        <button
          type="button"
          disabled={coinFlipping}
          onClick={onFlip}
          className="w-full py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-black text-xs"
        >
          Lanzar de nuevo
        </button>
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
  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="cyber-drawer w-full max-w-xs border border-cyan-400/30 rounded-2xl p-5 flex flex-col items-center gap-4">
        <div className="w-full flex items-center justify-between">
          <h2 className="font-black text-sm text-slate-100">Dado D6</h2>
          <button
            type="button"
            onClick={() => onClose()}
            aria-label="Cerrar dado"
            className="cyber-ring-btn-sm"
          >
            <span className="w-8 h-8 rounded-full bg-slate-900 flex items-center justify-center text-slate-300">
              <CloseIcon className="w-4 h-4" />
            </span>
          </button>
        </div>

        <div className="flex flex-col items-center py-3">
          <div key={diceRollKey} className="animate-dice-bounce">
            <DieFaceSvg value={diceValue} />
          </div>
          <div
            key={`sh-${diceRollKey}`}
            className="w-12 h-2.5 rounded-full bg-cyan-400/30 blur-[2px] mt-3 animate-dice-shadow"
          />
        </div>

        <p className="text-sm font-black text-cyan-200 h-5">
          {diceRolling ? 'Rodando...' : `Resultado: ${diceValue}`}
        </p>

        <button
          type="button"
          disabled={diceRolling}
          onClick={onRoll}
          className="w-full py-2.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 disabled:opacity-50 text-slate-950 font-black text-xs"
        >
          Lanzar dado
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
