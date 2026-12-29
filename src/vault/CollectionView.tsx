import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  getCardPhysicalSummary,
  listCardsWithLocations,
  listDecksWithSummaries,
  upsertCard,
  type CardPhysicalSummary,
  type CardWithLocationSummary,
} from '../core/db';
import { BINDER_LOCATION, type DefaultCardZone } from '../core/types';
import { AppTopBar } from '../shell/AppTopBar';
import { canvasToJpegBlob, downscaleImageFile } from '../shell/imageUtils';
import { AddCardControls } from './AddCardControls';
import { CollectionCardModal } from './CollectionCardModal';
import { CardThumb } from './CardThumb';
import {
  SortSelect,
  errorMessage,
  readStoredSortOrder,
  sortByOrder,
  storeSortOrder,
  useFuzzyCardIds,
  type SortOrder,
} from './vaultShared';

type CollectionLayout = 'list' | 'grid' | 'image';

const LAYOUT_STORAGE_KEY = 'duel-vault-collection-layout';

function isCollectionLayout(value: string | null): value is CollectionLayout {
  return value === 'list' || value === 'grid' || value === 'image';
}

function readStoredLayout(): CollectionLayout {
  try {
    const stored = window.localStorage.getItem(LAYOUT_STORAGE_KEY);
    return isCollectionLayout(stored) ? stored : 'list';
  } catch {
    return 'list';
  }
}

function LayoutIcon({ layout }: { layout: CollectionLayout }) {
  const paths: Record<CollectionLayout, ReactNode> = {
    list: (
      <>
        <path d="M8 6h13M8 12h13M8 18h13" />
        <path d="M3.5 6h.01M3.5 12h.01M3.5 18h.01" />
      </>
    ),
    grid: (
      <>
        <rect x="3.5" y="3.5" width="7" height="7" rx="1.5" />
        <rect x="13.5" y="3.5" width="7" height="7" rx="1.5" />
        <rect x="3.5" y="13.5" width="7" height="7" rx="1.5" />
        <rect x="13.5" y="13.5" width="7" height="7" rx="1.5" />
      </>
    ),
    image: (
      <>
        <rect x="4" y="3" width="16" height="18" rx="2" />
        <circle cx="9" cy="9" r="1.6" />
        <path d="m5 19 5-5 3 3 2.5-2.5L20 19" />
      </>
    ),
  };
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="w-4 h-4"
      aria-hidden="true"
    >
      {paths[layout]}
    </svg>
  );
}

const LAYOUT_OPTIONS: Array<{ value: CollectionLayout; label: string }> = [
  { value: 'list', label: 'Lista' },
  { value: 'grid', label: 'Cuadros' },
  { value: 'image', label: 'Imagen' },
];

const LAYOUT_GRID_CLASSES: Record<CollectionLayout, string> = {
  list: 'grid-cols-1',
  grid: 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-4',
  image: 'grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6',
};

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
  const matchedIds = useFuzzyCardIds(query, cards);
  const [layout, setLayout] = useState<CollectionLayout>(readStoredLayout);
  const [sortOrder, setSortOrder] = useState<SortOrder>(() =>
    readStoredSortOrder('duel-vault-collection-sort'),
  );

  // Edit Modal (la creación vive en AddCardControls)
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [nameInput, setNameInput] = useState('');
  const [aliasInput, setAliasInput] = useState('');
  const [defaultZone, setDefaultZone] = useState<DefaultCardZone>('MAIN');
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
  // Token anti-carrera del modal de edición: cada apertura/cierre lo
  // invalida, para que el resumen de una carta no pise el de otra.
  const editTokenRef = useRef(0);

  const loadCards = useCallback(async () => {
    const [list, decks] = await Promise.all([listCardsWithLocations(), listDecksWithSummaries()]);
    setCards(list);
    setDeckOptions(decks.map((d) => ({ id: d.deck.id, name: d.deck.name })));
  }, []);

  useEffect(() => {
    void loadCards();
  }, [loadCards, syncVersion]);

  useEffect(() => {
    try {
      window.localStorage.setItem(LAYOUT_STORAGE_KEY, layout);
    } catch {
      // Sin almacenamiento disponible el layout solo dura esta sesión.
    }
  }, [layout]);

  useEffect(() => {
    return () => {
      if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
    };
  }, [photoPreviewUrl]);

  const visibleCards = useMemo(() => {
    const filtered = matchedIds ? cards.filter((c) => matchedIds.has(c.card.id)) : cards;
    return sortByOrder(filtered, sortOrder, (item) => ({
      name: item.card.name,
      createdAt: item.card.createdAt,
      updatedAt: item.card.updatedAt,
    }));
  }, [cards, matchedIds, sortOrder]);

  /** Limpia foto, resumen, confirmación de borrado y error del formulario. */
  const resetFormState = () => {
    setPhotoBlob(null);
    if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
    setPhotoPreviewUrl(null);
    setDetailSummary(null);
    setMoveFrom(BINDER_LOCATION);
    setMoveTo(BINDER_LOCATION);
    setConfirmDelete(false);
    setFormError('');
  };

  const closeEditCard = () => {
    editTokenRef.current += 1;
    setFormOpen(false);
    setDetailSummary(null);
  };

  const openEditCard = async (item: CardWithLocationSummary) => {
    const token = ++editTokenRef.current;
    setEditingId(item.card.id);
    setNameInput(item.card.name);
    setAliasInput(item.card.aliases.join(', '));
    setDefaultZone(item.card.defaultZone);
    resetFormState();
    setFormOpen(true);
    try {
      const sum = await getCardPhysicalSummary(item.card.id);
      if (editTokenRef.current !== token) return;
      setDetailSummary(sum);
      setMoveFrom(sum.inDecks[0]?.deckId ?? BINDER_LOCATION);
      setMoveTo(BINDER_LOCATION);
    } catch (err) {
      if (editTokenRef.current !== token) return;
      setFormError(errorMessage(err, 'No se pudo cargar el resumen de copias físicas.'));
    }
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
      setFormError(errorMessage(err, 'Error procesando foto.'));
    }
  };

  const refreshCollection = async () => {
    await loadCards();
    onDataChanged();
  };

  const handleSaveForm = async () => {
    if (!editingId) return;
    setSaving(true);
    setFormError('');
    try {
      const aliases = aliasInput
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      await upsertCard({
        id: editingId,
        name: nameInput,
        aliases,
        defaultZone,
        mediaBlob: photoBlob ?? undefined,
        addPhysicalCopies: 0,
        copyLocationDeckId: BINDER_LOCATION,
      });
      setThumbTick((t) => t + 1);
      closeEditCard();
      await refreshCollection();
    } catch (err) {
      setFormError(errorMessage(err, 'Error guardando carta.'));
    } finally {
      setSaving(false);
    }
  };

  const refreshEditSummary = async (cardId: string) => {
    const token = editTokenRef.current;
    try {
      const sum = await getCardPhysicalSummary(cardId);
      // Si el modal se cerró o se abrió otra carta, este resumen ya no va.
      if (editTokenRef.current === token && editingId === cardId) {
        setDetailSummary(sum);
      }
      await refreshCollection();
    } catch (err) {
      // Visible en el modal; no se relanza para no culpar a la acción que
      // ya se guardó (agregar/quitar/mover) de un fallo al refrescar.
      if (editTokenRef.current === token) {
        setFormError(errorMessage(err, 'No se pudo actualizar el resumen de copias.'));
      }
    }
  };

  const renderLocations = (item: CardWithLocationSummary) => (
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
  );

  const renderCard = (item: CardWithLocationSummary) => {
    const copiesBadge = (
      <span className="text-xs px-2 py-0.5 rounded-full bg-zinc-800 text-zinc-200 font-semibold shrink-0">
        ×{item.totalCopies}
      </span>
    );

    if (layout === 'image') {
      return (
        <button
          key={item.card.id}
          type="button"
          onClick={() => void openEditCard(item)}
          aria-label={`Editar ${item.card.name}, ${item.totalCopies} copias`}
          className="cyber-card text-left hover:border-cyan-400/50 rounded-2xl p-2 flex flex-col gap-1.5 active:scale-[0.99] transition"
        >
          <CardThumb
            cardId={item.card.id}
            alt={item.card.name}
            className="w-full aspect-[59/86]"
            refreshKey={thumbTick}
          />
          <span className="flex items-start justify-between gap-1.5 min-w-0">
            <span className="font-bold text-xs leading-tight line-clamp-2">{item.card.name}</span>
            {copiesBadge}
          </span>
        </button>
      );
    }

    if (layout === 'grid') {
      return (
        <button
          key={item.card.id}
          type="button"
          onClick={() => void openEditCard(item)}
          aria-label={`Editar ${item.card.name}, ${item.totalCopies} copias`}
          className="cyber-card text-left hover:border-cyan-400/50 rounded-2xl p-3 flex flex-col gap-2 active:scale-[0.99] transition"
        >
          <CardThumb
            cardId={item.card.id}
            alt={item.card.name}
            className="w-full aspect-[59/86]"
            refreshKey={thumbTick}
          />
          <span className="flex items-start justify-between gap-2 min-w-0">
            <span className="font-bold text-sm leading-tight line-clamp-2">{item.card.name}</span>
            {copiesBadge}
          </span>
          {item.card.aliases.length > 0 && (
            <span className="text-xs text-zinc-400 truncate">{item.card.aliases.join(' · ')}</span>
          )}
          {renderLocations(item)}
        </button>
      );
    }

    return (
      <button
        key={item.card.id}
        type="button"
        onClick={() => void openEditCard(item)}
        aria-label={`Editar ${item.card.name}, ${item.totalCopies} copias`}
        className="cyber-card text-left hover:border-cyan-400/50 rounded-2xl p-3 flex items-center gap-3 active:scale-[0.99] transition"
      >
        <CardThumb
          cardId={item.card.id}
          alt={item.card.name}
          className="w-12 aspect-[59/86]"
          refreshKey={thumbTick}
        />
        <span className="flex-1 min-w-0 flex flex-col gap-1">
          <span className="flex items-center justify-between gap-2">
            <span className="font-bold text-sm truncate">{item.card.name}</span>
            {copiesBadge}
          </span>
          {item.card.aliases.length > 0 && (
            <span className="text-xs text-zinc-400 truncate">{item.card.aliases.join(' · ')}</span>
          )}
          {renderLocations(item)}
        </span>
      </button>
    );
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 cyber-arena-bg cyber-hex-mesh w-full overflow-hidden">
      <AppTopBar
        title="Mi Colección"
        subtitle={`${cards.length} cartas registradas`}
        onOpenMenu={onOpenMenu}
        hasAlertDot={hasAlertDot}
        rightSlot={
          <AddCardControls
            onSaved={() => {
              setThumbTick((t) => t + 1);
              void loadCards();
              onDataChanged();
            }}
          />
        }
      />

      {/* Search + layout */}
      <div className="px-4 py-2.5 border-b border-cyan-400/15 bg-slate-950/40 shrink-0 [--safe-pl:1rem] [--safe-pr:1rem] safe-pl safe-pr">
        <div className="max-w-5xl mx-auto flex flex-col sm:flex-row gap-2">
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar carta por nombre o alias (ES/EN)..."
            aria-label="Buscar carta por nombre o alias"
            className="flex-1 min-w-0 min-h-10 rounded-xl bg-slate-950/90 border border-cyan-500/25 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 outline-none focus:border-cyan-400"
          />
          <SortSelect
            value={sortOrder}
            label="Ordenar colección"
            onChange={(order) => {
              setSortOrder(order);
              storeSortOrder('duel-vault-collection-sort', order);
            }}
          />
          <div
            role="group"
            aria-label="Vista de la colección"
            className="flex shrink-0 rounded-xl border border-cyan-500/25 bg-slate-950/90 p-1 gap-1 self-start sm:self-auto"
          >
            {LAYOUT_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                aria-pressed={layout === option.value}
                onClick={() => setLayout(option.value)}
                className={`min-h-10 px-2.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300 ${
                  layout === option.value
                    ? 'bg-amber-500 text-zinc-950'
                    : 'text-slate-300 hover:bg-slate-800'
                }`}
              >
                <LayoutIcon layout={option.value} />
                <span>{option.label}</span>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Cards */}
      <div className="flex-1 overflow-y-auto p-4 [--safe-pb:2rem] [--safe-pl:1rem] [--safe-pr:1rem] safe-pb safe-pl safe-pr">
        <div
          className={`max-w-5xl mx-auto grid ${LAYOUT_GRID_CLASSES[layout]} gap-3 content-start`}
        >
          {visibleCards.length === 0 && (
            <div className="col-span-full text-center py-12 text-xs text-slate-400">
              {cards.length === 0
                ? 'Aún no tienes cartas registradas. Toca "Escanear" o "Manual" para empezar.'
                : 'No se encontraron cartas con ese texto.'}
            </div>
          )}

          {visibleCards.map(renderCard)}
        </div>
      </div>

      {/* Edit Card Modal */}
      {formOpen && (
        <CollectionCardModal
          editingId={editingId}
          photoPreviewUrl={photoPreviewUrl}
          thumbTick={thumbTick}
          nameInput={nameInput}
          setNameInput={setNameInput}
          aliasInput={aliasInput}
          setAliasInput={setAliasInput}
          defaultZone={defaultZone}
          setDefaultZone={setDefaultZone}
          initialCopies={1}
          setInitialCopies={() => undefined}
          detailSummary={detailSummary}
          moveFrom={moveFrom}
          setMoveFrom={setMoveFrom}
          moveTo={moveTo}
          setMoveTo={setMoveTo}
          deckOptions={deckOptions}
          formError={formError}
          saving={saving}
          confirmDelete={confirmDelete}
          setConfirmDelete={setConfirmDelete}
          handlePhotoFile={handlePhotoFile}
          refreshEditSummary={refreshEditSummary}
          handleSaveForm={handleSaveForm}
          onClose={closeEditCard}
          onDeleted={async () => {
            closeEditCard();
            await refreshCollection();
          }}
        />
      )}
    </div>
  );
}
