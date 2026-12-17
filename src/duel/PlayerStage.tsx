import type React from 'react';
import { useEffect, useState } from 'react';
import {
  CheckIcon,
  CounterCrystalIcon,
  EditPencilIcon,
  MinusIcon,
  PlusIcon,
} from '../shell/Icons';
import type { DuelSessionState } from '../core/types';
import type {
  CombatVfxState,
  CounterSparkState,
  DamageVfxId,
  HealVfxId,
} from './duelUi';
import { CombatVfxOverlay, PersistentDamageCracks } from './CombatVfxOverlay';

export interface PlayerStageProps {
  idx: 0 | 1;
  session: DuelSessionState;
  duelActive: boolean;
  lpValue: number;
  isShortViewport: boolean;
  contentRotation: 0 | 90 | 180 | 270;
  activeVfx: CombatVfxState | null | undefined;
  damageVfx: DamageVfxId;
  healVfx: HealVfxId;
  spark: CounterSparkState | null | undefined;
  shaking: boolean;
  onOpenLp: () => void;
  onOpenProfile: (e: React.MouseEvent) => void;
  onOpenCounter: (e: React.MouseEvent) => void;
  onAdjustCounter: (delta: number, e: React.MouseEvent) => void;
  onToggleNormalSummon: (e: React.MouseEvent) => void;
}

/** Crack severity for the persistent damage overlay: 3 at/below 2000 LP, 2 below 5000, 1 below 8000. */
function getDamageSeverity(lp: number): 0 | 1 | 2 | 3 {
  if (lp <= 2000) return 3;
  if (lp < 5000) return 2;
  if (lp < 8000) return 1;
  return 0;
}

export function PlayerStage({
  idx,
  session,
  duelActive,
  lpValue,
  isShortViewport,
  contentRotation,
  activeVfx,
  damageVfx,
  healVfx,
  spark,
  shaking,
  onOpenLp,
  onOpenProfile,
  onOpenCounter,
  onAdjustCounter,
  onToggleNormalSummon,
}: PlayerStageProps) {
  const player = session.players[idx];
  const normalSummonUsed = player.normalSummonUsed === true;
  const isActive = session.turn.activePlayer === idx;
  const isCritical = lpValue <= 2000;
  const lpPercent = Math.max(0, Math.min(100, (lpValue / 8000) * 100));
  const [trailPercent, setTrailPercent] = useState(lpPercent);
  useEffect(() => {
    if (lpPercent >= trailPercent) {
      setTrailPercent(lpPercent);
      return;
    }
    const id = window.setTimeout(() => setTrailPercent(lpPercent), 360);
    return () => window.clearTimeout(id);
  }, [lpPercent, trailPercent]);
  const countVal = player.counter ?? 0;
  const countLabel = player.counterLabel || 'Cont.';
  const playerLabel = idx === 0 ? 'J1' : 'J2';
  const pid = idx === 0 ? 'p1' : 'p2';
  const damageSeverity = getDamageSeverity(player.lp);

  const accentColor = isCritical ? '#f43f5e' : player.barColor;

  return (
    <section
      id={`duel-stage-${pid}`}
      key={idx}
      onClick={() => {
        if (duelActive) onOpenLp();
      }}
      style={{ '--p-color': accentColor } as React.CSSProperties}
      className={`relative flex-1 min-h-0 min-w-0 cyber-panel flex flex-col items-center justify-center p-4 sm:p-5 overflow-hidden select-none transition-shadow duration-300 ${
        duelActive ? 'cursor-pointer' : 'cursor-default opacity-75'
      } ${
        isCritical
          ? 'player-critical-highlight'
          : isActive && duelActive
            ? 'player-active-highlight'
            : 'opacity-90'
      } ${shaking ? 'animate-arena-shake' : ''}`}
    >
      {/* Active Turn Accent Rail + Corner Brackets (ONLY for the active turn player) */}
      {isActive && duelActive && (
        <>
          <div className="pointer-events-none absolute inset-x-0 top-0 h-[3px] animate-edge-shimmer arena-accent-rail" />
          <div className="pointer-events-none absolute top-2 left-2 w-3.5 h-3.5 border-t-2 border-l-2 rounded-tl animate-bracket-breath arena-corner-bracket" />
          <div className="pointer-events-none absolute top-2 right-2 w-3.5 h-3.5 border-t-2 border-r-2 rounded-tr animate-bracket-breath arena-corner-bracket" />
          <div className="pointer-events-none absolute bottom-2 left-2 w-3.5 h-3.5 border-b-2 border-l-2 rounded-bl animate-bracket-breath arena-corner-bracket" />
          <div className="pointer-events-none absolute bottom-2 right-2 w-3.5 h-3.5 border-b-2 border-r-2 rounded-br animate-bracket-breath arena-corner-bracket" />
        </>
      )}

      {/* Las grietas persistentes son parte de Relámpago/Impacto; Destello y
          Sin efecto dejan el panel limpio. */}
      {(damageVfx === 'storm' || damageVfx === 'impact') && (
        <PersistentDamageCracks idx={idx} damageSeverity={damageSeverity} />
      )}
      <CombatVfxOverlay
        idx={idx}
        activeVfx={activeVfx}
        damageVfx={damageVfx}
        healVfx={healVfx}
      />

      {/* Centered Player Column (Individually Rotatable): Name -> LP -> Counter -> Health Bar */}
      <div
        id={`duel-content-${pid}`}
        data-rot={contentRotation}
        className="relative z-10 my-auto flex flex-col items-center justify-center gap-2 sm:gap-2.5 w-full max-w-md mx-auto transition-transform duration-300"
      >
        <button
          id={`duel-profile-btn-${pid}`}
          type="button"
          onClick={(e) => onOpenProfile(e)}
          className="flex items-center gap-1.5 px-3.5 min-h-[40px] py-1.5 rounded-full bg-zinc-950/80 border border-zinc-700 hover:border-zinc-500 active:scale-95 transition max-w-[82%]"
        >
          <span
            className="w-2.5 h-2.5 rounded-full shrink-0 player-color-dot"
            style={{ '--p-color': player.barColor } as React.CSSProperties}
          />
          <span className="text-xs font-black tracking-wide text-slate-100 truncate">
            {player.name || playerLabel}
          </span>
          <EditPencilIcon className="w-3 h-3 text-slate-400 shrink-0" />
        </button>

        {/* Center LP Readout */}
        <span
          id={`duel-lp-${pid}`}
          className={`font-black tabular-nums tracking-tight leading-none ${
            isShortViewport ? 'text-5xl sm:text-6xl' : 'text-6xl sm:text-7xl md:text-8xl'
          } ${isCritical ? 'critical-lp' : 'text-white drop-shadow-[0_4px_16px_rgba(0,0,0,0.65)]'}`}
        >
          {lpValue}
        </span>

        {/* Generic 1-Tap Counter Widget (Between LP and Health Bar) */}
        <div
          id={`duel-counter-${pid}`}
          onClick={(e) => e.stopPropagation()}
          className="relative flex items-center rounded-full bg-slate-950/80 border border-cyan-400/30 p-0.5 shadow-sm shrink-0"
        >
          {spark && (
            <span
              key={spark.key}
              className={`pointer-events-none absolute -top-4 right-2 text-xs font-black tabular-nums ${
                spark.delta >= 0 ? 'text-cyan-300 animate-spark-up' : 'text-amber-300 animate-spark-down'
              }`}
            >
              {spark.delta >= 0 ? `+${spark.delta}` : spark.delta}
            </span>
          )}
          <button
            id={`duel-counter-dec-${pid}`}
            type="button"
            onClick={(e) => onAdjustCounter(-1, e)}
            disabled={!duelActive || countVal <= 0}
            aria-label={`Restar contador ${playerLabel}`}
            className="w-10 h-10 rounded-full flex items-center justify-center text-slate-300 hover:bg-zinc-800 active:scale-90 disabled:opacity-35 transition"
          >
            <MinusIcon className="w-4 h-4" />
          </button>

          <button
            id={`duel-counter-cfg-${pid}`}
            type="button"
            onClick={(e) => {
              if (duelActive) onOpenCounter(e);
            }}
            disabled={!duelActive}
            className="px-3 h-10 flex items-center gap-1.5 text-slate-100 hover:text-amber-200 disabled:opacity-60 transition-colors"
            title="Configurar tipo de contador"
          >
            <CounterCrystalIcon className="w-4 h-4 text-amber-300 shrink-0" />
            <span className="text-xs font-bold text-slate-300 max-w-[96px] truncate">
              {countLabel}
            </span>
            <span
              key={`${idx}-${countVal}`}
              className="text-sm font-black tabular-nums text-white animate-counter-pop"
            >
              {countVal}
            </span>
          </button>

          <button
            id={`duel-counter-inc-${pid}`}
            type="button"
            onClick={(e) => onAdjustCounter(1, e)}
            disabled={!duelActive}
            aria-label={`Sumar contador ${playerLabel}`}
            className="w-10 h-10 rounded-full flex items-center justify-center text-slate-200 hover:bg-zinc-800 active:scale-90 disabled:opacity-35 transition"
          >
            <PlusIcon className="w-4 h-4" />
          </button>
        </div>

        {/* Sci-Fi HUD Health Bar (Chamfered Frame + Delayed White Catch-up Trail + Specular Sheen) */}
        <div id={`duel-hp-bar-${pid}`} className="w-full max-w-xs sm:max-w-sm px-1">
          <div className="relative p-[3px] rounded-md bg-gradient-to-b from-zinc-600/80 via-zinc-900 to-zinc-800 hp-bar-frame">
            <div className="relative h-3.5 w-full bg-zinc-950 overflow-hidden hp-bar-inner">
              {/* Delayed pale-cream catch-up damage trail */}
              <div
                className="hp-bar-trail absolute inset-y-0 left-0 bg-amber-100/90 transition-[width] duration-700 ease-out"
                style={{ '--hp-trail-width': `${trailPercent}%` } as React.CSSProperties}
              />
              {/* Active glossy player-colored health fill */}
              <div
                className="hp-bar-fill-width relative h-full transition-[width] duration-200 ease-out hp-bar-fill"
                style={{ '--hp-fill-width': `${lpPercent}%` } as React.CSSProperties}
              >
                <div className="absolute inset-x-0 top-0 h-[42%] bg-gradient-to-b from-white/45 to-transparent" />
                <div className="absolute inset-x-0 bottom-0 h-[28%] bg-gradient-to-t from-black/35 to-transparent" />
              </div>
              {/* Subtle HUD tick marks */}
              <div className="pointer-events-none absolute inset-0 opacity-25 hp-bar-ticks" />
            </div>
          </div>
        </div>

        {/* Normal Summon marker: tap to mark this turn's summon as done */}
        <button
          id={`duel-normal-summon-${pid}`}
          type="button"
          onClick={(e) => onToggleNormalSummon(e)}
          disabled={!duelActive}
          aria-pressed={normalSummonUsed}
          title={
            normalSummonUsed
              ? 'Normal Summon ya hecho este turno (toca para desmarcar)'
              : 'Marcar Normal Summon hecho'
          }
          className={`flex items-center gap-1.5 px-3.5 min-h-[36px] py-1 rounded-full border text-xs font-black tracking-wide active:scale-95 disabled:opacity-35 transition ${
            normalSummonUsed
              ? 'bg-amber-400/90 border-amber-300 text-zinc-950 shadow-lg shadow-amber-950/40'
              : 'bg-zinc-950/80 border-zinc-700 text-slate-300 hover:border-zinc-500'
          }`}
        >
          {normalSummonUsed && <CheckIcon className="w-3.5 h-3.5 shrink-0" />}
          <span>Normal Summon</span>
        </button>
      </div>
    </section>
  );
}
