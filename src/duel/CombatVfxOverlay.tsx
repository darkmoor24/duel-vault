import type React from 'react';
import { CROSS_LAYOUTS, SHARD_LAYOUTS, type CombatVfxState } from './duelUi';

/**
 * Persistent 3D Shattered Glass Frame modeled on translucent beveled glass shards
 * jutting inward from panel borders while keeping the center LP readout unobstructed.
 * Scales progressively across damageSeverity 1 (<=6000), 2 (<=4000), 3 (<=2000 critical).
 */
export function PersistentDamageCracks({
  idx,
  damageSeverity,
}: {
  idx: 0 | 1;
  damageSeverity: 0 | 1 | 2 | 3;
}) {
  if (damageSeverity === 0) return null;
  const isCritical = damageSeverity === 3;
  const edgeTint = isCritical ? '#fda4af' : '#67e8f9';
  const rimGlow = isCritical ? '#f43f5e' : '#38bdf8';

  return (
    <svg
      viewBox="0 0 200 120"
      preserveAspectRatio="none"
      className={`pointer-events-none absolute inset-0 w-full h-full ${
        isCritical ? 'animate-fissure-critical' : ''
      }`}
      style={{
        opacity: damageSeverity === 1 ? 0.58 : damageSeverity === 2 ? 0.8 : 0.96,
      }}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={`glassShardA-${idx}`} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.34" />
          <stop offset="42%" stopColor={edgeTint} stopOpacity="0.16" />
          <stop offset="100%" stopColor="#020617" stopOpacity="0.04" />
        </linearGradient>
        <linearGradient id={`glassShardB-${idx}`} x1="100%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor={edgeTint} stopOpacity="0.28" />
          <stop offset="50%" stopColor="#ffffff" stopOpacity="0.1" />
          <stop offset="100%" stopColor="#020617" stopOpacity="0.02" />
        </linearGradient>
        <linearGradient id={`glassBevel-${idx}`} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.92" />
          <stop offset="50%" stopColor={edgeTint} stopOpacity="0.82" />
          <stop offset="100%" stopColor="#ffffff" stopOpacity="0.45" />
        </linearGradient>
        <filter id={`glassShadow-${idx}`} x="-10%" y="-10%" width="120%" height="120%">
          <feDropShadow dx="1" dy="1.4" stdDeviation="1.1" floodColor="#020617" floodOpacity="0.78" />
        </filter>
        <filter id={`glassRimGlow-${idx}`} x="-20%" y="-20%" width="140%" height="140%">
          <feGaussianBlur stdDeviation="1.6" />
        </filter>
      </defs>

      {/* Stage 1: Top-Left & Bottom-Right 3D Glass Shards + Fine Stress Cracks */}
      <g filter={`url(#glassShadow-${idx})`}>
        {/* Top-left shards */}
        <polygon points="0,0 42,0 24,22 0,14" fill={`url(#glassShardA-${idx})`} stroke={`url(#glassBevel-${idx})`} strokeWidth="1.2" strokeLinejoin="bevel" />
        <polygon points="0,12 28,24 14,46 0,38" fill={`url(#glassShardB-${idx})`} stroke={`url(#glassBevel-${idx})`} strokeWidth="1.05" strokeLinejoin="bevel" />
        <polygon points="28,0 58,0 44,18 24,14" fill={`url(#glassShardB-${idx})`} stroke={edgeTint} strokeOpacity="0.65" strokeWidth="0.8" />
        {/* Bottom-right shards */}
        <polygon points="200,120 156,120 176,96 200,104" fill={`url(#glassShardA-${idx})`} stroke={`url(#glassBevel-${idx})`} strokeWidth="1.2" strokeLinejoin="bevel" />
        <polygon points="200,106 172,94 188,72 200,80" fill={`url(#glassShardB-${idx})`} stroke={`url(#glassBevel-${idx})`} strokeWidth="1.05" strokeLinejoin="bevel" />
      </g>
      {/* Delicate hairline glass fractures */}
      <g fill="none" stroke="#ffffff" strokeOpacity="0.65" strokeLinecap="round">
        <path d="M24 22 L46 34 M14 46 L26 56 M44 18 L54 28 M176 96 L154 84 M188 72 L176 62" strokeWidth="0.6" />
        <path d="M12 18 Q20 15 26 20 M186 100 Q178 102 172 95" stroke={edgeTint} strokeWidth="0.7" />
      </g>

      {/* Stage 2: Top-Right, Bottom-Left & Side Perimeter Shards */}
      {damageSeverity >= 2 && (
        <>
          <g filter={`url(#glassShadow-${idx})`}>
            {/* Top-right shards */}
            <polygon points="200,0 154,0 174,24 200,16" fill={`url(#glassShardA-${idx})`} stroke={`url(#glassBevel-${idx})`} strokeWidth="1.25" strokeLinejoin="bevel" />
            <polygon points="200,16 172,26 186,52 200,44" fill={`url(#glassShardB-${idx})`} stroke={`url(#glassBevel-${idx})`} strokeWidth="1.05" strokeLinejoin="bevel" />
            {/* Bottom-left shards */}
            <polygon points="0,120 46,120 26,96 0,104" fill={`url(#glassShardA-${idx})`} stroke={`url(#glassBevel-${idx})`} strokeWidth="1.25" strokeLinejoin="bevel" />
            <polygon points="0,104 28,94 14,68 0,76" fill={`url(#glassShardB-${idx})`} stroke={`url(#glassBevel-${idx})`} strokeWidth="1.05" strokeLinejoin="bevel" />
            {/* Mid-side glass wedges */}
            <polygon points="0,42 22,54 4,66" fill={`url(#glassShardA-${idx})`} stroke={`url(#glassBevel-${idx})`} strokeWidth="0.95" />
            <polygon points="200,48 176,60 196,74" fill={`url(#glassShardA-${idx})`} stroke={`url(#glassBevel-${idx})`} strokeWidth="0.95" />
          </g>
          <g fill="none" stroke="#ffffff" strokeOpacity="0.6" strokeLinecap="round">
            <path d="M174 24 L152 34 M26 96 L48 86 M22 54 L36 58 M176 60 L162 56" strokeWidth="0.6" />
          </g>
        </>
      )}

      {/* Stage 3: Dense Top/Bottom Center Teeth + Glowing Critical Refraction Edges */}
      {isCritical && (
        <>
          <g filter={`url(#glassShadow-${idx})`}>
            {/* Top jagged glass teeth */}
            <polygon points="56,0 84,0 74,24 62,14" fill={`url(#glassShardA-${idx})`} stroke={`url(#glassBevel-${idx})`} strokeWidth="1.25" strokeLinejoin="bevel" />
            <polygon points="84,0 116,0 98,28 88,16" fill={`url(#glassShardB-${idx})`} stroke={`url(#glassBevel-${idx})`} strokeWidth="1.3" strokeLinejoin="bevel" />
            <polygon points="118,0 152,0 134,22 122,12" fill={`url(#glassShardA-${idx})`} stroke={`url(#glassBevel-${idx})`} strokeWidth="1.15" strokeLinejoin="bevel" />
            {/* Bottom jagged glass teeth */}
            <polygon points="48,120 78,120 66,94 54,106" fill={`url(#glassShardB-${idx})`} stroke={`url(#glassBevel-${idx})`} strokeWidth="1.25" strokeLinejoin="bevel" />
            <polygon points="80,120 118,120 102,90 88,104" fill={`url(#glassShardA-${idx})`} stroke={`url(#glassBevel-${idx})`} strokeWidth="1.35" strokeLinejoin="bevel" />
            <polygon points="120,120 156,120 138,94 126,108" fill={`url(#glassShardB-${idx})`} stroke={`url(#glassBevel-${idx})`} strokeWidth="1.2" strokeLinejoin="bevel" />
          </g>
          {/* Glowing crimson rim refraction along broken glass teeth */}
          <g
            fill="none"
            stroke={rimGlow}
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="bevel"
            filter={`url(#glassRimGlow-${idx})`}
            opacity="0.88"
          >
            <path d="M0 14 L24 22 L42 0 M74 24 L98 28 L134 22 L174 24 M0 104 L26 96 L66 94 L102 90 L138 94 L176 96 L200 104" />
          </g>
        </>
      )}
    </svg>
  );
}

/**
 * Transient Combat VFX Overlay:
 * - damage: multi-pass electric lightning strike + radial crater shockwave + shards
 * - halve: splitting & dripping crimson broken heart + droplets
 * - heal: 3D perspective expanding emerald-gold aura rings + light pillars + specular crosses
 */
export function CombatVfxOverlay({
  idx,
  activeVfx,
}: {
  idx: 0 | 1;
  activeVfx: CombatVfxState | null | undefined;
}) {
  if (!activeVfx) return null;

  if (activeVfx.type === 'damage') {
    return (
      <div key={activeVfx.key} className="pointer-events-none absolute inset-0 z-20 overflow-hidden">
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_58%_44%,rgba(251,113,133,0.46)_0%,rgba(244,63,94,0.2)_45%,transparent_78%)] animate-damage-flash" />
        {/* Impact blast shockwave ring */}
        <div className="absolute left-1/2 top-1/2 w-36 h-36 rounded-full border-[3px] border-amber-300/80 shadow-[0_0_26px_rgba(244,63,94,0.95),inset_0_0_20px_rgba(251,146,60,0.65)] animate-impact-shockwave" />
        <svg
          viewBox="0 0 200 120"
          preserveAspectRatio="none"
          className="absolute inset-0 w-full h-full mix-blend-screen animate-lightning-strike"
        >
          <defs>
            <filter id={`boltBloom-${idx}`} x="-35%" y="-35%" width="170%" height="170%">
              <feGaussianBlur stdDeviation="3.8" />
            </filter>
            <filter id={`boltCorona-${idx}`} x="-25%" y="-25%" width="150%" height="150%">
              <feGaussianBlur stdDeviation="1.3" />
            </filter>
            <radialGradient id={`boltNode-${idx}`} cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#ffffff" stopOpacity="1" />
              <stop offset="28%" stopColor="#fde047" stopOpacity="0.9" />
              <stop offset="62%" stopColor="#f43f5e" stopOpacity="0.45" />
              <stop offset="100%" stopColor="#f43f5e" stopOpacity="0" />
            </radialGradient>
          </defs>

          <circle cx="166" cy="6" r="22" fill={`url(#boltNode-${idx})`} className="animate-lightning-afterglow" />
          <circle cx="102" cy="56" r="24" fill={`url(#boltNode-${idx})`} className="animate-lightning-afterglow" />
          <circle cx="54" cy="96" r="16" fill={`url(#boltNode-${idx})`} className="animate-lightning-afterglow" />

          <g fill="none" strokeLinecap="round" strokeLinejoin="round" filter={`url(#boltBloom-${idx})`} opacity="0.88">
            <path
              d="M166 2 L156 14 L161 24 L147 36 L151 45 L128 54 L114 50 L102 56 L86 52 L72 64 L76 74 L58 84 L54 96 L42 106 L34 119"
              stroke="#f43f5e"
              strokeWidth="6.5"
            />
            <path
              d="M147 36 L126 30 L114 20 L98 18 L84 8 M102 56 L118 68 L113 80 L132 90 L146 106 M72 64 L50 56 L36 62 L18 54"
              stroke="#fb923c"
              strokeWidth="3.6"
            />
          </g>

          <g fill="none" strokeLinecap="round" strokeLinejoin="round" filter={`url(#boltCorona-${idx})`} opacity="0.96">
            <path
              d="M166 2 L156 14 L161 24 L147 36 L151 45 L128 54 L114 50 L102 56 L86 52 L72 64 L76 74 L58 84 L54 96 L42 106 L34 119"
              stroke="#fda4af"
              strokeWidth="2.8"
            />
            <path
              d="M147 36 L126 30 L114 20 L98 18 L84 8 M102 56 L118 68 L113 80 L132 90 L146 106 M72 64 L50 56 L36 62 L18 54"
              stroke="#fde68a"
              strokeWidth="1.5"
            />
            <path
              d="M156 14 L172 22 L184 34 M128 54 L138 42 L150 38 M118 68 L134 64 L152 72 M58 84 L40 82 L24 92 M86 52 L80 38 L66 30 M113 80 L102 94 L94 112"
              stroke="#fda4af"
              strokeWidth="0.95"
            />
          </g>

          <g fill="none" stroke="#ffffff" strokeLinecap="round" strokeLinejoin="round">
            <path
              d="M166 2 L156 14 L161 24 L147 36 L151 45 L128 54 L114 50 L102 56 L86 52 L72 64 L76 74 L58 84 L54 96 L42 106 L34 119"
              strokeWidth="1.35"
            />
            <path
              d="M147 36 L126 30 L114 20 L98 18 L84 8 M102 56 L118 68 L113 80 L132 90 L146 106 M72 64 L50 56 L36 62 L18 54"
              strokeWidth="0.72"
              opacity="0.92"
            />
            <path
              d="M156 14 L172 22 L184 34 M128 54 L138 42 L150 38 M118 68 L134 64 L152 72 M58 84 L40 82 L24 92 M86 52 L80 38 L66 30 M113 80 L102 94 L94 112"
              strokeWidth="0.4"
              opacity="0.82"
            />
          </g>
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
    );
  }

  if (activeVfx.type === 'halve') {
    return (
      <div key={activeVfx.key} className="pointer-events-none absolute inset-0 z-20 overflow-hidden flex items-center justify-center">
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_50%,rgba(244,63,94,0.42)_0%,rgba(190,18,60,0.16)_50%,transparent_80%)] animate-damage-flash" />
        <svg viewBox="0 0 120 120" className="w-36 h-36 sm:w-44 sm:h-44 overflow-visible drop-shadow-[0_0_20px_rgba(244,63,94,0.95)]" aria-hidden="true">
          {/* Left heart half splitting left */}
          <path
            d="M56 28 C48 16 32 15 22 25 C12 35 12 52 22 63 L34 75 L34 88 A5 5 0 0 0 44 88 L44 84 L55 94 L55 76 L48 66 L58 55 L49 45 Z"
            fill="#fb7185"
            stroke="#ffe4e6"
            strokeWidth="2"
            className="animate-heart-split-left"
          />
          {/* Right heart half splitting right */}
          <path
            d="M64 28 L57 44 L66 55 L56 66 L64 76 L64 95 L73 87 L73 102 A6 6 0 0 0 85 102 L85 77 L90 72 L90 84 A5 5 0 0 0 100 84 L100 62 C108 51 107 35 98 25 C88 15 72 16 64 28 Z"
            fill="#f43f5e"
            stroke="#ffe4e6"
            strokeWidth="2"
            className="animate-heart-split-right"
          />
          {/* Falling crimson droplets */}
          <circle cx="46" cy="96" r="4.5" fill="#fda4af" style={{ animationDelay: '120ms' }} className="animate-heart-drip" />
          <circle cx="62" cy="98" r="3.5" fill="#fb7185" style={{ animationDelay: '220ms' }} className="animate-heart-drip" />
          <circle cx="79" cy="102" r="4" fill="#f43f5e" style={{ animationDelay: '170ms' }} className="animate-heart-drip" />
        </svg>
        <div className="absolute left-1/2 top-1/2 font-black text-3xl sm:text-4xl text-amber-200 drop-shadow-[0_3px_16px_rgba(244,63,94,1)] animate-float-damage tabular-nums">
          -{activeVfx.amount}
        </div>
      </div>
    );
  }

  return (
    <div
      key={activeVfx.key}
      style={{ perspective: '560px' }}
      className="pointer-events-none absolute inset-0 z-20 overflow-hidden"
    >
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_62%,rgba(52,211,153,0.42)_0%,rgba(16,185,129,0.16)_48%,transparent_80%)] animate-heal-shimmer" />
      <div className="absolute left-1/2 top-1/2 w-52 h-52 rounded-full border-[3px] border-emerald-300/90 shadow-[0_0_24px_rgba(52,211,153,0.9),inset_0_0_18px_rgba(167,243,208,0.65)] animate-heal-ring-3d" />
      <div
        style={{ animationDelay: '130ms' }}
        className="absolute left-1/2 top-1/2 w-44 h-44 rounded-full border-2 border-amber-200/80 shadow-[0_0_18px_rgba(253,230,138,0.85)] animate-heal-ring-3d"
      />
      {[16, 32, 50, 68, 84].map((leftPct, bIdx) => (
        <div
          key={leftPct}
          style={{ left: `${leftPct}%`, animationDelay: `${bIdx * 65}ms` }}
          className="absolute bottom-0 w-2 h-28 rounded-full bg-gradient-to-t from-emerald-300/90 via-teal-200/45 to-transparent blur-[1.5px] opacity-0 animate-heal-beam"
        />
      ))}
      {CROSS_LAYOUTS.map((cross, cIdx) => (
        <svg
          key={cIdx}
          viewBox="0 0 24 24"
          style={{ left: cross.left, bottom: cross.bottom, animationDelay: cross.delay }}
          className={`absolute ${cross.size} text-emerald-300 opacity-0 animate-cross-float-up drop-shadow-[0_4px_12px_rgba(16,185,129,0.95)]`}
          aria-hidden="true"
        >
          <path fill="currentColor" d="M9.5 3h5v6.5H21v5h-6.5V21h-5v-6.5H3v-5h6.5z" />
          <path fill="#ffffff" fillOpacity="0.7" d="M11 5.5h2v5.5h5.5v2H13v5.5h-2V13H5.5v-2H11z" />
        </svg>
      ))}
      <div className="absolute left-1/2 top-1/2 font-black text-3xl sm:text-4xl text-emerald-100 drop-shadow-[0_4px_16px_rgba(16,185,129,1)] animate-float-heal tabular-nums">
        +{activeVfx.amount}
      </div>
    </div>
  );
}
