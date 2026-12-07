import React from 'react';
import type { DuelPhase, DuelSessionState } from '../core/types';

export interface CombatVfxState {
  key: number;
  type: 'damage' | 'heal';
  amount: number;
}

export interface CounterSparkState {
  key: number;
  delta: number;
}

export const RECENT_NICKNAMES_KEY = 'duel-vault-recent-nicknames-v1';
export const RANDOM_CALLSIGNS = ['Kaelen', 'Lyra', 'Orion', 'Vex', 'Nyx', 'Solaris', 'Draco', 'Astra'];
export const COUNTER_PRESETS = ['Contador', 'Hechizo', 'Carga', 'Energía'];

export const SHARD_LAYOUTS = [
  { top: '26%', left: '28%', x: '-14px', rot: '-68deg', delay: '0ms', size: 10 },
  { top: '34%', left: '48%', x: '10px', rot: '75deg', delay: '45ms', size: 12 },
  { top: '42%', left: '66%', x: '18px', rot: '54deg', delay: '25ms', size: 9 },
  { top: '48%', left: '36%', x: '-8px', rot: '-92deg', delay: '70ms', size: 11 },
  { top: '52%', left: '56%', x: '14px', rot: '88deg', delay: '95ms', size: 8 },
  { top: '38%', left: '22%', x: '-18px', rot: '-52deg', delay: '110ms', size: 10 },
];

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

export const DieFaceSvg: React.FC<{ value: number }> = ({ value }) => {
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
    <svg viewBox="0 0 24 24" className="w-16 h-16" aria-hidden="true">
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

export interface StartFlowState {
  step: 'confirm' | 'call' | 'result';
  caller: 0 | 1;
  calledSide: 'Cara' | 'Cruz';
  outcome: 'Cara' | 'Cruz';
  winner: 0 | 1;
  flipKey: number;
  flipping: boolean;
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
