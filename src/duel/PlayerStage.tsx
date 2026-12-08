import type React from 'react';
import {
  CounterCrystalIcon,
  EditPencilIcon,
  MinusIcon,
  PlusIcon,
} from '../shell/Icons';
import type { DuelSessionState } from '../core/types';
import {
  CROSS_LAYOUTS,
  SHARD_LAYOUTS,
  type CombatVfxState,
  type CounterSparkState,
} from './duelUi';

export interface PlayerStageProps {
  idx: 0 | 1;
  session: DuelSessionState;
  duelActive: boolean;
  lpValue: number;
  isShortViewport: boolean;
  contentRotation: 0 | 90 | 180 | 270;
  activeVfx: CombatVfxState | null | undefined;
  spark: CounterSparkState | null | undefined;
  shaking: boolean;
  onOpenLp: () => void;
  onOpenProfile: (e: React.MouseEvent) => void;
  onOpenCounter: (e: React.MouseEvent) => void;
  onAdjustCounter: (delta: number, e: React.MouseEvent) => void;
}

export function PlayerStage({
  idx,
  session,
  duelActive,
  lpValue,
  isShortViewport,
  contentRotation,
  activeVfx,
  spark,
  shaking,
  onOpenLp,
  onOpenProfile,
  onOpenCounter,
  onAdjustCounter,
}: PlayerStageProps) {
  const player = session.players[idx];
  const isActive = session.turn.activePlayer === idx;
  const isCritical = lpValue <= 2000;
  const lpPercent = Math.max(0, Math.min(100, (lpValue / 8000) * 100));
  const countVal = player.counter ?? 0;
  const countLabel = player.counterLabel || 'Cont.';
  const playerLabel = idx === 0 ? 'J1' : 'J2';
  const damageSeverity = player.lp <= 2000 ? 3 : player.lp < 5000 ? 2 : player.lp < 8000 ? 1 : 0;

  const accentColor = isCritical ? '#f43f5e' : player.barColor;

  return (
    <section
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
      {/* Active Turn or Critical Red Accent Rail + Corner Brackets */}
      {((isActive && duelActive) || isCritical) && (
        <>
          <div
            className="pointer-events-none absolute inset-x-0 top-0 h-[3px] animate-edge-shimmer"
            style={{
              backgroundImage: `linear-gradient(90deg, transparent, ${accentColor}, #fef08a, ${accentColor}, transparent)`,
            }}
          />
          <div
            className="pointer-events-none absolute top-2 left-2 w-3.5 h-3.5 border-t-2 border-l-2 rounded-tl animate-bracket-breath"
            style={{ borderColor: accentColor }}
          />
          <div
            className="pointer-events-none absolute top-2 right-2 w-3.5 h-3.5 border-t-2 border-r-2 rounded-tr animate-bracket-breath"
            style={{ borderColor: accentColor }}
          />
          <div
            className="pointer-events-none absolute bottom-2 left-2 w-3.5 h-3.5 border-b-2 border-l-2 rounded-bl animate-bracket-breath"
            style={{ borderColor: accentColor }}
          />
          <div
            className="pointer-events-none absolute bottom-2 right-2 w-3.5 h-3.5 border-b-2 border-r-2 rounded-br animate-bracket-breath"
            style={{ borderColor: accentColor }}
          />
        </>
      )}

      {/* Persistent Progressive Wall Cracks based on LP Loss */}
      {damageSeverity > 0 && (
        <svg
          viewBox="0 0 200 120"
          preserveAspectRatio="none"
          className={`pointer-events-none absolute inset-0 w-full h-full ${
            damageSeverity === 3 ? 'animate-fissure-critical' : ''
          }`}
          style={{
            opacity: damageSeverity === 1 ? 0.25 : damageSeverity === 2 ? 0.5 : 0.72,
          }}
          aria-hidden="true"
        >
          <path
            d="M12 18 L34 32 L26 48 L52 60"
            fill="none"
            stroke={damageSeverity === 3 ? '#fb7185' : '#94a3b8'}
            strokeWidth="1.2"
            strokeLinecap="round"
          />
          {damageSeverity >= 2 && (
            <path
              d="M178 14 L152 34 L164 49 L136 68 M34 32 L54 24"
              fill="none"
              stroke={damageSeverity === 3 ? '#f43f5e' : '#cbd5e1'}
              strokeWidth="1.35"
              strokeLinecap="round"
            />
          )}
          {damageSeverity >= 3 && (
            <path
              d="M92 8 L104 34 L88 58 L112 82 L98 108 M152 34 L126 30"
              fill="none"
              stroke="#f43f5e"
              strokeWidth="1.6"
              strokeLinecap="round"
            />
          )}
        </svg>
      )}

      {/* Transient Damage VFX: Seamless Curved Plasma Slash + Smooth Cracks + Shards */}
      {activeVfx?.type === 'damage' && (
        <div key={activeVfx.key} className="pointer-events-none absolute inset-0 z-20 overflow-hidden">
          <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_50%,rgba(244,63,94,0.42)_0%,rgba(190,18,60,0.18)_52%,transparent_80%)] animate-damage-flash" />
          <svg viewBox="0 0 200 120" preserveAspectRatio="none" className="absolute inset-0 w-full h-full">
            <defs>
              <linearGradient id={`slashGrad-${idx}`} x1="0%" y1="100%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#f43f5e" stopOpacity="0" />
                <stop offset="35%" stopColor="#fda4af" stopOpacity="0.95" />
                <stop offset="55%" stopColor="#ffffff" stopOpacity="1" />
                <stop offset="100%" stopColor="#f43f5e" stopOpacity="0" />
              </linearGradient>
            </defs>
            <path
              d="M22 106 Q102 52 178 14 Q106 62 22 106 Z"
              fill={`url(#slashGrad-${idx})`}
              className="animate-impact-slash drop-shadow-[0_0_14px_rgba(244,63,94,0.95)]"
            />
            <path
              d="M100 16 Q90 36 104 54 T96 102"
              fill="none"
              stroke="#fda4af"
              strokeOpacity="0.7"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="animate-crack-spread"
            />
          </svg>
          {SHARD_LAYOUTS.map((shard, sIdx) => (
            <svg
              key={sIdx}
              viewBox="0 0 16 16"
              style={
                {
                  top: shard.top,
                  left: shard.left,
                  width: shard.size,
                  height: shard.size,
                  animationDelay: shard.delay,
                  '--shard-x': shard.x,
                  '--shard-rot': shard.rot,
                } as React.CSSProperties
              }
              className="absolute opacity-0 animate-shard-fall drop-shadow-[0_2px_4px_rgba(0,0,0,0.85)]"
              aria-hidden="true"
            >
              <polygon points="2,1 14,4 11,14 3,11" fill="#e2e8f0" stroke="#475569" strokeWidth="1" />
            </svg>
          ))}
          <div className="absolute left-1/2 top-1/2 font-black text-3xl sm:text-4xl text-rose-200 drop-shadow-[0_3px_14px_rgba(244,63,94,1)] animate-float-damage tabular-nums">
            -{activeVfx.amount}
          </div>
        </div>
      )}

      {/* Transient Heal VFX: Upward Emerald Aura + Light Pillars + Rising Crosses */}
      {activeVfx?.type === 'heal' && (
        <div key={activeVfx.key} className="pointer-events-none absolute inset-0 z-20 overflow-hidden">
          <div className="absolute inset-0 bg-gradient-to-t from-emerald-500/38 via-emerald-400/14 to-transparent animate-heal-shimmer" />
          {[18, 38, 62, 82].map((leftPct, bIdx) => (
            <div
              key={leftPct}
              style={{ left: `${leftPct}%`, animationDelay: `${bIdx * 70}ms` }}
              className="absolute bottom-0 w-1.5 h-24 rounded-full bg-gradient-to-t from-emerald-300/80 via-emerald-200/30 to-transparent blur-[1px] opacity-0 animate-heal-beam"
            />
          ))}
          {CROSS_LAYOUTS.map((cross, cIdx) => (
            <svg
              key={cIdx}
              viewBox="0 0 24 24"
              style={{ left: cross.left, bottom: cross.bottom, animationDelay: cross.delay }}
              className={`absolute ${cross.size} text-emerald-300 opacity-0 animate-cross-float-up drop-shadow-[0_0_10px_rgba(52,211,153,0.95)]`}
              aria-hidden="true"
            >
              <path fill="currentColor" d="M9.5 3h5v6.5H21v5h-6.5V21h-5v-6.5H3v-5h6.5z" />
            </svg>
          ))}
          <div className="absolute left-1/2 top-1/2 font-black text-3xl sm:text-4xl text-emerald-200 drop-shadow-[0_3px_14px_rgba(16,185,129,1)] animate-float-heal tabular-nums">
            +{activeVfx.amount}
          </div>
        </div>
      )}

      {/* Centered Player Column (Individually Rotatable): Name -> LP -> Counter -> Health Bar */}
      <div
        style={{ transform: `rotate(${contentRotation}deg)` }}
        className="relative z-10 my-auto flex flex-col items-center justify-center gap-2 sm:gap-2.5 w-full max-w-md mx-auto transition-transform duration-300"
      >
        <button
          type="button"
          onClick={(e) => onOpenProfile(e)}
          className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-zinc-950/80 border border-zinc-700 hover:border-zinc-500 transition-colors max-w-[78%]"
        >
          <span
            className="w-2.5 h-2.5 rounded-full shrink-0"
            style={{
              backgroundColor: player.barColor,
              boxShadow: `0 0 8px ${player.barColor}`,
            }}
          />
          <span className="text-xs font-black tracking-wide text-slate-100 truncate">
            {player.name || playerLabel}
          </span>
          <EditPencilIcon className="w-3 h-3 text-slate-400 shrink-0" />
        </button>

        {/* Center LP Readout */}
        <span
          className={`font-black tabular-nums tracking-tight leading-none ${
            isShortViewport ? 'text-5xl sm:text-6xl' : 'text-6xl sm:text-7xl md:text-8xl'
          } ${isCritical ? 'critical-lp' : 'text-white drop-shadow-[0_4px_16px_rgba(0,0,0,0.65)]'}`}
        >
          {lpValue}
        </span>

        {/* Generic 1-Tap Counter Widget (Between LP and Health Bar) */}
        <div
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
            type="button"
            onClick={(e) => onAdjustCounter(-1, e)}
            disabled={!duelActive || countVal <= 0}
            aria-label={`Restar contador ${playerLabel}`}
            className="w-8 h-8 rounded-full flex items-center justify-center text-slate-300 hover:bg-zinc-800 active:scale-90 disabled:opacity-35 transition"
          >
            <MinusIcon className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={(e) => {
              if (duelActive) onOpenCounter(e);
            }}
            disabled={!duelActive}
            className="px-2.5 h-8 flex items-center gap-1.5 text-slate-100 hover:text-amber-200 disabled:opacity-60 transition-colors"
            title="Configurar tipo de contador"
          >
            <CounterCrystalIcon className="w-3.5 h-3.5 text-amber-300 shrink-0" />
            <span className="text-[11px] font-bold text-slate-300 max-w-[90px] truncate">
              {countLabel}
            </span>
            <span
              key={`${idx}-${countVal}`}
              className="text-xs font-black tabular-nums text-white animate-counter-pop"
            >
              {countVal}
            </span>
          </button>

          <button
            type="button"
            onClick={(e) => onAdjustCounter(1, e)}
            disabled={!duelActive}
            aria-label={`Sumar contador ${playerLabel}`}
            className="w-8 h-8 rounded-full flex items-center justify-center text-slate-200 hover:bg-zinc-800 active:scale-90 disabled:opacity-35 transition"
          >
            <PlusIcon className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Player Health Bar (Directly below counter) */}
        <div className="w-full max-w-xs sm:max-w-sm">
          <div className="h-2 w-full rounded-full bg-slate-950/90 border border-slate-800/80 overflow-hidden">
            <div
              className="h-full rounded-full transition-all duration-300"
              style={{
                width: `${lpPercent}%`,
                backgroundColor: isCritical ? '#f43f5e' : player.barColor,
                boxShadow: `0 0 12px ${isCritical ? '#f43f5e' : player.barColor}`,
              }}
            />
          </div>
        </div>
      </div>
    </section>
  );
}
