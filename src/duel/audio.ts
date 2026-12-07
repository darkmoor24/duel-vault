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

function inferAudioMime(file: File): string {
  if (file.type) return file.type;
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.mp3')) return 'audio/mpeg';
  if (lower.endsWith('.wav')) return 'audio/wav';
  if (lower.endsWith('.m4a') || lower.endsWith('.mp4')) return 'audio/mp4';
  if (lower.endsWith('.aac')) return 'audio/aac';
  return '';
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
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(1040, now);
      osc.frequency.exponentialRampToValueAtTime(1480, now + 0.045);
      gain.gain.setValueAtTime(0.08, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.065);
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
      const launch = ctx.createOscillator();
      const launchGain = ctx.createGain();
      launch.type = 'sine';
      launch.frequency.setValueAtTime(1680, now);
      launch.frequency.exponentialRampToValueAtTime(2840, now + 0.08);
      launchGain.gain.setValueAtTime(0.11, now);
      launchGain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
      launch.connect(launchGain);
      launchGain.connect(ctx.destination);
      launch.start(now);
      launch.stop(now + 0.15);

      [0.32, 0.56, 0.88].forEach((offset, idx) => {
        const ping = ctx.createOscillator();
        const gain = ctx.createGain();
        ping.type = 'triangle';
        ping.frequency.setValueAtTime(idx === 2 ? 1560 : 2100 + idx * 140, now + offset);
        gain.gain.setValueAtTime(idx === 2 ? 0.12 : 0.06, now + offset);
        gain.gain.exponentialRampToValueAtTime(0.001, now + offset + (idx === 2 ? 0.16 : 0.07));
        ping.connect(gain);
        gain.connect(ctx.destination);
        ping.start(now + offset);
        ping.stop(now + offset + (idx === 2 ? 0.17 : 0.08));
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
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freqs[idx] ?? 580, now + offset);
        osc.frequency.exponentialRampToValueAtTime(260, now + offset + 0.04);
        gain.gain.setValueAtTime(0.11 - idx * 0.014, now + offset);
        gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.045);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + offset);
        osc.stop(now + offset + 0.05);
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
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + idx * 0.09);
        gain.gain.setValueAtTime(0.09, now + idx * 0.09);
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.09 + 0.16);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.09);
        osc.stop(now + idx * 0.09 + 0.17);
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
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      if (delta >= 0) {
        osc.frequency.setValueAtTime(880, now);
        osc.frequency.exponentialRampToValueAtTime(1240, now + 0.06);
      } else {
        osc.frequency.setValueAtTime(620, now);
        osc.frequency.exponentialRampToValueAtTime(420, now + 0.06);
      }
      gain.gain.setValueAtTime(0.08, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.08);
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
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, now + idx * 0.07);
        gain.gain.setValueAtTime(0.11, now + idx * 0.07);
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.07 + 0.22);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.07);
        osc.stop(now + idx * 0.07 + 0.24);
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
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'square';
        osc.frequency.setValueAtTime(880, now + offset);
        gain.gain.setValueAtTime(0.12, now + offset);
        gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.16);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + offset);
        osc.stop(now + offset + 0.17);
      });
    } catch {
      // Ignore
    }
  }

  private playDamageSynth(ctx: AudioContext, preset: string): void {
    const now = ctx.currentTime;
    if (preset === 'laser') {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(1600, now);
      osc.frequency.exponentialRampToValueAtTime(110, now + 0.35);
      gain.gain.setValueAtTime(0.2, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.4);
      return;
    }

    if (preset === 'heavy') {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(240, now);
      osc.frequency.exponentialRampToValueAtTime(48, now + 0.42);
      gain.gain.setValueAtTime(0.32, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.46);
      return;
    }

    if (preset === 'retro') {
      [780, 620, 440, 260].forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'square';
        osc.frequency.setValueAtTime(freq, now + idx * 0.065);
        gain.gain.setValueAtTime(0.11, now + idx * 0.065);
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.065 + 0.06);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.065);
        osc.stop(now + idx * 0.065 + 0.065);
      });
      return;
    }

    // Default: cascade
    const totalTicks = 12;
    const interval = 0.038;
    for (let i = 0; i < totalTicks; i++) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      const base = 1400 - i * 32;
      osc.frequency.setValueAtTime(base, now + i * interval);
      osc.frequency.exponentialRampToValueAtTime(base * 1.18, now + i * interval + 0.028);
      gain.gain.setValueAtTime(0.08, now + i * interval);
      gain.gain.exponentialRampToValueAtTime(0.001, now + i * interval + 0.035);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + i * interval);
      osc.stop(now + i * interval + 0.038);
    }
    const end = now + totalTicks * interval;
    const thud = ctx.createOscillator();
    const thudGain = ctx.createGain();
    thud.type = 'sawtooth';
    thud.frequency.setValueAtTime(400, end);
    thud.frequency.exponentialRampToValueAtTime(150, end + 0.25);
    thudGain.gain.setValueAtTime(0.18, end);
    thudGain.gain.exponentialRampToValueAtTime(0.001, end + 0.27);
    thud.connect(thudGain);
    thudGain.connect(ctx.destination);
    thud.start(end);
    thud.stop(end + 0.29);
  }

  private playHealSynth(ctx: AudioContext, preset: string): void {
    const now = ctx.currentTime;
    if (preset === 'crystal') {
      [880, 1175, 1568].forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + idx * 0.07);
        gain.gain.setValueAtTime(0.14, now + idx * 0.07);
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.07 + 0.24);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.07);
        osc.stop(now + idx * 0.07 + 0.26);
      });
      return;
    }

    if (preset === 'retro-up') {
      [523, 659, 784, 1046].forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'square';
        osc.frequency.setValueAtTime(freq, now + idx * 0.055);
        gain.gain.setValueAtTime(0.09, now + idx * 0.055);
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.055 + 0.06);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.055);
        osc.stop(now + idx * 0.055 + 0.065);
      });
      return;
    }

    // Default: classic-up
    const totalTicks = 12;
    const interval = 0.038;
    for (let i = 0; i < totalTicks; i++) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      const base = 850 + i * 42;
      osc.frequency.setValueAtTime(base, now + i * interval);
      osc.frequency.exponentialRampToValueAtTime(base * 1.15, now + i * interval + 0.028);
      gain.gain.setValueAtTime(0.08, now + i * interval);
      gain.gain.exponentialRampToValueAtTime(0.001, now + i * interval + 0.035);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + i * interval);
      osc.stop(now + i * interval + 0.038);
    }
    const end = now + totalTicks * interval;
    const chime = ctx.createOscillator();
    const chimeGain = ctx.createGain();
    chime.type = 'sine';
    chime.frequency.setValueAtTime(880, end);
    chime.frequency.exponentialRampToValueAtTime(1320, end + 0.24);
    chimeGain.gain.setValueAtTime(0.16, end);
    chimeGain.gain.exponentialRampToValueAtTime(0.001, end + 0.27);
    chime.connect(chimeGain);
    chimeGain.connect(ctx.destination);
    chime.start(end);
    chime.stop(end + 0.29);
  }

  playPhaseAlert(muted: boolean): void {
    if (muted) return;
    const ctx = this.getContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    [660, 990].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + idx * 0.08);
      gain.gain.setValueAtTime(0.08, now + idx * 0.08);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.08 + 0.14);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.08);
      osc.stop(now + idx * 0.08 + 0.15);
    });
  }
}
