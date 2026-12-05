const START_LP = 8000;
const PALETTE = ['#ef4444', '#f97316', '#f59e0b', '#eab308', '#22c55e', '#10b981',
                 '#06b6d4', '#3b82f6', '#6366f1', '#a855f7', '#ec4899', '#ffffff'];

// Lógica pura (testeable): nuevo LP tras sumar (+1) o restar (-1) un monto.
function applyChange(lp, amount, sign) {
  const a = parseInt(amount, 10);
  if (!Number.isFinite(a) || a <= 0) return lp;
  return Math.max(0, lp + sign * a);
}

function duel() {
  const saved = JSON.parse(localStorage.getItem('duel-state') || 'null');
  return {
    lp: saved?.lp ?? [START_LP, START_LP],
    colors: saved?.colors ?? ['#f59e0b', '#10b981'],
    shown: saved?.lp ?? [START_LP, START_LP],
    palette: PALETTE,
    panel: null,
    colorFor: null,
    amount: '',
    audio: null,
    ctx: null,
    shaking: null,
    flashing: null,
    slashing: null,
    floating: { 0: null, 1: null },

    save() {
      localStorage.setItem('duel-state', JSON.stringify({ lp: this.lp, colors: this.colors }));
    },
    openPanel(i) {
      this.panel = i;
      this.amount = '';
      this.$nextTick(() => this.$refs.amt.focus());
    },
    apply(sign) {
      const i = this.panel;
      const from = this.lp[i];
      const to = applyChange(from, this.amount, sign);
      const val = parseInt(this.amount, 10);
      if (to === from && !(val > 0)) return;
      this.panel = null;

      if (sign < 0) {
        // Daño: el audio inicia de inmediato y a los 1.5s detona el impacto visual + bajada de puntos
        this.playDamageSound();
        setTimeout(() => {
          this.triggerDamageVisuals(i, val);
          this.lp[i] = to;
          this.animate(i, from, to);
          this.save();
        }, 1500);
      } else {
        // Salud: efecto inmediato
        this.triggerHealVisuals(i, val);
        this.lp[i] = to;
        this.playRecoverSound();
        this.animate(i, from, to);
        this.save();
      }
    },
    triggerDamageVisuals(i, amount) {
      this.shaking = i;
      this.flashing = i;
      this.slashing = i;
      this.floating[i] = { type: 'damage', text: `-${amount}` };

      setTimeout(() => { this.flashing = null; }, 550);
      setTimeout(() => { this.slashing = null; }, 450);
      setTimeout(() => { this.shaking = null; }, 450);
      setTimeout(() => { this.floating[i] = null; }, 1100);
    },
    triggerHealVisuals(i, amount) {
      this.floating[i] = { type: 'heal', text: `+${amount}` };
      setTimeout(() => { this.floating[i] = null; }, 1100);
    },
    animate(i, from, to) {
      const t0 = performance.now();
      const step = (now) => {
        const p = Math.min(1, (now - t0) / 600);
        this.shown[i] = Math.round(from + (to - from) * p);
        if (p < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    },
    setColor(c, close = true) {
      this.colors[this.colorFor] = c;
      this.save();
      if (close) this.colorFor = null;
    },
    reset() {
      if (!confirm('¿Reiniciar ambos a ' + START_LP + ' LP?')) return;
      [0, 1].forEach((i) => {
        const from = this.lp[i];
        this.lp[i] = START_LP;
        this.animate(i, from, START_LP);
      });
      this.save();
    },
    // Daño: reproduce assets/sfx.mp3 (audio personalizado de inmediato); si no existe, la cascada sintetizada espera 1.5s
    playDamageSound() {
      try {
        const audio = new Audio('assets/sfx.mp3');
        const playPromise = audio.play();
        if (playPromise !== undefined) {
          playPromise.catch(() => {
            setTimeout(() => this.beep(true), 1500);
          });
        }
      } catch (e) {
        setTimeout(() => this.beep(true), 1500);
      }
    },
    // + Salud: reproduce siempre el sonido sintetizado clásico ascendente de Yu-Gi-Oh!
    playRecoverSound() {
      this.beep(false);
    },
    beep(isDamage) {
      try {
        this.ctx = this.ctx || new (window.AudioContext || window.webkitAudioContext)();
        if (this.ctx.state === 'suspended') this.ctx.resume();
        const ctx = this.ctx;
        const now = ctx.currentTime;
        const totalTicks = 12;
        const tickInterval = 0.04;

        for (let i = 0; i < totalTicks; i++) {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = isDamage ? 'sawtooth' : 'triangle';
          const baseFreq = isDamage ? (1400 - i * 32) : (850 + i * 40);
          osc.frequency.setValueAtTime(baseFreq, now + i * tickInterval);
          osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.2, now + i * tickInterval + 0.03);
          gain.gain.setValueAtTime(0.08, now + i * tickInterval);
          gain.gain.exponentialRampToValueAtTime(0.001, now + i * tickInterval + 0.035);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(now + i * tickInterval);
          osc.stop(now + i * tickInterval + 0.038);
        }

        const endOffset = now + totalTicks * tickInterval;
        const finishOsc = ctx.createOscillator();
        const finishGain = ctx.createGain();
        finishOsc.type = isDamage ? 'sawtooth' : 'sine';
        finishOsc.frequency.setValueAtTime(isDamage ? 400 : 880, endOffset);
        finishOsc.frequency.exponentialRampToValueAtTime(isDamage ? 160 : 1320, endOffset + 0.25);
        finishGain.gain.setValueAtTime(0.18, endOffset);
        finishGain.gain.exponentialRampToValueAtTime(0.001, endOffset + 0.28);
        finishOsc.connect(finishGain);
        finishGain.connect(ctx.destination);
        finishOsc.start(endOffset);
        finishOsc.stop(endOffset + 0.3);
      } catch (e) { /* sin audio */ }
    },
  };
}

if (typeof module !== 'undefined') module.exports = { applyChange };
