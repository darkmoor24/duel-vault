import type React from 'react';
import { CheckIcon, CloseIcon, TimerIcon, ToolsSlidersIcon } from '../shell/Icons';
import { DAMAGE_PRESETS, HEAL_PRESETS, type DuelAudioEngine } from './audio';
import { pauseTimer, resetTimer, startTimer } from './engine';
import type { DuelAudioSettings, DuelSessionState } from '../core/types';
import { formatTimerClock } from './duelUi';

export interface DuelToolsDrawerProps {
  onClose: () => void;
  session: DuelSessionState;
  commitSession: (next: DuelSessionState) => void;
  timerRemainingSec: number;
  onResetTimers: () => void;
  playerRotations: [0 | 90 | 180 | 270, 0 | 90 | 180 | 270];
  onChangePlayerRotation: (idx: 0 | 1, deg: 0 | 90 | 180 | 270) => void;
  dockRotation: 0 | 180;
  onChangeDockRotation: (deg: 0 | 180) => void;
  audio: DuelAudioSettings;
  commitAudio: (next: DuelAudioSettings) => void;
  customAudioName: string | null;
  setCustomAudioName: (name: string | null) => void;
  audioStatusMsg: string;
  setAudioStatusMsg: (msg: string) => void;
  audioEngineRef: React.MutableRefObject<DuelAudioEngine | null>;
  handleCustomAudioUpload: (file: File | undefined) => unknown;
}

export function DuelToolsDrawer({
  onClose,
  session,
  commitSession,
  timerRemainingSec,
  onResetTimers,
  playerRotations,
  onChangePlayerRotation,
  dockRotation,
  onChangeDockRotation,
  audio,
  commitAudio,
  customAudioName,
  setCustomAudioName,
  audioStatusMsg,
  setAudioStatusMsg,
  audioEngineRef,
  handleCustomAudioUpload,
}: DuelToolsDrawerProps) {
  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="cyber-drawer w-full max-w-md sm:landscape:max-w-2xl md:max-w-2xl max-h-[88dvh] overflow-y-auto cyber-scrollbar border-t sm:border border-cyan-400/30 rounded-t-2xl sm:rounded-2xl p-4 sm:p-5 flex flex-col gap-4 safe-pb">
        <div className="flex items-center justify-between border-b border-cyan-400/15 pb-3">
          <div className="flex items-center gap-2">
            <ToolsSlidersIcon className="w-5 h-5 text-cyan-300" />
            <h2 className="font-black text-base text-white">Opciones de Duelo</h2>
          </div>
          <button
            type="button"
            onClick={() => onClose()}
            aria-label="Cerrar opciones"
            className="cyber-ring-btn-sm"
          >
            <span className="w-8 h-8 rounded-full bg-slate-900 flex items-center justify-center text-slate-300">
              <CloseIcon className="w-4 h-4" />
            </span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:landscape:grid-cols-2 md:grid-cols-2 gap-3.5 items-start">
          {/* Left Column: Layout Preview + Global Timer */}
          <div className="flex flex-col gap-3.5">
            <section className="cyber-card rounded-xl p-4 flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-100">Orientación de Mesa</h3>
                <button
                  type="button"
                  onClick={() => {
                    onChangePlayerRotation(0, 0);
                    onChangePlayerRotation(1, 0);
                    onChangeDockRotation(0);
                  }}
                  className="text-[11px] text-amber-300 hover:underline font-semibold"
                >
                  Restablecer
                </button>
              </div>

              {/* Interactive Mini Layout Preview */}
              <div className="rounded-xl bg-zinc-950/90 border border-zinc-800 p-2.5 flex flex-col gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    onChangePlayerRotation(1, (((playerRotations[1] + 90) % 360) as 0 | 90 | 180 | 270))
                  }
                  className="h-12 rounded-lg bg-zinc-900/90 border border-zinc-700 hover:border-amber-400/60 flex items-center justify-center transition"
                  title="Tocar para rotar datos de J2"
                >
                  <span
                    style={{ transform: `rotate(${playerRotations[1]}deg)` }}
                    className="text-[11px] font-black text-amber-300 inline-flex items-center gap-1 transition-transform"
                  >
                    <span>↑ J2 ({playerRotations[1]}°)</span>
                  </span>
                </button>
                <div className="h-1 w-full rounded-full bg-zinc-800" />
                <button
                  type="button"
                  onClick={() =>
                    onChangePlayerRotation(0, (((playerRotations[0] + 90) % 360) as 0 | 90 | 180 | 270))
                  }
                  className="h-12 rounded-lg bg-zinc-900/90 border border-zinc-700 hover:border-amber-400/60 flex items-center justify-center transition"
                  title="Tocar para rotar datos de J1"
                >
                  <span
                    style={{ transform: `rotate(${playerRotations[0]}deg)` }}
                    className="text-[11px] font-black text-slate-200 inline-flex items-center gap-1 transition-transform"
                  >
                    <span>↑ J1 ({playerRotations[0]}°)</span>
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => onChangeDockRotation(dockRotation === 0 ? 180 : 0)}
                  className="h-7 rounded-md bg-zinc-900 border border-zinc-700 hover:border-amber-400/60 flex items-center justify-center transition"
                  title="Tocar para rotar barra inferior"
                >
                  <span
                    style={{ transform: `rotate(${dockRotation}deg)` }}
                    className="text-[10px] font-bold text-slate-300 transition-transform"
                  >
                    Barra inferior ({dockRotation}°)
                  </span>
                </button>
              </div>
              <p className="text-[11px] text-slate-400">
                Toca cada bloque en la vista previa para rotar 90° los datos del jugador o 180° la barra inferior.
              </p>
            </section>

            {/* Optional Per-Turn / Phase Timer */}
            <section className="cyber-card rounded-xl p-4 flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <TimerIcon className="w-4 h-4 text-amber-300 shrink-0" />
                  <h3 className="text-sm font-bold text-cyan-100 truncate">Tiempo por Turno</h3>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const nextEnabled = !session.timer.enabled;
                    const nextTimer = nextEnabled
                      ? startTimer({ ...session.timer, enabled: true })
                      : { ...pauseTimer(session.timer), enabled: false };
                    commitSession({ ...session, timer: nextTimer });
                  }}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-bold border shrink-0 ${
                    session.timer.enabled
                      ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                      : 'bg-slate-900 border-slate-700 text-slate-400'
                  }`}
                >
                  {session.timer.enabled ? 'Activo' : 'Desactivado'}
                </button>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-2xl font-black tabular-nums text-white">
                  {formatTimerClock(timerRemainingSec)}
                </span>
                <div className="flex items-center gap-1.5">
                  {[3, 4, 5].map((mins) => {
                    const sec = mins * 60;
                    const activePreset = session.timer.durationSec === sec;
                    return (
                      <button
                        key={mins}
                        type="button"
                        onClick={() => {
                          commitSession({
                            ...session,
                            timer: startTimer({ ...resetTimer(session.timer, sec), enabled: true }),
                          });
                        }}
                        className={`px-2.5 py-1 rounded-lg text-xs font-bold border ${
                          activePreset
                            ? 'bg-cyan-500/20 border-cyan-400 text-cyan-100'
                            : 'bg-slate-900 border-slate-700 text-slate-300'
                        }`}
                      >
                        {mins}m
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    if (session.timer.running) {
                      commitSession({ ...session, timer: pauseTimer(session.timer) });
                    } else {
                      const base = session.timer.enabled
                        ? session
                        : { ...session, timer: { ...session.timer, enabled: true } };
                      commitSession({ ...base, timer: startTimer(base.timer) });
                    }
                  }}
                  className="py-2 rounded-xl bg-cyan-500/20 border border-cyan-400/50 text-cyan-100 text-xs font-bold"
                >
                  {session.timer.running ? 'Pausar' : 'Iniciar reloj'}
                </button>
                <button
                  type="button"
                  onClick={onResetTimers}
                  className="py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-slate-300 text-xs font-bold"
                >
                  Reiniciar tiempo
                </button>
              </div>
            </section>
          </div>

          {/* Right Column: Audio & History */}
          <div className="flex flex-col gap-3.5">

        {/* Audio & Damage Delay */}
        <section className="cyber-card rounded-xl p-4 flex flex-col gap-3">
          <h3 className="text-sm font-bold text-cyan-100">Audio y Sincronización VFX</h3>

          <div className="grid grid-cols-2 gap-2">
            <div className="flex flex-col gap-1">
              <label className="text-[11px] text-slate-400">Efecto Daño</label>
              <select
                value={audio.damagePreset}
                onChange={(e) =>
                  commitAudio({ ...audio, damageMode: 'synth', damagePreset: e.target.value })
                }
                className="rounded-lg px-2 py-1.5 bg-slate-950 border border-cyan-500/30 text-xs text-slate-100 outline-none"
              >
                {DAMAGE_PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-col gap-1">
              <label className="text-[11px] text-slate-400">Efecto Salud</label>
              <select
                value={audio.healPreset}
                onChange={(e) => commitAudio({ ...audio, healPreset: e.target.value })}
                className="rounded-lg px-2 py-1.5 bg-slate-950 border border-cyan-500/30 text-xs text-slate-100 outline-none"
              >
                {HEAL_PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-col gap-1">
            <div className="flex justify-between text-[11px] text-slate-300">
              <span>Retraso visual daño</span>
              <span className="tabular-nums font-bold">{audio.damageDelayMs} ms</span>
            </div>
            <input
              type="range"
              min={0}
              max={3000}
              step={100}
              value={audio.damageDelayMs}
              onChange={(e) =>
                commitAudio({ ...audio, damageDelayMs: Number(e.target.value) })
              }
              className="accent-cyan-400"
            />
          </div>

          <div className="flex flex-col gap-2 pt-1 border-t border-cyan-400/10">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-slate-300 truncate">
                {customAudioName ? `Audio propio: ${customAudioName}` : 'Audio de daño personalizado'}
              </span>
              {customAudioName && (
                <button
                  type="button"
                  onClick={() => {
                    void audioEngineRef.current?.removeCustomAudio();
                    setCustomAudioName(null);
                    commitAudio({ ...audio, damageMode: 'synth' });
                    setAudioStatusMsg('Audio personalizado eliminado.');
                  }}
                  className="text-[11px] text-rose-300 underline shrink-0"
                >
                  Quitar
                </button>
              )}
            </div>
            <input
              type="file"
              accept="audio/*"
              onChange={(e) => {
                void handleCustomAudioUpload(e.target.files?.[0]);
                e.target.value = '';
              }}
              className="text-xs file:mr-2 file:py-1.5 file:px-3 file:rounded-lg file:border file:border-cyan-500/30 file:bg-slate-900 file:text-cyan-100"
            />
            {customAudioName && (
              <button
                type="button"
                onClick={() =>
                  commitAudio({
                    ...audio,
                    damageMode: audio.damageMode === 'custom' ? 'synth' : 'custom',
                  })
                }
                className="text-xs text-cyan-300 underline text-left"
              >
                Modo actual: {audio.damageMode === 'custom' ? 'Audio propio' : 'Sintetizador'} (tocar para cambiar)
              </button>
            )}
            {audioStatusMsg && <p className="text-xs text-cyan-200">{audioStatusMsg}</p>}
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => {
                void audioEngineRef.current?.ensureResumed();
                audioEngineRef.current?.playDamage(audio);
              }}
              className="py-1.5 rounded-lg bg-rose-500/20 border border-rose-400/40 text-rose-200 text-xs font-bold"
            >
              Probar Daño
            </button>
            <button
              type="button"
              onClick={() => {
                void audioEngineRef.current?.ensureResumed();
                audioEngineRef.current?.playHeal(audio);
              }}
              className="py-1.5 rounded-lg bg-emerald-500/20 border border-emerald-400/40 text-emerald-200 text-xs font-bold"
            >
              Probar Salud
            </button>
          </div>
        </section>
          </div>
        </div>

        <div className="flex justify-end pt-2 border-t border-zinc-800">
          <button
            type="button"
            onClick={() => onClose()}
            className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-black flex items-center justify-center gap-1.5"
          >
            <CheckIcon className="w-4 h-4" />
            <span>Guardar</span>
          </button>
        </div>
      </div>
    </div>
  );
}
