import type React from 'react';
import {
  CROSS_LAYOUTS,
  type CombatVfxState,
  type DamageVfxId,
  type HealVfxId,
} from './duelUi';

/**
 * Shared stage wrapper for the transient combat VFX: same positioning and
 * stacking for damage / halve / heal, only the extra tone class differs.
 */
function VfxStage({
  vfxKey,
  className = '',
  children,
}: {
  vfxKey: number;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      key={vfxKey}
      className={`pointer-events-none absolute inset-0 z-20 overflow-hidden ${className}`}
    >
      {children}
    </div>
  );
}

/** Floating LP delta label shown over the VFX (e.g. -1200 / +800). */
const VFX_AMOUNT_TONES = {
  damage: 'text-rose-200 drop-shadow-[0_3px_14px_rgba(244,63,94,1)] animate-float-damage',
  halve: 'text-amber-200 drop-shadow-[0_3px_16px_rgba(244,63,94,1)] animate-float-damage',
  heal: 'text-emerald-100 drop-shadow-[0_4px_16px_rgba(16,185,129,1)] animate-float-heal',
} as const;

function VfxAmount({
  sign,
  amount,
  tone,
  compact = false,
}: {
  sign: '+' | '-';
  amount: number;
  tone: keyof typeof VFX_AMOUNT_TONES;
  compact?: boolean;
}) {
  return (
    <div
      className={`absolute left-1/2 top-1/2 font-black ${
        compact ? 'text-base' : 'text-3xl sm:text-4xl'
      } tabular-nums ${VFX_AMOUNT_TONES[tone]}`}
    >
      {sign}
      {amount}
    </div>
  );
}

/** Lightning bolt paths: the same bolt is drawn 3 times (bloom / corona / core). */
const BOLT_MAIN_PATH =
  'M166 2 L156 14 L161 24 L147 36 L151 45 L128 54 L114 50 L102 56 L86 52 L72 64 L76 74 L58 84 L54 96 L42 106 L34 119';
const BOLT_BRANCH_PATH =
  'M147 36 L126 30 L114 20 L98 18 L84 8 M102 56 L118 68 L113 80 L132 90 L146 106 M72 64 L50 56 L36 62 L18 54';
const BOLT_TWIG_PATH =
  'M156 14 L172 22 L184 34 M128 54 L138 42 L150 38 M118 68 L134 64 L152 72 M58 84 L40 82 L24 92 M86 52 L80 38 L66 30 M113 80 L102 94 L94 112';

/**
 * Desgaste progresivo del panel: escamas de pintura que se despegan de
 * los bordes conforme bajan los LP (1: <8000, 2: <5000, 3: <=2000).
 * Animación lenta de despegue, sin cristal roto y sin tapar el centro.
 */
const WEAR_FLAKES: ReadonlyArray<{
  points: string;
  severity: 1 | 2 | 3;
  delay: string;
  x: string;
  y: string;
  rot: string;
}> = [
  { points: '0,0 26,0 18,7 8,10 0,6', severity: 1, delay: '0s', x: '1px', y: '1px', rot: '1.5deg' },
  { points: '200,120 174,120 182,113 192,110 200,114', severity: 1, delay: '0.7s', x: '-1px', y: '-1px', rot: '-1.5deg' },
  { points: '0,34 9,38 6,48 0,50', severity: 1, delay: '1.3s', x: '1px', y: '0px', rot: '2deg' },
  { points: '200,0 174,0 182,7 192,10 200,6', severity: 2, delay: '0.4s', x: '-1px', y: '1px', rot: '-2deg' },
  { points: '0,120 26,120 18,113 8,110 0,114', severity: 2, delay: '1s', x: '1px', y: '-1px', rot: '1.5deg' },
  { points: '200,70 191,74 194,84 200,86', severity: 2, delay: '1.6s', x: '-1px', y: '0px', rot: '-2deg' },
  { points: '52,0 78,0 70,6 58,8', severity: 2, delay: '0.9s', x: '0px', y: '1px', rot: '1deg' },
  { points: '122,120 148,120 140,114 128,112', severity: 2, delay: '1.9s', x: '0px', y: '-1px', rot: '-1deg' },
  { points: '84,0 116,0 106,9 92,10', severity: 3, delay: '0.2s', x: '0px', y: '1.5px', rot: '2deg' },
  { points: '84,120 116,120 106,111 92,110', severity: 3, delay: '1.1s', x: '0px', y: '-1.5px', rot: '-2deg' },
  { points: '0,58 11,62 8,74 0,76', severity: 3, delay: '0.6s', x: '1.5px', y: '0px', rot: '2.5deg' },
  { points: '200,44 189,48 192,60 200,62', severity: 3, delay: '1.5s', x: '-1.5px', y: '0px', rot: '-2.5deg' },
];

export function PersistentWearOverlay({
  idx,
  wearSeverity,
}: {
  idx: 0 | 1;
  wearSeverity: 0 | 1 | 2 | 3;
}) {
  if (wearSeverity === 0) return null;
  const isCritical = wearSeverity === 3;
  return (
    <svg
      viewBox="0 0 200 120"
      preserveAspectRatio="none"
      data-severity={wearSeverity}
      className="wear-overlay pointer-events-none absolute inset-0 w-full h-full"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={`wearPaint-${idx}`} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor={isCritical ? '#7f1d1d' : '#334155'} stopOpacity="0.95" />
          <stop offset="55%" stopColor={isCritical ? '#b45309' : '#64748b'} stopOpacity="0.85" />
          <stop offset="100%" stopColor="#0f172a" stopOpacity="0.9" />
        </linearGradient>
      </defs>
      {WEAR_FLAKES.filter((flake) => flake.severity <= wearSeverity).map((flake, i) => (
        <polygon
          key={i}
          points={flake.points}
          fill={`url(#wearPaint-${idx})`}
          stroke={isCritical ? '#f59e0b' : '#94a3b8'}
          strokeOpacity="0.55"
          strokeWidth="0.8"
          strokeLinejoin="round"
          className="wear-flake"
          style={
            {
              animationDelay: flake.delay,
              '--wear-x': flake.x,
              '--wear-y': flake.y,
              '--wear-rot': flake.rot,
            } as React.CSSProperties
          }
        />
      ))}
    </svg>
  );
}

/** Partículas elementales elegibles en la galería de daño. */
const ELEMENT_PARTICLES = [
  { left: '18%', bottom: '14%', delay: '0ms', size: '14px' },
  { left: '32%', bottom: '8%', delay: '90ms', size: '20px' },
  { left: '47%', bottom: '16%', delay: '40ms', size: '12px' },
  { left: '61%', bottom: '9%', delay: '140ms', size: '22px' },
  { left: '74%', bottom: '15%', delay: '70ms', size: '15px' },
  { left: '84%', bottom: '10%', delay: '180ms', size: '11px' },
] as const;

function DamageElementLayer({ variant }: { variant: DamageVfxId }) {
  if (variant === 'shadow') {
    return (
      <>
        <div className="absolute left-1/2 top-1/2 w-44 h-44 rounded-full border-[10px] border-violet-500/50 border-t-transparent border-b-transparent shadow-[0_0_36px_rgba(139,92,246,0.8)] animate-shadow-vortex" />
        <div className="absolute left-1/2 top-1/2 w-28 h-28 rounded-full border-[7px] border-fuchsia-400/50 border-l-transparent border-r-transparent animate-shadow-vortex" />
      </>
    );
  }
  if (variant !== 'fire' && variant !== 'ice' && variant !== 'poison') return null;
  const tone =
    variant === 'fire'
      ? 'bg-gradient-to-t from-red-600 via-orange-400 to-amber-200 rounded-[60%_40%_55%_45%] animate-ember-rise drop-shadow-[0_0_10px_rgba(249,115,22,0.95)]'
      : variant === 'ice'
        ? 'bg-cyan-100/90 rotate-45 animate-frost-pulse drop-shadow-[0_0_10px_rgba(103,232,249,0.95)]'
        : 'bg-emerald-400/80 rounded-full border border-lime-200/80 animate-bubble-rise drop-shadow-[0_0_10px_rgba(52,211,153,0.9)]';
  return (
    <>
      {ELEMENT_PARTICLES.map((particle, i) => (
        <span
          key={i}
          aria-hidden="true"
          className={`vfx-particle ${tone}`}
          style={
            {
              '--vfx-left': particle.left,
              '--vfx-bottom': particle.bottom,
              '--vfx-delay': particle.delay,
              '--vfx-size': particle.size,
            } as React.CSSProperties
          }
        />
      ))}
    </>
  );
}

/**
 * Transient Combat VFX Overlay:
 * - damage: multi-pass electric lightning strike + radial crater shockwave
 * - halve: splitting & dripping crimson broken heart + droplets
 * - heal: 3D perspective expanding emerald-gold aura rings + light pillars + specular crosses
 *
 * La variante elegida en la galería (damageVfx/healVfx) recorta capas de
 * este mismo efecto; 'off' deja solo el número. Halve sigue a damageVfx.
 * `compact` + `idSuffix` son para las vistas previas de la galería.
 */
export function CombatVfxOverlay({
  idx,
  activeVfx,
  damageVfx = 'storm',
  healVfx = 'aura',
  compact = false,
  idSuffix,
}: {
  idx: 0 | 1;
  activeVfx: CombatVfxState | null | undefined;
  damageVfx?: DamageVfxId;
  healVfx?: HealVfxId;
  compact?: boolean;
  idSuffix?: string;
}) {
  if (!activeVfx) return null;
  const suffix = idSuffix ?? String(idx);
  const boltBloom = `url(#boltBloom-${suffix})`;
  const boltCorona = `url(#boltCorona-${suffix})`;
  const boltNode = `url(#boltNode-${suffix})`;

  if (activeVfx.type === 'damage') {
    if (damageVfx === 'off') {
      return (
        <VfxStage vfxKey={activeVfx.key}>
          <VfxAmount sign="-" amount={activeVfx.amount} tone="damage" compact={compact} />
        </VfxStage>
      );
    }
    return (
      <VfxStage vfxKey={activeVfx.key}>
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_58%_44%,rgba(251,113,133,0.46)_0%,rgba(244,63,94,0.2)_45%,transparent_78%)] animate-damage-flash" />
        {damageVfx !== 'flash' && (
          <>
        {/* Impact blast shockwave ring */}
        <div className="absolute left-1/2 top-1/2 w-36 h-36 rounded-full border-[3px] border-amber-300/80 shadow-[0_0_26px_rgba(244,63,94,0.95),inset_0_0_20px_rgba(251,146,60,0.65)] animate-impact-shockwave" />
        {damageVfx === 'storm' && (
        <svg
          viewBox="0 0 200 120"
          preserveAspectRatio="none"
          className="absolute inset-0 w-full h-full mix-blend-screen animate-lightning-strike"
        >
          <defs>
            <filter id={`boltBloom-${suffix}`} x="-35%" y="-35%" width="170%" height="170%">
              <feGaussianBlur stdDeviation="3.8" />
            </filter>
            <filter id={`boltCorona-${suffix}`} x="-25%" y="-25%" width="150%" height="150%">
              <feGaussianBlur stdDeviation="1.3" />
            </filter>
            <radialGradient id={`boltNode-${suffix}`} cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#ffffff" stopOpacity="1" />
              <stop offset="28%" stopColor="#fde047" stopOpacity="0.9" />
              <stop offset="62%" stopColor="#f43f5e" stopOpacity="0.45" />
              <stop offset="100%" stopColor="#f43f5e" stopOpacity="0" />
            </radialGradient>
          </defs>

          <circle cx="166" cy="6" r="22" fill={boltNode} className="animate-lightning-afterglow" />
          <circle cx="102" cy="56" r="24" fill={boltNode} className="animate-lightning-afterglow" />
          <circle cx="54" cy="96" r="16" fill={boltNode} className="animate-lightning-afterglow" />

          <g fill="none" strokeLinecap="round" strokeLinejoin="round" filter={boltBloom} opacity="0.88">
            <path d={BOLT_MAIN_PATH} stroke="#f43f5e" strokeWidth="6.5" />
            <path d={BOLT_BRANCH_PATH} stroke="#fb923c" strokeWidth="3.6" />
          </g>

          <g fill="none" strokeLinecap="round" strokeLinejoin="round" filter={boltCorona} opacity="0.96">
            <path d={BOLT_MAIN_PATH} stroke="#fda4af" strokeWidth="2.8" />
            <path d={BOLT_BRANCH_PATH} stroke="#fde68a" strokeWidth="1.5" />
            <path d={BOLT_TWIG_PATH} stroke="#fda4af" strokeWidth="0.95" />
          </g>

          <g fill="none" stroke="#ffffff" strokeLinecap="round" strokeLinejoin="round">
            <path d={BOLT_MAIN_PATH} strokeWidth="1.35" />
            <path d={BOLT_BRANCH_PATH} strokeWidth="0.72" opacity="0.92" />
            <path d={BOLT_TWIG_PATH} strokeWidth="0.4" opacity="0.82" />
          </g>
        </svg>
        )}
        <DamageElementLayer variant={damageVfx} />

          </>
        )}

        <VfxAmount sign="-" amount={activeVfx.amount} tone="damage" compact={compact} />
      </VfxStage>
    );
  }

  if (activeVfx.type === 'halve') {
    if (damageVfx === 'off') {
      return (
        <VfxStage vfxKey={activeVfx.key}>
          <VfxAmount sign="-" amount={activeVfx.amount} tone="halve" compact={compact} />
        </VfxStage>
      );
    }
    return (
      <VfxStage vfxKey={activeVfx.key} className="flex items-center justify-center">
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_50%,rgba(244,63,94,0.42)_0%,rgba(190,18,60,0.16)_50%,transparent_80%)] animate-damage-flash" />
        {damageVfx !== 'flash' && (
        <svg viewBox="0 0 120 120" className={`${compact ? 'w-14 h-14' : 'w-36 h-36 sm:w-44 sm:h-44'} overflow-visible drop-shadow-[0_0_20px_rgba(244,63,94,0.95)]`} aria-hidden="true">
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
          <circle cx="46" cy="96" r="4.5" fill="#fda4af" className="animate-heart-drip delay-120" />
          <circle cx="62" cy="98" r="3.5" fill="#fb7185" className="animate-heart-drip delay-220" />
          <circle cx="79" cy="102" r="4" fill="#f43f5e" className="animate-heart-drip delay-170" />
        </svg>
        )}
        <VfxAmount sign="-" amount={activeVfx.amount} tone="halve" compact={compact} />
      </VfxStage>
    );
  }

  if (healVfx === 'off') {
    return (
      <VfxStage vfxKey={activeVfx.key}>
        <VfxAmount sign="+" amount={activeVfx.amount} tone="heal" compact={compact} />
      </VfxStage>
    );
  }
  return (
    <VfxStage vfxKey={activeVfx.key} className="heal-vfx-stage">
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_62%,rgba(52,211,153,0.42)_0%,rgba(16,185,129,0.16)_48%,transparent_80%)] animate-heal-shimmer" />
      {healVfx !== 'crosses' && (
        <>
          <div className="absolute left-1/2 top-1/2 w-52 h-52 rounded-full border-[3px] border-emerald-300/90 shadow-[0_0_24px_rgba(52,211,153,0.9),inset_0_0_18px_rgba(167,243,208,0.65)] animate-heal-ring-3d" />
          <div className="absolute left-1/2 top-1/2 w-44 h-44 rounded-full border-2 border-amber-200/80 shadow-[0_0_18px_rgba(253,230,138,0.85)] animate-heal-ring-3d delay-130" />
        </>
      )}
      {healVfx !== 'rings' && [16, 32, 50, 68, 84].map((leftPct, bIdx) => (
        <div
          key={leftPct}
          style={
            {
              '--heal-beam-left': `${leftPct}%`,
              '--heal-beam-delay': `${bIdx * 65}ms`,
            } as React.CSSProperties
          }
          className="vfx-heal-beam absolute bottom-0 w-2 h-28 rounded-full bg-gradient-to-t from-emerald-300/90 via-teal-200/45 to-transparent blur-[1.5px] opacity-0 animate-heal-beam"
        />
      ))}
      {healVfx !== 'rings' && CROSS_LAYOUTS.map((cross, cIdx) => (
        <svg
          key={cIdx}
          viewBox="0 0 24 24"
          style={
            {
              '--heal-cross-left': cross.left,
              '--heal-cross-bottom': cross.bottom,
              '--heal-cross-delay': cross.delay,
            } as React.CSSProperties
          }
          className={`vfx-heal-cross absolute ${cross.size} text-emerald-300 opacity-0 animate-cross-float-up drop-shadow-[0_4px_12px_rgba(16,185,129,0.95)]`}
          aria-hidden="true"
        >
          <path fill="currentColor" d="M9.5 3h5v6.5H21v5h-6.5V21h-5v-6.5H3v-5h6.5z" />
          <path fill="#ffffff" fillOpacity="0.7" d="M11 5.5h2v5.5h5.5v2H13v5.5h-2V13H5.5v-2H11z" />
        </svg>
      ))}
      <VfxAmount sign="+" amount={activeVfx.amount} tone="heal" compact={compact} />
    </VfxStage>
  );
}
