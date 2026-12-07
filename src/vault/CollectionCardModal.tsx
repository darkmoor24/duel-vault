import {
  addPhysicalCopies,
  deleteCard,
  movePhysicalCopies,
  removePhysicalCopiesFromBinder,
  type CardPhysicalSummary,
} from '../core/db';
import { BINDER_LOCATION, type DefaultCardZone } from '../core/types';
import { CameraIcon } from '../shell/Icons';
import { CardThumb } from './CardThumb';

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
  initialCopies: number;
  setInitialCopies: (count: number) => void;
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
  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md max-h-[90dvh] overflow-y-auto bg-zinc-900 border-t sm:border border-zinc-700 rounded-t-2xl sm:rounded-2xl p-5 flex flex-col gap-3.5 safe-pb text-xs">
        <div className="flex items-center justify-between border-b border-zinc-800 pb-2.5">
          <h2 className="font-bold text-sm">
            {editingId ? 'Editar carta' : 'Registrar carta manual'}
          </h2>
          <button
            onClick={onClose}
            className="px-3 py-1 rounded-lg bg-zinc-800 text-zinc-200"
          >
            Cerrar
          </button>
        </div>

        <div className="flex items-center gap-3">
          {photoPreviewUrl ? (
            <img
              src={photoPreviewUrl}
              alt="Preview"
              className="w-16 h-20 rounded-lg object-cover border border-zinc-700"
            />
          ) : editingId ? (
            <CardThumb
              cardId={editingId}
              alt={nameInput}
              className="w-16 h-20"
              refreshKey={thumbTick}
            />
          ) : null}
          <label className="flex-1 py-2.5 px-3 rounded-xl border border-dashed border-cyan-500/40 bg-slate-950/80 text-cyan-100 flex items-center justify-center gap-2 font-semibold cursor-pointer hover:border-cyan-300">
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

        <input
          type="text"
          value={nameInput}
          onChange={(e) => setNameInput(e.target.value)}
          placeholder="Nombre de la carta"
          className="w-full rounded-xl bg-zinc-950 border border-zinc-700 px-3 py-2 text-sm text-zinc-100 outline-none focus:border-amber-500"
        />
        <input
          type="text"
          value={aliasInput}
          onChange={(e) => setAliasInput(e.target.value)}
          placeholder="Alias ES/EN separados por coma (opcional)"
          className="w-full rounded-xl bg-zinc-950 border border-zinc-700 px-3 py-2 text-xs text-zinc-100 outline-none"
        />

        <div className="flex items-center justify-between">
          <span className="text-zinc-300 font-semibold">Zona por defecto:</span>
          <div className="flex gap-1.5">
            {(['MAIN', 'EXTRA'] as const).map((z) => (
              <button
                key={z}
                onClick={() => setDefaultZone(z)}
                className={`px-3 py-1 rounded-lg font-semibold ${
                  defaultZone === z ? 'bg-amber-500 text-zinc-950' : 'bg-zinc-800'
                }`}
              >
                {z}
              </button>
            ))}
          </div>
        </div>

        {!editingId && (
          <div className="flex items-center justify-between bg-zinc-950/70 border border-zinc-800 rounded-xl p-2.5">
            <span className="font-semibold text-zinc-300">Copias físicas en Carpeta:</span>
            <div className="flex gap-1.5">
              {[0, 1, 2, 3].map((n) => (
                <button
                  key={n}
                  onClick={() => setInitialCopies(n)}
                  className={`w-8 h-8 rounded-lg font-bold ${
                    initialCopies === n ? 'bg-amber-500 text-zinc-950' : 'bg-zinc-800'
                  }`}
                >
                  {n}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Physical Copies Management (Edit Mode) */}
        {editingId && detailSummary && (
          <div className="bg-zinc-950/70 border border-zinc-800 rounded-xl p-3 flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-zinc-300">
                Copias físicas ({detailSummary.totalCopies})
              </span>
              <div className="flex gap-1.5">
                <button
                  onClick={async () => {
                    await addPhysicalCopies(editingId, 1, BINDER_LOCATION);
                    await refreshEditSummary(editingId);
                  }}
                  className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-semibold"
                >
                  +1 Carpeta
                </button>
                <button
                  disabled={detailSummary.inBinder === 0}
                  onClick={async () => {
                    await removePhysicalCopiesFromBinder(editingId, 1);
                    await refreshEditSummary(editingId);
                  }}
                  className="px-2.5 py-1 rounded-lg bg-zinc-800 disabled:opacity-40 text-zinc-300"
                >
                  −1 Carpeta
                </button>
              </div>
            </div>
            <p className="text-zinc-400">
              En Carpeta: {detailSummary.inBinder}
              {detailSummary.inDecks.length > 0 &&
                ` · En mazos: ${detailSummary.inDecks.map((d) => `${d.deckName} (${d.count})`).join(', ')}`}
            </p>

            {detailSummary.totalCopies > 0 && (
              <div className="grid grid-cols-12 gap-1.5 pt-1 items-center">
                <select
                  value={moveFrom}
                  onChange={(e) => setMoveFrom(e.target.value)}
                  className="col-span-5 bg-zinc-900 border border-zinc-700 rounded-lg px-2 py-1 text-xs"
                >
                  <option value={BINDER_LOCATION}>Carpeta</option>
                  {deckOptions.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
                <span className="col-span-1 text-center text-zinc-400">→</span>
                <select
                  value={moveTo}
                  onChange={(e) => setMoveTo(e.target.value)}
                  className="col-span-4 bg-zinc-900 border border-zinc-700 rounded-lg px-2 py-1 text-xs"
                >
                  <option value={BINDER_LOCATION}>Carpeta</option>
                  {deckOptions.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
                <button
                  onClick={async () => {
                    await movePhysicalCopies(editingId, moveFrom, moveTo, 1);
                    await refreshEditSummary(editingId);
                  }}
                  className="col-span-2 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 font-semibold"
                >
                  Mover
                </button>
              </div>
            )}
          </div>
        )}

        {formError && <p className="text-rose-400 font-medium">{formError}</p>}

        <button
          disabled={saving || !nameInput.trim()}
          onClick={handleSaveForm}
          className="py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white font-bold text-sm"
        >
          {saving ? 'Guardando...' : 'Guardar cambios'}
        </button>

        {editingId && (
          <div className="pt-1 border-t border-zinc-800">
            {!confirmDelete ? (
              <button
                onClick={() => setConfirmDelete(true)}
                className="w-full py-2 rounded-xl bg-rose-950/60 border border-rose-700/40 text-rose-300 font-semibold"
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
                    onClick={() => setConfirmDelete(false)}
                    className="py-2 rounded-xl bg-zinc-800 font-semibold"
                  >
                    Cancelar
                  </button>
                  <button
                    onClick={async () => {
                      await deleteCard(editingId);
                      await onDeleted();
                    }}
                    className="py-2 rounded-xl bg-rose-600 text-white font-bold"
                  >
                    Confirmar borrado
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
