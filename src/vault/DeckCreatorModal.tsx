import { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  addNewCardToDeck,
  getDeckDetails,
  listCardsWithLocations,
  setDeckSlot,
  type CardWithLocationSummary,
  type DeckDetailsResult,
} from '../core/db';
import {
  BINDER_LOCATION,
  CARD_ZONE_LABELS,
  MAX_COPIES_PER_ZONE,
  type CardZone,
  type CopyAction,
} from '../core/types';
import { CloseIcon, DeckStackIcon } from '../shell/Icons';
import { CardThumb } from './CardThumb';
import {
  buildCollectionMatchIndex,
  catalogAttributeLabel,
  catalogDisplayName,
  catalogFrameLabel,
  catalogIdsForSetCodeQuery,
  catalogLevelLabel,
  defaultZoneForCatalogCard,
  formatCatalogStat,
  loadCardCatalog,
  loadCatalogSetCodes,
  loadOnlineIllustrationsEnabled,
  looksLikeSetCode,
  matchCatalogCard,
  saveOnlineIllustrationsEnabled,
  searchCatalog,
  type CardCatalog,
  type CatalogCard,
  type CatalogCollectionMatch,
  type CatalogSort,
} from './cardCatalog';
import { errorMessage, ZoneSelector } from './vaultShared';

const PAGE_SIZE = 60;
const ZONES: readonly CardZone[] = ['MAIN', 'EXTRA', 'SIDE'];

type PhysicalChoice = 'none' | 'binder' | 'create' | `deck:${string}`;

interface CreatorFilters {
  frame: string;
  type: string;
  attribute: string;
  archetype: string;
  level: string;
  atkMin: string;
  atkMax: string;
  defMin: string;
  defMax: string;
  onlyOwned: boolean;
  sort: CatalogSort;
}

const EMPTY_FILTERS: CreatorFilters = {
  frame: '',
  type: '',
  attribute: '',
  archetype: '',
  level: '',
  atkMin: '',
  atkMax: '',
  defMin: '',
  defMax: '',
  onlyOwned: false,
  sort: 'name',
};

function parseOptionalNumber(value: string): number | null {
  if (!value.trim()) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.trunc(parsed) : null;
}

function CatalogArt({
  card,
  recordId,
  hasOwnPhoto,
  illustrationsEnabled,
  className = 'w-full h-full',
}: {
  card: CatalogCard;
  recordId?: string;
  hasOwnPhoto: boolean;
  illustrationsEnabled: boolean;
  className?: string;
}) {
  const [imageFailed, setImageFailed] = useState(false);
  useEffect(() => setImageFailed(false), [card.id, illustrationsEnabled]);

  if (recordId && hasOwnPhoto) {
    return <CardThumb cardId={recordId} alt={catalogDisplayName(card)} className={className} />;
  }
  if (illustrationsEnabled && card.imageUrl && !imageFailed) {
    return (
      <img
        src={card.imageUrl}
        alt={catalogDisplayName(card)}
        loading="lazy"
        onError={() => setImageFailed(true)}
        className={`${className} rounded-lg object-cover border border-cyan-500/30 bg-slate-900`}
      />
    );
  }
  return (
    <div
      className={`${className} rounded-lg border border-cyan-500/25 bg-slate-900 p-2 flex flex-col items-center justify-center gap-1 text-center overflow-hidden`}
      aria-label={`Ficha sin ilustración de ${catalogDisplayName(card)}`}
    >
      <DeckStackIcon className="w-6 h-6 text-cyan-300/70 shrink-0" />
      <span className="text-[11px] font-bold leading-tight text-slate-100 line-clamp-3">
        {catalogDisplayName(card)}
      </span>
      <span className="text-[10px] leading-tight text-slate-400">
        {catalogFrameLabel(card.frame)}
        {catalogLevelLabel(card) ? ` · ${catalogLevelLabel(card)}` : ''}
      </span>
      {(card.atk !== null || card.def !== null) && (
        <span className="text-[10px] font-semibold tabular-nums text-amber-200">
          ATK {formatCatalogStat(card.atk)} / DEF {formatCatalogStat(card.def)}
        </span>
      )}
    </div>
  );
}

export function DeckCreatorModal({
  deckId,
  initialZone,
  onClose,
  onChanged,
}: {
  deckId: string;
  initialZone: CardZone;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [catalog, setCatalog] = useState<CardCatalog | null>(null);
  const [details, setDetails] = useState<DeckDetailsResult | null>(null);
  const [owned, setOwned] = useState<CardWithLocationSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [codeCardIds, setCodeCardIds] = useState<ReadonlySet<number> | null>(null);
  const [filters, setFilters] = useState<CreatorFilters>(EMPTY_FILTERS);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [activeZone, setActiveZone] = useState<CardZone>(initialZone);
  const [selected, setSelected] = useState<CatalogCard | null>(null);
  const [targetZone, setTargetZone] = useState<CardZone>(initialZone);
  const [quantity, setQuantity] = useState(1);
  const [choice, setChoice] = useState<PhysicalChoice>('none');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [actionError, setActionError] = useState('');
  const [illustrationsEnabled, setIllustrationsEnabled] = useState(
    loadOnlineIllustrationsEnabled,
  );

  const refreshOwnedAndDeck = useCallback(async () => {
    const [nextDetails, nextOwned] = await Promise.all([
      getDeckDetails(deckId),
      listCardsWithLocations(),
    ]);
    setDetails(nextDetails);
    setOwned(nextOwned);
  }, [deckId]);

  const loadAll = useCallback(
    async (forceCatalog = false) => {
      setLoading(true);
      setLoadError('');
      const [catalogResult, deckResult] = await Promise.allSettled([
        loadCardCatalog(forceCatalog),
        refreshOwnedAndDeck(),
      ]);
      if (catalogResult.status === 'fulfilled') {
        setCatalog(catalogResult.value);
      } else {
        setCatalog(null);
        setLoadError(
          errorMessage(
            catalogResult.reason,
            'No se pudo cargar el catálogo de cartas.',
          ),
        );
      }
      if (deckResult.status === 'rejected') {
        setLoadError((prev) =>
          prev || errorMessage(deckResult.reason, 'No se pudo cargar el mazo.'),
        );
      }
      setLoading(false);
    },
    [refreshOwnedAndDeck],
  );

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    const id = window.setTimeout(() => setDebouncedQuery(query), 120);
    return () => window.clearTimeout(id);
  }, [query]);

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [debouncedQuery, filters]);

  useEffect(() => {
    let cancelled = false;
    if (!looksLikeSetCode(debouncedQuery)) {
      setCodeCardIds(null);
      return;
    }
    void loadCatalogSetCodes().then((entries) => {
      if (cancelled) return;
      setCodeCardIds(
        entries ? catalogIdsForSetCodeQuery(debouncedQuery, entries) : null,
      );
    });
    return () => {
      cancelled = true;
    };
  }, [debouncedQuery]);

  const matchIndex = useMemo(
    () => buildCollectionMatchIndex(owned.map((entry) => entry.card)),
    [owned],
  );
  const ownedByRecordId = useMemo(
    () => new Map(owned.map((entry) => [entry.card.id, entry])),
    [owned],
  );

  const matchesByCatalogId = useMemo(() => {
    const map = new Map<number, CatalogCollectionMatch>();
    if (!catalog) return map;
    for (const card of catalog.cards) map.set(card.id, matchCatalogCard(card, matchIndex));
    return map;
  }, [catalog, matchIndex]);

  const catalogByRecordId = useMemo(() => {
    const map = new Map<string, CatalogCard>();
    if (!catalog) return map;
    for (const card of catalog.cards) {
      const match = matchesByCatalogId.get(card.id);
      if (match?.status === 'matched') map.set(match.record.id, card);
    }
    return map;
  }, [catalog, matchesByCatalogId]);

  const registeredCatalogIds = useMemo(() => {
    const ids = new Set<number>();
    for (const [catalogId, match] of matchesByCatalogId) {
      if (match.status === 'matched') ids.add(catalogId);
    }
    return ids;
  }, [matchesByCatalogId]);

  const ownedCatalogIds = useMemo(() => {
    const ids = new Set<number>();
    for (const [catalogId, match] of matchesByCatalogId) {
      if (match.status !== 'matched') continue;
      if ((ownedByRecordId.get(match.record.id)?.totalCopies ?? 0) > 0) ids.add(catalogId);
    }
    return ids;
  }, [matchesByCatalogId, ownedByRecordId]);

  const slotQty = useCallback(
    (recordId: string | undefined, zone: CardZone): number => {
      if (!recordId || !details) return 0;
      return (
        details.slots.find((slot) => slot.cardId === recordId && slot.zone === zone)
          ?.quantity ?? 0
      );
    },
    [details],
  );

  const filtersActive =
    Boolean(debouncedQuery.trim()) ||
    Boolean(
      filters.frame ||
        filters.type ||
        filters.attribute ||
        filters.archetype ||
        filters.level ||
        filters.atkMin ||
        filters.atkMax ||
        filters.defMin ||
        filters.defMax ||
        filters.onlyOwned,
    );

  const searchResult = useMemo(() => {
    if (!catalog) return { total: 0, cards: [] as CatalogCard[] };
    if (!filtersActive) {
      const inDeckRecordIds = new Set(details?.slots.map((slot) => slot.cardId) ?? []);
      const cards = catalog.cards
        .filter((card) => registeredCatalogIds.has(card.id))
        .sort((a, b) => {
          const aMatch = matchesByCatalogId.get(a.id);
          const bMatch = matchesByCatalogId.get(b.id);
          const aInDeck =
            aMatch?.status === 'matched' && inDeckRecordIds.has(aMatch.record.id) ? 0 : 1;
          const bInDeck =
            bMatch?.status === 'matched' && inDeckRecordIds.has(bMatch.record.id) ? 0 : 1;
          return aInDeck - bInDeck || a.name.localeCompare(b.name);
        });
      return { total: cards.length, cards: cards.slice(0, visibleCount) };
    }
    return searchCatalog(
      catalog,
      {
        query: debouncedQuery,
        frame: filters.frame || undefined,
        type: filters.type || undefined,
        attribute: filters.attribute || undefined,
        archetype: filters.archetype || undefined,
        level: parseOptionalNumber(filters.level),
        atkMin: parseOptionalNumber(filters.atkMin),
        atkMax: parseOptionalNumber(filters.atkMax),
        defMin: parseOptionalNumber(filters.defMin),
        defMax: parseOptionalNumber(filters.defMax),
        onlyOwned: filters.onlyOwned,
        ownedCatalogIds,
        codeCardIds,
        sort: filters.sort,
      },
      visibleCount,
    );
  }, [
    catalog,
    filtersActive,
    details,
    registeredCatalogIds,
    matchesByCatalogId,
    visibleCount,
    debouncedQuery,
    filters,
    ownedCatalogIds,
    codeCardIds,
  ]);

  const selectedMatch = selected ? matchesByCatalogId.get(selected.id) : undefined;
  const selectedRecord =
    selectedMatch?.status === 'matched' ? selectedMatch.record : undefined;
  const selectedOwned = selectedRecord ? ownedByRecordId.get(selectedRecord.id) : undefined;
  const currentQty = slotQty(selectedRecord?.id, targetZone);
  const otherZonesQty = selectedRecord
    ? ZONES.filter((zone) => zone !== targetZone).reduce(
        (sum, zone) => sum + slotQty(selectedRecord.id, zone),
        0,
      )
    : 0;
  const presentInDeck = selectedRecord
    ? (details?.statusByCardId[selectedRecord.id]?.present ?? 0)
    : 0;
  const neededAfter = otherZonesQty + quantity;
  const missingAfter = Math.max(0, neededAfter - presentInDeck);
  const binderCount =
    selectedOwned?.locations.find((loc) => loc.deckId === BINDER_LOCATION)?.count ?? 0;
  const otherDeckLocations =
    selectedOwned?.locations.filter(
      (loc) => loc.deckId !== BINDER_LOCATION && loc.deckId !== deckId,
    ) ?? [];
  const quantityOptions = useMemo(() => {
    const max = Math.max(MAX_COPIES_PER_ZONE, currentQty);
    return Array.from({ length: max + 1 }, (_, i) => i);
  }, [currentQty]);

  const openDetail = (card: CatalogCard, zone?: CardZone) => {
    const match = matchesByCatalogId.get(card.id);
    const nextZone =
      zone ?? (initialZone === 'SIDE' ? 'SIDE' : defaultZoneForCatalogCard(card));
    const current =
      match?.status === 'matched' ? slotQty(match.record.id, nextZone) : 0;
    setSelected(card);
    setTargetZone(nextZone);
    setQuantity(Math.max(1, current));
    setChoice('none');
    setActionError('');
    setMessage('');
  };

  const locationText = (card: CatalogCard): string => {
    const match = matchesByCatalogId.get(card.id);
    if (!match || match.status === 'new') return 'No está en tu colección';
    if (match.status === 'conflict') return 'Revisar: hay dos registros parecidos';
    const summary = ownedByRecordId.get(match.record.id);
    if (!summary) return 'Registrada, sin copias físicas';
    const parts: string[] = [`Tienes ${summary.totalCopies}`];
    const binder = summary.locations.find((loc) => loc.deckId === BINDER_LOCATION)?.count ?? 0;
    if (binder > 0) parts.push(`colección ×${binder}`);
    const status = details?.statusByCardId[match.record.id];
    if (status) {
      parts.push(
        `este mazo ${status.present}/${status.needed} presentes` +
          (status.needed > status.present
            ? `, faltan ${status.needed - status.present}`
            : ''),
      );
    }
    for (const loc of summary.locations) {
      if (loc.deckId === BINDER_LOCATION || loc.deckId === deckId) continue;
      parts.push(`${loc.label} ×${loc.count}`);
    }
    if (summary.totalCopies === 0) parts.push('sin copias físicas');
    return parts.join(' · ');
  };

  const confirmAdd = async () => {
    if (!selected || busy) return;
    setBusy(true);
    setActionError('');
    setMessage('');
    try {
      if (selectedMatch?.status === 'conflict') {
        throw new Error(
          'Esta carta casa con dos registros de tu colección. Revisa esos registros antes de agregarla para no mover copias de la carta equivocada.',
        );
      }
      if (selectedMatch?.status === 'matched') {
        let action: CopyAction = { type: 'none' };
        if (choice === 'binder') {
          action = { type: 'pull-from-binder', count: Math.min(binderCount, missingAfter) };
        } else if (choice === 'create') {
          action = { type: 'add-new-copies', count: missingAfter };
        } else if (choice.startsWith('deck:')) {
          const fromDeckId = choice.slice('deck:'.length);
          const available =
            otherDeckLocations.find((loc) => loc.deckId === fromDeckId)?.count ?? 0;
          action = {
            type: 'move-from-deck',
            fromDeckId,
            count: Math.min(available, missingAfter),
          };
        }
        const result = await setDeckSlot(
          deckId,
          selectedMatch.record.id,
          targetZone,
          quantity,
          action,
        );
        const moved =
          result.pulledFromBinder + result.movedFromDeck + result.createdInDeck;
        setMessage(
          quantity === 0
            ? `Se quitó de ${CARD_ZONE_LABELS[targetZone]}.` +
                (result.releasedToBinder > 0
                  ? ` ${result.releasedToBinder} copia(s) regresaron a tu colección.`
                  : '')
            : `Quedó en ${quantity} copia(s) en ${CARD_ZONE_LABELS[targetZone]}.` +
                (moved > 0 ? ` Se pusieron ${moved} copia(s) físicas en este mazo.` : '') +
                (result.releasedToBinder > 0
                  ? ` ${result.releasedToBinder} copia(s) regresaron a tu colección.`
                  : ''),
        );
      } else {
        if (quantity <= 0) {
          throw new Error('Elige al menos 1 copia para agregarla al mazo.');
        }
        await addNewCardToDeck({
          deckId,
          zone: targetZone,
          quantity,
          name: selected.name,
          aliases: selected.nameEs ? [selected.nameEs] : [],
          defaultZone: defaultZoneForCatalogCard(selected),
          physicalCopies: choice === 'create' ? quantity : 0,
        });
        setMessage(
          choice === 'create'
            ? `Se agregó a ${CARD_ZONE_LABELS[targetZone]} y se registraron ${quantity} copia(s) físicas en este mazo.`
            : `Se agregó solo a la lista de ${CARD_ZONE_LABELS[targetZone]}, sin copias físicas.`,
        );
      }
      await refreshOwnedAndDeck();
      onChanged();
    } catch (err) {
      setActionError(errorMessage(err, 'No se pudo agregar la carta.'));
    } finally {
      setBusy(false);
    }
  };

  const zoneCount = (zone: CardZone): number => {
    if (!details) return 0;
    if (zone === 'MAIN') return details.validity.mainCount;
    if (zone === 'EXTRA') return details.validity.extraCount;
    return details.validity.sideCount;
  };

  const activeSlots = (details?.slots ?? [])
    .filter((slot) => slot.zone === activeZone)
    .sort((a, b) =>
      (details?.cardsById[a.cardId]?.name ?? '').localeCompare(
        details?.cardsById[b.cardId]?.name ?? '',
      ),
    );

  const inputClass =
    'min-h-11 rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-slate-100 outline-none focus:border-amber-400';
  const labelClass = 'flex flex-col gap-1 text-xs font-semibold text-slate-300';

  return createPortal(
    <div
      className="fixed inset-0 z-50 bg-black/85 flex items-stretch sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Crear mazo con catálogo"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-6xl h-[100dvh] sm:h-auto sm:max-h-[calc(100dvh-2rem)] overflow-y-auto bg-slate-950 border border-cyan-500/30 sm:rounded-3xl p-4 flex flex-col gap-4 text-slate-100">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-black">Crear con catálogo</h2>
            <p className="text-xs text-slate-400">
              {details ? `${details.deck.name} · ` : ''}
              Máximo {MAX_COPIES_PER_ZONE} copias por sección. Nada se mueve ni se crea
              sin que lo elijas.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar creador de mazos"
            className="min-w-11 min-h-11 rounded-xl bg-slate-900 border border-slate-700 flex items-center justify-center"
          >
            <CloseIcon className="w-5 h-5" />
          </button>
        </div>

        <label className="flex items-start gap-3 rounded-2xl border border-slate-800 bg-slate-900/70 p-3 text-sm">
          <input
            type="checkbox"
            checked={illustrationsEnabled}
            onChange={(e) => {
              setIllustrationsEnabled(e.target.checked);
              saveOnlineIllustrationsEnabled(e.target.checked);
            }}
            className="mt-1 h-5 w-5 shrink-0"
          />
          <span>
            <span className="font-bold">Ilustraciones en línea</span>
            <span className="block text-xs text-slate-400">
              Requiere internet. Tu foto propia siempre va primero; sin foto se muestra la
              ilustración del catálogo y queda guardada solo si la ves o está en un mazo.
              Sin internet se ve la ficha con nombre y datos.
            </span>
          </span>
        </label>

        {loading && <p className="text-sm text-slate-300">Cargando catálogo...</p>}

        {!loading && loadError && (
          <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 flex flex-col gap-3">
            <p className="text-sm text-amber-100">{loadError}</p>
            <p className="text-xs text-slate-300">
              El editor normal sigue funcionando. Para instalar el catálogo, genera
              card_catalog.json en tu máquina y vuelve a desplegar la app.
            </p>
            <button
              type="button"
              onClick={() => void loadAll(true)}
              className="min-h-11 self-start px-4 rounded-xl bg-amber-500 text-slate-950 font-black"
            >
              Reintentar
            </button>
          </div>
        )}

        {catalog && details && (
          <>
            <section aria-label="Vista del mazo" className="flex flex-col gap-2">
              <div className="grid grid-cols-3 gap-2" role="tablist" aria-label="Secciones del mazo">
                {ZONES.map((zone) => (
                  <button
                    key={zone}
                    type="button"
                    role="tab"
                    aria-selected={activeZone === zone}
                    onClick={() => setActiveZone(zone)}
                    className={`min-h-11 rounded-xl px-2 text-xs font-black border ${
                      activeZone === zone
                        ? 'bg-amber-500 text-slate-950 border-amber-300'
                        : 'bg-slate-900 text-slate-300 border-slate-700'
                    }`}
                  >
                    {CARD_ZONE_LABELS[zone]} ({zoneCount(zone)}
                    {zone === 'MAIN' ? '/40 mín.' : '/15'})
                  </button>
                ))}
              </div>
              <p className="text-xs text-slate-400">
                {details.validity.readyToPlay
                  ? 'Listo para jugar según las reglas actuales.'
                  : details.validity.violations[0] ?? 'Todavía no está listo para jugar.'}
              </p>
              {activeSlots.length === 0 ? (
                <p className="text-xs text-slate-500">
                  {CARD_ZONE_LABELS[activeZone]} vacío. Busca una carta abajo para agregarla.
                </p>
              ) : (
                <div className="grid grid-cols-4 sm:grid-cols-6 lg:grid-cols-8 gap-2">
                  {activeSlots.map((slot) => {
                    const record = details.cardsById[slot.cardId];
                    const catalogCard = catalogByRecordId.get(slot.cardId);
                    const status = details.statusByCardId[slot.cardId];
                    const missing = status
                      ? Math.max(0, status.needed - status.present)
                      : 0;
                    return (
                      <button
                        key={`${slot.cardId}:${slot.zone}`}
                        type="button"
                        disabled={!catalogCard}
                        onClick={() => catalogCard && openDetail(catalogCard, slot.zone)}
                        className="relative aspect-[59/86] rounded-lg text-left disabled:opacity-80"
                        aria-label={`${record?.name ?? 'Carta'} ×${slot.quantity} en ${CARD_ZONE_LABELS[slot.zone]}`}
                      >
                        {catalogCard ? (
                          <CatalogArt
                            card={catalogCard}
                            recordId={slot.cardId}
                            hasOwnPhoto={ownedByRecordId.get(slot.cardId)?.hasMedia ?? false}
                            illustrationsEnabled={illustrationsEnabled}
                          />
                        ) : (
                          <CardThumb
                            cardId={slot.cardId}
                            alt={record?.name ?? 'Carta'}
                            className="w-full h-full"
                          />
                        )}
                        <span className="absolute right-1 top-1 rounded-md bg-black/80 px-1.5 py-0.5 text-[11px] font-black text-amber-200">
                          ×{slot.quantity}
                        </span>
                        <span
                          className={`absolute left-1 bottom-1 rounded-md px-1.5 py-0.5 text-[10px] font-bold ${
                            missing > 0
                              ? 'bg-rose-950/90 text-rose-200'
                              : 'bg-emerald-950/90 text-emerald-200'
                          }`}
                        >
                          {status ? `${status.present}/${status.needed} físicas` : 'Sin estado'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>

            <section aria-label="Buscar en el catálogo" className="flex flex-col gap-3">
              <label className={labelClass}>
                Buscar por nombre en español o inglés, código de carta o passcode
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Ej. Ash, Guerrero Regénesis, SR14-SP042"
                  className={inputClass}
                />
              </label>

              <details className="rounded-2xl border border-slate-800 bg-slate-900/60 p-3">
                <summary className="min-h-11 flex items-center cursor-pointer font-bold text-sm">
                  Filtros
                </summary>
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-2">
                  <label className={labelClass}>
                    Tipo de carta
                    <select
                      value={filters.frame}
                      onChange={(e) => setFilters({ ...filters, frame: e.target.value })}
                      className={inputClass}
                    >
                      <option value="">Todos</option>
                      {catalog.frames.map((frame) => (
                        <option key={frame} value={frame}>
                          {catalogFrameLabel(frame)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className={labelClass}>
                    Tipo exacto
                    <select
                      value={filters.type}
                      onChange={(e) => setFilters({ ...filters, type: e.target.value })}
                      className={inputClass}
                    >
                      <option value="">Todos</option>
                      {catalog.types.map((type) => (
                        <option key={type} value={type}>
                          {type}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className={labelClass}>
                    Atributo
                    <select
                      value={filters.attribute}
                      onChange={(e) =>
                        setFilters({ ...filters, attribute: e.target.value })
                      }
                      className={inputClass}
                    >
                      <option value="">Todos</option>
                      {catalog.attributes.map((attribute) => (
                        <option key={attribute} value={attribute}>
                          {catalogAttributeLabel(attribute)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className={labelClass}>
                    Nivel / Rango / Enlace
                    <select
                      value={filters.level}
                      onChange={(e) => setFilters({ ...filters, level: e.target.value })}
                      className={inputClass}
                    >
                      <option value="">Todos</option>
                      {Array.from({ length: 13 }, (_, i) => i + 1).map((level) => (
                        <option key={level} value={level}>
                          {level}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className={`${labelClass} col-span-2`}>
                    Arquetipo
                    <input
                      value={filters.archetype}
                      onChange={(e) =>
                        setFilters({ ...filters, archetype: e.target.value })
                      }
                      list="duel-vault-archetypes"
                      placeholder="Escribe o elige"
                      className={inputClass}
                    />
                    <datalist id="duel-vault-archetypes">
                      {catalog.archetypes.map((archetype) => (
                        <option key={archetype} value={archetype} />
                      ))}
                    </datalist>
                  </label>
                  <label className={labelClass}>
                    ATK mínimo
                    <input
                      type="number"
                      inputMode="numeric"
                      value={filters.atkMin}
                      onChange={(e) => setFilters({ ...filters, atkMin: e.target.value })}
                      className={inputClass}
                    />
                  </label>
                  <label className={labelClass}>
                    ATK máximo
                    <input
                      type="number"
                      inputMode="numeric"
                      value={filters.atkMax}
                      onChange={(e) => setFilters({ ...filters, atkMax: e.target.value })}
                      className={inputClass}
                    />
                  </label>
                  <label className={labelClass}>
                    DEF mínima
                    <input
                      type="number"
                      inputMode="numeric"
                      value={filters.defMin}
                      onChange={(e) => setFilters({ ...filters, defMin: e.target.value })}
                      className={inputClass}
                    />
                  </label>
                  <label className={labelClass}>
                    DEF máxima
                    <input
                      type="number"
                      inputMode="numeric"
                      value={filters.defMax}
                      onChange={(e) => setFilters({ ...filters, defMax: e.target.value })}
                      className={inputClass}
                    />
                  </label>
                  <label className={labelClass}>
                    Ordenar por
                    <select
                      value={filters.sort}
                      onChange={(e) =>
                        setFilters({ ...filters, sort: e.target.value as CatalogSort })
                      }
                      className={inputClass}
                    >
                      <option value="name">Nombre</option>
                      <option value="atk">ATK mayor</option>
                      <option value="def">DEF mayor</option>
                      <option value="level">Nivel mayor</option>
                    </select>
                  </label>
                  <label className="flex items-center gap-2 text-sm font-semibold text-slate-200 pt-5">
                    <input
                      type="checkbox"
                      checked={filters.onlyOwned}
                      onChange={(e) =>
                        setFilters({ ...filters, onlyOwned: e.target.checked })
                      }
                      className="h-5 w-5"
                    />
                    Solo las que tengo
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setFilters(EMPTY_FILTERS);
                      setQuery('');
                    }}
                    className="min-h-11 self-end rounded-xl bg-slate-900 border border-slate-700 px-3 font-bold"
                  >
                    Limpiar búsqueda y filtros
                  </button>
                </div>
              </details>

              <p className="text-xs text-slate-400" role="status">
                {filtersActive
                  ? `${searchResult.total} resultado(s). Se muestran ${searchResult.cards.length}.`
                  : searchResult.total > 0
                    ? `Tus cartas registradas que están en el catálogo (${searchResult.total}). Busca para ver todo el catálogo.`
                    : 'Busca una carta para empezar. Verla no la agrega a tu colección.'}
              </p>

              {searchResult.cards.length === 0 ? (
                <p className="rounded-2xl border border-slate-800 p-4 text-sm text-slate-300">
                  No hay cartas con esa búsqueda y filtros. Prueba con menos filtros o con
                  el nombre en el otro idioma.
                </p>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
                  {searchResult.cards.map((card) => {
                    const match = matchesByCatalogId.get(card.id);
                    const record = match?.status === 'matched' ? match.record : undefined;
                    return (
                      <button
                        key={card.id}
                        type="button"
                        onClick={() => openDetail(card)}
                        className="rounded-2xl border border-slate-800 bg-slate-900/70 p-2 text-left flex flex-col gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
                      >
                        <span className="relative block aspect-[59/86]">
                          <CatalogArt
                            card={card}
                            recordId={record?.id}
                            hasOwnPhoto={
                              record ? (ownedByRecordId.get(record.id)?.hasMedia ?? false) : false
                            }
                            illustrationsEnabled={illustrationsEnabled}
                          />
                        </span>
                        <span className="font-bold text-sm leading-tight">
                          {catalogDisplayName(card)}
                        </span>
                        {card.nameEs && (
                          <span className="text-[11px] text-slate-400 leading-tight">
                            {card.name}
                          </span>
                        )}
                        <span className="flex flex-wrap gap-1">
                          {ZONES.map((zone) => {
                            const qty = slotQty(record?.id, zone);
                            return qty > 0 ? (
                              <span
                                key={zone}
                                className="rounded-md bg-amber-500/15 border border-amber-500/40 px-1.5 py-0.5 text-[10px] font-bold text-amber-200"
                              >
                                {CARD_ZONE_LABELS[zone]} ×{qty}
                              </span>
                            ) : null;
                          })}
                        </span>
                        <span className="text-[11px] leading-snug text-slate-300">
                          {locationText(card)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {searchResult.total > searchResult.cards.length && (
                <button
                  type="button"
                  onClick={() => setVisibleCount((count) => count + PAGE_SIZE)}
                  className="min-h-11 rounded-xl bg-slate-900 border border-slate-700 font-bold"
                >
                  Mostrar más ({searchResult.total - searchResult.cards.length} restantes)
                </button>
              )}
            </section>

            {selected && (
              <section
                aria-label={`Ficha de ${catalogDisplayName(selected)}`}
                className="rounded-3xl border border-amber-500/40 bg-slate-900/80 p-4 flex flex-col gap-4"
              >
                <div className="flex flex-col sm:flex-row gap-4">
                  <div className="w-40 shrink-0 aspect-[59/86] self-center sm:self-start">
                    <CatalogArt
                      card={selected}
                      recordId={selectedRecord?.id}
                      hasOwnPhoto={selectedOwned?.hasMedia ?? false}
                      illustrationsEnabled={illustrationsEnabled}
                    />
                  </div>
                  <div className="flex-1 min-w-0 flex flex-col gap-2">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <h3 className="text-lg font-black leading-tight">
                          {catalogDisplayName(selected)}
                        </h3>
                        {selected.nameEs && (
                          <p className="text-xs text-slate-400">{selected.name}</p>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => setSelected(null)}
                        aria-label="Cerrar ficha"
                        className="min-w-11 min-h-11 rounded-xl bg-slate-950 border border-slate-700 flex items-center justify-center shrink-0"
                      >
                        <CloseIcon className="w-5 h-5" />
                      </button>
                    </div>
                    <p className="text-xs text-slate-300">
                      {catalogFrameLabel(selected.frame)}
                      {selected.race ? ` · ${selected.race}` : ''}
                      {selected.attribute
                        ? ` · ${catalogAttributeLabel(selected.attribute)}`
                        : ''}
                      {catalogLevelLabel(selected)
                        ? ` · ${catalogLevelLabel(selected)}`
                        : ''}
                      {selected.archetype ? ` · Arquetipo: ${selected.archetype}` : ''}
                    </p>
                    {(selected.atk !== null || selected.def !== null) && (
                      <p className="text-sm font-bold tabular-nums text-amber-200">
                        ATK {formatCatalogStat(selected.atk)} / DEF{' '}
                        {formatCatalogStat(selected.def)}
                      </p>
                    )}
                    {selected.linkmarkers && selected.linkmarkers.length > 0 && (
                      <p className="text-xs text-slate-400">
                        Flechas de enlace: {selected.linkmarkers.join(', ')}
                      </p>
                    )}
                    <p className="text-xs text-slate-500">Passcode: {selected.id}</p>
                    <p className="text-sm leading-relaxed text-slate-200 whitespace-pre-line">
                      {selected.desc}
                    </p>
                    <p className="rounded-xl bg-slate-950 border border-slate-800 p-3 text-xs text-slate-200">
                      <span className="font-bold">Dónde está: </span>
                      {locationText(selected)}
                    </p>
                    {selectedMatch?.status === 'conflict' && (
                      <p className="text-sm font-semibold text-rose-300" role="alert">
                        Hay dos registros parecidos en tu colección (
                        {selectedMatch.records.map((record) => record.name).join(' / ')}).
                        Revisa esos registros antes de agregarla.
                      </p>
                    )}
                  </div>
                </div>

                <div className="grid sm:grid-cols-2 gap-4">
                  <ZoneSelector
                    options={ZONES}
                    value={targetZone}
                    onChange={(zone) => {
                      setTargetZone(zone);
                      const current = slotQty(selectedRecord?.id, zone);
                      setQuantity(Math.max(1, current));
                      setChoice('none');
                    }}
                    label="Sección destino"
                  />
                  <div className="flex flex-col gap-1.5">
                    <span className="font-semibold text-slate-300 text-sm">
                      Total en {CARD_ZONE_LABELS[targetZone]} (máx. {MAX_COPIES_PER_ZONE})
                    </span>
                    <div className="flex flex-wrap gap-1.5" role="group" aria-label="Cantidad total en la sección">
                      {quantityOptions.map((option) => (
                        <button
                          key={option}
                          type="button"
                          aria-pressed={quantity === option}
                          onClick={() => {
                            setQuantity(option);
                            setChoice('none');
                          }}
                          className={`min-w-11 min-h-11 px-3 rounded-lg font-black ${
                            quantity === option
                              ? 'bg-amber-500 text-slate-950'
                              : 'bg-slate-800 text-slate-200'
                          }`}
                        >
                          {option}
                        </button>
                      ))}
                    </div>
                    <p className="text-xs text-slate-400">
                      Ya hay {currentQty} en esta sección; puedes dejar hasta{' '}
                      {Math.max(0, MAX_COPIES_PER_ZONE - currentQty)} más sin pasar de{' '}
                      {MAX_COPIES_PER_ZONE}. Lo de otras secciones no resta.
                    </p>
                  </div>
                </div>

                <fieldset className="flex flex-col gap-2">
                  <legend className="font-semibold text-slate-200 text-sm">
                    Copias físicas
                  </legend>
                  <p className="text-xs text-slate-400">
                    Con ese total, este mazo necesitará {neededAfter} copia(s) física(s),
                    ya tiene {presentInDeck} y faltarían {missingAfter}.
                  </p>
                  <label className="flex items-start gap-2 rounded-xl border border-slate-800 bg-slate-950 p-3 text-sm">
                    <input
                      type="radio"
                      name="catalog-physical-choice"
                      checked={choice === 'none'}
                      onChange={() => setChoice('none')}
                      className="mt-1 h-5 w-5"
                    />
                    <span>
                      Solo cambiar la lista
                      <span className="block text-xs text-slate-400">
                        No mueve ni crea copias físicas. Si faltan, quedará marcada como
                        faltante.
                      </span>
                    </span>
                  </label>

                  {selectedMatch?.status === 'matched' && binderCount > 0 && missingAfter > 0 && (
                    <label className="flex items-start gap-2 rounded-xl border border-slate-800 bg-slate-950 p-3 text-sm">
                      <input
                        type="radio"
                        name="catalog-physical-choice"
                        checked={choice === 'binder'}
                        onChange={() => setChoice('binder')}
                        className="mt-1 h-5 w-5"
                      />
                      <span>
                        Traer {Math.min(binderCount, missingAfter)} desde tu colección
                        <span className="block text-xs text-slate-400">
                          Hay {binderCount} en tu colección.
                        </span>
                      </span>
                    </label>
                  )}

                  {selectedMatch?.status === 'matched' &&
                    missingAfter > 0 &&
                    otherDeckLocations.map((loc) => (
                      <label
                        key={loc.deckId}
                        className="flex items-start gap-2 rounded-xl border border-slate-800 bg-slate-950 p-3 text-sm"
                      >
                        <input
                          type="radio"
                          name="catalog-physical-choice"
                          checked={choice === `deck:${loc.deckId}`}
                          onChange={() => setChoice(`deck:${loc.deckId}`)}
                          className="mt-1 h-5 w-5"
                        />
                        <span>
                          Mover {Math.min(loc.count, missingAfter)} desde {loc.label}
                          <span className="block text-xs text-amber-200">
                            Hay {loc.count} ahí. Ese mazo quedará faltante de esta carta.
                          </span>
                        </span>
                      </label>
                    ))}

                  {((selectedMatch?.status === 'matched' && missingAfter > 0) ||
                    selectedMatch?.status === 'new') && (
                    <label className="flex items-start gap-2 rounded-xl border border-slate-800 bg-slate-950 p-3 text-sm">
                      <input
                        type="radio"
                        name="catalog-physical-choice"
                        checked={choice === 'create'}
                        onChange={() => setChoice('create')}
                        className="mt-1 h-5 w-5"
                      />
                      <span>
                        Registrar{' '}
                        {selectedMatch?.status === 'new' ? quantity : missingAfter} copia(s)
                        nueva(s) en este mazo
                        <span className="block text-xs text-slate-400">
                          Úsalo solo si de verdad tienes esas copias físicas.
                        </span>
                      </span>
                    </label>
                  )}
                </fieldset>

                {actionError && (
                  <p className="text-sm font-semibold text-rose-300" role="alert">
                    {actionError}
                  </p>
                )}
                {message && (
                  <p className="text-sm font-semibold text-emerald-300" role="status">
                    {message}
                  </p>
                )}

                <button
                  type="button"
                  disabled={busy || selectedMatch?.status === 'conflict'}
                  onClick={() => void confirmAdd()}
                  className="min-h-12 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-black"
                >
                  {busy
                    ? 'Guardando...'
                    : quantity === 0
                      ? `Quitar de ${CARD_ZONE_LABELS[targetZone]}`
                      : `Guardar en ${CARD_ZONE_LABELS[targetZone]}`}
                </button>
              </section>
            )}
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
