import type React from 'react';
import { useState } from 'react';
import {
  BrokenHeartIcon,
  CheckIcon,
  ChevronLeftIcon,
  CloseIcon,
  CounterCrystalIcon,
  MinusIcon,
  PlusIcon,
  ResetIcon,
  ShuffleIcon,
} from '../shell/Icons';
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
      <div className="cyber-drawer w-full max-w-md border-t sm:border border-zinc-700 rounded-t-2xl sm:rounded-2xl p-5 pb-7 sm:pb-6 flex flex-col gap-4 safe-pb">
        <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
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
              const selected = session.players[player].barColor.toLowerCase() === hex.toLowerCase();
              return (
                <button
                  key={hex}
                  type="button"
                  aria-label={`Color ${hex}`}
                  onClick={() => commitSession(setPlayerBarColor(session, player, hex))}
                  className={`min-h-[44px] rounded-xl border-2 transition flex items-center justify-center active:scale-95 ${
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
          <label className="min-h-[44px] mt-1 flex items-center justify-between gap-3 px-3 py-2 rounded-xl bg-zinc-900/90 border border-zinc-700 hover:border-zinc-500 cursor-pointer transition">
            <span className="text-xs font-semibold text-slate-200">Color personalizado</span>
            <span className="flex items-center gap-2">
              <span className="text-[11px] font-mono uppercase text-slate-400">
                {session.players[player].barColor}
              </span>
              <input
                type="color"
                aria-label="Selector de color personalizado"
                value={session.players[player].barColor}
                onChange={(e) => commitSession(setPlayerBarColor(session, player, e.target.value))}
                className="w-8 h-8 rounded-lg border border-zinc-600 bg-transparent cursor-pointer p-0"
              />
            </span>
          </label>
        </div>

        <div className="flex justify-end gap-2 pt-2 mb-1">
          <button
            type="button"
            onClick={() => savePlayerProfile('')}
            className="px-3 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-xs font-semibold text-slate-300"
          >
            Usar predeterminado
          </button>
          <button
            type="button"
            onClick={() => savePlayerProfile(nameDraft)}
            className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-black flex items-center gap-1.5"
          >
            <CheckIcon className="w-4 h-4" />
            <span>Guardar</span>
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
      <div className="cyber-drawer w-full max-w-sm border-t sm:border border-zinc-700 rounded-t-2xl sm:rounded-2xl p-5 pb-7 sm:pb-6 flex flex-col gap-4 safe-pb">
        <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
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
  isBattlePhase,
  inputVal,
  setInputVal,
  handleApplyLpAction,
  handleKeyPress,
}: Omit<SessionProps, 'commitSession'> & {
  isBattlePhase: boolean;
  inputVal: string;
  setInputVal: (val: string) => void;
  handleApplyLpAction: (kind: 'damage' | 'heal' | 'halve', overrideAmount?: number) => unknown;
  handleKeyPress: (key: string) => unknown;
}) {
  const [cardQueue, setCardQueue] = useState<number[]>([]);
  const currentAmt = sanitizeAmountInput(inputVal);
  const queueSum = cardQueue.reduce((acc, n) => acc + n, 0);
  const totalAmt = Math.min(99999, queueSum + currentAmt);

  const handleAddCardToQueue = () => {
    if (currentAmt <= 0) return;
    setCardQueue((prev) => [...prev, currentAmt]);
    setInputVal('0');
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        style={{ '--p-color': session.players[player].barColor } as React.CSSProperties}
        className="cyber-drawer w-full max-w-md sm:landscape:max-w-2xl md:max-w-lg max-h-[92dvh] overflow-y-auto cyber-scrollbar border-t sm:border border-zinc-700 rounded-t-2xl sm:rounded-2xl p-4 pb-7 sm:pb-6 safe-pb"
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
              {cardQueue.length > 0 && (
                <div className="flex flex-wrap items-center justify-end gap-1 mt-1">
                  {cardQueue.map((val, qIdx) => (
                    <button
                      key={`${qIdx}-${val}`}
                      type="button"
                      onClick={() => setCardQueue((prev) => prev.filter((_, i) => i !== qIdx))}
                      title="Quitar carta"
                      className="px-1.5 py-0.5 rounded bg-amber-500/20 border border-amber-400/40 text-[10px] font-bold text-amber-200 tabular-nums"
                    >
                      +{val} ×
                    </button>
                  ))}
                  <span className="text-[11px] font-black text-cyan-200 tabular-nums ml-1">
                    = {totalAmt}
                  </span>
                </div>
              )}
              <div className="text-3xl sm:text-4xl font-black tabular-nums text-white mt-0.5">
                {inputVal}
              </div>
            </div>

            {/* Additive Quick Amount Chips + Add Card */}
            <div className="grid grid-cols-5 gap-1.5">
              {[500, 1000, 2000, 4000].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => {
                    const nextVal = Math.min(99999, sanitizeAmountInput(inputVal) + preset);
                    setInputVal(String(nextVal));
                  }}
                  className="min-h-[40px] py-1.5 rounded-lg bg-zinc-900 border border-zinc-700 hover:border-zinc-500 active:scale-95 text-xs font-bold tabular-nums text-slate-200 transition"
                >
                  +{preset}
                </button>
              ))}
              <button
                type="button"
                disabled={currentAmt <= 0}
                onClick={handleAddCardToQueue}
                title="Sumar daño/salud de otra carta"
                className="py-1.5 rounded-lg bg-amber-500/20 border border-amber-400/50 hover:bg-amber-500/30 disabled:opacity-35 text-[11px] font-black text-amber-200 flex items-center justify-center gap-0.5"
              >
                <PlusIcon className="w-3 h-3" />
                <span>Carta</span>
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={!isBattlePhase || totalAmt <= 0}
                onClick={() => handleApplyLpAction('damage', totalAmt)}
                title={isBattlePhase ? 'Aplicar daño' : 'El daño solo se aplica en Battle Phase'}
                className="py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-40 text-white font-black text-sm flex items-center justify-center gap-1.5 shadow-lg shadow-rose-950/50"
              >
                <MinusIcon className="w-4 h-4" />
                <span>Daño{cardQueue.length > 0 ? ` (${totalAmt})` : ''}</span>
              </button>
              <button
                type="button"
                disabled={totalAmt <= 0}
                onClick={() => handleApplyLpAction('heal', totalAmt)}
                className="py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white font-black text-sm flex items-center justify-center gap-1.5 shadow-lg shadow-emerald-950/50"
              >
                <PlusIcon className="w-4 h-4" />
                <span>Salud{cardQueue.length > 0 ? ` (${totalAmt})` : ''}</span>
              </button>
            </div>
            {!isBattlePhase && (
              <p className="text-[11px] text-amber-300/90 text-center font-semibold">
                Cálculo de daño disponible solo en Battle Phase.
              </p>
            )}

            <button
              type="button"
              disabled={session.players[player].lp === 0}
              onClick={() => handleApplyLpAction('halve')}
              className="min-h-[44px] py-2 px-3 rounded-xl bg-rose-500/20 border border-rose-400/45 hover:bg-rose-500/30 disabled:opacity-35 text-rose-200 font-bold text-xs tabular-nums flex items-center justify-center gap-1.5 active:scale-95 transition"
            >
              <BrokenHeartIcon className="w-4 h-4 shrink-0 text-rose-300" />
              <span>Reducir vida a la mitad (→ {Math.ceil(session.players[player].lp / 2)})</span>
            </button>
          </div>

          {/* Right Column: Compact 4x4 Numeric Pad */}
          <div className="grid grid-cols-3 gap-1.5 pb-1">
            {['7', '8', '9', '4', '5', '6', '1', '2', '3', '0', '00', '000'].map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => handleKeyPress(key)}
                className="h-11 rounded-xl bg-zinc-900 border border-zinc-700/80 hover:border-zinc-500 active:scale-95 text-base font-black tabular-nums text-slate-100 transition"
              >
                {key}
              </button>
            ))}
            <button
              type="button"
              onClick={() => handleKeyPress('C')}
              className="h-10 rounded-xl bg-zinc-800 border border-zinc-700 text-xs font-black text-rose-300 active:scale-95 flex items-center justify-center gap-1"
            >
              <ResetIcon className="w-3.5 h-3.5" />
              <span>Limpiar</span>
            </button>
            <button
              type="button"
              onClick={() => handleKeyPress('BACK')}
              className="col-span-2 h-10 rounded-xl bg-zinc-800 border border-zinc-700 text-xs font-black text-slate-200 active:scale-95 flex items-center justify-center gap-1.5"
            >
              <ChevronLeftIcon className="w-3.5 h-3.5" />
              <span>Borrar dígito</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
