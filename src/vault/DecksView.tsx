import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  createDeck,
  deleteDeck,
  getDeckDetails,
  listDecksWithSummaries,
  renameDeck,
  setDeckSlot,
  type DeckSummaryItem,
} from '../core/db';
import { MIN_MAIN_DECK_CARDS } from '../core/types';
import { AppTopBar } from '../shell/AppTopBar';
import { DeckStackIcon, PlusIcon } from '../shell/Icons';
import { DeckEditor } from './DeckEditor';
import { DECK_IMPORT_EXAMPLE, importDecks, parseDeckImportJson } from './deckImport';
import {
  ModalOverlay,
  SortSelect,
  errorMessage,
  readStoredSortOrder,
  sortByOrder,
  storeSortOrder,
  type SortOrder,
} from './vaultShared';

interface DecksViewProps {
  syncVersion: number;
  onDataChanged: () => void;
  onOpenMenu: () => void;
  hasAlertDot?: boolean;
}

/**
 * Badge de estado del mazo (ítems 15 y 17). "Listo para jugar" exige
 * `validity.readyToPlay` (mínimo 40 en Main y sin violaciones) Y todas las
 * copias físicas presentes; Extra y Side no tienen mínimo.
 */
function getDeckStatus(item: DeckSummaryItem): { label: string; className: string } {
  const { validity, missingPhysicalCount, totalNeededCount } = item;
  if (totalNeededCount === 0) {
    return { label: 'Vacío', className: 'bg-slate-800 text-slate-300 border border-slate-700' };
  }
  if (validity.mainCount < MIN_MAIN_DECK_CARDS) {
    const missing = MIN_MAIN_DECK_CARDS - validity.mainCount;
    return {
      label: `Faltan ${missing} para las ${MIN_MAIN_DECK_CARDS} del Main`,
      className: 'bg-amber-500/20 text-amber-300 border border-amber-400/30',
    };
  }
  if (missingPhysicalCount > 0) {
    return {
      label: `Faltan ${missingPhysicalCount} copias físicas`,
      className: 'bg-amber-500/20 text-amber-300 border border-amber-400/30',
    };
  }
  if (validity.readyToPlay) {
    return {
      label: 'Listo para jugar',
      className: 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/30',
    };
  }
  return {
    label: 'No listo para jugar',
    className: 'bg-rose-500/20 text-rose-300 border border-rose-400/30',
  };
}

/** Gradientes propios de la caja de deck; el tono sale del nombre. */
const DECK_BOX_GRADIENTS = [
  'from-cyan-500/35 via-slate-900 to-slate-950',
  'from-amber-500/35 via-slate-900 to-slate-950',
  'from-violet-500/35 via-slate-900 to-slate-950',
  'from-emerald-500/35 via-slate-900 to-slate-950',
  'from-rose-500/35 via-slate-900 to-slate-950',
  'from-sky-500/35 via-slate-900 to-slate-950',
] as const;

function deckBoxGradient(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  }
  return DECK_BOX_GRADIENTS[hash % DECK_BOX_GRADIENTS.length] ?? DECK_BOX_GRADIENTS[0];
}

export function DecksView({
  syncVersion,
  onDataChanged,
  onOpenMenu,
  hasAlertDot = false,
}: DecksViewProps) {
  const [decks, setDecks] = useState<DeckSummaryItem[]>([]);
  const [sortOrder, setSortOrder] = useState<SortOrder>(() =>
    readStoredSortOrder('duel-vault-decks-sort'),
  );
  const sortedDecks = useMemo(
    () =>
      sortByOrder(decks, sortOrder, (item) => ({
        name: item.deck.name,
        createdAt: item.deck.createdAt,
        updatedAt: item.deck.updatedAt,
      })),
    [decks, sortOrder],
  );
  const [selectedDeckId, setSelectedDeckId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [createError, setCreateError] = useState('');
  const [creating, setCreating] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const [importError, setImportError] = useState('');
  const [importMsg, setImportMsg] = useState('');
  const [importing, setImporting] = useState(false);
  const [menuDeck, setMenuDeck] = useState<DeckSummaryItem | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [renameDraft, setRenameDraft] = useState('');
  const [menuMsg, setMenuMsg] = useState('');
  const [menuBusy, setMenuBusy] = useState(false);
  const longPressTimer = useRef<number | null>(null);
  const longPressFired = useRef(false);
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(new Set());
  const [confirmDeleteSelected, setConfirmDeleteSelected] = useState(false);
  const selectionMode = selectedIds.size > 0;

  const toggleSelected = (deckId: string) => {
    setConfirmDeleteSelected(false);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(deckId)) next.delete(deckId);
      else next.add(deckId);
      return next;
    });
  };

  const buildDecksJson = async (items: DeckSummaryItem[]): Promise<string> => {
    const mazos = [];
    for (const item of items) {
      const details = await getDeckDetails(item.deck.id);
      const zoneCards = (zone: string) =>
        details.slots
          .filter((slot) => slot.zone === zone)
          .map((slot) => ({
            nombre: details.cardsById[slot.cardId]?.name ?? slot.cardId,
            cantidad: slot.quantity,
          }));
      mazos.push({
        nombre: item.deck.name,
        main: zoneCards('MAIN'),
        extra: zoneCards('EXTRA'),
        side: zoneCards('SIDE'),
      });
    }
    return JSON.stringify(
      { formato: 'duel-vault-deck', version: 1, copiasFisicas: 'coleccion', mazos },
      null,
      2,
    );
  };

  const copyOrDownloadJson = async (json: string, fileName: string): Promise<string> => {
    try {
      await navigator.clipboard.writeText(json);
      return 'JSON copiado al portapapeles.';
    } catch {
      const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      a.click();
      URL.revokeObjectURL(url);
      return 'JSON descargado.';
    }
  };

  const handleExportSelected = async () => {
    if (menuBusy || selectedIds.size === 0) return;
    setMenuBusy(true);
    try {
      const items = decks.filter((d) => selectedIds.has(d.deck.id));
      const json = await buildDecksJson(items);
      setMenuMsg(await copyOrDownloadJson(json, 'mazos-duel-vault.json'));
    } catch (err) {
      setMenuMsg(errorMessage(err, 'No se pudieron exportar los mazos.'));
    } finally {
      setMenuBusy(false);
    }
  };

  const handleDeleteSelected = async () => {
    if (menuBusy || selectedIds.size === 0) return;
    setMenuBusy(true);
    try {
      for (const deckId of selectedIds) await deleteDeck(deckId);
      setSelectedIds(new Set());
      setConfirmDeleteSelected(false);
      await loadDecks();
      onDataChanged();
    } catch (err) {
      setMenuMsg(errorMessage(err, 'No se pudieron eliminar los mazos.'));
    } finally {
      setMenuBusy(false);
    }
  };

  const openDeckMenu = (item: DeckSummaryItem) => {
    setMenuDeck(item);
    setConfirmDelete(false);
    setRenameDraft(item.deck.name);
    setMenuMsg('');
  };

  const startLongPress = (item: DeckSummaryItem) => {
    longPressFired.current = false;
    if (longPressTimer.current) window.clearTimeout(longPressTimer.current);
    longPressTimer.current = window.setTimeout(() => {
      longPressFired.current = true;
      navigator.vibrate?.(30);
      if (selectedIds.size > 0) toggleSelected(item.deck.id);
      else openDeckMenu(item);
    }, 500);
  };

  const cancelLongPress = () => {
    if (longPressTimer.current) window.clearTimeout(longPressTimer.current);
    longPressTimer.current = null;
  };

  const refreshAfterMenuAction = async (msg: string) => {
    setMenuMsg(msg);
    await loadDecks();
    onDataChanged();
  };

  const handleDeleteDeck = async () => {
    if (!menuDeck || menuBusy) return;
    setMenuBusy(true);
    try {
      await deleteDeck(menuDeck.deck.id);
      setMenuDeck(null);
      await loadDecks();
      onDataChanged();
    } catch (err) {
      setMenuMsg(errorMessage(err, 'No se pudo eliminar el mazo.'));
    } finally {
      setMenuBusy(false);
    }
  };

  const handleRenameDeck = async () => {
    if (!menuDeck || menuBusy || !renameDraft.trim()) return;
    setMenuBusy(true);
    try {
      await renameDeck(menuDeck.deck.id, renameDraft);
      await refreshAfterMenuAction(`Mazo renombrado a "${renameDraft.trim()}".`);
      setMenuDeck(null);
    } catch (err) {
      setMenuMsg(errorMessage(err, 'No se pudo renombrar el mazo.'));
    } finally {
      setMenuBusy(false);
    }
  };

  const handleDuplicateDeck = async () => {
    if (!menuDeck || menuBusy) return;
    setMenuBusy(true);
    try {
      const details = await getDeckDetails(menuDeck.deck.id);
      const base = `${menuDeck.deck.name} (copia)`;
      let name = base;
      let n = 2;
      const names = new Set(decks.map((d) => d.deck.name.toLowerCase()));
      while (names.has(name.toLowerCase())) name = `${base} ${n++}`;
      const created = await createDeck(name);
      for (const slot of details.slots) {
        await setDeckSlot(created.id, slot.cardId, slot.zone, slot.quantity, { type: 'none' });
      }
      await refreshAfterMenuAction(
        `Se duplicó como "${name}" (solo la lista; las copias físicas no se mueven).`,
      );
      setMenuDeck(null);
    } catch (err) {
      setMenuMsg(errorMessage(err, 'No se pudo duplicar el mazo.'));
    } finally {
      setMenuBusy(false);
    }
  };

  const handleExportDeck = async () => {
    if (!menuDeck || menuBusy) return;
    setMenuBusy(true);
    try {
      const json = await buildDecksJson([menuDeck]);
      setMenuMsg(await copyOrDownloadJson(json, `${menuDeck.deck.name}.json`));
    } catch (err) {
      setMenuMsg(errorMessage(err, 'No se pudo exportar el mazo.'));
    } finally {
      setMenuBusy(false);
    }
  };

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
        onOpenMenu={onOpenMenu}
        hasAlertDot={hasAlertDot}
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
    if (creating) return;
    setCreating(true);
    setCreateError('');
    try {
      const created = await createDeck(newName);
      setCreateOpen(false);
      setNewName('');
      await loadDecks();
      onDataChanged();
      setSelectedDeckId(created.id);
    } catch (err) {
      setCreateError(errorMessage(err, 'No se pudo crear el mazo.'));
    } finally {
      setCreating(false);
    }
  };

  const handleImport = async () => {
    if (importing) return;
    setImporting(true);
    setImportError('');
    setImportMsg('');
    try {
      const result = await importDecks(parseDeckImportJson(importText));
      setImportMsg(
        `Se importaron ${result.deckNames.length} mazo(s): ${result.deckNames.join(', ')} (${result.cardCount} cartas en total).`,
      );
      setImportText('');
      await loadDecks();
      onDataChanged();
    } catch (err) {
      setImportError(errorMessage(err, 'No se pudo importar el JSON.'));
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 cyber-arena-bg cyber-hex-mesh w-full overflow-hidden">
      <AppTopBar
        title="Mis Mazos"
        subtitle={`${decks.length} mazos guardados`}
        onOpenMenu={onOpenMenu}
        hasAlertDot={hasAlertDot}
        rightSlot={
          <span className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              if (selectionMode) setSelectedIds(new Set());
              else if (decks[0]) setSelectedIds(new Set([decks[0].deck.id]));
            }}
            className="min-h-10 px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 hover:border-amber-400/60 text-slate-100 text-xs font-bold"
          >
            {selectionMode ? 'Cancelar' : 'Seleccionar'}
          </button>
          <button
            type="button"
            onClick={() => {
              setImportError('');
              setImportMsg('');
              setImportOpen(true);
            }}
            className="min-h-10 px-3 py-2 rounded-xl bg-slate-900 border border-cyan-500/40 hover:border-cyan-300 text-cyan-100 text-xs font-bold"
          >
            Importar
          </button>
          <button
            type="button"
            onClick={() => {
              setNewName('');
              setCreateError('');
              setCreateOpen(true);
            }}
            className="min-h-10 px-3 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold flex items-center gap-1.5"
          >
            <PlusIcon className="w-3.5 h-3.5" />
            <span>Nuevo mazo</span>
          </button>
          </span>
        }
      />

      <div className="shrink-0 px-4 pt-3 [--safe-pl:1rem] [--safe-pr:1rem] safe-pl safe-pr">
        <div className="max-w-5xl mx-auto flex justify-end">
          <SortSelect
            value={sortOrder}
            label="Ordenar mazos"
            onChange={(order) => {
              setSortOrder(order);
              storeSortOrder('duel-vault-decks-sort', order);
            }}
          />
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 [--safe-pb:2rem] [--safe-pl:1rem] [--safe-pr:1rem] safe-pl safe-pr">
        <div className="max-w-5xl mx-auto grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 content-start">
          {decks.length === 0 && (
            <div className="col-span-full text-center py-12 text-xs text-slate-400">
              Crea tu primer mazo para armar tu decklist ideal y rastrear cartas físicas compartidas.
            </div>
          )}

          {sortedDecks.map((item) => {
            const { deck, validity, missingPhysicalCount, presentPhysicalCount, totalNeededCount } =
              item;
            const status = getDeckStatus(item);
            return (
              <button
                key={deck.id}
                type="button"
                onClick={() => {
                  if (longPressFired.current) {
                    longPressFired.current = false;
                    return;
                  }
                  if (selectionMode) toggleSelected(deck.id);
                  else setSelectedDeckId(deck.id);
                }}
                onPointerDown={() => startLongPress(item)}
                onPointerUp={cancelLongPress}
                onPointerLeave={cancelLongPress}
                onPointerCancel={cancelLongPress}
                onContextMenu={(e) => {
                  e.preventDefault();
                  openDeckMenu(item);
                }}
                aria-label={`Abrir mazo ${deck.name}. ${status.label}. Físicas presentes ${presentPhysicalCount} de ${totalNeededCount}.`}
                className={`cyber-card group relative text-left rounded-2xl overflow-hidden flex flex-col h-full active:scale-[0.99] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300 ${
                  selectedIds.has(deck.id)
                    ? 'border-2 border-amber-400 ring-2 ring-amber-400/50'
                    : 'hover:border-cyan-400/50'
                }`}
              >
                {selectionMode && (
                  <span
                    aria-hidden="true"
                    className={`absolute z-10 m-2 flex h-7 w-7 items-center justify-center rounded-full border-2 text-sm font-black ${
                      selectedIds.has(deck.id)
                        ? 'border-amber-300 bg-amber-500 text-slate-950'
                        : 'border-slate-400 bg-slate-950/80 text-transparent'
                    }`}
                  >
                    ✓
                  </span>
                )}
                {/* Caja de deck: gradiente e icono propios, sin assets de terceros. */}
                <span
                  aria-hidden="true"
                  className={`relative flex aspect-[4/3] items-center justify-center bg-gradient-to-br ${deckBoxGradient(deck.name)} border-b border-slate-700/60 overflow-hidden`}
                >
                  <span className="absolute inset-x-3 top-2 h-px bg-white/25" />
                  <span className="absolute inset-x-3 bottom-2 h-px bg-white/10" />
                  <span className="absolute h-16 w-12 translate-x-2 translate-y-1 rotate-[5deg] rounded-md border border-white/15 bg-slate-900/40" />
                  <span className="relative flex h-16 w-12 rotate-[-4deg] items-center justify-center rounded-md border border-white/35 bg-slate-950/55 text-cyan-100 shadow-lg transition group-hover:rotate-0">
                    <DeckStackIcon className="w-7 h-7" />
                  </span>
                </span>

                <span className="flex flex-1 flex-col gap-1.5 p-3">
                  <span className="font-bold text-sm sm:text-base text-white leading-tight line-clamp-2">
                    {deck.name}
                  </span>
                  <span
                    className={`self-start text-[11px] sm:text-xs px-2 py-0.5 rounded-full font-semibold ${status.className}`}
                  >
                    {status.label}
                  </span>
                  {validity.mainCount < MIN_MAIN_DECK_CARDS &&
                    totalNeededCount > 0 &&
                    missingPhysicalCount > 0 && (
                      <span className="text-[11px] sm:text-xs text-amber-300">
                        {`Faltan ${missingPhysicalCount} copias físicas`}
                      </span>
                    )}
                  <span className="mt-auto flex flex-col gap-0.5 text-[11px] sm:text-xs text-slate-400">
                    <span>
                      Main {validity.mainCount} · Extra {validity.extraCount} · Side{' '}
                      {validity.sideCount}
                    </span>
                    <span className="tabular-nums text-cyan-200">
                      Físicas presentes: {presentPhysicalCount}/{totalNeededCount}
                    </span>
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {createOpen && (
        <ModalOverlay
          className="bg-slate-950/80 backdrop-blur-sm items-center p-3 sm:p-4"
          onClose={() => setCreateOpen(false)}
        >
          <div className="cyber-drawer w-full max-w-xs max-h-[calc(100dvh-1.5rem)] overflow-y-auto border border-cyan-400/30 rounded-2xl p-4 pb-[max(1rem,env(safe-area-inset-bottom))] flex flex-col gap-3 text-xs">
            <h2 className="font-black text-sm text-white">Nuevo Mazo</h2>
            <input
              type="text"
              autoFocus
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Ej. Fire Kings, Dragón..."
              aria-label="Nombre del mazo"
              className="w-full min-h-11 rounded-xl bg-slate-950 border border-cyan-500/30 px-3 py-2 text-sm text-white outline-none focus:border-cyan-400"
            />
            {createError && (
              <p role="alert" className="text-rose-400">
                {createError}
              </p>
            )}
            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="min-h-11 py-2 rounded-xl bg-slate-900 border border-slate-700 font-semibold text-slate-300"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={!newName.trim() || creating}
                onClick={() => void handleCreate()}
                className="min-h-11 py-2 rounded-xl bg-amber-600 disabled:opacity-40 text-white font-bold"
              >
                {creating ? 'Creando...' : 'Crear'}
              </button>
            </div>
          </div>
        </ModalOverlay>
      )}

      {selectionMode && (
        <div className="shrink-0 border-t border-zinc-800 bg-zinc-950/95 px-3 py-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <span className="text-sm font-black text-amber-200 tabular-nums">
              {selectedIds.size} seleccionado(s)
            </span>
            <button
              type="button"
              onClick={() => setSelectedIds(new Set(decks.map((d) => d.deck.id)))}
              className="min-h-10 px-3 rounded-lg bg-slate-900 border border-slate-700 text-xs font-bold text-slate-100"
            >
              Todos
            </button>
            <span className="flex-1" />
            <button
              type="button"
              disabled={menuBusy}
              onClick={() => void handleExportSelected()}
              className="min-h-10 px-3 rounded-lg bg-slate-900 border border-cyan-500/40 text-xs font-bold text-cyan-100 disabled:opacity-40"
            >
              Exportar JSON
            </button>
            {confirmDeleteSelected ? (
              <button
                type="button"
                disabled={menuBusy}
                onClick={() => void handleDeleteSelected()}
                className="min-h-10 px-3 rounded-lg bg-rose-700 text-xs font-black text-white disabled:opacity-40"
              >
                Sí, eliminar {selectedIds.size}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDeleteSelected(true)}
                className="min-h-10 px-3 rounded-lg bg-rose-950/60 border border-rose-500/40 text-xs font-bold text-rose-200"
              >
                Eliminar
              </button>
            )}
          </div>
          {menuMsg && <p className="text-xs text-emerald-300">{menuMsg}</p>}
        </div>
      )}

      {menuDeck && (
        <ModalOverlay
          className="bg-slate-950/80 backdrop-blur-sm items-end sm:items-center p-3 sm:p-4"
          onClose={() => setMenuDeck(null)}
        >
          <div className="cyber-drawer w-full max-w-sm border border-cyan-400/30 rounded-2xl p-4 pb-[max(1rem,env(safe-area-inset-bottom))] flex flex-col gap-2 text-sm">
            <h2 className="font-black text-base text-white truncate">{menuDeck.deck.name}</h2>
            <button
              type="button"
              onClick={() => {
                setSelectedDeckId(menuDeck.deck.id);
                setMenuDeck(null);
              }}
              className="min-h-12 rounded-xl bg-slate-900 border border-slate-700 font-bold text-slate-100 active:scale-95 transition"
            >
              Abrir mazo
            </button>
            <button
              type="button"
              onClick={() => {
                setSelectedIds(new Set([menuDeck.deck.id]));
                setMenuDeck(null);
              }}
              className="min-h-12 rounded-xl bg-slate-900 border border-slate-700 font-bold text-slate-100 active:scale-95 transition"
            >
              Seleccionar varios
            </button>
            <div className="flex gap-2">
              <input
                type="text"
                value={renameDraft}
                onChange={(e) => setRenameDraft(e.target.value)}
                aria-label="Nuevo nombre del mazo"
                className="flex-1 min-w-0 min-h-12 rounded-xl bg-slate-950 border border-cyan-500/30 px-3 text-sm text-white outline-none focus:border-cyan-400"
              />
              <button
                type="button"
                disabled={menuBusy || !renameDraft.trim() || renameDraft.trim() === menuDeck.deck.name}
                onClick={() => void handleRenameDeck()}
                className="min-h-12 px-4 rounded-xl bg-slate-900 border border-slate-700 font-bold text-slate-100 disabled:opacity-40 active:scale-95 transition"
              >
                Renombrar
              </button>
            </div>
            <button
              type="button"
              disabled={menuBusy}
              onClick={() => void handleDuplicateDeck()}
              className="min-h-12 rounded-xl bg-slate-900 border border-slate-700 font-bold text-slate-100 disabled:opacity-40 active:scale-95 transition"
            >
              Duplicar mazo (solo la lista)
            </button>
            <button
              type="button"
              disabled={menuBusy}
              onClick={() => void handleExportDeck()}
              className="min-h-12 rounded-xl bg-slate-900 border border-slate-700 font-bold text-slate-100 disabled:opacity-40 active:scale-95 transition"
            >
              Exportar JSON
            </button>
            {confirmDelete ? (
              <button
                type="button"
                disabled={menuBusy}
                onClick={() => void handleDeleteDeck()}
                className="min-h-12 rounded-xl bg-rose-700 hover:bg-rose-600 font-black text-white disabled:opacity-40 active:scale-95 transition"
              >
                Sí, eliminar (las copias regresan a tu colección)
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="min-h-12 rounded-xl bg-rose-950/60 border border-rose-500/40 font-bold text-rose-200 active:scale-95 transition"
              >
                Eliminar mazo
              </button>
            )}
            {menuMsg && <p className="text-xs text-emerald-300">{menuMsg}</p>}
            <button
              type="button"
              onClick={() => setMenuDeck(null)}
              className="min-h-11 rounded-xl font-semibold text-slate-400"
            >
              Cancelar
            </button>
          </div>
        </ModalOverlay>
      )}

      {importOpen && (
        <ModalOverlay
          className="bg-slate-950/80 backdrop-blur-sm items-center p-3 sm:p-4"
          onClose={() => setImportOpen(false)}
        >
          <div className="cyber-drawer w-full max-w-lg max-h-[calc(100dvh-1.5rem)] overflow-y-auto border border-cyan-400/30 rounded-2xl p-4 pb-[max(1rem,env(safe-area-inset-bottom))] flex flex-col gap-3 text-xs">
            <h2 className="font-black text-sm text-white">Importar mazos (JSON)</h2>
            <p className="text-slate-300">
              Pega el JSON o elige el archivo .json. Las cartas se buscan por nombre o alias;
              las que no existan se registran sin copias físicas.
            </p>
            <textarea
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
              placeholder={DECK_IMPORT_EXAMPLE}
              aria-label="JSON de mazos a importar"
              rows={10}
              className="w-full rounded-xl bg-slate-950 border border-cyan-500/30 px-3 py-2 text-xs text-white outline-none focus:border-cyan-400 font-mono"
            />
            <label className="min-h-11 rounded-xl bg-slate-900 border border-slate-700 font-semibold text-slate-200 flex items-center justify-center cursor-pointer">
              Elegir archivo .json
              <input
                type="file"
                accept=".json,application/json"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void file.text().then(setImportText);
                }}
              />
            </label>
            {importError && (
              <p role="alert" className="text-rose-400">
                {importError}
              </p>
            )}
            {importMsg && <p className="text-emerald-300">{importMsg}</p>}
            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                onClick={() => setImportOpen(false)}
                className="min-h-11 py-2 rounded-xl bg-slate-900 border border-slate-700 font-semibold text-slate-300"
              >
                Cerrar
              </button>
              <button
                type="button"
                disabled={!importText.trim() || importing}
                onClick={() => void handleImport()}
                className="min-h-11 py-2 rounded-xl bg-amber-600 disabled:opacity-40 text-white font-bold"
              >
                {importing ? 'Importando...' : 'Importar'}
              </button>
            </div>
          </div>
        </ModalOverlay>
      )}
    </div>
  );
}
