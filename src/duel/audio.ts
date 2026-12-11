import { deleteCustomAudioAsset, getCustomAudioAsset, saveCustomAudioAsset } from '../core/db';
import {
  MAX_CUSTOM_AUDIO_BYTES,
  MAX_CUSTOM_AUDIO_DURATION_SEC,
  type DuelAudioSettings,
} from '../core/types';

export const DAMAGE_PRESETS = [
  { id: 'cascade', label: 'Cascada clásica' },
  { id: 'laser', label: 'Impacto láser' },
  { id: 'heavy', label: 'Golpe grave' },
  { id: 'retro', label: 'Retro 8-bit' },
] as const;

export const HEAL_PRESETS = [
  { id: 'classic-up', label: 'Cascada ascendente' },
  { id: 'crystal', label: 'Brillo cristal' },
  { id: 'retro-up', label: 'Power-up 8-bit' },
] as const;

const AUDIO_MIME_BY_EXT: Readonly<Record<string, string>> = {
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.mp4': 'audio/mp4',
  '.aac': 'audio/aac',
};

function inferAudioMime(file: File): string {
  if (file.type) return file.type;
  const lower = file.name.toLowerCase();
  for (const [ext, mime] of Object.entries(AUDIO_MIME_BY_EXT)) {
    if (lower.endsWith(ext)) return mime;
  }
  return '';
}

interface ToneOpts {
  type: OscillatorType;
  freq: number;
  /** Optional exponential ramp target for the frequency. */
  freqEnd?: number;
  /** Absolute time the frequency ramp ends (defaults to `stop`). */
  freqEndAt?: number;
  /** Absolute start time. */
  start: number;
  /** Absolute stop time. */
  stop: number;
  gain: number;
  /** Absolute time the gain reaches 0.001 (defaults to `stop`). */
  gainEndAt?: number;
}

export class DuelAudioEngine {
  private ctx: AudioContext | null = null;
  private customBuffer: AudioBuffer | null = null;
  private activeCustomSource: AudioBufferSourceNode | null = null;

  private getContext(): AudioContext {
    if (navigator.audioSession) {
      navigator.audioSession.type = 'playback';
    }
    if (!this.ctx) {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new Ctx();
    }
    return this.ctx;
  }

  hasCustomBuffer(): boolean {
    return this.customBuffer !== null;
  }

  async ensureResumed(): Promise<'running' | 'blocked'> {
    try {
      const ctx = this.getContext();
      if (ctx.state !== 'running') {
        await ctx.resume();
      }
      if ((ctx.state as string) !== 'running') {
        await ctx.resume();
      }
      return (ctx.state as string) === 'running' ? 'running' : 'blocked';
    } catch {
      return 'blocked';
    }
  }

  async preloadCustomAudio(): Promise<{
    loaded: boolean;
    fileName?: string;
    durationSec?: number;
  }> {
    try {
      const asset = await getCustomAudioAsset('damage-sfx');
      if (!asset) {
        this.customBuffer = null;
        return { loaded: false };
      }
      const ctx = this.getContext();
      const raw = await asset.blob.arrayBuffer();
      this.customBuffer = await ctx.decodeAudioData(raw.slice(0));
      return {
        loaded: true,
        fileName: asset.fileName,
        durationSec: asset.durationSec,
      };
    } catch {
      this.customBuffer = null;
      return { loaded: false };
    }
  }

  async uploadCustomAudio(file: File): Promise<{ fileName: string; durationSec: number }> {
    if (file.size <= 0 || file.size > MAX_CUSTOM_AUDIO_BYTES) {
      throw new Error('El audio debe pesar entre 1 byte y 5 MB.');
    }
    const mime = inferAudioMime(file);
    const cleanBlob = new Blob([await file.arrayBuffer()], { type: mime });
    const ctx = this.getContext();
    const raw = await cleanBlob.arrayBuffer();
    let decoded: AudioBuffer;
    try {
      decoded = await ctx.decodeAudioData(raw.slice(0));
    } catch {
      throw new Error('No se pudo decodificar el archivo de audio (usa MP3, WAV o M4A).');
    }
    if (decoded.duration > MAX_CUSTOM_AUDIO_DURATION_SEC) {
      throw new Error(
        `El audio dura ${decoded.duration.toFixed(1)} s; el máximo permitido es ${MAX_CUSTOM_AUDIO_DURATION_SEC} s.`,
      );
    }
    await saveCustomAudioAsset(cleanBlob, file.name, Number(decoded.duration.toFixed(2)), 'damage-sfx');
    this.customBuffer = decoded;
    return {
      fileName: file.name,
      durationSec: Number(decoded.duration.toFixed(2)),
    };
  }

  async removeCustomAudio(): Promise<void> {
    this.stopCustomSource();
    this.customBuffer = null;
    await deleteCustomAudioAsset('damage-sfx');
  }

  private stopCustomSource(): void {
    if (this.activeCustomSource) {
      try {
        this.activeCustomSource.stop();
      } catch {
        // Ignore already stopped
      }
      this.activeCustomSource.disconnect();
      this.activeCustomSource = null;
    }
  }

  private nudgeResumeSync(): { ctx: AudioContext; blocked: boolean } {
    const ctx = this.getContext();
    if (ctx.state !== 'running') {
      void ctx.resume().catch(() => {});
    }
    return { ctx, blocked: (ctx.state as string) !== 'running' };
  }

  /**
   * Single oscillator + gain envelope tone. Every synth sound in this engine is
   * one of these: a frequency (optionally ramped) and a gain that decays to
   * silence, wired to the destination.
   */
  private tone(ctx: AudioContext, opts: ToneOpts): void {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = opts.type;
    osc.frequency.setValueAtTime(opts.freq, opts.start);
    if (opts.freqEnd !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(opts.freqEnd, opts.freqEndAt ?? opts.stop);
    }
    gain.gain.setValueAtTime(opts.gain, opts.start);
    gain.gain.exponentialRampToValueAtTime(0.001, opts.gainEndAt ?? opts.stop);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(opts.start);
    osc.stop(opts.stop);
  }

  playDamage(settings: DuelAudioSettings): { usedCustom: boolean; blocked: boolean } {
    this.stopCustomSource();
    if (settings.muted) return { usedCustom: false, blocked: false };

    const { ctx, blocked } = this.nudgeResumeSync();
    if (settings.damageMode === 'custom' && this.customBuffer) {
      try {
        const source = ctx.createBufferSource();
        source.buffer = this.customBuffer;
        source.connect(ctx.destination);
        source.onended = () => {
          if (this.activeCustomSource === source) this.activeCustomSource = null;
        };
        source.start(0);
        this.activeCustomSource = source;
        return { usedCustom: true, blocked };
      } catch {
        // Fall back to synth preset
      }
    }

    this.playDamageSynth(ctx, settings.damagePreset);
    return { usedCustom: false, blocked };
  }

  playHeal(settings: DuelAudioSettings): { blocked: boolean } {
    if (settings.muted) return { blocked: false };
    const { ctx, blocked } = this.nudgeResumeSync();
    this.playHealSynth(ctx, settings.healPreset);
    return { blocked };
  }

  playPhaseTick(muted: boolean): void {
    if (muted) return;
    try {
      const { ctx } = this.nudgeResumeSync();
      const now = ctx.currentTime;
      this.tone(ctx, {
        type: 'sine',
        freq: 1040,
        freqEnd: 1480,
        freqEndAt: now + 0.045,
        start: now,
        stop: now + 0.065,
        gain: 0.08,
        gainEndAt: now + 0.06,
      });
    } catch {
      // Ignore
    }
  }

  playRollSound(muted: boolean): void {
    this.playDiceRollSound(muted);
  }

  playCoinFlipSound(muted: boolean): void {
    if (muted) return;
    try {
      const { ctx } = this.nudgeResumeSync();
      const now = ctx.currentTime;
      this.tone(ctx, {
        type: 'sine',
        freq: 1680,
        freqEnd: 2840,
        freqEndAt: now + 0.08,
        start: now,
        stop: now + 0.15,
        gain: 0.11,
        gainEndAt: now + 0.14,
      });

      [0.32, 0.56, 0.88].forEach((offset, idx) => {
        this.tone(ctx, {
          type: 'triangle',
          freq: idx === 2 ? 1560 : 2100 + idx * 140,
          start: now + offset,
          stop: now + offset + (idx === 2 ? 0.17 : 0.08),
          gain: idx === 2 ? 0.12 : 0.06,
          gainEndAt: now + offset + (idx === 2 ? 0.16 : 0.07),
        });
      });
    } catch {
      // Ignore
    }
  }

  playDiceRollSound(muted: boolean): void {
    if (muted) return;
    try {
      const { ctx } = this.nudgeResumeSync();
      const now = ctx.currentTime;
      const offsets = [0, 0.09, 0.2, 0.34, 0.52];
      const freqs = [620, 740, 560, 680, 480];
      offsets.forEach((offset, idx) => {
        this.tone(ctx, {
          type: 'triangle',
          freq: freqs[idx] ?? 580,
          freqEnd: 260,
          freqEndAt: now + offset + 0.04,
          start: now + offset,
          stop: now + offset + 0.05,
          gain: 0.11 - idx * 0.014,
          gainEndAt: now + offset + 0.045,
        });
      });
    } catch {
      // Ignore
    }
  }

  playDrawReminderDone(muted: boolean): void {
    if (muted) return;
    try {
      const { ctx } = this.nudgeResumeSync();
      const now = ctx.currentTime;
      [660, 990].forEach((freq, idx) => {
        this.tone(ctx, {
          type: 'sine',
          freq,
          start: now + idx * 0.09,
          stop: now + idx * 0.09 + 0.17,
          gain: 0.09,
          gainEndAt: now + idx * 0.09 + 0.16,
        });
      });
    } catch {
      // Ignore
    }
  }

  playCounterTick(muted: boolean, delta: number): void {
    if (muted) return;
    try {
      const { ctx } = this.nudgeResumeSync();
      const now = ctx.currentTime;
      const rising = delta >= 0;
      this.tone(ctx, {
        type: 'sine',
        freq: rising ? 880 : 620,
        freqEnd: rising ? 1240 : 420,
        freqEndAt: now + 0.06,
        start: now,
        stop: now + 0.08,
        gain: 0.08,
        gainEndAt: now + 0.075,
      });
    } catch {
      // Ignore
    }
  }

  playDuelStartSound(muted: boolean): void {
    if (muted) return;
    try {
      const { ctx } = this.nudgeResumeSync();
      const now = ctx.currentTime;
      [523.25, 659.25, 783.99, 1046.5].forEach((freq, idx) => {
        this.tone(ctx, {
          type: 'triangle',
          freq,
          start: now + idx * 0.07,
          stop: now + idx * 0.07 + 0.24,
          gain: 0.11,
          gainEndAt: now + idx * 0.07 + 0.22,
        });
      });
    } catch {
      // Ignore
    }
  }

  playTimerEnd(muted: boolean): void {
    if (muted) return;
    try {
      const { ctx } = this.nudgeResumeSync();
      const now = ctx.currentTime;
      [0, 0.22, 0.44].forEach((offset) => {
        this.tone(ctx, {
          type: 'square',
          freq: 880,
          start: now + offset,
          stop: now + offset + 0.17,
          gain: 0.12,
          gainEndAt: now + offset + 0.16,
        });
      });
    } catch {
      // Ignore
    }
  }

  private playDamageSynth(ctx: AudioContext, preset: string): void {
    const now = ctx.currentTime;
    if (preset === 'laser') {
      this.tone(ctx, {
        type: 'sawtooth',
        freq: 1600,
        freqEnd: 110,
        freqEndAt: now + 0.35,
        start: now,
        stop: now + 0.4,
        gain: 0.2,
        gainEndAt: now + 0.38,
      });
      return;
    }

    if (preset === 'heavy') {
      this.tone(ctx, {
        type: 'triangle',
        freq: 240,
        freqEnd: 48,
        freqEndAt: now + 0.42,
        start: now,
        stop: now + 0.46,
        gain: 0.32,
        gainEndAt: now + 0.45,
      });
      return;
    }

    if (preset === 'retro') {
      [780, 620, 440, 260].forEach((freq, idx) => {
        this.tone(ctx, {
          type: 'square',
          freq,
          start: now + idx * 0.065,
          stop: now + idx * 0.065 + 0.065,
          gain: 0.11,
          gainEndAt: now + idx * 0.065 + 0.06,
        });
      });
      return;
    }

    // Default: cascade
    const totalTicks = 12;
    const interval = 0.038;
    for (let i = 0; i < totalTicks; i++) {
      const base = 1400 - i * 32;
      this.tone(ctx, {
        type: 'sawtooth',
        freq: base,
        freqEnd: base * 1.18,
        freqEndAt: now + i * interval + 0.028,
        start: now + i * interval,
        stop: now + i * interval + 0.038,
        gain: 0.08,
        gainEndAt: now + i * interval + 0.035,
      });
    }
    const end = now + totalTicks * interval;
    this.tone(ctx, {
      type: 'sawtooth',
      freq: 400,
      freqEnd: 150,
      freqEndAt: end + 0.25,
      start: end,
      stop: end + 0.29,
      gain: 0.18,
      gainEndAt: end + 0.27,
    });
  }

  private playHealSynth(ctx: AudioContext, preset: string): void {
    const now = ctx.currentTime;
    if (preset === 'crystal') {
      [880, 1175, 1568].forEach((freq, idx) => {
        this.tone(ctx, {
          type: 'sine',
          freq,
          start: now + idx * 0.07,
          stop: now + idx * 0.07 + 0.26,
          gain: 0.14,
          gainEndAt: now + idx * 0.07 + 0.24,
        });
      });
      return;
    }

    if (preset === 'retro-up') {
      [523, 659, 784, 1046].forEach((freq, idx) => {
        this.tone(ctx, {
          type: 'square',
          freq,
          start: now + idx * 0.055,
          stop: now + idx * 0.055 + 0.065,
          gain: 0.09,
          gainEndAt: now + idx * 0.055 + 0.06,
        });
      });
      return;
    }

    // Default: classic-up
    const totalTicks = 12;
    const interval = 0.038;
    for (let i = 0; i < totalTicks; i++) {
      const base = 850 + i * 42;
      this.tone(ctx, {
        type: 'triangle',
        freq: base,
        freqEnd: base * 1.15,
        freqEndAt: now + i * interval + 0.028,
        start: now + i * interval,
        stop: now + i * interval + 0.038,
        gain: 0.08,
        gainEndAt: now + i * interval + 0.035,
      });
    }
    const end = now + totalTicks * interval;
    this.tone(ctx, {
      type: 'sine',
      freq: 880,
      freqEnd: 1320,
      freqEndAt: end + 0.24,
      start: end,
      stop: end + 0.29,
      gain: 0.16,
      gainEndAt: end + 0.27,
    });
  }

  playPhaseAlert(muted: boolean): void {
    if (muted) return;
    const ctx = this.getContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    [660, 990].forEach((freq, idx) => {
      this.tone(ctx, {
        type: 'triangle',
        freq,
        start: now + idx * 0.08,
        stop: now + idx * 0.08 + 0.15,
        gain: 0.08,
        gainEndAt: now + idx * 0.08 + 0.14,
      });
    });
  }
}
