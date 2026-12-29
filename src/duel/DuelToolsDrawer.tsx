import type React from 'react';
import { useEffect, useState } from 'react';
import { CheckIcon, ResetIcon, TimerIcon, ToolsSlidersIcon } from '../shell/Icons';
import { DAMAGE_PRESETS, HEAL_PRESETS, type DuelAudioEngine } from './audio';
import { clampDamageDelayMs, pauseTimer, resetTimer, startTimer } from './engine';
import type { DuelAudioSettings, DuelSessionState } from '../core/types';
import {
  DAMAGE_VFX_OPTIONS,
  DUEL_BACKGROUNDS,
  DUEL_BACKGROUND_TONES,
  HEAL_VFX_OPTIONS,
  formatTimerClock,
  type DamageVfxId,
  type DuelBackgroundId,
  type DuelBackgroundToneId,
  type HealVfxId,
} from './duelUi';
import { CombatVfxOverlay } from './CombatVfxOverlay';
import { ModalBackdrop, ModalHeader } from './duelPrimitives';

/** Next quarter turn clockwise (0 → 90 → 180 → 270 → 0). */
function nextRotation(deg: 0 | 90 | 180 | 270): 0 | 90 | 180 | 270 {
  return ((deg + 90) % 360) as 0 | 90 | 180 | 270;
}

/** Mini-preview button that rotates one player's panel 90° per tap. */
function PlayerRotationButton({
  idx,
  label,
  textClass,
  rotation,
  onRotate,
}: {
  idx: 0 | 1;
  label: string;
  textClass: string;
  rotation: 0 | 90 | 180 | 270;
  onRotate: (idx: 0 | 1) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onRotate(idx)}
      className="min-h-[48px] rounded-lg bg-zinc-900/90 border border-zinc-700 hover:border-amber-400/60 flex items-center justify-center transition active:scale-[0.99]"
      title={`Tocar para rotar datos de ${label}`}
    >
      <span
        data-rot={rotation}
        className={`text-xs font-black ${textClass} inline-flex items-center gap-1 transition-transform`}
      >
        <span>↑ {label} ({rotation}°)</span>
      </span>
    </button>
  );
}

/** "Probar Daño / Probar Salud" button: same shell, only tone and sound differ. */
function TestSoundButton({
  label,
  toneClass,
  onTest,
}: {
  label: string;
  toneClass: string;
  onTest: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onTest}
      className={`min-h-[44px] py-2 rounded-lg border text-xs font-bold active:scale-95 transition ${toneClass}`}
    >
      {label}
    </button>
  );
}

/** Tarjeta de la galería de VFX: vista previa real del efecto + nombre. */
function VfxOptionCard({
  label,
  description,
  selected,
  onSelect,
  children,
}: {
  label: string;
  description: string;
  selected: boolean;
  onSelect: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onSelect}
      className={`min-h-[44px] rounded-xl border p-1.5 flex flex-col gap-1.5 text-left active:scale-[0.98] transition ${
        selected
          ? 'border-amber-400/80 ring-1 ring-amber-400/50 bg-amber-500/10'
          : 'border-zinc-800 hover:border-zinc-600'
      }`}
    >
      <span className="relative block h-16 w-full overflow-hidden rounded-lg bg-zinc-950 border border-zinc-800">
        {children}
      </span>
      <span className="flex items-center justify-between gap-1 px-0.5">
        <span className={`text-[11px] font-bold ${selected ? 'text-amber-200' : 'text-slate-200'}`}>
          {label}
        </span>
        {selected && (
          <span className="text-[10px] font-black uppercase tracking-wide text-amber-300">
            Activo
          </span>
        )}
      </span>
      <span className="px-0.5 pb-0.5 text-[11px] leading-tight text-slate-400">{description}</span>
    </button>
  );
}

export interface DuelToolsDrawerProps {
  onClose: () => void;
  session: DuelSessionState;
  commitSession: (next: DuelSessionState) => void;
  timerRemainingSec: number;
  onResetTimers: () => void;
  playerRotations: [0 | 90 | 180 | 270, 0 | 90 | 180 | 270];
  onChangePlayerRotation: (idx: 0 | 1, deg: 0 | 90 | 180 | 270) => void;
  dockPosition: 'top' | 'bottom';
  onChangeDockPosition: (pos: 'top' | 'bottom') => void;
  dockIconRotation: 0 | 90 | 180 | 270;
  onChangeDockIconRotation: (deg: 0 | 90 | 180 | 270) => void;
  background: DuelBackgroundId;
  onChangeBackground: (bg: DuelBackgroundId) => void;
  backgroundTone: DuelBackgroundToneId;
  onChangeBackgroundTone: (tone: DuelBackgroundToneId) => void;
  damageVfx: DamageVfxId;
  onChangeDamageVfx: (vfx: DamageVfxId) => void;
  healVfx: HealVfxId;
  onChangeHealVfx: (vfx: HealVfxId) => void;
  audio: DuelAudioSettings;
  commitAudio: (next: DuelAudioSettings) => void;
  customAudioName: string | null;
  setCustomAudioName: (name: string | null) => void;
  audioStatusMsg: string;
  setAudioStatusMsg: (msg: string) => void;
  audioEngineRef: React.MutableRefObject<DuelAudioEngine | null>;
  handleCustomAudioUpload: (file: File | undefined) => unknown;
  onResetAllOptions: () => void;
}

export function DuelToolsDrawer({
  onClose,
  session,
  commitSession,
  timerRemainingSec,
  onResetTimers,
  playerRotations,
  onChangePlayerRotation,
  dockPosition,
  onChangeDockPosition,
  dockIconRotation,
  onChangeDockIconRotation,
  background,
  onChangeBackground,
  backgroundTone,
  onChangeBackgroundTone,
  damageVfx,
  onChangeDamageVfx,
  healVfx,
  onChangeHealVfx,
  audio,
  commitAudio,
  customAudioName,
  setCustomAudioName,
  audioStatusMsg,
  setAudioStatusMsg,
  audioEngineRef,
  handleCustomAudioUpload,
  onResetAllOptions,
}: DuelToolsDrawerProps) {
  const [confirmResetAll, setConfirmResetAll] = useState(false);
  // Las vistas previas de la galería se repiten en bucle mientras el drawer
  // está abierto (el efecto dura ~1.3 s); con movimiento reducido, una vez.
  // El drawer solo se monta abierto, así que al cerrarse el intervalo muere
  // con el componente; con la pestaña oculta tampoco corre.
  const [vfxPreviewKey, setVfxPreviewKey] = useState(1);
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const id = window.setInterval(() => {
      if (document.hidden) return;
      setVfxPreviewKey((k) => k + 1);
    }, 1700);
    return () => window.clearInterval(id);
  }, []);
  return (
    <ModalBackdrop onClose={onClose} align="sheet">
      <div className="cyber-drawer w-full max-w-md sm:landscape:max-w-2xl md:max-w-2xl max-h-[85dvh] overflow-y-auto cyber-scrollbar border border-zinc-700 rounded-2xl p-4 sm:p-5 flex flex-col gap-4">
        <ModalHeader
          title="Opciones de Duelo"
          leading={<ToolsSlidersIcon className="w-5 h-5 text-amber-300" />}
          closeLabel="Cerrar opciones"
          onClose={onClose}
        />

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
                    onChangeDockPosition('bottom');
                    onChangeDockIconRotation(0);
                  }}
                  className="min-h-[36px] px-2 text-xs text-amber-300 hover:underline font-semibold"
                >
                  Restablecer
                </button>
              </div>

              {/* Interactive Mini Layout Preview */}
              <div className="rounded-xl bg-zinc-950/90 border border-zinc-800 p-2.5 flex flex-col gap-1.5">
                {dockPosition === 'top' && (
                  <button
                    type="button"
                    onClick={() => onChangeDockPosition('bottom')}
                    className="min-h-[40px] rounded-md bg-amber-500/15 border border-amber-400/50 hover:border-amber-300 flex items-center justify-center transition"
                    title="Tocar para mover barra abajo"
                  >
                    <span className="text-[11px] font-bold text-amber-200">
                      Barra: Arriba (tocar para bajar)
                    </span>
                  </button>
                )}
                <PlayerRotationButton
                  idx={1}
                  label="J2"
                  textClass="text-amber-300"
                  rotation={playerRotations[1]}
                  onRotate={(idx) => onChangePlayerRotation(idx, nextRotation(playerRotations[idx]))}
                />
                <div className="h-1 w-full rounded-full bg-zinc-800" />
                <PlayerRotationButton
                  idx={0}
                  label="J1"
                  textClass="text-slate-200"
                  rotation={playerRotations[0]}
                  onRotate={(idx) => onChangePlayerRotation(idx, nextRotation(playerRotations[idx]))}
                />
                {dockPosition === 'bottom' && (
                  <button
                    type="button"
                    onClick={() => onChangeDockPosition('top')}
                    className="min-h-[40px] rounded-md bg-zinc-900 border border-zinc-700 hover:border-amber-400/60 flex items-center justify-center transition"
                    title="Tocar para mover barra arriba"
                  >
                    <span className="text-[11px] font-bold text-slate-300">
                      Barra: Abajo (tocar para subir)
                    </span>
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={() => onChangeDockIconRotation(nextRotation(dockIconRotation))}
                className="min-h-[44px] w-full rounded-xl bg-zinc-900 border border-zinc-700 hover:border-amber-400/60 text-xs font-bold text-slate-200 flex items-center justify-center gap-2 active:scale-95 transition"
              >
                <span
                  data-rot={dockIconRotation}
                  className="inline-block text-amber-300 transition-transform"
                >
                  ↑
                </span>
                <span>Rotar íconos de barra ({dockIconRotation}°)</span>
              </button>

              <p className="text-[11px] text-slate-400">
                Toca J1 o J2 para rotar sus paneles, la barra para moverla arriba/abajo, o rota sus íconos 90°.
              </p>
            </section>

            {/* Arena Background Theme Selector */}
            <section className="cyber-card rounded-xl p-4 flex flex-col gap-2.5">
              <h3 className="text-sm font-bold text-slate-100">Fondo del Panel</h3>
              <div className="grid grid-cols-3 gap-2">
                {DUEL_BACKGROUNDS.map((bg) => {
                  const active = background === bg.id;
                  return (
                    <button
                      key={bg.id}
                      type="button"
                      onClick={() => onChangeBackground(bg.id)}
                      className={`min-h-[48px] rounded-xl border p-1.5 flex flex-col items-center justify-center gap-1 active:scale-95 transition ${
                        active
                          ? 'border-amber-400/80 ring-1 ring-amber-400/50'
                          : 'border-zinc-800 hover:border-zinc-600'
                      }`}
                    >
                      <span
                        className={`w-full h-5 rounded-md border border-zinc-700/70 ${bg.className}`}
                      />
                      <span
                        className={`text-[11px] font-bold ${
                          active ? 'text-amber-200' : 'text-slate-300'
                        }`}
                      >
                        {bg.label}
                      </span>
                    </button>
                  );
                })}
              </div>
              <p className="text-[11px] font-bold text-slate-300 mt-1">Tonalidad</p>
              <div className="grid grid-cols-5 gap-2">
                {DUEL_BACKGROUND_TONES.map((tone) => {
                  const active = backgroundTone === tone.id;
                  return (
                    <button
                      key={tone.id}
                      type="button"
                      onClick={() => onChangeBackgroundTone(tone.id)}
                      className={`min-h-[48px] rounded-xl border p-1.5 flex flex-col items-center justify-center gap-1 active:scale-95 transition ${
                        active
                          ? 'border-amber-400/80 ring-1 ring-amber-400/50'
                          : 'border-zinc-800 hover:border-zinc-600'
                      }`}
                    >
                      <span className={`w-full h-5 rounded-md border border-zinc-700/70 bg-zinc-900 ${tone.className}`} />
                      <span className={`text-[11px] font-bold ${active ? 'text-amber-200' : 'text-slate-300'}`}>
                        {tone.label}
                      </span>
                    </button>
                  );
                })}
              </div>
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

          {/* El retraso solo sincroniza el impacto con el audio propio: sin
              archivo cargado o sin ese modo seleccionado no aplica, así que
              ni se muestra (un damageMode custom viejo sin audio no basta). */}
          {customAudioName && audio.damageMode === 'custom' && (
          <div className="flex flex-col gap-2 pt-1 border-t border-zinc-800">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-slate-300">Retraso visual (audio propio)</span>
              <button
                type="button"
                onClick={() =>
                  commitAudio({
                    ...audio,
                    damageDelayMs: clampDamageDelayMs(audio.damageDelayMs) > 0 ? 0 : 800,
                  })
                }
                className={`min-h-[36px] px-3 py-1 rounded-full text-[11px] font-bold border shrink-0 transition ${
                  clampDamageDelayMs(audio.damageDelayMs) > 0
                    ? 'bg-amber-500/20 border-amber-400/60 text-amber-200'
                    : 'bg-zinc-900 border-zinc-700 text-slate-400'
                }`}
              >
                {clampDamageDelayMs(audio.damageDelayMs) > 0 ? `${clampDamageDelayMs(audio.damageDelayMs)} ms` : 'Desactivado'}
              </button>
            </div>
            {clampDamageDelayMs(audio.damageDelayMs) > 0 && (
              <input
                type="range"
                min={100}
                max={3000}
                step={100}
                value={clampDamageDelayMs(audio.damageDelayMs)}
                aria-label="Retraso visual del impacto en milisegundos"
                onChange={(e) =>
                  commitAudio({ ...audio, damageDelayMs: clampDamageDelayMs(Number(e.target.value)) })
                }
                className="accent-amber-400 w-full h-7"
              />
            )}
          </div>
          )}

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
            <TestSoundButton
              label="Probar Daño"
              toneClass="bg-rose-500/20 border-rose-400/40 text-rose-200"
              onTest={() => {
                void audioEngineRef.current?.ensureResumed();
                audioEngineRef.current?.playDamage(audio);
              }}
            />
            <TestSoundButton
              label="Probar Salud"
              toneClass="bg-emerald-500/20 border-emerald-400/40 text-emerald-200"
              onTest={() => {
                void audioEngineRef.current?.ensureResumed();
                audioEngineRef.current?.playHeal(audio);
              }}
            />
          </div>
        </section>
          </div>
        </div>

        {/* Galería de efectos de daño/salud: la vista previa es el efecto real
            en miniatura; tocar una tarjeta lo deja activo al instante. */}
        <section className="cyber-card rounded-xl p-4 flex flex-col gap-3">
          <div className="flex flex-col gap-0.5">
            <h3 className="text-sm font-bold text-slate-100">Efectos de Daño y Salud</h3>
            <p className="text-[11px] text-slate-400">
              Elige cómo se ve el cambio de LP en el panel. Se aplica de inmediato y queda guardado.
            </p>
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-[11px] font-bold uppercase tracking-wide text-rose-300">Daño</span>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {DAMAGE_VFX_OPTIONS.map((opt) => (
                <VfxOptionCard
                  key={opt.id}
                  label={opt.label}
                  description={opt.description}
                  selected={damageVfx === opt.id}
                  onSelect={() => {
                    onChangeDamageVfx(opt.id);
                    setVfxPreviewKey((k) => k + 1);
                  }}
                >
                  <CombatVfxOverlay
                    idx={0}
                    compact
                    idSuffix={`preview-damage-${opt.id}`}
                    damageVfx={opt.id}
                    activeVfx={{ key: vfxPreviewKey, type: 'damage', amount: 1200 }}
                  />
                </VfxOptionCard>
              ))}
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-[11px] font-bold uppercase tracking-wide text-emerald-300">Salud</span>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {HEAL_VFX_OPTIONS.map((opt) => (
                <VfxOptionCard
                  key={opt.id}
                  label={opt.label}
                  description={opt.description}
                  selected={healVfx === opt.id}
                  onSelect={() => {
                    onChangeHealVfx(opt.id);
                    setVfxPreviewKey((k) => k + 1);
                  }}
                >
                  <CombatVfxOverlay
                    idx={1}
                    compact
                    idSuffix={`preview-heal-${opt.id}`}
                    healVfx={opt.id}
                    activeVfx={{ key: vfxPreviewKey, type: 'heal', amount: 800 }}
                  />
                </VfxOptionCard>
              ))}
            </div>
          </div>
        </section>

        {confirmResetAll ? (
          <div className="flex flex-col gap-2.5 pt-3 border-t border-zinc-800">
            <p className="text-xs text-rose-200 font-semibold">
              ¿Restablecer orientación de mesa, temporizador, efectos y ajustes de audio a valores por defecto?
            </p>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setConfirmResetAll(false)}
                className="min-h-[44px] py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-xs font-bold text-slate-300 active:scale-95 transition"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => {
                  onResetAllOptions();
                  setConfirmResetAll(false);
                }}
                className="min-h-[44px] py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-xs font-black text-white active:scale-95 transition"
              >
                Confirmar restablecer
              </button>
            </div>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-2 pt-2 border-t border-zinc-800">
            <button
              type="button"
              onClick={() => setConfirmResetAll(true)}
              className="min-h-[44px] px-3.5 py-2 rounded-xl bg-zinc-900 border border-rose-500/40 hover:border-rose-400 text-rose-300 text-xs font-bold flex items-center gap-1.5 active:scale-95 transition"
            >
              <ResetIcon className="w-4 h-4" />
              <span>Restablecer todo</span>
            </button>
            <button
              type="button"
              onClick={() => onClose()}
              className="min-h-[44px] px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-black flex items-center justify-center gap-1.5 active:scale-95 transition"
            >
              <CheckIcon className="w-4 h-4" />
              <span>Guardar</span>
            </button>
          </div>
        )}
      </div>
    </ModalBackdrop>
  );
}
