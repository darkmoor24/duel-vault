import React from 'react';
import type { DuelPhase, DuelSessionState } from '../core/types';

export interface CombatVfxState {
  key: number;
  type: 'damage' | 'heal' | 'halve';
  amount: number;
}

export type QuarterTurn = 0 | 90 | 180 | 270;
export type DuelBackgroundId = 'hex' | 'grid' | 'carbon';
export type DuelBackgroundToneId = 'oscuro' | 'grafito' | 'azulado' | 'calido' | 'claro';

export const DUEL_BACKGROUND_TONES: ReadonlyArray<{
  id: DuelBackgroundToneId;
  label: string;
  className: string;
}> = [
  { id: 'oscuro', label: 'Oscuro', className: 'arena-tone-oscuro' },
  { id: 'grafito', label: 'Grafito', className: 'arena-tone-grafito' },
  { id: 'azulado', label: 'Azulado', className: 'arena-tone-azulado' },
  { id: 'calido', label: 'Cálido', className: 'arena-tone-calido' },
  { id: 'claro', label: 'Claro', className: 'arena-tone-claro' },
];

export function getDuelBackgroundToneClass(id: DuelBackgroundToneId): string {
  return DUEL_BACKGROUND_TONES.find((tone) => tone.id === id)?.className ?? 'arena-tone-oscuro';
}

export const DUEL_BACKGROUNDS: ReadonlyArray<{
  id: DuelBackgroundId;
  label: string;
  className: string;
}> = [
  { id: 'hex', label: 'Hexagonal', className: 'cyber-arena-bg cyber-hex-mesh' },
  { id: 'grid', label: 'Táctico', className: 'arena-bg-grid' },
  { id: 'carbon', label: 'Carbono', className: 'arena-bg-carbon' },
];

export function getDuelBackgroundClass(id: DuelBackgroundId): string {
  return DUEL_BACKGROUNDS.find((bg) => bg.id === id)?.className ?? DUEL_BACKGROUNDS[0]!.className;
}

/**
 * Variantes de VFX de cambio de LP elegibles en la galería del panel.
 * Son subconjuntos de las capas que ya dibuja CombatVfxOverlay (rayo,
 * onda, desgaste progresivo, anillos, haces, cruces), no efectos nuevos.
 * 'off' deja solo el número flotante. Reducir a la mitad sigue la
 * variante de daño (corazón en storm/impact).
 */
export type DamageVfxId = 'storm' | 'impact' | 'fire' | 'ice' | 'poison' | 'shadow' | 'flash' | 'off';
export type HealVfxId = 'aura' | 'rings' | 'crosses' | 'off';

export const DAMAGE_VFX_OPTIONS: ReadonlyArray<{
  id: DamageVfxId;
  label: string;
  description: string;
}> = [
  { id: 'storm', label: 'Relámpago', description: 'Rayo, onda y desgaste progresivo' },
  { id: 'impact', label: 'Impacto', description: 'Onda y desgaste progresivo' },
  { id: 'fire', label: 'Fuego', description: 'Llamas y brasas ascendentes' },
  { id: 'ice', label: 'Hielo', description: 'Escarcha y cristales fríos' },
  { id: 'poison', label: 'Veneno', description: 'Burbujas y goteo tóxico' },
  { id: 'shadow', label: 'Oscuridad', description: 'Vórtice oscuro giratorio' },
  { id: 'flash', label: 'Destello', description: 'Solo el destello de impacto' },
  { id: 'off', label: 'Sin efecto', description: 'Solo el número de daño' },
];

/** Solo Relámpago e Impacto sacuden el panel; Destello y Sin efecto no. */
export function damageVfxShakes(id: DamageVfxId): boolean {
  return id !== 'flash' && id !== 'off';
}

export const HEAL_VFX_OPTIONS: ReadonlyArray<{
  id: HealVfxId;
  label: string;
  description: string;
}> = [
  { id: 'aura', label: 'Aura', description: 'Anillos, haces y cruces' },
  { id: 'rings', label: 'Anillos', description: 'Solo los anillos de aura' },
  { id: 'crosses', label: 'Cruces', description: 'Haces de luz y cruces' },
  { id: 'off', label: 'Sin efecto', description: 'Solo el número de salud' },
];

/** Preferencias visuales del panel (localStorage): mesa, fondo y VFX de LP. */
export interface DuelLayoutPrefs {
  playerRotations: [QuarterTurn, QuarterTurn];
  dockPosition: 'top' | 'bottom';
  dockIconRotation: QuarterTurn;
  background: DuelBackgroundId;
  backgroundTone: DuelBackgroundToneId;
  damageVfx: DamageVfxId;
  healVfx: HealVfxId;
}

export const DUEL_LAYOUT_KEY = 'duel-vault-layout-v1';

/**
 * ¿El dispositivo está girado 180° respecto a su orientación principal?
 * (landscape-secondary = 270, portrait-secondary = 180). Pasa al poner el
 * celular del otro lado de la mesa: sin compensar, J1 y J2 intercambian
 * lado físico aunque nadie se movió de silla.
 */
export function isFlippedOrientationAngle(angle: number): boolean {
  return angle === 180 || angle === 270;
}

/**
 * Orden visual de los paneles. Base: landscape J1 izquierda / J2 derecha,
 * portrait J2 arriba / J1 abajo. Con el dispositivo girado 180° se
 * invierte el orden en pantalla para que cada jugador conserve su lado
 * físico de la mesa.
 */
export function orderedPlayersFor(
  isLandscapeLayout: boolean,
  isFlippedOrientation: boolean,
): readonly [0 | 1, 0 | 1] {
  const base: readonly [0 | 1, 0 | 1] = isLandscapeLayout ? [0, 1] : [1, 0];
  return isFlippedOrientation ? [base[1], base[0]] : base;
}

export const DEFAULT_DUEL_LAYOUT: DuelLayoutPrefs = {
  playerRotations: [0, 0],
  dockPosition: 'bottom',
  dockIconRotation: 0,
  background: 'hex',
  backgroundTone: 'oscuro',
  damageVfx: 'storm',
  healVfx: 'aura',
};

function toQuarterTurn(val: unknown): QuarterTurn {
  return val === 90 || val === 180 || val === 270 ? val : 0;
}

function toBackgroundId(val: unknown): DuelBackgroundId {
  return val === 'grid' || val === 'carbon' ? val : 'hex';
}

function toBackgroundToneId(val: unknown): DuelBackgroundToneId {
  return val === 'grafito' || val === 'azulado' || val === 'calido' || val === 'claro'
    ? val
    : 'oscuro';
}

function toDamageVfxId(val: unknown): DamageVfxId {
  return val === 'impact' || val === 'fire' || val === 'ice' || val === 'poison' || val === 'shadow' || val === 'flash' || val === 'off' ? val : 'storm';
}

function toHealVfxId(val: unknown): HealVfxId {
  return val === 'rings' || val === 'crosses' || val === 'off' ? val : 'aura';
}

export function loadDuelLayout(): DuelLayoutPrefs {
  try {
    const raw = globalThis.localStorage?.getItem(DUEL_LAYOUT_KEY);
    if (!raw) return DEFAULT_DUEL_LAYOUT;
    const parsed = JSON.parse(raw) as {
      p?: unknown[];
      pos?: unknown;
      ir?: unknown;
      bg?: unknown;
      bgt?: unknown;
      dvfx?: unknown;
      hvfx?: unknown;
    };
    const p0 = Array.isArray(parsed.p) ? toQuarterTurn(parsed.p[0]) : 0;
    const p1 = Array.isArray(parsed.p) ? toQuarterTurn(parsed.p[1]) : 0;
    const pos = parsed.pos === 'top' ? 'top' : 'bottom';
    const ir = toQuarterTurn(parsed.ir);
    const background = toBackgroundId(parsed.bg);
    const backgroundTone = toBackgroundToneId(parsed.bgt);
    // Prefs guardadas antes de la galería no traen dvfx/hvfx: caen al completo.
    const damageVfx = toDamageVfxId(parsed.dvfx);
    const healVfx = toHealVfxId(parsed.hvfx);
    return {
      playerRotations: [p0, p1],
      dockPosition: pos,
      dockIconRotation: ir,
      background,
      backgroundTone,
      damageVfx,
      healVfx,
    };
  } catch {
    return DEFAULT_DUEL_LAYOUT;
  }
}

export function saveDuelLayout(layout: DuelLayoutPrefs): void {
  try {
    globalThis.localStorage?.setItem(
      DUEL_LAYOUT_KEY,
      JSON.stringify({
        p: layout.playerRotations,
        pos: layout.dockPosition,
        ir: layout.dockIconRotation,
        bg: layout.background,
        bgt: layout.backgroundTone,
        dvfx: layout.damageVfx,
        hvfx: layout.healVfx,
      }),
    );
  } catch {
    // Ignore storage errors
  }
}

/**
 * Cryptographically uniform integer in [0, maxExclusive) using rejection sampling
 * so every outcome has exact mathematical probability 1 / maxExclusive (zero modulo bias).
 */
export function fairRandomInt(maxExclusive: number): number {
  const cryptoObj = globalThis.crypto;
  if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
    const buf = new Uint32Array(1);
    const limit = Math.floor(0x100000000 / maxExclusive) * maxExclusive;
    let value = 0;
    do {
      cryptoObj.getRandomValues(buf);
      value = buf[0] ?? 0;
    } while (value >= limit);
    return value % maxExclusive;
  }
  return Math.floor(Math.random() * maxExclusive);
}

export function rollFairCoin(): 'Cara' | 'Cruz' {
  return fairRandomInt(2) === 0 ? 'Cara' : 'Cruz';
}

export type DieValue = 1 | 2 | 3 | 4 | 5 | 6;
export type DicePair = readonly [DieValue, DieValue];

export function rollFairDie(): DieValue {
  return (fairRandomInt(6) + 1) as DieValue;
}

export function rollDicePair(rng: () => DieValue = rollFairDie): DicePair {
  return [rng(), rng()];
}

export function dicePairSum(pair: DicePair): number {
  return pair[0] + pair[1];
}

export function decideDiceWinner(
  rolls: readonly [DicePair, DicePair],
): 0 | 1 | 'tie' {
  const first = dicePairSum(rolls[0]);
  const second = dicePairSum(rolls[1]);
  if (first === second) return 'tie';
  return first > second ? 0 : 1;
}

export interface CounterSparkState {
  key: number;
  delta: number;
}

export const RECENT_NICKNAMES_KEY = 'duel-vault-recent-nicknames-v1';
export const RANDOM_CALLSIGNS = ['Kaelen', 'Lyra', 'Orion', 'Vex', 'Nyx', 'Solaris', 'Draco', 'Astra'];
export const COUNTER_PRESETS = ['Contador', 'Hechizo', 'Carga', 'Energía'];

export const CROSS_LAYOUTS = [
  { left: '20%', bottom: '20%', delay: '0ms', size: 'w-5 h-5' },
  { left: '34%', bottom: '12%', delay: '120ms', size: 'w-6 h-6' },
  { left: '50%', bottom: '24%', delay: '60ms', size: 'w-4 h-4' },
  { left: '66%', bottom: '14%', delay: '180ms', size: 'w-6 h-6' },
  { left: '78%', bottom: '22%', delay: '90ms', size: 'w-5 h-5' },
  { left: '42%', bottom: '32%', delay: '220ms', size: 'w-4 h-4' },
];

export function formatTimerClock(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function loadRecentNicknames(): string[] {
  if (typeof globalThis.localStorage === 'undefined') return [];
  try {
    const raw = globalThis.localStorage.getItem(RECENT_NICKNAMES_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr)
      ? arr.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).slice(0, 6)
      : [];
  } catch {
    return [];
  }
}

export function saveRecentNickname(name: string): string[] {
  const clean = name.trim().slice(0, 20);
  const prev = loadRecentNicknames().filter((item) => item.toLowerCase() !== clean.toLowerCase());
  const next = clean ? [clean, ...prev].slice(0, 6) : prev;
  try {
    globalThis.localStorage?.setItem(RECENT_NICKNAMES_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
  return next;
}

export const DieFaceSvg: React.FC<{ value: number; className?: string }> = ({
  value,
  className = 'w-16 h-16',
}) => {
  const pips: Record<number, Array<[number, number]>> = {
    1: [[12, 12]],
    2: [
      [7, 7],
      [17, 17],
    ],
    3: [
      [7, 7],
      [12, 12],
      [17, 17],
    ],
    4: [
      [7, 7],
      [17, 7],
      [7, 17],
      [17, 17],
    ],
    5: [
      [7, 7],
      [17, 7],
      [12, 12],
      [7, 17],
      [17, 17],
    ],
    6: [
      [7, 6.5],
      [17, 6.5],
      [7, 12],
      [17, 12],
      [7, 17.5],
      [17, 17.5],
    ],
  };
  const coords = pips[value] ?? pips[1]!;
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <rect
        x="2"
        y="2"
        width="20"
        height="20"
        rx="4"
        fill="#0f1f48"
        stroke="#38bdf8"
        strokeWidth="1.5"
      />
      {coords.map(([cx, cy], idx) => (
        <circle key={idx} cx={cx} cy={cy} r="2" fill="#f8fafc" />
      ))}
    </svg>
  );
};

export type StartFlowState =
  | { step: 'confirm' }
  | {
      step: 'roll';
      turn: 0 | 1;
      rolling: boolean;
      round: number;
      rolls: readonly [DicePair | null, DicePair | null];
      rollKey: number;
    }
  | { step: 'tie'; round: number; rolls: readonly [DicePair, DicePair]; rollKey: number }
  | {
      step: 'decide';
      round: number;
      winner: 0 | 1;
      rolls: readonly [DicePair, DicePair];
      rollKey: number;
    };

export function initialStartFlow(duelActive: boolean): StartFlowState {
  return duelActive
    ? { step: 'confirm' }
    : { step: 'roll', turn: 0, rolling: false, round: 1, rolls: [null, null], rollKey: 0 };
}

export function applyStartDiceRoll(
  flow: StartFlowState,
  player: 0 | 1,
  pair: DicePair,
): StartFlowState {
  if (flow.step !== 'roll' || flow.turn !== player || flow.rolls[player] !== null) {
    return flow;
  }
  if (player === 0) {
    return { ...flow, turn: 1, rolling: false, rolls: [pair, null] };
  }
  const first = flow.rolls[0];
  if (!first) return flow;
  const rolls: readonly [DicePair, DicePair] = [first, pair];
  const winner = decideDiceWinner(rolls);
  return winner === 'tie'
    ? { step: 'tie', round: flow.round, rolls, rollKey: flow.rollKey }
    : { step: 'decide', round: flow.round, winner, rolls, rollKey: flow.rollKey };
}

export function repeatStartDiceRound(flow: StartFlowState): StartFlowState {
  if (flow.step !== 'tie') return flow;
  return {
    step: 'roll',
    turn: 0,
    rolling: false,
    round: flow.round + 1,
    rolls: [null, null],
    rollKey: flow.rollKey,
  };
}

export const PHASE_FULL_LABELS: Record<DuelPhase, string> = {
  DP: 'Draw Phase',
  SP: 'Standby Phase',
  MP1: 'Main Phase 1',
  BP: 'Battle Phase',
  MP2: 'Main Phase 2',
  EP: 'End Phase',
};

export const CUBE_FACE_ROTATIONS: Record<number, string> = {
  1: 'rotateX(0deg) rotateY(0deg)',
  2: 'rotateX(0deg) rotateY(-90deg)',
  3: 'rotateX(0deg) rotateY(180deg)',
  4: 'rotateX(0deg) rotateY(90deg)',
  5: 'rotateX(-90deg) rotateY(0deg)',
  6: 'rotateX(90deg) rotateY(0deg)',
};

export interface DuelSummaryStats {
  turns: number;
  damageTaken: [number, number];
  healingDone: [number, number];
  lp: [number, number];
}

export function computeDuelSummary(session: DuelSessionState): DuelSummaryStats {
  const damageTaken: [number, number] = [0, 0];
  const healingDone: [number, number] = [0, 0];
  for (const item of session.history) {
    if (item.player === 'both') continue;
    const p = item.player;
    const diff = item.after[p] - item.before[p];
    if (diff < 0) damageTaken[p] += Math.abs(diff);
    else if (diff > 0) healingDone[p] += diff;
  }
  return {
    turns: session.turn.number,
    damageTaken,
    healingDone,
    lp: [session.players[0].lp, session.players[1].lp],
  };
}
