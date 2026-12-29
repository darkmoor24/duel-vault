import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import {
  defaultDuelSession,
  getAppState,
  resetDbConnectionForTests,
  setAppState,
} from '../src/core/db';
import {
  DEFAULT_DUEL_AUDIO,
  DRAW_PHASE_SECONDS,
  clampDamageDelayMs,
  createDuelSnapshot,
  loadDuelAudioFastSync,
  loadDuelSnapshotFastSync,
  loadDuelSnapshotFromIdb,
  parseDuelSnapshot,
  persistDuelSnapshotFaultTolerant,
  shouldRestoreDuelSnapshot,
  sanitizeDuelAudioSettings,
  adjustPlayerCounter,
  advancePhase,
  applyDamage,
  applyHalve,
  applyHeal,
  applyReset,
  computeRemainingSec,
  endTurn,
  pauseTimer,
  resetPlayerCounter,
  resetTimer,
  sanitizeAmountInput,
  setPlayerCounterLabel,
  setPlayerName,
  startNewDuel,
  startTimer,
  toggleNormalSummon,
  undoLastAction,
} from '../src/duel/engine';
import {
  DEFAULT_DUEL_LAYOUT,
  DUEL_LAYOUT_KEY,
  computeDuelSummary,
  applyStartDiceRoll,
  damageVfxShakes,
  decideDiceWinner,
  dicePairSum,
  initialStartFlow,
  isFlippedOrientationAngle,
  loadDuelLayout,
  orderedPlayersFor,
  repeatStartDiceRound,
  rollDicePair,
  rollFairCoin,
  rollFairDie,
  saveDuelLayout,
} from '../src/duel/duelUi';
import {
  createInitialDuelStoreState,
  duelReducer,
  duelSelectors,
} from '../src/duel/duelStore';

describe('duel-panel engine', () => {
  it('orden de paneles: J1 conserva su lado físico al girar el celular 180°', () => {
    // Orientación principal: landscape J1 izquierda, portrait J1 abajo.
    expect(isFlippedOrientationAngle(0)).toBe(false);
    expect(isFlippedOrientationAngle(90)).toBe(false);
    expect(orderedPlayersFor(true, false)).toEqual([0, 1]);
    expect(orderedPlayersFor(false, false)).toEqual([1, 0]);
    // Celular del otro lado de la mesa (270 landscape / 180 portrait):
    // el orden en pantalla se invierte y nadie cambia de lado físico.
    expect(isFlippedOrientationAngle(270)).toBe(true);
    expect(isFlippedOrientationAngle(180)).toBe(true);
    expect(orderedPlayersFor(true, true)).toEqual([1, 0]);
    expect(orderedPlayersFor(false, true)).toEqual([0, 1]);
  });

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

  it('skips BP and MP2 on Turn 1 and uses all 6 phases starting Turn 2', () => {
    let s = defaultDuelSession();
    expect(s.turn).toEqual({ number: 1, activePlayer: 0, phase: 'DP' });

    s = advancePhase(s);
    expect(s.turn.phase).toBe('SP');
    s = advancePhase(s);
    expect(s.turn.phase).toBe('MP1');
    s = advancePhase(s);
    expect(s.turn.phase).toBe('EP');

    // Advancing past EP on Turn 1 starts Turn 2 for Player 2
    s = advancePhase(s);
    expect(s.turn).toEqual({ number: 2, activePlayer: 1, phase: 'DP' });

    // Turn 2 includes BP and MP2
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
    s = advancePhase(s);
    expect(s.turn).toEqual({ number: 3, activePlayer: 0, phase: 'DP' });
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

  it('supports nicknames, generic clamped player counters, and startNewDuel with 15s Draw Phase', () => {
    expect(DRAW_PHASE_SECONDS).toBe(15);
    let s = defaultDuelSession();

    s = setPlayerName(s, 0, '  Kaelen  ');
    s = setPlayerName(s, 1, '');
    expect(s.players[0].name).toBe('Kaelen');
    expect(s.players[1].name).toBeUndefined();

    // Counter works regardless of active turn and clamps cleanly between 0 and 99
    s = adjustPlayerCounter(s, 1, 3);
    s = adjustPlayerCounter(s, 1, -1);
    expect(s.players[1].counter).toBe(2);
    s = adjustPlayerCounter(s, 1, -10);
    expect(s.players[1].counter).toBe(0);
    s = adjustPlayerCounter(s, 0, 150);
    expect(s.players[0].counter).toBe(99);
    s = setPlayerCounterLabel(s, 0, '  Hechizo  ');
    expect(s.players[0].counterLabel).toBe('Hechizo');

    // Damage then reset preserves names/labels/colors while clearing LP to 8000 and counters to 0
    s = applyDamage(s, 0, 1500);
    s = applyReset(s);
    expect(s.players[0].lp).toBe(8000);
    expect(s.players[0].counter).toBe(0);
    expect(s.players[0].name).toBe('Kaelen');
    expect(s.players[0].counterLabel).toBe('Hechizo');

    // startNewDuel chooses starter on Turn 1 DP and clears counters
    s = adjustPlayerCounter(s, 1, 4);
    s = resetPlayerCounter(s, 1);
    expect(s.players[1].counter).toBe(0);
    s = adjustPlayerCounter(s, 0, 5);
    s = startNewDuel(s, 1);
    expect(s.players[0].counter).toBe(0);
    expect(s.turn).toEqual({ number: 1, activePlayer: 1, phase: 'DP' });
  });

  it('computes duel summary totals for turns, damage, and healing', () => {
    let s = defaultDuelSession();
    s = applyDamage(s, 0, 1800);
    s = applyDamage(s, 0, 1200);
    s = applyHeal(s, 0, 500);
    s = advancePhase(s);
    s = applyDamage(s, 1, 2400);

    const summary = computeDuelSummary(s);
    expect(summary.turns).toBe(1);
    expect(summary.damageTaken).toEqual([3000, 2400]);
    expect(summary.healingDone).toEqual([500, 0]);
    expect(summary.lp).toEqual([5500, 5600]);
  });

  it('produces uniform fair coin (50/50) and fair D6 die (1..6) distributions', () => {
    let heads = 0;
    const dieCounts = [0, 0, 0, 0, 0, 0];
    const samples = 6000;
    for (let i = 0; i < samples; i++) {
      const c = rollFairCoin();
      expect(c === 'Cara' || c === 'Cruz').toBe(true);
      if (c === 'Cara') heads++;

      const d = rollFairDie();
      expect(d).toBeGreaterThanOrEqual(1);
      expect(d).toBeLessThanOrEqual(6);
      dieCounts[d - 1] = (dieCounts[d - 1] ?? 0) + 1;
    }
    // Within generous statistical bounds (~5 sigma) for 6000 fair trials
    expect(heads).toBeGreaterThan(2750);
    expect(heads).toBeLessThan(3250);
    for (const count of dieCounts) {
      expect(count).toBeGreaterThan(800);
      expect(count).toBeLessThan(1200);
    }
  });

  it('handles Redux-pattern duelReducer actions and selectors deterministically', () => {
    let state = createInitialDuelStoreState();
    expect(state.duelActive).toBe(false);
    expect(state.activeModal).toBeNull();
    expect(duelSelectors.playerLabel(state.session, 0)).toBe('J1');
    expect(duelSelectors.anyoneZeroLp(state.session)).toBe(false);

    state = duelReducer(state, { type: 'DUEL_ACTIVE_SET', active: true });
    state = duelReducer(state, {
      type: 'MODAL_OPEN',
      modal: { kind: 'lp', player: 0, inputVal: '500' },
    });
    expect(state.duelActive).toBe(true);
    expect(state.activeModal).toEqual({ kind: 'lp', player: 0, inputVal: '500' });

    state = duelReducer(state, { type: 'VFX_SET', player: 1, vfx: { key: 42, type: 'halve', amount: 4000 } });
    expect(state.vfx[1]?.type).toBe('halve');
    state = duelReducer(state, { type: 'VFX_CLEAR_IF_KEY', player: 1, key: 999 });
    expect(state.vfx[1]?.key).toBe(42);
    state = duelReducer(state, { type: 'VFX_CLEAR_IF_KEY', player: 1, key: 42 });
    expect(state.vfx[1]).toBeNull();

    state = duelReducer(state, { type: 'MODAL_CLOSE' });
    expect(state.activeModal).toBeNull();
  });

  it('only Relampago/Impacto shake; Destello and Sin efecto do not', () => {
    expect(damageVfxShakes('storm')).toBe(true);
    expect(damageVfxShakes('impact')).toBe(true);
    expect(damageVfxShakes('flash')).toBe(false);
    expect(damageVfxShakes('off')).toBe(false);
  });

  it('clamps damageDelayMs to 0..3000 and validates audio prefs on load', () => {
    expect(clampDamageDelayMs(-50)).toBe(0);
    expect(clampDamageDelayMs(800.9)).toBe(800);
    expect(clampDamageDelayMs(99999)).toBe(3000);
    expect(clampDamageDelayMs(Number.NaN)).toBe(DEFAULT_DUEL_AUDIO.damageDelayMs);
    expect(clampDamageDelayMs('800')).toBe(DEFAULT_DUEL_AUDIO.damageDelayMs);
    expect(clampDamageDelayMs(undefined)).toBe(DEFAULT_DUEL_AUDIO.damageDelayMs);

    expect(
      sanitizeDuelAudioSettings({
        damageMode: 'inventado' as never,
        damageDelayMs: 99999,
        damagePreset: '',
        muted: 'si' as never,
      }),
    ).toEqual({ ...DEFAULT_DUEL_AUDIO, damageDelayMs: 3000 });
    expect(
      sanitizeDuelAudioSettings({ damageMode: 'custom', damageDelayMs: -1, muted: true }),
    ).toMatchObject({ damageMode: 'custom', damageDelayMs: 0, muted: true });

    const store = new Map<string, string>();
    const stub = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    };
    const prev = globalThis.localStorage;
    Object.defineProperty(globalThis, 'localStorage', { value: stub, configurable: true });
    try {
      store.set(
        'duel-vault-audio-v2',
        JSON.stringify({ damageMode: 'custom', damageDelayMs: 123456, healPreset: 42 }),
      );
      const loaded = loadDuelAudioFastSync();
      expect(loaded.damageMode).toBe('custom');
      expect(loaded.damageDelayMs).toBe(3000);
      expect(loaded.healPreset).toBe(DEFAULT_DUEL_AUDIO.healPreset);

      store.set('duel-vault-audio-v2', JSON.stringify({ damageMode: 'nope', damageDelayMs: -5 }));
      expect(loadDuelAudioFastSync()).toMatchObject({ damageMode: 'synth', damageDelayMs: 0 });
    } finally {
      Object.defineProperty(globalThis, 'localStorage', { value: prev, configurable: true });
    }
  });

  it('persists the chosen damage/heal VFX variants in layout prefs', () => {
    const store = new Map<string, string>();
    const stub = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    };
    const prev = globalThis.localStorage;
    Object.defineProperty(globalThis, 'localStorage', { value: stub, configurable: true });
    try {
      // Sin prefs guardadas: efecto completo por defecto.
      expect(loadDuelLayout().damageVfx).toBe('storm');
      expect(loadDuelLayout().healVfx).toBe('aura');

      saveDuelLayout({ ...DEFAULT_DUEL_LAYOUT, damageVfx: 'flash', healVfx: 'off' });
      expect(loadDuelLayout().damageVfx).toBe('flash');
      expect(loadDuelLayout().healVfx).toBe('off');

      // Prefs de antes de la galería (sin dvfx/hvfx) y valores inválidos
      // caen al efecto completo, sin romper el resto del layout.
      store.set(DUEL_LAYOUT_KEY, JSON.stringify({ p: [90, 0], pos: 'top', ir: 0, bg: 'grid' }));
      const legacy = loadDuelLayout();
      expect(legacy.damageVfx).toBe('storm');
      expect(legacy.healVfx).toBe('aura');
      expect(legacy.background).toBe('grid');

      store.set(DUEL_LAYOUT_KEY, JSON.stringify({ dvfx: 'nope', hvfx: 42 }));
      expect(loadDuelLayout().damageVfx).toBe('storm');
      expect(loadDuelLayout().healVfx).toBe('aura');
    } finally {
      Object.defineProperty(globalThis, 'localStorage', { value: prev, configurable: true });
    }
  });

  it('normal summon: toggle por jugador y se reinicia al entrar a su turno', () => {
    const base = defaultDuelSession();
    expect(base.players[0].normalSummonUsed).toBeFalsy();

    const marked = toggleNormalSummon(base, 0);
    expect(marked.players[0].normalSummonUsed).toBe(true);
    expect(marked.players[1].normalSummonUsed).toBeFalsy();
    // Toggle de nuevo desmarca (corrección de toque accidental).
    expect(toggleNormalSummon(marked, 0).players[0].normalSummonUsed).toBe(false);

    // Al pasar el turno se desactivan ambas marcas: la del jugador que
    // sale se apaga en ese momento y la del que entra arranca disponible.
    const bothMarked = toggleNormalSummon(marked, 1);
    const next = endTurn(bothMarked);
    expect(next.turn.activePlayer).toBe(1);
    expect(next.players[1].normalSummonUsed).toBe(false);
    expect(next.players[0].normalSummonUsed).toBe(false);

    // Duelo nuevo limpia ambas marcas.
    const fresh = startNewDuel(bothMarked, 0);
    expect(fresh.players[0].normalSummonUsed).toBe(false);
    expect(fresh.players[1].normalSummonUsed).toBe(false);
  });

  it('dados de inicio: J1 tira, luego J2, mayor suma gana y empate repite', () => {
    expect(initialStartFlow(true)).toEqual({ step: 'confirm' });
    const start = initialStartFlow(false);
    expect(start.step).toBe('roll');
    if (start.step !== 'roll') throw new Error('flujo inicial inválido');

    // Fuera de turno no cambia nada (misma referencia).
    expect(applyStartDiceRoll(start, 1, [6, 6])).toBe(start);

    const afterJ1 = applyStartDiceRoll(start, 0, [4, 5]);
    expect(afterJ1).toMatchObject({ step: 'roll', turn: 1, rolls: [[4, 5], null] });
    if (afterJ1.step !== 'roll') throw new Error('flujo inválido');
    expect(applyStartDiceRoll(afterJ1, 0, [1, 1])).toBe(afterJ1);

    const decided = applyStartDiceRoll(afterJ1, 1, [3, 3]);
    expect(decided).toMatchObject({ step: 'decide', winner: 0, rolls: [[4, 5], [3, 3]] });
    expect(dicePairSum([4, 5])).toBe(9);
    expect(decideDiceWinner([[2, 2], [6, 1]])).toBe(1);
    expect(decideDiceWinner([[3, 5], [4, 4]])).toBe('tie');

    const tied = applyStartDiceRoll(afterJ1, 1, [4, 5]);
    expect(tied.step).toBe('tie');
    const repeated = repeatStartDiceRound(tied);
    expect(repeated).toMatchObject({
      step: 'roll',
      turn: 0,
      round: 2,
      rolls: [null, null],
    });
    expect(repeatStartDiceRound(decided)).toBe(decided);

    const sequence = [2, 6] as const;
    let idx = 0;
    expect(rollDicePair(() => sequence[idx++] ?? 1)).toEqual([2, 6]);
  });

  it('persistencia: foto completa restaura duelo activo y relojes pausados', async () => {
    const base = defaultDuelSession();
    const session = {
      ...base,
      players: [
        {
          ...base.players[0],
          lp: 4200,
          name: 'Sergio',
          counter: 3,
          counterLabel: 'Contadores',
          normalSummonUsed: true,
        },
        { ...base.players[1], lp: 6500, name: 'Rival', counter: 1 },
      ] as typeof base.players,
      turn: { number: 4, activePlayer: 1 as const, phase: 'BP' as const },
      history: [
        {
          id: 'h1',
          type: 'damage' as const,
          player: 0 as const,
          before: [8000, 8000] as [number, number],
          after: [4200, 8000] as [number, number],
          turnNumber: 4,
          phase: 'BP' as const,
          timestamp: 123,
        },
      ],
      timer: {
        enabled: true,
        durationSec: 180,
        anchorMs: 10_000,
        accumulatedMs: 5_000,
        running: true,
      },
    };
    const snapshot = createDuelSnapshot(
      {
        session,
        duelActive: true,
        initialDrawOpen: false,
        playerTimers: [
          { ...session.timer, accumulatedMs: 20_000 },
          {
            enabled: true,
            durationSec: 180,
            anchorMs: null,
            accumulatedMs: 30_000,
            running: false,
          },
        ],
      },
      25_000,
    );
    expect(snapshot.timersWereRunning).toBe(true);
    expect(snapshot.session.timer).toMatchObject({
      running: false,
      anchorMs: null,
      accumulatedMs: 20_000,
    });
    expect(snapshot.playerTimers[0]).toMatchObject({
      running: false,
      anchorMs: null,
      accumulatedMs: 35_000,
    });

    const restored = parseDuelSnapshot(JSON.parse(JSON.stringify(snapshot)));
    expect(restored).toMatchObject({
      duelActive: true,
      initialDrawOpen: false,
      savedAt: 25_000,
      session: {
        turn: { number: 4, activePlayer: 1, phase: 'BP' },
      },
    });
    expect(restored?.session.players[0]).toMatchObject({
      lp: 4200,
      name: 'Sergio',
      counter: 3,
      normalSummonUsed: true,
    });
    expect(restored?.session.history).toHaveLength(1);
    expect(restored?.playerTimers[1].accumulatedMs).toBe(30_000);

    // Sesión vieja sin campos nuevos: se lee sin romper y no inventa duelo activo.
    const legacy = parseDuelSnapshot(session, 999);
    expect(legacy).toMatchObject({
      savedAt: 999,
      duelActive: false,
      initialDrawOpen: false,
      timersWereRunning: false,
    });
    expect(legacy?.session.timer.running).toBe(false);
    expect(legacy?.playerTimers[0].accumulatedMs).toBe(0);

    // Una foto vieja no pisa estado nuevo ni cambios locales.
    expect(shouldRestoreDuelSnapshot(restored, 24_999, false)).toBe(true);
    expect(shouldRestoreDuelSnapshot(restored, 25_000, false)).toBe(false);
    expect(shouldRestoreDuelSnapshot(restored, 1, true)).toBe(false);
    expect(shouldRestoreDuelSnapshot(null, 0, false)).toBe(false);
  });

  it('persistencia: localStorage borrado/corrupto restaura desde IndexedDB', async () => {
    await resetDbConnectionForTests();
    await new Promise<void>((resolve) => {
      const req = indexedDB.deleteDatabase('duel-vault-db');
      req.onsuccess = () => resolve();
      req.onerror = () => resolve();
      req.onblocked = () => resolve();
    });
    const store = new Map<string, string>();
    const prev = globalThis.localStorage;
    Object.defineProperty(globalThis, 'localStorage', {
      value: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => void store.set(key, value),
        removeItem: (key: string) => void store.delete(key),
      },
      configurable: true,
    });
    try {
      const base = defaultDuelSession();
      const snapshot = createDuelSnapshot(
        {
          session: {
            ...base,
            players: [
              { ...base.players[0], lp: 3100, name: 'Sergio' },
              { ...base.players[1], lp: 8000 },
            ],
            turn: { number: 1, activePlayer: 0, phase: 'DP' },
          },
          duelActive: true,
          initialDrawOpen: true,
          playerTimers: [base.timer, { ...base.timer }],
        },
        50_000,
      );
      persistDuelSnapshotFaultTolerant(snapshot);
      expect(loadDuelSnapshotFastSync()?.session.players[0].lp).toBe(3100);
      const initial = createInitialDuelStoreState();
      expect(initial.duelActive).toBe(true);
      expect(initial.initialDrawOpen).toBe(true);
      expect(initial.session.players[0].lp).toBe(3100);

      // Esperar la escritura IDB y simular reinicio con LS borrado.
      for (let i = 0; i < 20 && !(await getAppState('duel_session')); i++) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      store.clear();
      expect(loadDuelSnapshotFastSync()).toBeNull();
      const fromIdb = await loadDuelSnapshotFromIdb();
      expect(fromIdb).toMatchObject({
        savedAt: 50_000,
        duelActive: true,
        initialDrawOpen: true,
      });
      expect(fromIdb?.session.players[0]).toMatchObject({ lp: 3100, name: 'Sergio' });

      store.set('duel-vault-session-v2', '{corrupto');
      expect(loadDuelSnapshotFastSync()).toBeNull();
      expect((await loadDuelSnapshotFromIdb())?.savedAt).toBe(50_000);

      // IDB viejo en formato sesión también se puede reconciliar.
      await setAppState({ key: 'duel_session', value: base, updatedAt: 60_000 });
      expect(await loadDuelSnapshotFromIdb()).toMatchObject({
        savedAt: 60_000,
        duelActive: false,
      });
    } finally {
      Object.defineProperty(globalThis, 'localStorage', {
        value: prev,
        configurable: true,
      });
      await resetDbConnectionForTests();
    }
  });
});
