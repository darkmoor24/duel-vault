import type React from 'react';
import { CheckIcon, CloseIcon, CounterCrystalIcon, MinusIcon, PlusIcon, ShuffleIcon } from '../shell/Icons';
import type { DuelAudioSettings, DuelSessionState } from '../core/types';
import type { DuelAudioEngine } from './audio';
import {
  BAR_PALETTE,
  resetPlayerCounter,
  sanitizeAmountInput,
  setPlayerBarColor,
  setPlayerCounterLabel,
} from './engine';
import { COUNTER_PRESETS, RANDOM_CALLSIGNS } from './duelUi';

interface SessionProps {
  player: 0 | 1;
  onClose: () => void;
  session: DuelSessionState;
  commitSession: (next: DuelSessionState) => void;
}

export function DuelProfileModal({
  player,
  onClose,
  session,
  commitSession,
  nameDraft,
  setNameDraft,
  recentNicknames,
  savePlayerProfile,
}: SessionProps & {
  nameDraft: string;
  setNameDraft: (name: string) => void;
  recentNicknames: string[];
  savePlayerProfile: (name: string) => unknown;
}) {
  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="cyber-drawer w-full max-w-md border-t sm:border border-cyan-400/30 rounded-t-2xl sm:rounded-2xl p-5 flex flex-col gap-4 safe-pb">
        <div className="flex items-center justify-between border-b border-cyan-400/15 pb-3">
          <h2 className="font-black text-base text-slate-100">
            Perfil {player === 0 ? 'Jugador 1 (J1)' : 'Jugador 2 (J2)'}
          </h2>
          <button
            type="button"
            onClick={() => onClose()}
            aria-label="Cerrar perfil"
            className="cyber-ring-btn-sm"
          >
            <span className="w-8 h-8 rounded-full bg-slate-900 flex items-center justify-center text-slate-300">
              <CloseIcon className="w-4 h-4" />
            </span>
          </button>
        </div>

        <div className="flex flex-col gap-2">
          <label className="text-xs font-semibold text-cyan-200">Nombre / Apodo</label>
          <div className="flex gap-2">
            <input
              type="text"
              maxLength={20}
              value={nameDraft}
              onChange={(e) => setNameDraft(e.target.value)}
              placeholder={player === 0 ? 'Jugador 1' : 'Jugador 2'}
              className="flex-1 text-sm rounded-xl px-3 py-2 bg-slate-950/80 border border-cyan-500/30 text-white outline-none focus:border-cyan-400"
            />
            <button
              type="button"
              onClick={() => {
                const pick =
                  RANDOM_CALLSIGNS[Math.floor(Math.random() * RANDOM_CALLSIGNS.length)] ?? 'Kaelen';
                setNameDraft(pick);
              }}
              title="Nombre aleatorio"
              aria-label="Nombre aleatorio"
              className="px-3 rounded-xl bg-slate-900 border border-cyan-500/30 text-cyan-200 hover:border-cyan-300 flex items-center justify-center"
            >
              <ShuffleIcon className="w-4 h-4" />
            </button>
          </div>
          {recentNicknames.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {recentNicknames.map((nick) => (
                <button
                  key={nick}
                  type="button"
                  onClick={() => setNameDraft(nick)}
                  className="px-2.5 py-1 rounded-full bg-slate-900 border border-slate-700 text-[11px] text-slate-300 hover:border-cyan-400/50 hover:text-cyan-100"
                >
                  {nick}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="flex flex-col gap-2">
          <label className="text-xs font-semibold text-cyan-200">Color del Jugador</label>
          <div className="grid grid-cols-6 gap-2.5">
            {BAR_PALETTE.map((hex) => {
              const selected = session.players[player].barColor === hex;
              return (
                <button
                  key={hex}
                  type="button"
                  aria-label={`Color ${hex}`}
                  onClick={() => commitSession(setPlayerBarColor(session, player, hex))}
                  className={`h-9 rounded-xl border-2 transition flex items-center justify-center ${
                    selected ? 'border-white scale-105' : 'border-slate-800 hover:scale-105'
                  }`}
                  style={{
                    backgroundColor: hex,
                    boxShadow: selected ? `0 0 14px ${hex}` : undefined,
                  }}
                >
                  {selected && <CheckIcon className="w-4 h-4 text-slate-950" />}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={() => savePlayerProfile('')}
            className="px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-xs font-semibold text-slate-300"
          >
            Usar predeterminado
          </button>
          <button
            type="button"
            onClick={() => savePlayerProfile(nameDraft)}
            className="px-4 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-black"
          >
            Guardar
          </button>
        </div>
      </div>
    </div>
  );
}

export function DuelCounterModal({
  player,
  onClose,
  session,
  commitSession,
  counterLabelDraft,
  setCounterLabelDraft,
  handleAdjustCounter,
  audio,
  audioEngineRef,
}: SessionProps & {
  counterLabelDraft: string;
  setCounterLabelDraft: (label: string) => void;
  handleAdjustCounter: (idx: 0 | 1, step: number) => unknown;
  audio: DuelAudioSettings;
  audioEngineRef: React.MutableRefObject<DuelAudioEngine | null>;
}) {
  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="cyber-drawer w-full max-w-sm border-t sm:border border-cyan-400/30 rounded-t-2xl sm:rounded-2xl p-5 flex flex-col gap-4 safe-pb">
        <div className="flex items-center justify-between border-b border-cyan-400/15 pb-3">
          <div className="flex items-center gap-2">
            <CounterCrystalIcon className="w-5 h-5 text-cyan-300" />
            <h2 className="font-black text-base text-slate-100">
              Contador · {player === 0 ? 'J1' : 'J2'}
            </h2>
          </div>
          <button
            type="button"
            onClick={() => onClose()}
            aria-label="Cerrar contador"
            className="cyber-ring-btn-sm"
          >
            <span className="w-8 h-8 rounded-full bg-slate-900 flex items-center justify-center text-slate-300">
              <CloseIcon className="w-4 h-4" />
            </span>
          </button>
        </div>

        <div className="flex flex-col gap-2">
          <label className="text-xs font-semibold text-cyan-200">Etiqueta del contador</label>
          <input
            type="text"
            maxLength={16}
            value={counterLabelDraft}
            onChange={(e) => {
              const val = e.target.value;
              setCounterLabelDraft(val);
              commitSession(setPlayerCounterLabel(session, player, val));
            }}
            placeholder="Contador"
            className="text-sm rounded-xl px-3 py-2 bg-slate-950/80 border border-cyan-500/30 text-white outline-none focus:border-cyan-400"
          />
          <div className="flex flex-wrap gap-1.5">
            {COUNTER_PRESETS.map((tag) => (
              <button
                key={tag}
                type="button"
                onClick={() => {
                  setCounterLabelDraft(tag);
                  commitSession(setPlayerCounterLabel(session, player, tag));
                }}
                className={`px-2.5 py-1 rounded-full text-xs font-semibold border ${
                  counterLabelDraft === tag
                    ? 'bg-cyan-500/20 border-cyan-400 text-cyan-100'
                    : 'bg-slate-900 border-slate-700 text-slate-300'
                }`}
              >
                {tag}
              </button>
            ))}
          </div>
        </div>

        <div className="cyber-card rounded-xl p-4 flex flex-col items-center gap-3">
          <div className="text-4xl font-black tabular-nums text-white">
            {session.players[player].counter ?? 0}
          </div>
          <div className="grid grid-cols-4 gap-2 w-full">
            {[-3, -1, 1, 3].map((step) => (
              <button
                key={step}
                type="button"
                onClick={() => handleAdjustCounter(player, step)}
                className={`py-2 rounded-xl font-black text-xs border ${
                  step < 0
                    ? 'bg-slate-900 border-slate-700 text-slate-200'
                    : 'bg-cyan-500/20 border-cyan-400/50 text-cyan-100'
                }`}
              >
                {step > 0 ? `+${step}` : step}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => {
              commitSession(resetPlayerCounter(session, player));
              audioEngineRef.current?.playCounterTick(audio.muted, -1);
            }}
            className="w-full py-2 rounded-xl bg-rose-500/15 border border-rose-400/35 text-rose-200 text-xs font-bold"
          >
            Reiniciar a 0
          </button>
        </div>
      </div>
    </div>
  );
}

export function DuelLpModal({
  player,
  onClose,
  session,
  inputVal,
  setInputVal,
  handleApplyLpAction,
  handleKeyPress,
}: Omit<SessionProps, 'commitSession'> & {
  inputVal: string;
  setInputVal: (val: string) => void;
  handleApplyLpAction: (kind: 'damage' | 'heal' | 'halve') => unknown;
  handleKeyPress: (key: string) => unknown;
}) {
  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        style={{ '--p-color': session.players[player].barColor } as React.CSSProperties}
        className="cyber-drawer w-full max-w-md sm:landscape:max-w-2xl md:max-w-lg max-h-[92dvh] overflow-y-auto border-t sm:border rounded-t-2xl sm:rounded-2xl p-4 safe-pb"
      >
        <div className="flex items-center justify-between border-b border-cyan-400/15 pb-2.5 mb-3">
          <div className="flex items-center gap-2">
            <span
              className="w-3 h-3 rounded-full"
              style={{
                backgroundColor: session.players[player].barColor,
                boxShadow: `0 0 10px ${session.players[player].barColor}`,
              }}
            />
            <h2 className="font-black text-sm tracking-wide text-slate-100">
              {player === 0 ? 'J1' : 'J2'} ·{' '}
              {session.players[player].name ||
                (player === 0 ? 'Jugador 1' : 'Jugador 2')}
            </h2>
          </div>
          <button
            type="button"
            onClick={() => onClose()}
            aria-label="Cerrar calculadora"
            className="cyber-ring-btn-sm"
          >
            <span className="w-8 h-8 rounded-full bg-slate-900 flex items-center justify-center text-slate-300">
              <CloseIcon className="w-4 h-4" />
            </span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:landscape:grid-cols-2 md:grid-cols-2 gap-3 items-stretch">
          {/* Left Column: Readout + Actions */}
          <div className="flex flex-col justify-between gap-2.5">
            <div
              className="cyber-card rounded-xl p-3 text-right border"
              style={{ borderColor: `${session.players[player].barColor}66` }}
            >
              <div className="text-[11px] text-slate-400 font-semibold">
                Actual: <span className="tabular-nums text-slate-200">{session.players[player].lp} LP</span>
              </div>
              <div className="text-3xl sm:text-4xl font-black tabular-nums text-white mt-0.5">
                {inputVal}
              </div>
            </div>

            {/* Quick Amount Chips */}
            <div className="grid grid-cols-4 gap-1.5">
              {['500', '1000', '2000', '4000'].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setInputVal(preset)}
                  className="py-1.5 rounded-lg bg-slate-900/90 border border-cyan-400/25 hover:border-cyan-300/60 text-xs font-bold tabular-nums text-cyan-200"
                >
                  {preset}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={sanitizeAmountInput(inputVal) <= 0}
                onClick={() => handleApplyLpAction('damage')}
                className="py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-40 text-white font-black text-sm flex items-center justify-center gap-1.5 shadow-lg shadow-rose-950/50"
              >
                <MinusIcon className="w-4 h-4" />
                <span>Daño</span>
              </button>
              <button
                type="button"
                disabled={sanitizeAmountInput(inputVal) <= 0}
                onClick={() => handleApplyLpAction('heal')}
                className="py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white font-black text-sm flex items-center justify-center gap-1.5 shadow-lg shadow-emerald-950/50"
              >
                <PlusIcon className="w-4 h-4" />
                <span>Salud</span>
              </button>
            </div>

            <button
              type="button"
              disabled={session.players[player].lp === 0}
              onClick={() => handleApplyLpAction('halve')}
              className="py-2 rounded-xl bg-amber-500/20 border border-amber-400/45 hover:bg-amber-500/30 disabled:opacity-35 text-amber-200 font-bold text-xs tabular-nums"
            >
              Mitad (→ {Math.ceil(session.players[player].lp / 2)})
            </button>
          </div>

          {/* Right Column: Compact 4x4 Numeric Pad */}
          <div className="grid grid-cols-3 gap-1.5">
            {['7', '8', '9', '4', '5', '6', '1', '2', '3', '0', '00', '000'].map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => handleKeyPress(key)}
                className="h-11 rounded-xl bg-slate-900/90 border border-slate-700/80 hover:border-cyan-400/50 active:scale-95 text-base font-black tabular-nums text-slate-100 transition"
              >
                {key}
              </button>
            ))}
            <button
              type="button"
              onClick={() => handleKeyPress('C')}
              className="h-10 rounded-xl bg-slate-800/90 border border-slate-700 text-xs font-black text-rose-300 active:scale-95"
            >
              Limpiar
            </button>
            <button
              type="button"
              onClick={() => handleKeyPress('BACK')}
              className="col-span-2 h-10 rounded-xl bg-slate-800/90 border border-slate-700 text-xs font-black text-slate-200 active:scale-95"
            >
              Borrar dígito
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
