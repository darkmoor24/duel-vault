import { describe, expect, it } from 'vitest';
import { defaultDuelSession } from '../src/core/db';
import {
  advancePhase,
  applyDamage,
  applyHalve,
  applyHeal,
  applyReset,
  computeRemainingSec,
  pauseTimer,
  resetTimer,
  sanitizeAmountInput,
  startTimer,
  undoLastAction,
} from '../src/duel/engine';

describe('duel-panel engine', () => {
  it('applies damage, heal, halve (Math.ceil), and reset with full undo support', () => {
    let s = defaultDuelSession();

    s = applyDamage(s, 0, 2500);
    expect(s.players[0].lp).toBe(5500);

    // Clamp input at 99_999 and LP floor at 0
    expect(sanitizeAmountInput('1234567')).toBe(12345);
    s = applyDamage(s, 0, 99999);
    expect(s.players[0].lp).toBe(0);

    // Undo restores 5500
    s = undoLastAction(s);
    expect(s.players[0].lp).toBe(5500);

    // Heal caps at 999_999
    s = applyHeal(s, 1, 99999);
    expect(s.players[1].lp).toBe(107999);

    // Halve uses official Math.ceil rounding (75 -> 38, 1 -> 1, 0 -> 0)
    s = applyDamage(s, 0, 5425); // 5500 - 5425 = 75
    expect(s.players[0].lp).toBe(75);
    s = applyHalve(s, 0);
    expect(s.players[0].lp).toBe(38);

    // 1 LP halved stays 1 LP (no-op)
    const oneLp = applyDamage({ ...defaultDuelSession() }, 0, 7999);
    expect(oneLp.players[0].lp).toBe(1);
    expect(applyHalve(oneLp, 0).players[0].lp).toBe(1);

    // Reset is undoable
    const preResetLp0 = s.players[0].lp;
    s = applyReset(s);
    expect(s.players[0].lp).toBe(8000);
    expect(s.players[1].lp).toBe(8000);
    s = undoLastAction(s);
    expect(s.players[0].lp).toBe(preResetLp0);
  });

  it('caps history at 50 entries', () => {
    let s = defaultDuelSession();
    for (let i = 0; i < 65; i++) {
      s = applyDamage(s, 0, 10);
    }
    expect(s.history).toHaveLength(50);
  });

  it('advances phases through DP->SP->MP1->BP->MP2->EP and swaps active player on next turn', () => {
    let s = defaultDuelSession();
    expect(s.turn).toEqual({ number: 1, activePlayer: 0, phase: 'DP' });

    s = advancePhase(s);
    expect(s.turn.phase).toBe('SP');
    s = advancePhase(s);
    expect(s.turn.phase).toBe('MP1');
    s = advancePhase(s);
    expect(s.turn.phase).toBe('BP');
    s = advancePhase(s);
    expect(s.turn.phase).toBe('MP2');
    s = advancePhase(s);
    expect(s.turn.phase).toBe('EP');

    // Advancing past EP starts turn 2 for Player 2
    s = advancePhase(s);
    expect(s.turn).toEqual({ number: 2, activePlayer: 1, phase: 'DP' });
  });

  it('computes drift-free timer remaining seconds across pause, resume, and negative clock skew', () => {
    let timer = defaultDuelSession().timer;
    timer = { ...timer, enabled: true, durationSec: 120 };

    timer = startTimer(timer, 10_000);
    expect(computeRemainingSec(timer, 25_000)).toBe(105);

    // Negative clock skew never increases remaining time above duration
    expect(computeRemainingSec(timer, 5_000)).toBe(120);

    timer = pauseTimer(timer, 30_000);
    expect(computeRemainingSec(timer, 999_000)).toBe(100);

    timer = startTimer(timer, 1_000_000);
    expect(computeRemainingSec(timer, 1_050_000)).toBe(50);
    expect(computeRemainingSec(timer, 1_200_000)).toBe(0);

    timer = resetTimer(timer, 300);
    expect(computeRemainingSec(timer, 1_200_000)).toBe(300);
  });
});
