import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  addPhysicalCopies,
  deleteCard,
  getCardPhysicalSummary,
  listCardsWithLocations,
  listDecksWithSummaries,
  movePhysicalCopies,
  removePhysicalCopiesFromBinder,
  searchCardsFuzzy,
  upsertCard,
  type CardPhysicalSummary,
  type CardWithLocationSummary,
} from '../core/db';
import { BINDER_LOCATION, type DefaultCardZone } from '../core/types';
import { CardScannerModal } from '../scanner/CardScannerModal';
import { AppTopBar } from '../shell/AppTopBar';
import { CameraIcon, PlusIcon } from '../shell/Icons';
import { canvasToJpegBlob, downscaleImageFile } from '../shell/ocrClient';
import { CardThumb } from './CardThumb';

interface CollectionViewProps {
  syncVersion: number;
  onDataChanged: () => void;
  onOpenMenu: () => void;
  hasAlertDot?: boolean;
}

export function CollectionView({
  syncVersion,
  onDataChanged,
  onOpenMenu,
  hasAlertDot = false,
}: CollectionViewProps) {
  const [cards, setCards] = useState<CardWithLocationSummary[]>([]);
  const [query, setQuery] = useState('');
  const [matchedIds, setMatchedIds] = useState<Set<string> | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);

  // Manual Add / Edit Modal
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [nameInput, setNameInput] = useState('');
  const [aliasInput, setAliasInput] = useState('');
  const [defaultZone, setDefaultZone] = useState<DefaultCardZone>('MAIN');
  const [initialCopies, setInitialCopies] = useState(1);
  const [photoBlob, setPhotoBlob] = useState<Blob | null>(null);
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string | null>(null);
  const [detailSummary, setDetailSummary] = useState<CardPhysicalSummary | null>(null);
  const [deckOptions, setDeckOptions] = useState<Array<{ id: string; name: string }>>([]);
  const [moveFrom, setMoveFrom] = useState(BINDER_LOCATION);
  const [moveTo, setMoveTo] = useState(BINDER_LOCATION);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [thumbTick, setThumbTick] = useState(0);

  const loadCards = useCallback(async () => {
    const [list, decks] = await Promise.all([listCardsWithLocations(), listDecksWithSummaries()]);
    setCards(list);
    setDeckOptions(decks.map((d) => ({ id: d.deck.id, name: d.deck.name })));
  }, []);

  useEffect(() => {
    void loadCards();
  }, [loadCards, syncVersion]);

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setMatchedIds(null);
      return;
    }
    let cancelled = false;
    void searchCardsFuzzy(trimmed, 30).then((hits) => {
      if (!cancelled) setMatchedIds(new Set(hits.map((h) => h.id)));
    });
    return () => {
      cancelled = true;
    };
  }, [query, cards]);

  useEffect(() => {
    return () => {
      if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
    };
  }, [photoPreviewUrl]);

  const visibleCards = useMemo(() => {
    if (!matchedIds) return cards;
    return cards.filter((c) => matchedIds.has(c.card.id));
  }, [cards, matchedIds]);

  const openCreateManual = () => {
    setEditingId(null);
    setNameInput('');
    setAliasInput('');
    setDefaultZone('MAIN');
    setInitialCopies(1);
    setPhotoBlob(null);
    if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
    setPhotoPreviewUrl(null);
    setDetailSummary(null);
    setConfirmDelete(false);
    setFormError('');
    setFormOpen(true);
  };

  const openEditCard = async (item: CardWithLocationSummary) => {
    setEditingId(item.card.id);
    setNameInput(item.card.name);
    setAliasInput(item.card.aliases.join(', '));
    setDefaultZone(item.card.defaultZone);
    setPhotoBlob(null);
    if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
    setPhotoPreviewUrl(null);
    setConfirmDelete(false);
    setFormError('');
    setFormOpen(true);
    const sum = await getCardPhysicalSummary(item.card.id);
    setDetailSummary(sum);
    setMoveFrom(sum.inDecks[0]?.deckId ?? BINDER_LOCATION);
    setMoveTo(BINDER_LOCATION);
  };

  const handlePhotoFile = async (file: File | undefined) => {
    if (!file) return;
    setFormError('');
    try {
      const img = await downscaleImageFile(file, 420);
      const canvas = document.createElement('canvas');
      img.drawRegion(canvas, 0, 0, img.width, img.height, 420);
      img.release();
      const jpeg = await canvasToJpegBlob(canvas, 0.75);
      if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
      setPhotoBlob(jpeg);
      setPhotoPreviewUrl(URL.createObjectURL(jpeg));
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Error procesando foto.');
    }
  };

  const handleSaveForm = async () => {
    setSaving(true);
    setFormError('');
    try {
      const aliases = aliasInput
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      await upsertCard({
        id: editingId ?? undefined,
        name: nameInput,
        aliases,
        defaultZone,
        mediaBlob: photoBlob ?? undefined,
        addPhysicalCopies: editingId ? 0 : initialCopies,
        copyLocationDeckId: BINDER_LOCATION,
      });
      setThumbTick((t) => t + 1);
      setFormOpen(false);
      await loadCards();
      onDataChanged();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Error guardando carta.');
    } finally {
      setSaving(false);
    }
  };

  const refreshEditSummary = async (cardId: string) => {
    const sum = await getCardPhysicalSummary(cardId);
    setDetailSummary(sum);
    await loadCards();
    onDataChanged();
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 cyber-arena-bg cyber-hex-mesh w-full overflow-hidden">
      <AppTopBar
        title="Mi Colección"
        subtitle={`${cards.length} cartas registradas`}
        onOpenMenu={onOpenMenu}
        hasAlertDot={hasAlertDot}
        rightSlot={
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={openCreateManual}
              className="px-2.5 py-1.5 rounded-xl bg-slate-900 border border-cyan-500/30 hover:border-cyan-300/60 text-cyan-100 text-xs font-semibold flex items-center gap-1"
            >
              <PlusIcon className="w-3.5 h-3.5" />
              <span>Manual</span>
            </button>
            <button
              type="button"
              onClick={() => setScannerOpen(true)}
              className="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold flex items-center gap-1.5"
            >
              <CameraIcon className="w-3.5 h-3.5" />
              <span>Escanear</span>
            </button>
          </div>
        }
      />

      {/* Search */}
      <div className="px-4 py-2.5 border-b border-cyan-400/15 bg-slate-950/40 shrink-0 safe-pl safe-pr">
        <div className="max-w-5xl mx-auto">
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar carta por nombre o alias (ES/EN)..."
            className="w-full rounded-xl bg-slate-950/90 border border-cyan-500/25 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 outline-none focus:border-cyan-400"
          />
        </div>
      </div>

      {/* Cards Grid */}
      <div className="flex-1 overflow-y-auto p-4 pb-8 safe-pb safe-pl safe-pr">
        <div className="max-w-5xl mx-auto grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 content-start">
          {visibleCards.length === 0 && (
            <div className="col-span-full text-center py-12 text-xs text-slate-400">
              {cards.length === 0
                ? 'Aún no tienes cartas registradas. Toca "Escanear" o "Manual" para empezar.'
                : 'No se encontraron cartas con ese texto.'}
            </div>
          )}

          {visibleCards.map((item) => (
            <button
              key={item.card.id}
              type="button"
              onClick={() => void openEditCard(item)}
              className="cyber-card text-left hover:border-cyan-400/50 rounded-2xl p-3 flex items-center gap-3 active:scale-[0.99] transition"
            >
            <CardThumb cardId={item.card.id} alt={item.card.name} refreshKey={thumbTick} />
            <div className="flex-1 min-w-0 flex flex-col gap-1">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-sm truncate">{item.card.name}</span>
                <span className="text-xs px-2 py-0.5 rounded-full bg-zinc-800 text-zinc-200 font-semibold shrink-0">
                  ×{item.totalCopies}
                </span>
              </div>
              {item.card.aliases.length > 0 && (
                <p className="text-xs text-zinc-400 truncate">{item.card.aliases.join(' · ')}</p>
              )}
              <div className="flex flex-wrap gap-1 pt-0.5">
                {item.locations.length === 0 ? (
                  <span className="text-xs text-zinc-500">0 copias físicas</span>
                ) : (
                  item.locations.map((loc) => (
                    <span
                      key={loc.deckId}
                      className={`text-xs px-2 py-0.5 rounded-md ${
                        loc.deckId === BINDER_LOCATION
                          ? 'bg-zinc-800 text-zinc-300'
                          : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                      }`}
                    >
                      {loc.label} ×{loc.count}
                    </span>
                  ))
                )}
              </div>
            </div>
          </button>
        ))}
        </div>
      </div>

      {/* Scanner Modal */}
      <CardScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onSaved={() => {
          setThumbTick((t) => t + 1);
          void loadCards();
          onDataChanged();
        }}
      />

      {/* Manual Add / Edit Card Modal */}
      {formOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/80 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setFormOpen(false);
          }}
        >
          <div className="w-full max-w-md max-h-[90dvh] overflow-y-auto bg-zinc-900 border-t sm:border border-zinc-700 rounded-t-2xl sm:rounded-2xl p-5 flex flex-col gap-3.5 safe-pb text-xs">
            <div className="flex items-center justify-between border-b border-zinc-800 pb-2.5">
              <h2 className="font-bold text-sm">
                {editingId ? 'Editar carta' : 'Registrar carta manual'}
              </h2>
              <button
                onClick={() => setFormOpen(false)}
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
                          setFormOpen(false);
                          await loadCards();
                          onDataChanged();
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
      )}
    </div>
  );
}
