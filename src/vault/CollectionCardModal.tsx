import { useEffect, useId, useState } from 'react';
import {
  addPhysicalCopies,
  deleteCard,
  movePhysicalCopies,
  removePhysicalCopiesFromBinder,
  type CardPhysicalSummary,
} from '../core/db';
import { BINDER_LOCATION, type CardZone, type DefaultCardZone } from '../core/types';
import { CameraIcon } from '../shell/Icons';
import { CardThumb } from './CardThumb';
import {
  CopyQuantitySelector,
  ModalOverlay,
  ZoneSelector,
  errorMessage,
} from './vaultShared';

interface LocationSelectProps {
  id: string;
  value: string;
  onChange: (loc: string) => void;
  deckOptions: Array<{ id: string; name: string }>;
  className?: string;
}

/** Selector de ubicación (tu colección o un mazo) para mover copias físicas. */
function LocationSelect({ id, value, onChange, deckOptions, className = '' }: LocationSelectProps) {
  return (
    <select
      id={id}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={`w-full min-h-10 bg-zinc-900 border border-zinc-700 rounded-lg px-2 py-1.5 text-xs text-zinc-100 ${className}`}
    >
      <option value={BINDER_LOCATION}>Colección</option>
      {deckOptions.map((d) => (
        <option key={d.id} value={d.id}>
          {d.name}
        </option>
      ))}
    </select>
  );
}

/**
 * Contexto de creación desde un mazo (lo pasa `AddCardControls`): sección
 * destino dentro del mazo y si las copias ya se tienen físicamente.
 * Sin esto, la creación es en la colección y no se muestra sección.
 */
export interface CollectionCardModalDeckContext {
  deckName: string;
  targetZone: CardZone;
  onTargetZoneChange: (zone: CardZone) => void;
  ownedPhysically: boolean;
  onOwnedPhysicallyChange: (owned: boolean) => void;
}

export interface CollectionCardModalProps {
  editingId: string | null;
  photoPreviewUrl: string | null;
  thumbTick: number;
  nameInput: string;
  setNameInput: (val: string) => void;
  aliasInput: string;
  setAliasInput: (val: string) => void;
  defaultZone: DefaultCardZone;
  setDefaultZone: (zone: DefaultCardZone) => void;
  /** Cantidad al crear; `null` = personalizada inválida, bloquea guardar. */
  initialCopies: number | null;
  setInitialCopies: (count: number | null) => void;
  /** Solo al crear desde un mazo; al crear en colección se omite. */
  deckContext?: CollectionCardModalDeckContext;
  detailSummary: CardPhysicalSummary | null;
  moveFrom: string;
  setMoveFrom: (loc: string) => void;
  moveTo: string;
  setMoveTo: (loc: string) => void;
  deckOptions: Array<{ id: string; name: string }>;
  formError: string;
  saving: boolean;
  confirmDelete: boolean;
  setConfirmDelete: (val: boolean) => void;
  handlePhotoFile: (file: File | undefined) => Promise<void>;
  refreshEditSummary: (cardId: string) => Promise<void>;
  handleSaveForm: () => Promise<void>;
  onClose: () => void;
  onDeleted: () => Promise<void>;
}

export function CollectionCardModal({
  editingId,
  photoPreviewUrl,
  thumbTick,
  nameInput,
  setNameInput,
  aliasInput,
  setAliasInput,
  defaultZone,
  setDefaultZone,
  initialCopies,
  setInitialCopies,
  deckContext,
  detailSummary,
  moveFrom,
  setMoveFrom,
  moveTo,
  setMoveTo,
  deckOptions,
  formError,
  saving,
  confirmDelete,
  setConfirmDelete,
  handlePhotoFile,
  refreshEditSummary,
  handleSaveForm,
  onClose,
  onDeleted,
}: CollectionCardModalProps) {
  const nameId = useId();
  const aliasId = useId();
  const moveFromId = useId();
  const moveToId = useId();
  const [moveQty, setMoveQty] = useState<number | null>(1);
  const [moving, setMoving] = useState(false);
  const [moveResult, setMoveResult] = useState('');
  const [moveError, setMoveError] = useState('');
  // Acción async en curso (agregar/quitar/borrar): deshabilita esos
  // botones mientras corre y su error se muestra en el modal.
  const [busyAction, setBusyAction] = useState<'add' | 'remove' | 'delete' | null>(null);
  const [actionError, setActionError] = useState('');

  const availableFrom =
    detailSummary === null
      ? 0
      : moveFrom === BINDER_LOCATION
        ? detailSummary.inBinder
        : (detailSummary.inDecks.find((d) => d.deckId === moveFrom)?.count ?? 0);
  const destinationIsDeck = moveTo !== BINDER_LOCATION;
  const destinationName = destinationIsDeck
    ? (deckOptions.find((d) => d.id === moveTo)?.name ?? 'el mazo destino')
    : 'tu colección';
  const destinationPhysical = destinationIsDeck
    ? (detailSummary?.inDecks.find((d) => d.deckId === moveTo)?.count ?? 0)
    : 0;
  const destinationNeeded = destinationIsDeck
    ? (detailSummary?.usedInDecks.find((d) => d.deckId === moveTo)?.quantity ?? 0)
    : 0;
  const destinationMissing = Math.max(0, destinationNeeded - destinationPhysical);
  // A un mazo solo entran las copias que su lista necesita y aún faltan
  // (puede ser más de 3 si pide 3 en Main y 3 en Side). A la colección
  // pueden volver todas las disponibles.
  const moveMax = destinationIsDeck
    ? Math.min(destinationMissing, availableFrom)
    : availableFrom;

  // Tras mover (o al refrescar el resumen) la cantidad elegida puede quedar
  // por encima de lo disponible: se reinicia en vez de ofrecer de más.
  useEffect(() => {
    if (moveMax < 1) {
      setMoveQty((prev) => (prev === null ? prev : null));
    } else if (moveQty === null || moveQty > moveMax) {
      setMoveQty(1);
    }
  }, [moveMax, moveQty]);

  const handleMoveFromChange = (loc: string) => {
    setMoveFrom(loc);
    setMoveQty(1);
    setMoveResult('');
    setMoveError('');
  };
  const handleMoveToChange = (loc: string) => {
    setMoveTo(loc);
    setMoveQty(1);
    setMoveResult('');
    setMoveError('');
  };

  const handleMove = async () => {
    if (!editingId || moveQty === null) return;
    setMoving(true);
    setMoveResult('');
    setMoveError('');
    try {
      const moved = await movePhysicalCopies(editingId, moveFrom, moveTo, moveQty);
      setMoveResult(
        moved === 1
          ? `Se movió 1 copia física a ${destinationName}. Solo se movió la copia física; la lista de cartas de los mazos no cambió.`
          : `Se movieron ${moved} copias físicas a ${destinationName}. Solo se movieron las copias físicas; la lista de cartas de los mazos no cambió.`,
      );
      await refreshEditSummary(editingId);
    } catch (err) {
      setMoveError(errorMessage(err, 'No se pudieron mover las copias.'));
    } finally {
      setMoving(false);
    }
  };

  const runAction = async (
    action: 'add' | 'remove' | 'delete',
    fallback: string,
    run: () => Promise<void>,
  ) => {
    if (busyAction !== null) return;
    setBusyAction(action);
    setActionError('');
    try {
      await run();
    } catch (err) {
      setActionError(errorMessage(err, fallback));
    } finally {
      setBusyAction(null);
    }
  };

  const quantityInvalid = !editingId && initialCopies === null;
  const moveDisabled =
    moving || moveFrom === moveTo || availableFrom < 1 || moveMax < 1 || moveQty === null;

  return (
    <ModalOverlay className="bg-black/80 items-center p-3 sm:p-4" onClose={onClose}>
      <div className="w-full max-w-md max-h-[calc(100dvh-1.5rem)] sm:max-h-[calc(100dvh-2rem)] overflow-y-auto bg-zinc-900 border border-zinc-700 rounded-2xl p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] flex flex-col gap-3.5 text-xs shadow-2xl">
        <div className="flex items-center justify-between border-b border-zinc-800 pb-2.5">
          <h2 className="font-bold text-sm">
            {editingId
              ? 'Editar carta'
              : deckContext
                ? `Agregar a ${deckContext.deckName}`
                : 'Registrar carta manual'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="min-h-10 px-3 rounded-lg bg-zinc-800 text-zinc-200 font-semibold"
          >
            Cerrar
          </button>
        </div>

        <div className="flex items-center gap-3">
          {photoPreviewUrl ? (
            <img
              src={photoPreviewUrl}
              alt="Preview"
              className="w-16 aspect-[59/86] rounded-lg object-cover border border-zinc-700"
            />
          ) : editingId ? (
            <CardThumb
              cardId={editingId}
              alt={nameInput}
              className="w-16 aspect-[59/86]"
              refreshKey={thumbTick}
            />
          ) : null}
          <label className="flex-1 min-h-11 py-2.5 px-3 rounded-xl border border-dashed border-cyan-500/40 bg-slate-950/80 text-cyan-100 flex items-center justify-center gap-2 font-semibold cursor-pointer hover:border-cyan-300">
            <CameraIcon className="w-4 h-4 text-cyan-300" />
            <span>{editingId ? 'Cambiar foto' : 'Agregar foto (opcional)'}</span>
            <input
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={(e) => {
                void handlePhotoFile(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
          </label>
        </div>

        <div className="flex flex-col gap-1">
          <label htmlFor={nameId} className="font-semibold text-zinc-300">
            Nombre de la carta
          </label>
          <input
            id={nameId}
            type="text"
            value={nameInput}
            onChange={(e) => setNameInput(e.target.value)}
            placeholder="Nombre de la carta"
            className="w-full min-h-11 rounded-xl bg-zinc-950 border border-zinc-700 px-3 py-2 text-sm text-zinc-100 outline-none focus:border-amber-500"
          />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={aliasId} className="font-semibold text-zinc-300">
            Alias ES/EN (opcional)
          </label>
          <input
            id={aliasId}
            type="text"
            value={aliasInput}
            onChange={(e) => setAliasInput(e.target.value)}
            placeholder="Separados por coma"
            className="w-full min-h-11 rounded-xl bg-zinc-950 border border-zinc-700 px-3 py-2 text-xs text-zinc-100 outline-none focus:border-amber-500"
          />
        </div>

        {editingId ? (
          <ZoneSelector
            options={['MAIN', 'EXTRA']}
            value={defaultZone}
            onChange={(zone) => {
              if (zone === 'MAIN' || zone === 'EXTRA') setDefaultZone(zone);
            }}
            label="Zona por defecto"
          />
        ) : deckContext ? (
          <div className="flex flex-col gap-3 bg-zinc-950/70 border border-zinc-800 rounded-xl p-3">
            <ZoneSelector
              options={['MAIN', 'EXTRA', 'SIDE']}
              value={deckContext.targetZone}
              onChange={deckContext.onTargetZoneChange}
              label={`Sección en ${deckContext.deckName}`}
            />
            <CopyQuantitySelector
              mode="deck"
              value={initialCopies}
              onChange={setInitialCopies}
              label="Total en esta sección (máx. 3)"
            />
            <label className="flex items-start gap-2.5 min-h-11 cursor-pointer">
              <input
                type="checkbox"
                checked={deckContext.ownedPhysically}
                onChange={(e) => deckContext.onOwnedPhysicallyChange(e.target.checked)}
                className="mt-0.5 h-5 w-5 shrink-0 accent-amber-500"
              />
              <span>
                <span className="font-semibold text-zinc-200">Ya la tengo físicamente</span>
                <span className="block text-zinc-400 pt-0.5">
                  {deckContext.ownedPhysically
                    ? 'Las copias se registran como físicas en este mazo.'
                    : 'Solo entra a la lista del mazo, sin copias físicas registradas.'}
                </span>
              </span>
            </label>
          </div>
        ) : (
          <div className="bg-zinc-950/70 border border-zinc-800 rounded-xl p-3 flex flex-col gap-1.5">
            <CopyQuantitySelector
              mode="collection"
              value={initialCopies}
              onChange={setInitialCopies}
              label="Copias físicas en tu colección"
              allowZero
            />
            <p className="text-zinc-400">
              En un mazo el máximo es 3 copias por carta; en tu colección no hay límite.
            </p>
          </div>
        )}

        {editingId && !detailSummary && !formError && (
          <p role="status" className="text-zinc-400">
            Cargando copias físicas...
          </p>
        )}

        {/* Physical Copies Management (Edit Mode) */}
        {editingId && detailSummary && (
          <div className="bg-zinc-950/70 border border-zinc-800 rounded-xl p-3 flex flex-col gap-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-zinc-300">
                Copias físicas ({detailSummary.totalCopies})
              </span>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  aria-label="Agregar una copia a tu colección"
                  disabled={busyAction !== null}
                  onClick={() =>
                    void runAction('add', 'No se pudo agregar la copia.', async () => {
                      await addPhysicalCopies(editingId, 1, BINDER_LOCATION);
                      await refreshEditSummary(editingId);
                    })
                  }
                  className="min-h-10 px-3 rounded-lg bg-emerald-600 disabled:opacity-40 text-white font-semibold"
                >
                  {busyAction === 'add' ? 'Agregando...' : 'Agregar'}
                </button>
                <button
                  type="button"
                  aria-label="Quitar una copia de tu colección"
                  disabled={detailSummary.inBinder === 0 || busyAction !== null}
                  onClick={() =>
                    void runAction('remove', 'No se pudo quitar la copia.', async () => {
                      await removePhysicalCopiesFromBinder(editingId, 1);
                      await refreshEditSummary(editingId);
                    })
                  }
                  className="min-h-10 px-3 rounded-lg bg-zinc-800 disabled:opacity-40 text-zinc-300 font-semibold"
                >
                  {busyAction === 'remove' ? 'Quitando...' : 'Quitar'}
                </button>
              </div>
            </div>
            <p className="text-zinc-400">
              En tu colección: {detailSummary.inBinder}
              {detailSummary.inDecks.length > 0 &&
                ` · En mazos: ${detailSummary.inDecks.map((d) => `${d.deckName} (${d.count})`).join(', ')}`}
            </p>

            {detailSummary.totalCopies > 0 && (
              <div className="flex flex-col gap-2 border-t border-zinc-800 pt-2.5">
                <span className="font-semibold text-zinc-300">Mover copias físicas</span>
                <div className="grid grid-cols-2 gap-2">
                  <div className="flex flex-col gap-1">
                    <label htmlFor={moveFromId} className="text-zinc-400">
                      Desde
                    </label>
                    <LocationSelect
                      id={moveFromId}
                      value={moveFrom}
                      onChange={handleMoveFromChange}
                      deckOptions={deckOptions}
                    />
                  </div>
                  <div className="flex flex-col gap-1">
                    <label htmlFor={moveToId} className="text-zinc-400">
                      Hasta
                    </label>
                    <LocationSelect
                      id={moveToId}
                      value={moveTo}
                      onChange={handleMoveToChange}
                      deckOptions={deckOptions}
                    />
                  </div>
                </div>
                <p className="text-zinc-400">
                  Disponibles en el origen: {availableFrom}. Solo se mueven copias
                  físicas; la lista de cartas de los mazos no cambia.
                </p>
                {destinationIsDeck && (
                  <p role="status" className="text-amber-300 font-medium">
                    {destinationNeeded === 0
                      ? `${destinationName} no tiene esta carta en su lista; primero agrégala al mazo y luego mueve las copias físicas.`
                      : `${destinationName} necesita ${destinationNeeded} copia(s), ya tiene ${destinationPhysical} y faltan ${destinationMissing}. Solo se pueden mover las que faltan.`}
                  </p>
                )}
                {availableFrom > 0 && moveMax > 0 ? (
                  destinationIsDeck ? (
                    <CopyQuantitySelector
                      mode="collection"
                      value={moveQty}
                      onChange={setMoveQty}
                      label="Cantidad a mover"
                      maxCollection={moveMax}
                    />
                  ) : (
                    <CopyQuantitySelector
                      mode="collection"
                      value={moveQty}
                      onChange={setMoveQty}
                      label="Cantidad a mover"
                      maxCollection={availableFrom}
                    />
                  )
                ) : (
                  <p className="text-zinc-400">{destinationIsDeck && destinationMissing === 0
                    ? 'Este mazo ya tiene las copias que necesita.'
                    : 'No hay copias disponibles en el origen.'}</p>
                )}
                {moveFrom === moveTo && (
                  <p className="text-zinc-400">
                    Elige un destino distinto al origen para mover copias.
                  </p>
                )}
                <button
                  type="button"
                  disabled={moveDisabled}
                  onClick={() => void handleMove()}
                  className="min-h-11 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 disabled:opacity-40 font-semibold text-zinc-100"
                >
                  {moving
                    ? 'Moviendo...'
                    : `Mover ${moveQty ?? 0} copias a ${destinationName}`}
                </button>
                {moveResult && (
                  <p role="status" className="text-emerald-300 font-medium">
                    {moveResult}
                  </p>
                )}
                {moveError && (
                  <p role="alert" className="text-rose-400 font-medium">
                    {moveError}
                  </p>
                )}
              </div>
            )}
          </div>
        )}

        {formError && (
          <p role="alert" className="text-rose-400 font-medium">
            {formError}
          </p>
        )}
        {actionError && (
          <p role="alert" className="text-rose-400 font-medium">
            {actionError}
          </p>
        )}

        <button
          type="button"
          disabled={saving || !nameInput.trim() || quantityInvalid}
          onClick={() => void handleSaveForm()}
          className="min-h-11 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white font-bold text-sm"
        >
          {saving ? 'Guardando...' : editingId ? 'Guardar cambios' : 'Guardar carta'}
        </button>

        {editingId && (
          <div className="mt-2 pt-4 border-t border-zinc-800">
            {!confirmDelete ? (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="w-full min-h-11 py-2 rounded-xl bg-rose-950/60 border border-rose-700/40 text-rose-300 font-semibold"
              >
                Eliminar carta de la colección
              </button>
            ) : (
              <div className="flex flex-col gap-2">
                {detailSummary && detailSummary.usedInDecks.length > 0 && (
                  <p className="text-amber-300">
                    Atención: esta carta se eliminará de{' '}
                    {detailSummary.usedInDecks.map((d) => d.deckName).join(', ')}.
                  </p>
                )}
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => setConfirmDelete(false)}
                    className="min-h-11 py-2 rounded-xl bg-zinc-800 disabled:opacity-40 font-semibold"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() =>
                      void runAction('delete', 'No se pudo eliminar la carta.', async () => {
                        await deleteCard(editingId);
                        await onDeleted();
                      })
                    }
                    className="min-h-11 py-2 rounded-xl bg-rose-600 disabled:opacity-40 text-white font-bold"
                  >
                    {busyAction === 'delete' ? 'Eliminando...' : 'Confirmar borrado'}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </ModalOverlay>
  );
}
