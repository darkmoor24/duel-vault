import {
  setDeckSlot,
  type CardPhysicalSummary,
  type CardWithLocationSummary,
} from '../core/db';
import type { AssemblePlan, CardZone, CopyAction } from '../core/types';
import { CardThumb } from './CardThumb';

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
  pickedAction: 'none' | 'pull-from-binder' | 'add-new-copies';
  setPickedAction: (action: 'none' | 'pull-from-binder' | 'add-new-copies') => void;
  pickedSummary: CardPhysicalSummary | null;
  onClose: () => void;
  onConfirmed: () => Promise<void>;
  onError: (msg: string) => void;
}) {
  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md max-h-[88dvh] overflow-y-auto bg-zinc-900 border-t sm:border border-zinc-700 rounded-t-2xl sm:rounded-2xl p-4 flex flex-col gap-3 safe-pb text-xs">
        <div className="flex items-center justify-between border-b border-zinc-800 pb-2">
          <h3 className="font-bold text-sm">Agregar a {deckName} ({activeZone})</h3>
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
                  await setDeckSlot(deckId, pickedCard.card.id, activeZone, pickedQty, action);
                  onClose();
                  await onConfirmed();
                } catch (err) {
                  onError(err instanceof Error ? err.message : 'Error agregando carta.');
                  onClose();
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
    <div
      className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-sm bg-zinc-900 border border-zinc-700 rounded-2xl p-4 flex flex-col gap-3 text-xs">
        <h3 className="font-bold text-sm">Armar &ldquo;{deckName}&rdquo;</h3>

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
    </div>
  );
}
