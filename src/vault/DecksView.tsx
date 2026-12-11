import { useCallback, useEffect, useState } from 'react';
import { createDeck, listDecksWithSummaries, type DeckSummaryItem } from '../core/db';
import { AppTopBar } from '../shell/AppTopBar';
import { PlusIcon } from '../shell/Icons';
import { DeckEditor } from './DeckEditor';
import { ModalOverlay, errorMessage } from './vaultShared';

interface DecksViewProps {
  syncVersion: number;
  onDataChanged: () => void;
  onOpenMenu: () => void;
  hasAlertDot?: boolean;
}

/** Etiqueta y estilo del badge de estado físico del mazo. */
function getDeckStatus(
  missingPhysicalCount: number,
  totalNeededCount: number,
): { label: string; className: string } {
  if (totalNeededCount === 0) {
    return { label: 'Vacío', className: 'bg-slate-800 text-slate-300 border border-slate-700' };
  }
  if (missingPhysicalCount === 0) {
    return {
      label: 'Listo para jugar',
      className: 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/30',
    };
  }
  return {
    label: `Faltan ${missingPhysicalCount} físicas`,
    className: 'bg-amber-500/20 text-amber-300 border border-amber-400/30',
  };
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
            className="px-3 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold flex items-center gap-1.5"
          >
            <PlusIcon className="w-3.5 h-3.5" />
            <span>Nuevo mazo</span>
          </button>
        }
      />

      <div className="flex-1 overflow-y-auto p-4 pb-8 safe-pb safe-pl safe-pr">
        <div className="max-w-5xl mx-auto grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {decks.length === 0 && (
            <div className="col-span-full text-center py-12 text-xs text-slate-400">
              Crea tu primer mazo para armar tu decklist ideal y rastrear cartas físicas compartidas.
            </div>
          )}

          {decks.map(({ deck, validity, missingPhysicalCount, presentPhysicalCount, totalNeededCount }) => {
            const status = getDeckStatus(missingPhysicalCount, totalNeededCount);
            return (
            <button
              key={deck.id}
              type="button"
              onClick={() => setSelectedDeckId(deck.id)}
              className="cyber-card text-left hover:border-cyan-400/50 rounded-2xl p-4 flex flex-col gap-2 active:scale-[0.99] transition"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-base text-white truncate">{deck.name}</span>
                <span
                  className={`text-xs px-2 py-0.5 rounded-full font-semibold shrink-0 ${status.className}`}
                >
                  {status.label}
                </span>
              </div>

              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>
                  Main {validity.mainCount} · Extra {validity.extraCount} · Side {validity.sideCount}
                </span>
                <span className="tabular-nums text-cyan-200">
                  {presentPhysicalCount}/{totalNeededCount} presentes
                </span>
              </div>
            </button>
            );
          })}
        </div>
      </div>

      {createOpen && (
        <ModalOverlay
          className="bg-slate-950/80 backdrop-blur-sm items-center p-4"
          onClose={() => setCreateOpen(false)}
        >
          <div className="cyber-drawer w-full max-w-xs border border-cyan-400/30 rounded-2xl p-4 flex flex-col gap-3 text-xs">
            <h2 className="font-black text-sm text-white">Nuevo Mazo</h2>
            <input
              type="text"
              autoFocus
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Ej. Fire Kings, Dragón..."
              className="w-full rounded-xl bg-slate-950 border border-cyan-500/30 px-3 py-2 text-sm text-white outline-none focus:border-cyan-400"
            />
            <label className="flex items-center justify-between text-slate-300">
              <span>Aplicar límites (40-60 / 15 / máx 3)</span>
              <input
                type="checkbox"
                checked={enforceLimits}
                onChange={(e) => setEnforceLimits(e.target.checked)}
              />
            </label>
            {createError && <p className="text-rose-400">{createError}</p>}
            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="py-2 rounded-xl bg-slate-900 border border-slate-700 font-semibold text-slate-300"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={!newName.trim()}
                onClick={handleCreate}
                className="py-2 rounded-xl bg-amber-600 disabled:opacity-40 text-white font-bold"
              >
                Crear
              </button>
            </div>
          </div>
        </ModalOverlay>
      )}
    </div>
  );
}
