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
  setDeckEnforceLimits,
  setDeckSlot,
  type CardPhysicalSummary,
  type CardWithLocationSummary,
  type DeckDetailsResult,
} from '../core/db';
import {
  BINDER_LOCATION,
  MAX_COPIES_PER_ZONE,
  type AssemblePlan,
  type CardZone,
  type DeckValidityReport,
} from '../core/types';
import { AppTopBar } from '../shell/AppTopBar';
import { ChevronLeftIcon, CloseIcon, EditPencilIcon } from '../shell/Icons';
import { AddCardControls } from './AddCardControls';
import { CardThumb } from './CardThumb';
import { DeckAddCardModal, DeckAssembleModal } from './DeckEditorModals';
import { DeckCreatorModal } from './DeckCreatorModal';
import { CopyQuantitySelector, errorMessage, useFuzzyCardIds } from './vaultShared';
import {
  loadCardCatalog,
  loadOnlineIllustrationsEnabled,
  saveOnlineIllustrationsEnabled,
} from './cardCatalog';
import { normalizeText } from '../core/normalize';

/** Etiqueta y estilo del badge de validez (modo casual / válido / violación). */
function getValidityBadge(
  enforceLimits: boolean,
  validity: DeckValidityReport,
): { label: string; className: string } {
  if (!enforceLimits) {
    // Ítem 15: en casual el mínimo de 40 en Main no se oculta; sin él el
    // mazo no está listo, aunque las demás reglas no apliquen.
    if (!validity.readyToPlay) {
      return {
        label: `Casual · Main ${validity.mainCount}/40`,
        className: 'bg-amber-500/20 text-amber-300',
      };
    }
    return { label: 'Casual · Listo para jugar', className: 'bg-emerald-500/20 text-emerald-300' };
  }
  if (validity.readyToPlay) {
    return { label: 'Listo para jugar', className: 'bg-emerald-500/20 text-emerald-300' };
  }
  return {
    label: validity.violations[0] ?? 'Incompleto',
    className: 'bg-amber-500/20 text-amber-300',
  };
}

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
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [creatorOpen, setCreatorOpen] = useState(false);
  const [fillOnlineImages, setFillOnlineImages] = useState(loadOnlineIllustrationsEnabled);
  const [onlineImageByName, setOnlineImageByName] = useState<ReadonlyMap<string, string>>(
    new Map(),
  );

  useEffect(() => {
    if (!fillOnlineImages || onlineImageByName.size > 0) return;
    let active = true;
    void loadCardCatalog()
      .then((catalog) => {
        if (!active) return;
        const map = new Map<string, string>();
        for (const card of catalog.cards) {
          if (!card.imageUrl) continue;
          map.set(card.normalizedName, card.imageUrl);
          if (card.normalizedNameEs) map.set(card.normalizedNameEs, card.imageUrl);
        }
        setOnlineImageByName(map);
      })
      .catch(() => {
        // Sin catálogo, las cartas sin foto siguen con el icono.
      });
    return () => {
      active = false;
    };
  }, [fillOnlineImages, onlineImageByName.size]);
  const [allCards, setAllCards] = useState<CardWithLocationSummary[]>([]);
  const [addQuery, setAddQuery] = useState('');
  const addFilteredIds = useFuzzyCardIds(addQuery, allCards);
  const [pickedCard, setPickedCard] = useState<CardWithLocationSummary | null>(null);
  const [pickedSummary, setPickedSummary] = useState<CardPhysicalSummary | null>(null);
  const [pickedQty, setPickedQty] = useState(1);
  const [pickedAction, setPickedAction] = useState<'none' | 'pull-from-binder'>('none');

  // Assemble preview modal
  const [assemblePlan, setAssemblePlan] = useState<AssemblePlan | null>(null);
  const [assembleError, setAssembleError] = useState('');
  const [assembling, setAssembling] = useState(false);

  const loadDetails = useCallback(async () => {
    try {
      let res = await getDeckDetails(deckId);
      if (!res.deck.enforceLimits) {
        // Las reglas aplican por defecto: mazos casual viejos se activan.
        await setDeckEnforceLimits(deckId, true);
        res = await getDeckDetails(deckId);
      }
      setDetails(res);
      setNameDraft(res.deck.name);
    } catch {
      onBack();
    }
  }, [deckId, onBack]);

  const refreshDeck = async () => {
    await loadDetails();
    onDataChanged();
  };

  useEffect(() => {
    void loadDetails();
  }, [loadDetails, syncVersion]);

  useEffect(() => {
    if (!addModalOpen) return;
    void listCardsWithLocations().then(setAllCards);
  }, [addModalOpen]);

  useEffect(() => {
    if (!pickedCard) {
      setPickedSummary(null);
      return;
    }
    let cancelled = false;
    // No mostrar el resumen de la carta anterior mientras carga la nueva:
    // el modal deshabilita Confirmar hasta tener el resumen correcto.
    setPickedSummary(null);
    setPickedAction('none');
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
  const validityBadge = getValidityBadge(deck.enforceLimits, validity);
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
      await refreshDeck();
    } catch (err) {
      setActionError(errorMessage(err, 'No se pudo actualizar cantidad.'));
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
      await refreshDeck();
    } catch (err) {
      if (err instanceof AssembleDriftError) {
        const fresh = await previewAssembleDeck(deck.id);
        setAssemblePlan(fresh);
        setAssembleError('El inventario cambió mientras revisabas; vista previa actualizada.');
      } else {
        setAssembleError(errorMessage(err, 'Error armando mazo.'));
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
        <div className="p-4 pb-4 border-b md:border-b-0 md:border-r border-cyan-400/15 md:w-80 lg:w-96 shrink-0 flex flex-col gap-4 bg-slate-950/35">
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
                      await refreshDeck();
                    } catch (err) {
                      setActionError(errorMessage(err, 'Error al renombrar.'));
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
                className="flex-1 min-h-11 text-left font-black text-lg text-white truncate flex items-center gap-2"
                title="Tocar para renombrar"
              >
                <span className="truncate">{deck.name}</span>
                <EditPencilIcon className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
              </button>
            )}

          </div>

          {/* Validity & Assemble Banner */}
          <div className="flex flex-col gap-2 text-xs">
            <span className={`self-start px-2.5 py-1 rounded-md font-semibold ${validityBadge.className}`}>
              {validityBadge.label}
          </span>

          {totalMissingPhysical > 0 && (
            <button
              onClick={handleOpenAssemble}
              className="min-h-11 w-full rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-sm font-black active:scale-[0.99] transition"
            >
              Armar mazo · traer {totalMissingPhysical} carta(s) faltante(s)
            </button>
          )}
        </div>

        {validity.violations.length > 1 && (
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
        <div className="grid grid-cols-3 gap-1 rounded-2xl border border-slate-800 bg-slate-950/70 p-1 text-xs font-bold" role="tablist" aria-label="Secciones del mazo">
          {([
            { id: 'MAIN' as const, label: `Main (${validity.mainCount})` },
            { id: 'EXTRA' as const, label: `Extra (${validity.extraCount}/15)` },
            { id: 'SIDE' as const, label: `Side (${validity.sideCount}/15)` },
          ]).map((z) => (
            <button
              key={z.id}
              onClick={() => setActiveZone(z.id)}
              role="tab"
              aria-selected={activeZone === z.id}
              className={`min-h-11 rounded-xl transition ${
                activeZone === z.id
                  ? 'bg-zinc-800 text-amber-400 border border-zinc-700'
                  : 'bg-zinc-900 text-zinc-400'
              }`}
            >
              {z.label}
            </button>
          ))}
        </div>

        {/* Agregar cartas: acción principal primero (catálogo), luego
            caminos secundarios; divulgación progresiva para opciones. */}
        <div className="flex flex-col gap-2">
          <span className="text-[11px] font-black uppercase tracking-wider text-slate-400">
            Agregar cartas
          </span>
          <button
            type="button"
            onClick={() => setCreatorOpen(true)}
            className="min-h-12 w-full rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-sm font-black active:scale-[0.99] transition"
          >
            Crear con catálogo
          </button>
          <button
            type="button"
            onClick={() => {
              setPickedCard(null);
              setAddQuery('');
              setAddModalOpen(true);
            }}
            className="min-h-11 w-full rounded-xl bg-slate-900 border border-cyan-500/30 hover:border-cyan-300/60 text-cyan-100 text-xs font-bold active:scale-[0.99] transition"
          >
            + De mi colección
          </button>
          <AddCardControls
            className="w-full [&>button]:flex-1 [&>button]:justify-center [&>button]:min-h-11"
            deckContext={{
              deckId: deck.id,
              deckName: deck.name,
              zone: activeZone,
              enforceLimits: deck.enforceLimits,
              maxCopiesPerZone: MAX_COPIES_PER_ZONE,
            }}
            onSaved={() => {
              void refreshDeck();
            }}
          />
        </div>

        <details className="rounded-xl border border-slate-800 bg-slate-950/50 px-3 py-1">
          <summary className="min-h-11 flex items-center cursor-pointer text-xs font-bold text-slate-300">
            Opciones de vista
          </summary>
          <label className="flex items-start gap-2.5 pb-3 text-xs text-slate-300 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={fillOnlineImages}
            onChange={(e) => {
              setFillOnlineImages(e.target.checked);
              saveOnlineIllustrationsEnabled(e.target.checked);
            }}
            className="h-5 w-5 shrink-0"
          />
          <span>
            <span className="font-bold text-slate-100">Rellenar con imagen en línea</span>{' '}
            las cartas sin foto propia (requiere internet; tu foto siempre va primero)
          </span>
          </label>
        </details>

        {actionError && <p className="text-xs text-rose-400">{actionError}</p>}
      </div>

      {/* Slots List */}
      <div className="flex-1 overflow-y-auto p-4 [--safe-pb:2rem] [--safe-pl:1rem] [--safe-pr:1rem] safe-pb safe-pl safe-pr grid grid-cols-1 lg:grid-cols-2 gap-2.5 content-start">
        {zoneSlots.length === 0 && (
          <div className="col-span-full text-center py-10 text-xs text-slate-400">
            {activeZone === 'MAIN'
              ? 'Main Deck'
              : activeZone === 'EXTRA'
                ? 'Extra Deck'
                : 'Side Deck'}{' '}
            vacío. Agrega o escanea cartas arriba.
          </div>
        )}

        {zoneSlots.map((slot) => {
          const card = cardsById[slot.cardId];
          const st = statusByCardId[slot.cardId];
          if (!card || !st) return null;
          const missingInDeck = Math.max(0, st.needed - st.present);
          const handleMoveCopies = async (from: string, count: number) => {
            setActionError('');
            try {
              await movePhysicalCopies(card.id, from, deck.id, Math.min(missingInDeck, count));
              await refreshDeck();
            } catch (err) {
              setActionError(errorMessage(err, 'No se pudieron mover las copias.'));
              await refreshDeck();
            }
          };

          return (
            <div
              key={`${slot.cardId}:${slot.zone}`}
              className="cyber-card rounded-2xl p-3 flex flex-col gap-2 text-xs"
            >
              <div className="flex items-center gap-3">
                <CardThumb
                  cardId={card.id}
                  alt={card.name}
                  className="w-11 h-14"
                  fallbackUrl={
                    fillOnlineImages
                      ? (onlineImageByName.get(normalizeText(card.name)) ??
                        card.aliases
                          .map((alias) => onlineImageByName.get(normalizeText(alias)))
                          .find(Boolean) ??
                        null)
                      : null
                  }
                />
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
                      <CopyQuantitySelector
                        mode="deck"
                        value={slot.quantity}
                        onChange={(n) => {
                          if (n !== null) void handleSetQty(card.id, n);
                        }}
                        max={Math.max(MAX_COPIES_PER_ZONE, slot.quantity)}
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* Physical Tracking Pills ("Ausente en deck") */}
              {missingInDeck > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-zinc-800/80">
                  {st.inBinder > 0 && (
                    <button
                      onClick={() => void handleMoveCopies(BINDER_LOCATION, st.inBinder)}
                      className="px-2 py-0.5 rounded-md bg-emerald-600/20 border border-emerald-500/40 text-emerald-300 font-semibold"
                    >
                      En tu colección ×{st.inBinder} · Traer {Math.min(missingInDeck, st.inBinder)} aquí
                    </button>
                  )}

                  {st.elsewhere.map((other) => (
                    <button
                      key={other.deckId}
                      onClick={() => void handleMoveCopies(other.deckId, other.count)}
                      className="px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/40 text-amber-300 font-semibold text-left"
                    >
                      Ausente — actualmente en: {other.deckName} (×{other.count}) · Mover {Math.min(missingInDeck, other.count)}
                    </button>
                  ))}

                  {st.notOwned > 0 && (
                    <button
                      onClick={async () => {
                        setActionError('');
                        try {
                          await addPhysicalCopies(card.id, 1, deck.id);
                          await refreshDeck();
                        } catch (err) {
                          setActionError(errorMessage(err, 'No se pudo registrar la copia.'));
                          await refreshDeck();
                        }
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
              Eliminar mazo (las copias regresan a tu colección)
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

      {/* Add From Collection Modal */}
      {addModalOpen && (
        <DeckAddCardModal
          deckId={deck.id}
          deckName={deck.name}
          activeZone={activeZone}
          addQuery={addQuery}
          setAddQuery={setAddQuery}
          modalVisibleCards={modalVisibleCards}
          pickedCard={pickedCard}
          setPickedCard={setPickedCard}
          pickedQty={pickedQty}
          setPickedQty={setPickedQty}
          pickedAction={pickedAction}
          setPickedAction={setPickedAction}
          pickedSummary={pickedSummary}
          slots={slots}
          onClose={() => setAddModalOpen(false)}
          onConfirmed={refreshDeck}
          onError={(msg) => setActionError(msg)}
        />
      )}

      {creatorOpen && (
        <DeckCreatorModal
          deckId={deck.id}
          initialZone={activeZone}
          onClose={() => setCreatorOpen(false)}
          onChanged={() => {
            void refreshDeck();
          }}
        />
      )}

      {/* Assemble Deck Preview Modal */}
      {assemblePlan && (
        <DeckAssembleModal
          deckName={deck.name}
          assemblePlan={assemblePlan}
          assembleError={assembleError}
          assembling={assembling}
          onClose={() => setAssemblePlan(null)}
          onConfirm={handleConfirmAssemble}
        />
      )}
    </div>
  );
}
