import { useCallback, useEffect, useState } from 'react';
import { createDeck, listDecksWithSummaries, type DeckSummaryItem } from '../core/db';
import { DeckEditor } from './DeckEditor';

interface DecksViewProps {
  syncVersion: number;
  onDataChanged: () => void;
}

export function DecksView({ syncVersion, onDataChanged }: DecksViewProps) {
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
      setCreateError(err instanceof Error ? err.message : 'No se pudo crear el mazo.');
    }
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 max-w-lg mx-auto w-full">
      <div className="p-4 pb-3 border-b border-zinc-800 flex items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-bold">Mis Mazos</h1>
          <p className="text-xs text-zinc-400">{decks.length} mazos guardados</p>
        </div>
        <button
          onClick={() => {
            setNewName('');
            setEnforceLimits(true);
            setCreateError('');
            setCreateOpen(true);
          }}
          className="px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold"
        >
          + Nuevo mazo
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 pb-20 flex flex-col gap-2.5">
        {decks.length === 0 && (
          <div className="text-center py-12 text-xs text-zinc-500">
            Crea tu primer mazo para armar tu decklist ideal y rastrear cartas físicas compartidas.
          </div>
        )}

        {decks.map(({ deck, validity, missingPhysicalCount, presentPhysicalCount, totalNeededCount }) => (
          <button
            key={deck.id}
            onClick={() => setSelectedDeckId(deck.id)}
            className="text-left bg-zinc-900/90 hover:bg-zinc-900 border border-zinc-800 rounded-2xl p-3.5 flex flex-col gap-2 active:scale-[0.99] transition"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-bold text-base truncate">{deck.name}</span>
              <span
                className={`text-xs px-2 py-0.5 rounded-full font-semibold shrink-0 ${
                  missingPhysicalCount === 0 && totalNeededCount > 0
                    ? 'bg-emerald-500/20 text-emerald-300'
                    : missingPhysicalCount > 0
                      ? 'bg-amber-500/20 text-amber-300'
                      : 'bg-zinc-800 text-zinc-400'
                }`}
              >
                {totalNeededCount === 0
                  ? 'Vacío'
                  : missingPhysicalCount === 0
                    ? 'Listo para jugar'
                    : `Faltan ${missingPhysicalCount} físicas`}
              </span>
            </div>

            <div className="flex items-center justify-between text-xs text-zinc-400">
              <span>
                Main {validity.mainCount} · Extra {validity.extraCount} · Side {validity.sideCount}
              </span>
              <span className="tabular-nums">
                {presentPhysicalCount}/{totalNeededCount} presentes
              </span>
            </div>
          </button>
        ))}
      </div>

      {createOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setCreateOpen(false);
          }}
        >
          <div className="w-full max-w-xs bg-zinc-900 border border-zinc-700 rounded-2xl p-4 flex flex-col gap-3 text-xs">
            <h2 className="font-bold text-sm">Nuevo Mazo</h2>
            <input
              type="text"
              autoFocus
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Ej. Fire Kings, Dragón..."
              className="w-full rounded-xl bg-zinc-950 border border-zinc-700 px-3 py-2 text-sm outline-none focus:border-amber-500"
            />
            <label className="flex items-center justify-between text-zinc-300">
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
                onClick={() => setCreateOpen(false)}
                className="py-2 rounded-xl bg-zinc-800 font-semibold"
              >
                Cancelar
              </button>
              <button
                disabled={!newName.trim()}
                onClick={handleCreate}
                className="py-2 rounded-xl bg-amber-600 disabled:opacity-40 text-white font-bold"
              >
                Crear
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
