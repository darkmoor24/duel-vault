import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  setDeckSlot,
  type CardPhysicalSummary,
  type CardWithLocationSummary,
} from '../core/db';
import {
  MAX_COPIES_PER_ZONE,
  type AssemblePlan,
  type CardZone,
  type CopyAction,
  type DeckSlotRecord,
} from '../core/types';
import { CardThumb } from './CardThumb';
import {
  CopyQuantitySelector,
  ModalOverlay,
  ZoneSelector,
  errorMessage,
} from './vaultShared';

interface CopyActionRadioProps {
  checked: boolean;
  onChange: () => void;
  children: ReactNode;
}

/** Opción de radio para elegir qué hacer con las copias físicas al agregar. */
function CopyActionRadio({ checked, onChange, children }: CopyActionRadioProps) {
  return (
    <label className="flex items-center gap-2">
      <input
        type="radio"
        name="pickCopyAction"
        checked={checked}
        onChange={onChange}
      />
      {children}
    </label>
  );
}

export function DeckAddCardModal({
  deckId,
  deckName,
  activeZone,
  addQuery,
  setAddQuery,
  modalVisibleCards,
  pickedCard,
  setPickedCard,
  pickedQty,
  setPickedQty,
  pickedAction,
  setPickedAction,
  pickedSummary,
  slots,
  onClose,
  onConfirmed,
  onError,
}: {
  deckId: string;
  deckName: string;
  activeZone: CardZone;
  addQuery: string;
  setAddQuery: (q: string) => void;
  modalVisibleCards: CardWithLocationSummary[];
  pickedCard: CardWithLocationSummary | null;
  setPickedCard: (card: CardWithLocationSummary | null) => void;
  pickedQty: number;
  setPickedQty: (qty: number) => void;
  pickedAction: 'none' | 'pull-from-binder';
  setPickedAction: (action: 'none' | 'pull-from-binder') => void;
  pickedSummary: CardPhysicalSummary | null;
  /** Slots actuales del mazo: para preseleccionar la cantidad ya en zona. */
  slots: DeckSlotRecord[];
  onClose: () => void;
  onConfirmed: () => Promise<void>;
  onError: (msg: string) => void;
}) {
  // Ítem 7/12: la sección destino se recalcula al cambiar de carta (Side si
  // estabas en Side; si no, la zona por defecto del tipo), salvo que el
  // usuario la haya tocado a mano en este modal.
  const [targetZone, setTargetZone] = useState<CardZone>(
    activeZone === 'SIDE' ? 'SIDE' : 'MAIN',
  );
  const [zoneTouched, setZoneTouched] = useState(false);

  useEffect(() => {
    if (zoneTouched) return;
    setTargetZone(
      activeZone === 'SIDE' ? 'SIDE' : (pickedCard?.card.defaultZone ?? 'MAIN'),
    );
  }, [activeZone, pickedCard, zoneTouched]);

  // Preselecciona la cantidad que ya hay en la zona destino (o 1 si no
  // hay), para que confirmar sin tocar nada no reduzca el slot. Solo al
  // cambiar de carta/zona, no si el padre refresca los slots.
  const currentQtyInZone = pickedCard
    ? (slots.find((s) => s.cardId === pickedCard.card.id && s.zone === targetZone)
        ?.quantity ?? 0)
    : 0;
  const preselectKeyRef = useRef('');
  useEffect(() => {
    if (!pickedCard) {
      preselectKeyRef.current = '';
      return;
    }
    const key = `${pickedCard.card.id}:${targetZone}`;
    if (preselectKeyRef.current === key) return;
    preselectKeyRef.current = key;
    setPickedQty(currentQtyInZone > 0 ? currentQtyInZone : 1);
  }, [pickedCard, targetZone, currentQtyInZone, setPickedQty]);

  const [confirming, setConfirming] = useState(false);

  const inBinder = pickedSummary?.inBinder ?? 0;
  const presentInDeck =
    pickedSummary?.inDecks.find((d) => d.deckId === deckId)?.count ?? 0;
  const otherZonesQty = pickedCard
    ? slots
        .filter((slot) => slot.cardId === pickedCard.card.id && slot.zone !== targetZone)
        .reduce((sum, slot) => sum + slot.quantity, 0)
    : 0;
  const missingAfter = Math.max(0, otherZonesQty + pickedQty - presentInDeck);
  const pullCount = Math.min(missingAfter, inBinder);
  const selectorMax = Math.max(MAX_COPIES_PER_ZONE, currentQtyInZone);
  const targetZoneLabel =
    targetZone === 'MAIN' ? 'Main Deck' : targetZone === 'EXTRA' ? 'Extra Deck' : 'Side Deck';

  return (
    <ModalOverlay
      className="bg-black/80 items-end sm:items-center p-0 sm:p-4"
      onClose={onClose}
    >
      <div className="w-full max-w-md max-h-[88dvh] overflow-y-auto bg-zinc-900 border-t sm:border border-zinc-700 rounded-t-2xl sm:rounded-2xl p-4 [--safe-pb:1.25rem] [--safe-pl:1rem] [--safe-pr:1rem] safe-pb safe-pl safe-pr flex flex-col gap-3 text-xs">
        <div className="flex items-center justify-between border-b border-zinc-800 pb-2">
          <h3 className="font-bold text-sm">Agregar a {deckName}</h3>
          <button
            onClick={onClose}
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
                  Sin cartas que coincidan. Usa &ldquo;Escanear&rdquo; o &ldquo;Agregar
                  manual&rdquo; para dar de alta una nueva.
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
                    ...(pickedSummary.inBinder > 0
                      ? [`En tu colección (×${pickedSummary.inBinder})`]
                      : []),
                  ].join(' · ') || 'Ninguna copia física registrada'}
                </p>
                <CopyActionRadio
                  checked={pickedAction === 'none'}
                  onChange={() => setPickedAction('none')}
                >
                  Solo añadir a decklist (aún no la tengo físicamente)
                </CopyActionRadio>
                {pickedSummary.inBinder > 0 && (
                  <CopyActionRadio
                    checked={pickedAction === 'pull-from-binder'}
                    onChange={() => setPickedAction('pull-from-binder')}
                  >
                    Traer desde tu colección ({pickedSummary.inBinder} disp.)
                  </CopyActionRadio>
                )}
              </div>
            )}

            <ZoneSelector
              options={['MAIN', 'EXTRA', 'SIDE']}
              value={targetZone}
              onChange={(zone) => {
                setZoneTouched(true);
                setTargetZone(zone);
              }}
              label="Sección del mazo"
            />

            <div className="bg-zinc-950 border border-zinc-800 rounded-xl p-2.5">
              <CopyQuantitySelector
                mode="deck"
                value={pickedQty}
                onChange={(n) => {
                  if (n !== null) setPickedQty(n);
                }}
                max={selectorMax}
                label={`Total en ${targetZoneLabel} (máx. ${MAX_COPIES_PER_ZONE})`}
              />
            </div>

            {currentQtyInZone > 0 && (
              <p role="status" className="text-amber-300 font-medium">
                Ya hay {currentQtyInZone} copia(s) de esta carta en {targetZoneLabel};
                esa cantidad viene preseleccionada y no se reduce si confirmas sin
                cambiarla.
              </p>
            )}

            <p className="text-zinc-400" aria-live="polite">
              {pickedSummary === null
                ? 'Cargando ubicación de tus copias...'
                : pickedAction === 'pull-from-binder'
                  ? `Se traerán ${pullCount} copia(s) desde tu colección a este mazo.` +
                    (missingAfter > pullCount
                      ? ` Las ${missingAfter - pullCount} restante(s) quedarán marcadas como faltantes: no se crean copias nuevas.`
                      : '') +
                    ` La cantidad es el total en ${targetZoneLabel}, no se suma a lo que ya haya.`
                  : 'Solo se anota en la lista del mazo: no se mueve ni se crea ninguna copia física.' +
                    (inBinder > 0
                      ? ` Tus ${inBinder} copia(s) seguirán en tu colección.`
                      : ' Si no está físicamente en este mazo, se marcará como faltante.') +
                    ` La cantidad es el total en ${targetZoneLabel}, no se suma a lo que ya haya.`}
            </p>

            <button
              disabled={pickedSummary === null || confirming}
              onClick={async () => {
                setConfirming(true);
                try {
                  const action: CopyAction =
                    pickedAction === 'pull-from-binder'
                      ? { type: 'pull-from-binder', count: pullCount }
                      : { type: 'none' };
                  await setDeckSlot(deckId, pickedCard.card.id, targetZone, pickedQty, action);
                  onClose();
                  await onConfirmed();
                } catch (err) {
                  onError(errorMessage(err, 'Error agregando carta.'));
                  onClose();
                } finally {
                  setConfirming(false);
                }
              }}
              className="py-2.5 rounded-xl bg-emerald-600 disabled:opacity-40 text-white font-bold text-sm"
            >
              {confirming ? 'Confirmando...' : 'Confirmar'}
            </button>
          </div>
        )}
      </div>
    </ModalOverlay>
  );
}

export function DeckAssembleModal({
  deckName,
  assemblePlan,
  assembleError,
  assembling,
  onClose,
  onConfirm,
}: {
  deckName: string;
  assemblePlan: AssemblePlan;
  assembleError: string;
  assembling: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  return (
    <ModalOverlay className="bg-black/80 items-center p-4" onClose={onClose}>
      <div className="w-full max-w-sm bg-zinc-900 border border-zinc-700 rounded-2xl p-4 flex flex-col gap-3 text-xs">
        <h3 className="font-bold text-sm">Armar &ldquo;{deckName}&rdquo;</h3>

        {assemblePlan.moves.length === 0 ? (
          <p className="text-zinc-400">No hay copias físicas disponibles en otros mazos o en tu colección.</p>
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
            onClick={onClose}
            className="py-2 rounded-xl bg-zinc-800 font-semibold"
          >
            Cancelar
          </button>
          <button
            disabled={assembling || assemblePlan.moves.length === 0}
            onClick={onConfirm}
            className="py-2 rounded-xl bg-emerald-600 disabled:opacity-40 text-white font-bold"
          >
            {assembling ? 'Moviendo...' : 'Mover copias aquí'}
          </button>
        </div>
      </div>
    </ModalOverlay>
  );
}
