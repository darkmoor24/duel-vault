import { useCallback, useEffect, useState } from 'react';
import {
  addPhysicalCopies,
  AssembleDriftError,
  deleteDeck,
  executeAssembleDeck,
  getCardPhysicalSummary,
  getDeckDetails,
  listCardsWithLocations,
  movePhysicalCopies,
  previewAssembleDeck,
  renameDeck,
  searchCardsFuzzy,
  setDeckEnforceLimits,
  setDeckSlot,
  type CardPhysicalSummary,
  type CardWithLocationSummary,
  type DeckDetailsResult,
} from '../core/db';
import {
  BINDER_LOCATION,
  type AssemblePlan,
  type CardZone,
  type CopyAction,
} from '../core/types';
import { CardScannerModal } from '../scanner/CardScannerModal';
import { AppTopBar } from '../shell/AppTopBar';
import { CameraIcon, ChevronLeftIcon, CloseIcon, EditPencilIcon } from '../shell/Icons';
import { CardThumb } from './CardThumb';

interface DeckEditorProps {
  deckId: string;
  syncVersion: number;
  onBack: () => void;
  onDataChanged: () => void;
  onOpenMenu?: () => void;
  hasAlertDot?: boolean;
}

export function DeckEditor({
  deckId,
  syncVersion,
  onBack,
  onDataChanged,
  onOpenMenu,
  hasAlertDot = false,
}: DeckEditorProps) {
  const [details, setDetails] = useState<DeckDetailsResult | null>(null);
  const [activeZone, setActiveZone] = useState<CardZone>('MAIN');
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [actionError, setActionError] = useState('');

  // Modals
  const [scannerOpen, setScannerOpen] = useState(false);
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [allCards, setAllCards] = useState<CardWithLocationSummary[]>([]);
  const [addQuery, setAddQuery] = useState('');
  const [addFilteredIds, setAddFilteredIds] = useState<Set<string> | null>(null);
  const [pickedCard, setPickedCard] = useState<CardWithLocationSummary | null>(null);
  const [pickedSummary, setPickedSummary] = useState<CardPhysicalSummary | null>(null);
  const [pickedQty, setPickedQty] = useState(1);
  const [pickedAction, setPickedAction] = useState<'none' | 'pull-from-binder' | 'add-new-copies'>(
    'none',
  );

  // Assemble preview modal
  const [assemblePlan, setAssemblePlan] = useState<AssemblePlan | null>(null);
  const [assembleError, setAssembleError] = useState('');
  const [assembling, setAssembling] = useState(false);

  const loadDetails = useCallback(async () => {
    try {
      const res = await getDeckDetails(deckId);
      setDetails(res);
      setNameDraft(res.deck.name);
    } catch {
      onBack();
    }
  }, [deckId, onBack]);

  useEffect(() => {
    void loadDetails();
  }, [loadDetails, syncVersion]);

  useEffect(() => {
    if (!addModalOpen) return;
    void listCardsWithLocations().then(setAllCards);
  }, [addModalOpen]);

  useEffect(() => {
    if (!addQuery.trim()) {
      setAddFilteredIds(null);
      return;
    }
    let cancelled = false;
    void searchCardsFuzzy(addQuery, 30).then((hits) => {
      if (!cancelled) setAddFilteredIds(new Set(hits.map((h) => h.id)));
    });
    return () => {
      cancelled = true;
    };
  }, [addQuery, allCards]);

  useEffect(() => {
    if (!pickedCard) {
      setPickedSummary(null);
      return;
    }
    let cancelled = false;
    void getCardPhysicalSummary(pickedCard.card.id).then((sum) => {
      if (!cancelled) {
        setPickedSummary(sum);
        setPickedAction(sum.inBinder > 0 ? 'pull-from-binder' : 'none');
      }
    });
    return () => {
      cancelled = true;
    };
  }, [pickedCard]);

  if (!details) {
    return <div className="p-6 text-xs text-zinc-400">Cargando mazo...</div>;
  }

  const { deck, slots, cardsById, validity, statusByCardId } = details;
  const zoneSlots = slots
    .filter((s) => s.zone === activeZone)
    .sort((a, b) => (cardsById[a.cardId]?.name ?? '').localeCompare(cardsById[b.cardId]?.name ?? ''));

  const totalMissingPhysical = Object.values(statusByCardId).reduce(
    (acc, st) => acc + Math.max(0, st.needed - st.present),
    0,
  );

  const handleSetQty = async (cardId: string, qty: number) => {
    setActionError('');
    try {
      await setDeckSlot(deck.id, cardId, activeZone, qty);
      await loadDetails();
      onDataChanged();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'No se pudo actualizar cantidad.');
    }
  };

  const handleOpenAssemble = async () => {
    setAssembleError('');
    const plan = await previewAssembleDeck(deck.id);
    setAssemblePlan(plan);
  };

  const handleConfirmAssemble = async () => {
    if (!assemblePlan) return;
    setAssembling(true);
    setAssembleError('');
    try {
      await executeAssembleDeck(deck.id, assemblePlan.fingerprint);
      setAssemblePlan(null);
      await loadDetails();
      onDataChanged();
    } catch (err) {
      if (err instanceof AssembleDriftError) {
        const fresh = await previewAssembleDeck(deck.id);
        setAssemblePlan(fresh);
        setAssembleError('El inventario cambió mientras revisabas; vista previa actualizada.');
      } else {
        setAssembleError(err instanceof Error ? err.message : 'Error armando mazo.');
      }
    } finally {
      setAssembling(false);
    }
  };

  const modalVisibleCards = addFilteredIds
    ? allCards.filter((c) => addFilteredIds.has(c.card.id))
    : allCards;

  return (
    <div className="flex-1 flex flex-col min-h-0 cyber-arena-bg cyber-hex-mesh w-full overflow-hidden">
      {onOpenMenu && (
        <AppTopBar
          title={deck.name}
          subtitle="Editor de Mazo"
          onOpenMenu={onOpenMenu}
          hasAlertDot={hasAlertDot}
          rightSlot={
            <button
              type="button"
              onClick={onBack}
              className="px-2.5 py-1.5 rounded-xl bg-slate-900 border border-cyan-500/30 text-cyan-100 text-xs font-semibold flex items-center gap-1"
            >
              <ChevronLeftIcon className="w-3.5 h-3.5" />
              <span>Mazos</span>
            </button>
          }
        />
      )}

      {/* Header & Workspace Split */}
      <div className="flex-1 min-h-0 flex flex-col md:flex-row max-w-6xl mx-auto w-full">
        <div className="p-4 pb-3 border-b md:border-b-0 md:border-r border-cyan-400/15 md:w-80 lg:w-96 shrink-0 flex flex-col gap-3 bg-slate-950/35">
          <div className="flex items-center justify-between gap-2">
            {!onOpenMenu && (
              <button
                type="button"
                onClick={onBack}
                className="px-2.5 py-1.5 rounded-lg bg-slate-900 border border-cyan-500/30 text-xs font-semibold shrink-0 flex items-center gap-1"
              >
                <ChevronLeftIcon className="w-3.5 h-3.5" />
                <span>Mazos</span>
              </button>
            )}

            {editingName ? (
              <div className="flex-1 flex gap-1.5">
                <input
                  type="text"
                  value={nameDraft}
                  onChange={(e) => setNameDraft(e.target.value)}
                  className="flex-1 rounded-lg bg-slate-950 border border-cyan-500/30 px-2.5 py-1 text-xs text-white outline-none focus:border-cyan-400"
                />
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await renameDeck(deck.id, nameDraft);
                      setEditingName(false);
                      await loadDetails();
                      onDataChanged();
                    } catch (err) {
                      setActionError(err instanceof Error ? err.message : 'Error al renombrar.');
                    }
                  }}
                  className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-xs font-semibold"
                >
                  OK
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setEditingName(true)}
                className="flex-1 text-left font-bold text-sm sm:text-base text-white truncate flex items-center gap-1.5"
                title="Tocar para renombrar"
              >
                <span className="truncate">{deck.name}</span>
                <EditPencilIcon className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
              </button>
            )}

            <button
              type="button"
              onClick={async () => {
                await setDeckEnforceLimits(deck.id, !deck.enforceLimits);
                await loadDetails();
                onDataChanged();
              }}
              className={`px-2.5 py-1 rounded-lg text-xs font-semibold shrink-0 border ${
                deck.enforceLimits
                  ? 'bg-amber-500/20 text-amber-300 border-amber-400/40'
                  : 'bg-slate-900 border-slate-700 text-slate-300'
              }`}
            >
              {deck.enforceLimits ? 'Reglas ON' : 'Casual'}
            </button>
          </div>

          {/* Validity & Assemble Banner */}
          <div className="flex items-center justify-between gap-2 text-xs">
            <span
              className={`px-2 py-0.5 rounded-md font-semibold ${
                !deck.enforceLimits
                  ? 'bg-slate-800 text-slate-300'
                  : validity.valid
                    ? 'bg-emerald-500/20 text-emerald-300'
                    : 'bg-amber-500/20 text-amber-300'
              }`}
            >
              {!deck.enforceLimits
                ? 'Modo Casual'
                : validity.valid
                  ? 'Deck válido'
                : validity.violations[0] ?? 'Incompleto'}
          </span>

          {totalMissingPhysical > 0 && (
            <button
              onClick={handleOpenAssemble}
              className="px-3 py-1 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-bold"
            >
              Armar mazo ({totalMissingPhysical} falt.)
            </button>
          )}
        </div>

        {deck.enforceLimits && validity.violations.length > 1 && (
          <details className="text-xs text-amber-300">
            <summary className="cursor-pointer">Ver {validity.violations.length} avisos de reglas</summary>
            <ul className="list-disc pl-4 pt-1 flex flex-col gap-0.5">
              {validity.violations.map((v, idx) => (
                <li key={idx}>{v}</li>
              ))}
            </ul>
          </details>
        )}

        {/* Zone Tabs */}
        <div className="grid grid-cols-3 gap-1.5 pt-1 text-xs font-bold">
          {([
            { id: 'MAIN' as const, label: `Main (${validity.mainCount})` },
            { id: 'EXTRA' as const, label: `Extra (${validity.extraCount}/15)` },
            { id: 'SIDE' as const, label: `Side (${validity.sideCount}/15)` },
          ]).map((z) => (
            <button
              key={z.id}
              onClick={() => setActiveZone(z.id)}
              className={`py-2 rounded-xl transition ${
                activeZone === z.id
                  ? 'bg-zinc-800 text-amber-400 border border-zinc-700'
                  : 'bg-zinc-900 text-zinc-400'
              }`}
            >
              {z.label}
            </button>
          ))}
        </div>

        {/* Add / Scan Actions */}
        <div className="grid grid-cols-2 gap-2 text-xs">
          <button
            type="button"
            onClick={() => {
              setPickedCard(null);
              setAddQuery('');
              setAddModalOpen(true);
            }}
            className="py-2 rounded-xl bg-slate-900 border border-cyan-500/30 hover:border-cyan-300/60 text-cyan-100 font-semibold"
          >
            + De mi colección
          </button>
          <button
            type="button"
            onClick={() => setScannerOpen(true)}
            className="py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-white font-bold flex items-center justify-center gap-1.5"
          >
            <CameraIcon className="w-3.5 h-3.5" />
            <span>Escanear carta</span>
          </button>
        </div>

        {actionError && <p className="text-xs text-rose-400">{actionError}</p>}
      </div>

      {/* Slots List */}
      <div className="flex-1 overflow-y-auto p-4 pb-8 safe-pb grid grid-cols-1 lg:grid-cols-2 gap-2.5 content-start">
        {zoneSlots.length === 0 && (
          <div className="col-span-full text-center py-10 text-xs text-slate-400">
            Zona {activeZone} vacía. Agrega o escanea cartas arriba.
          </div>
        )}

        {zoneSlots.map((slot) => {
          const card = cardsById[slot.cardId];
          const st = statusByCardId[slot.cardId];
          if (!card || !st) return null;
          const missingInDeck = Math.max(0, st.needed - st.present);

          return (
            <div
              key={`${slot.cardId}:${slot.zone}`}
              className="cyber-card rounded-2xl p-3 flex flex-col gap-2 text-xs"
            >
              <div className="flex items-center gap-3">
                <CardThumb cardId={card.id} alt={card.name} className="w-11 h-14" />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-sm truncate">{card.name}</span>
                    <button
                      type="button"
                      onClick={() => void handleSetQty(card.id, 0)}
                      aria-label="Quitar del mazo"
                      className="text-slate-400 hover:text-rose-400 p-1 rounded"
                    >
                      <CloseIcon className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="flex items-center justify-between pt-1.5 gap-2">
                    <div className="flex gap-1">
                      {[1, 2, 3].map((n) => (
                        <button
                          key={n}
                          onClick={() => void handleSetQty(card.id, n)}
                          className={`w-8 h-7 rounded-lg font-bold ${
                            slot.quantity === n
                              ? 'bg-amber-500 text-zinc-950'
                              : 'bg-zinc-800 text-zinc-300'
                          }`}
                        >
                          {n}
                        </button>
                      ))}
                      {!deck.enforceLimits && (
                        <>
                          <button
                            onClick={() => void handleSetQty(card.id, Math.max(1, slot.quantity - 1))}
                            className="w-7 h-7 rounded-lg bg-zinc-800 font-bold"
                          >
                            −
                          </button>
                          <button
                            onClick={() => void handleSetQty(card.id, slot.quantity + 1)}
                            className="w-7 h-7 rounded-lg bg-zinc-800 font-bold"
                          >
                            +
                          </button>
                        </>
                      )}
                    </div>
                    <span className="text-zinc-400 tabular-nums">
                      Físicas: {st.present}/{st.needed}
                    </span>
                  </div>
                </div>
              </div>

              {/* Physical Tracking Pills ("Ausente en deck") */}
              {missingInDeck > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-zinc-800/80">
                  {st.inBinder > 0 && (
                    <button
                      onClick={async () => {
                        await movePhysicalCopies(
                          card.id,
                          BINDER_LOCATION,
                          deck.id,
                          Math.min(missingInDeck, st.inBinder),
                        );
                        await loadDetails();
                        onDataChanged();
                      }}
                      className="px-2 py-0.5 rounded-md bg-emerald-600/20 border border-emerald-500/40 text-emerald-300 font-semibold"
                    >
                      En carpeta (×{st.inBinder}) · Traer aquí
                    </button>
                  )}

                  {st.elsewhere.map((other) => (
                    <button
                      key={other.deckId}
                      onClick={async () => {
                        await movePhysicalCopies(
                          card.id,
                          other.deckId,
                          deck.id,
                          Math.min(missingInDeck, other.count),
                        );
                        await loadDetails();
                        onDataChanged();
                      }}
                      className="px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/40 text-amber-300 font-semibold text-left"
                    >
                      Ausente — actualmente en: {other.deckName} (×{other.count}) · Mover
                    </button>
                  ))}

                  {st.notOwned > 0 && (
                    <button
                      onClick={async () => {
                        await addPhysicalCopies(card.id, 1, deck.id);
                        await loadDetails();
                        onDataChanged();
                      }}
                      className="px-2 py-0.5 rounded-md bg-rose-500/15 border border-rose-500/40 text-rose-300 font-semibold"
                    >
                      Sin copia en colección (×{st.notOwned}) · +1 copia
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}

        {/* Delete Deck */}
        <div className="col-span-full pt-4">
          {!confirmDelete ? (
            <button
              onClick={() => setConfirmDelete(true)}
              className="w-full py-2.5 rounded-xl bg-rose-950/50 border border-rose-800/50 text-rose-300 text-xs font-semibold"
            >
              Eliminar mazo (las copias regresan a Carpeta)
            </button>
          ) : (
            <div className="grid grid-cols-2 gap-2 text-xs">
              <button
                onClick={() => setConfirmDelete(false)}
                className="py-2 rounded-xl bg-slate-800 font-semibold"
              >
                Cancelar
              </button>
              <button
                onClick={async () => {
                  await deleteDeck(deck.id);
                  onDataChanged();
                  onBack();
                }}
                className="py-2 rounded-xl bg-rose-600 text-white font-bold"
              >
                Confirmar borrado
              </button>
            </div>
          )}
        </div>
      </div>
      </div>

      {/* Scanner in Deck Context */}
      <CardScannerModal
        open={scannerOpen}
        deckContext={{
          deckId: deck.id,
          deckName: deck.name,
          zone: activeZone,
          enforceLimits: deck.enforceLimits,
          maxCopiesPerCard: deck.maxCopiesPerCard,
        }}
        onClose={() => setScannerOpen(false)}
        onSaved={() => {
          void loadDetails();
          onDataChanged();
        }}
      />

      {/* Add From Collection Modal */}
      {addModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/80 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setAddModalOpen(false);
          }}
        >
          <div className="w-full max-w-md max-h-[88dvh] overflow-y-auto bg-zinc-900 border-t sm:border border-zinc-700 rounded-t-2xl sm:rounded-2xl p-4 flex flex-col gap-3 safe-pb text-xs">
            <div className="flex items-center justify-between border-b border-zinc-800 pb-2">
              <h3 className="font-bold text-sm">Agregar a {deck.name} ({activeZone})</h3>
              <button
                onClick={() => setAddModalOpen(false)}
                className="px-2.5 py-1 rounded-lg bg-zinc-800"
              >
                Cerrar
              </button>
            </div>

            {!pickedCard ? (
              <>
                <input
                  type="search"
                  value={addQuery}
                  onChange={(e) => setAddQuery(e.target.value)}
                  placeholder="Buscar carta de tu colección..."
                  className="w-full rounded-xl bg-zinc-950 border border-zinc-700 px-3 py-2 text-xs outline-none"
                />
                <div className="max-h-80 overflow-y-auto flex flex-col gap-2">
                  {modalVisibleCards.length === 0 && (
                    <p className="text-slate-400 text-center py-6">
                      Sin cartas que coincidan. Usa &ldquo;Escanear carta&rdquo; para dar de alta una nueva.
                    </p>
                  )}
                  {modalVisibleCards.map((item) => (
                    <button
                      key={item.card.id}
                      onClick={() => {
                        setPickedCard(item);
                        setPickedQty(1);
                      }}
                      className="text-left p-2.5 rounded-xl bg-zinc-950 border border-zinc-800 hover:border-amber-500 flex items-center gap-2.5"
                    >
                      <CardThumb cardId={item.card.id} alt={item.card.name} className="w-9 h-12" />
                      <div className="flex-1 min-w-0">
                        <p className="font-bold truncate">{item.card.name}</p>
                        <p className="text-zinc-400 truncate">
                          {item.locations.map((l) => `${l.label} ×${l.count}`).join(' · ') || '0 copias'}
                        </p>
                      </div>
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <div className="flex flex-col gap-3">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-sm">{pickedCard.card.name}</span>
                  <button onClick={() => setPickedCard(null)} className="underline text-zinc-400">
                    Cambiar carta
                  </button>
                </div>

                {pickedSummary && (
                  <div className="bg-amber-950/40 border border-amber-700/50 rounded-xl p-3 flex flex-col gap-2">
                    <p className="font-semibold text-amber-200">
                      Ubicación actual ({pickedSummary.totalCopies} copias):{' '}
                      {[
                        ...pickedSummary.inDecks.map((d) => `${d.deckName} (×${d.count})`),
                        ...(pickedSummary.inBinder > 0 ? [`Carpeta (×${pickedSummary.inBinder})`] : []),
                      ].join(' · ') || 'Ninguna copia física registrada'}
                    </p>
                    <label className="flex items-center gap-2">
                      <input
                        type="radio"
                        name="pickCopyAction"
                        checked={pickedAction === 'none'}
                        onChange={() => setPickedAction('none')}
                      />
                      Solo añadir a decklist (marcar Ausente si está en otro mazo)
                    </label>
                    {pickedSummary.inBinder > 0 && (
                      <label className="flex items-center gap-2">
                        <input
                          type="radio"
                          name="pickCopyAction"
                          checked={pickedAction === 'pull-from-binder'}
                          onChange={() => setPickedAction('pull-from-binder')}
                        />
                        Traer desde Carpeta ({pickedSummary.inBinder} disp.)
                      </label>
                    )}
                    <label className="flex items-center gap-2">
                      <input
                        type="radio"
                        name="pickCopyAction"
                        checked={pickedAction === 'add-new-copies'}
                        onChange={() => setPickedAction('add-new-copies')}
                      />
                      Sumar +{pickedQty} copia(s) nueva(s) a mi colección
                    </label>
                  </div>
                )}

                <div className="flex items-center justify-between bg-zinc-950 border border-zinc-800 rounded-xl p-2.5">
                  <span className="font-semibold">Copias en zona {activeZone}:</span>
                  <div className="flex gap-1.5">
                    {[1, 2, 3].map((n) => (
                      <button
                        key={n}
                        onClick={() => setPickedQty(n)}
                        className={`w-9 h-8 rounded-lg font-bold ${
                          pickedQty === n ? 'bg-amber-500 text-zinc-950' : 'bg-zinc-800'
                        }`}
                      >
                        {n}
                      </button>
                    ))}
                  </div>
                </div>

                <button
                  onClick={async () => {
                    try {
                      const action: CopyAction =
                        pickedAction === 'add-new-copies'
                          ? { type: 'add-new-copies', count: pickedQty }
                          : pickedAction === 'pull-from-binder'
                            ? { type: 'pull-from-binder', count: pickedQty }
                            : { type: 'none' };
                      await setDeckSlot(deck.id, pickedCard.card.id, activeZone, pickedQty, action);
                      setAddModalOpen(false);
                      await loadDetails();
                      onDataChanged();
                    } catch (err) {
                      setActionError(err instanceof Error ? err.message : 'Error agregando carta.');
                      setAddModalOpen(false);
                    }
                  }}
                  className="py-2.5 rounded-xl bg-emerald-600 text-white font-bold text-sm"
                >
                  Confirmar
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Assemble Deck Preview Modal */}
      {assemblePlan && (
        <div
          className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setAssemblePlan(null);
          }}
        >
          <div className="w-full max-w-sm bg-zinc-900 border border-zinc-700 rounded-2xl p-4 flex flex-col gap-3 text-xs">
            <h3 className="font-bold text-sm">Armar &ldquo;{deck.name}&rdquo;</h3>

            {assemblePlan.moves.length === 0 ? (
              <p className="text-zinc-400">No hay copias físicas disponibles en otros mazos o Carpeta.</p>
            ) : (
              <div className="max-h-52 overflow-y-auto flex flex-col gap-1.5">
                {assemblePlan.moves.map((m, idx) => (
                  <div
                    key={`${m.cardId}-${m.fromDeckId}-${idx}`}
                    className="bg-zinc-950 border border-zinc-800 rounded-lg px-2.5 py-2 flex justify-between gap-2"
                  >
                    <span className="font-semibold truncate">{m.cardName}</span>
                    <span className="text-amber-300 shrink-0">
                      ×{m.count} de {m.fromLabel}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {assemblePlan.unfulfilled.length > 0 && (
              <div className="bg-rose-950/40 border border-rose-800/50 rounded-xl p-2.5 text-rose-200">
                <p className="font-semibold mb-1">Faltan por conseguir en tu colección:</p>
                {assemblePlan.unfulfilled.map((u) => (
                  <p key={u.cardId}>
                    • {u.cardName} (×{u.missingCount})
                  </p>
                ))}
              </div>
            )}

            {assembleError && <p className="text-amber-300">{assembleError}</p>}

            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                onClick={() => setAssemblePlan(null)}
                className="py-2 rounded-xl bg-zinc-800 font-semibold"
              >
                Cancelar
              </button>
              <button
                disabled={assembling || assemblePlan.moves.length === 0}
                onClick={handleConfirmAssemble}
                className="py-2 rounded-xl bg-emerald-600 disabled:opacity-40 text-white font-bold"
              >
                {assembling ? 'Moviendo...' : 'Mover copias aquí'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
