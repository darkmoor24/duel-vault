import { useCallback, useEffect, useState } from 'react';
import { createDeck, listDecksWithSummaries, type DeckSummaryItem } from '../core/db';
import { MIN_MAIN_DECK_CARDS } from '../core/types';
import { AppTopBar } from '../shell/AppTopBar';
import { DeckStackIcon, PlusIcon } from '../shell/Icons';
import { DeckEditor } from './DeckEditor';
import { ModalOverlay, errorMessage } from './vaultShared';

interface DecksViewProps {
  syncVersion: number;
  onDataChanged: () => void;
  onOpenMenu: () => void;
  hasAlertDot?: boolean;
}

/**
 * Badge de estado del mazo (ítems 15 y 17). "Listo para jugar" exige
 * `validity.readyToPlay` (mínimo 40 en Main y sin violaciones) Y todas las
 * copias físicas presentes; Extra y Side no tienen mínimo.
 */
function getDeckStatus(item: DeckSummaryItem): { label: string; className: string } {
  const { validity, missingPhysicalCount, totalNeededCount } = item;
  if (totalNeededCount === 0) {
    return { label: 'Vacío', className: 'bg-slate-800 text-slate-300 border border-slate-700' };
  }
  if (validity.mainCount < MIN_MAIN_DECK_CARDS) {
    const missing = MIN_MAIN_DECK_CARDS - validity.mainCount;
    return {
      label: `Faltan ${missing} para las ${MIN_MAIN_DECK_CARDS} del Main`,
      className: 'bg-amber-500/20 text-amber-300 border border-amber-400/30',
    };
  }
  if (missingPhysicalCount > 0) {
    return {
      label: `Faltan ${missingPhysicalCount} copias físicas`,
      className: 'bg-amber-500/20 text-amber-300 border border-amber-400/30',
    };
  }
  if (validity.readyToPlay) {
    return {
      label: 'Listo para jugar',
      className: 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/30',
    };
  }
  return {
    label: 'No listo para jugar',
    className: 'bg-rose-500/20 text-rose-300 border border-rose-400/30',
  };
}

/** Gradientes propios de la caja de deck; el tono sale del nombre. */
const DECK_BOX_GRADIENTS = [
  'from-cyan-500/35 via-slate-900 to-slate-950',
  'from-amber-500/35 via-slate-900 to-slate-950',
  'from-violet-500/35 via-slate-900 to-slate-950',
  'from-emerald-500/35 via-slate-900 to-slate-950',
  'from-rose-500/35 via-slate-900 to-slate-950',
  'from-sky-500/35 via-slate-900 to-slate-950',
] as const;

function deckBoxGradient(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  }
  return DECK_BOX_GRADIENTS[hash % DECK_BOX_GRADIENTS.length] ?? DECK_BOX_GRADIENTS[0];
}

export function DecksView({
  syncVersion,
  onDataChanged,
  onOpenMenu,
  hasAlertDot = false,
}: DecksViewProps) {
  const [decks, setDecks] = useState<DeckSummaryItem[]>([]);
  const [selectedDeckId, setSelectedDeckId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [enforceLimits, setEnforceLimits] = useState(true);
  const [createError, setCreateError] = useState('');
  const [creating, setCreating] = useState(false);

  const loadDecks = useCallback(async () => {
    setDecks(await listDecksWithSummaries());
  }, []);

  useEffect(() => {
    void loadDecks();
  }, [loadDecks, syncVersion]);

  if (selectedDeckId) {
    return (
      <DeckEditor
        deckId={selectedDeckId}
        syncVersion={syncVersion}
        onOpenMenu={onOpenMenu}
        hasAlertDot={hasAlertDot}
        onBack={() => {
          setSelectedDeckId(null);
          void loadDecks();
        }}
        onDataChanged={() => {
          void loadDecks();
          onDataChanged();
        }}
      />
    );
  }

  const handleCreate = async () => {
    if (creating) return;
    setCreating(true);
    setCreateError('');
    try {
      const created = await createDeck(newName, { enforceLimits });
      setCreateOpen(false);
      setNewName('');
      await loadDecks();
      onDataChanged();
      setSelectedDeckId(created.id);
    } catch (err) {
      setCreateError(errorMessage(err, 'No se pudo crear el mazo.'));
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 cyber-arena-bg cyber-hex-mesh w-full overflow-hidden">
      <AppTopBar
        title="Mis Mazos"
        subtitle={`${decks.length} mazos guardados`}
        onOpenMenu={onOpenMenu}
        hasAlertDot={hasAlertDot}
        rightSlot={
          <button
            type="button"
            onClick={() => {
              setNewName('');
              setEnforceLimits(true);
              setCreateError('');
              setCreateOpen(true);
            }}
            className="min-h-10 px-3 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold flex items-center gap-1.5"
          >
            <PlusIcon className="w-3.5 h-3.5" />
            <span>Nuevo mazo</span>
          </button>
        }
      />

      <div className="flex-1 overflow-y-auto p-4 [--safe-pb:2rem] [--safe-pl:1rem] [--safe-pr:1rem] safe-pb safe-pl safe-pr">
        <div className="max-w-5xl mx-auto grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 content-start">
          {decks.length === 0 && (
            <div className="col-span-full text-center py-12 text-xs text-slate-400">
              Crea tu primer mazo para armar tu decklist ideal y rastrear cartas físicas compartidas.
            </div>
          )}

          {decks.map((item) => {
            const { deck, validity, missingPhysicalCount, presentPhysicalCount, totalNeededCount } =
              item;
            const status = getDeckStatus(item);
            return (
              <button
                key={deck.id}
                type="button"
                onClick={() => setSelectedDeckId(deck.id)}
                aria-label={`Abrir mazo ${deck.name}. ${status.label}. Físicas presentes ${presentPhysicalCount} de ${totalNeededCount}.`}
                className="cyber-card group text-left hover:border-cyan-400/50 rounded-2xl overflow-hidden flex flex-col h-full active:scale-[0.99] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
              >
                {/* Caja de deck: gradiente e icono propios, sin assets de terceros. */}
                <span
                  aria-hidden="true"
                  className={`relative flex aspect-[4/3] items-center justify-center bg-gradient-to-br ${deckBoxGradient(deck.name)} border-b border-slate-700/60 overflow-hidden`}
                >
                  <span className="absolute inset-x-3 top-2 h-px bg-white/25" />
                  <span className="absolute inset-x-3 bottom-2 h-px bg-white/10" />
                  <span className="absolute h-16 w-12 translate-x-2 translate-y-1 rotate-[5deg] rounded-md border border-white/15 bg-slate-900/40" />
                  <span className="relative flex h-16 w-12 rotate-[-4deg] items-center justify-center rounded-md border border-white/35 bg-slate-950/55 text-cyan-100 shadow-lg transition group-hover:rotate-0">
                    <DeckStackIcon className="w-7 h-7" />
                  </span>
                </span>

                <span className="flex flex-1 flex-col gap-1.5 p-3">
                  <span className="font-bold text-sm sm:text-base text-white leading-tight line-clamp-2">
                    {deck.name}
                  </span>
                  <span
                    className={`self-start text-[11px] sm:text-xs px-2 py-0.5 rounded-full font-semibold ${status.className}`}
                  >
                    {status.label}
                  </span>
                  {validity.mainCount < MIN_MAIN_DECK_CARDS &&
                    totalNeededCount > 0 &&
                    missingPhysicalCount > 0 && (
                      <span className="text-[11px] sm:text-xs text-amber-300">
                        {`Faltan ${missingPhysicalCount} copias físicas`}
                      </span>
                    )}
                  <span className="mt-auto flex flex-col gap-0.5 text-[11px] sm:text-xs text-slate-400">
                    <span>
                      Main {validity.mainCount} · Extra {validity.extraCount} · Side{' '}
                      {validity.sideCount}
                    </span>
                    <span className="tabular-nums text-cyan-200">
                      Físicas presentes: {presentPhysicalCount}/{totalNeededCount}
                    </span>
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {createOpen && (
        <ModalOverlay
          className="bg-slate-950/80 backdrop-blur-sm items-center p-3 sm:p-4"
          onClose={() => setCreateOpen(false)}
        >
          <div className="cyber-drawer w-full max-w-xs max-h-[calc(100dvh-1.5rem)] overflow-y-auto border border-cyan-400/30 rounded-2xl p-4 pb-[max(1rem,env(safe-area-inset-bottom))] flex flex-col gap-3 text-xs">
            <h2 className="font-black text-sm text-white">Nuevo Mazo</h2>
            <input
              type="text"
              autoFocus
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Ej. Fire Kings, Dragón..."
              aria-label="Nombre del mazo"
              className="w-full min-h-11 rounded-xl bg-slate-950 border border-cyan-500/30 px-3 py-2 text-sm text-white outline-none focus:border-cyan-400"
            />
            <label className="flex items-center justify-between gap-3 min-h-11 text-slate-300 cursor-pointer">
              <span>Aplicar límites (40-60 / 15 / máx 3)</span>
              <input
                type="checkbox"
                checked={enforceLimits}
                onChange={(e) => setEnforceLimits(e.target.checked)}
                className="h-5 w-5 shrink-0 accent-amber-500"
              />
            </label>
            {createError && (
              <p role="alert" className="text-rose-400">
                {createError}
              </p>
            )}
            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="min-h-11 py-2 rounded-xl bg-slate-900 border border-slate-700 font-semibold text-slate-300"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={!newName.trim() || creating}
                onClick={() => void handleCreate()}
                className="min-h-11 py-2 rounded-xl bg-amber-600 disabled:opacity-40 text-white font-bold"
              >
                {creating ? 'Creando...' : 'Crear'}
              </button>
            </div>
          </div>
        </ModalOverlay>
      )}
    </div>
  );
}
