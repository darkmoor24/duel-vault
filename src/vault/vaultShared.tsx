import { useEffect, useId, useState, type ReactNode } from 'react';
import { searchCardsFuzzy } from '../core/db';
import type { CardZone } from '../core/types';

/** Mensaje de un error desconocido con fallback en español. */
export function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}

/**
 * Ids de cartas que casan con la búsqueda fuzzy (máx. 30).
 * `null` mientras no hay texto. Se re-ejecuta cuando cambia `query`
 * o la identidad de `refreshKey` (p. ej. la lista de cartas recargada).
 */
export function useFuzzyCardIds(query: string, refreshKey: unknown): Set<string> | null {
  const [matchedIds, setMatchedIds] = useState<Set<string> | null>(null);

  useEffect(() => {
    if (!query.trim()) {
      setMatchedIds(null);
      return;
    }
    let cancelled = false;
    void searchCardsFuzzy(query, 30).then((hits) => {
      if (!cancelled) setMatchedIds(new Set(hits.map((h) => h.id)));
    });
    return () => {
      cancelled = true;
    };
  }, [query, refreshKey]);

  return matchedIds;
}

interface ModalOverlayProps {
  /** Clases del fondo: color, alineación y padding (p. ej. `bg-black/80 items-center p-3 sm:p-4`). */
  className: string;
  onClose: () => void;
  children: ReactNode;
}

/** Fondo de modal a pantalla completa; cierra al tocar fuera del contenido. */
export function ModalOverlay({ className, onClose, children }: ModalOverlayProps) {
  return (
    <div
      className={`fixed inset-0 z-50 flex justify-center ${className}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {children}
    </div>
  );
}

interface OptionButtonProps {
  active: boolean;
  onClick: () => void;
  className?: string;
  inactiveClassName?: string;
  children: ReactNode;
}

/** Botón de opción compartido: ámbar cuando está activo, con `aria-pressed`. */
function OptionButton({
  active,
  onClick,
  className = 'min-h-10 min-w-10 px-3',
  inactiveClassName = 'bg-zinc-800 text-zinc-200',
  children,
}: OptionButtonProps) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`${className} rounded-lg font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300 ${
        active ? 'bg-amber-500 text-zinc-950' : inactiveClassName
      }`}
    >
      {children}
    </button>
  );
}

export interface CopyQuantitySelectorProps {
  mode: 'collection' | 'deck';
  value: number | null;
  onChange: (n: number | null) => void;
  label?: string;
  allowZero?: boolean;
  max?: number;
  /**
   * Tope en modo `collection` (p. ej. copias disponibles al mover a la
   * colección). Sin esto el tope es 999. Nunca renderiza un botón por
   * número: 1-3 y Personalizado acotado a este máximo.
   */
  maxCollection?: number;
}

/** Tope absoluto de la cantidad personalizada en colección. */
export const MAX_CUSTOM_COPIES = 999;

/**
 * Selector único de cantidad de copias (ítems 9 y 10).
 *
 * - `collection`: (0 si `allowZero`), 1, 2, 3 y Personalizado. El input
 *   personalizado solo es válido con un entero entre 4 y el tope
 *   (`maxCollection`, máximo 999); vacío o inválido reporta
 *   `onChange(null)` y muestra el error, para que quien guarda bloquee
 *   el guardado mientras `value` sea `null`.
 * - `deck`: total en una zona, 1..`max` (por defecto 3). Si `value`
 *   supera `max` (exceso histórico) ese valor se incluye como opción
 *   para mantenerlo o bajarlo, sin ofrecer cantidades mayores.
 */
export function CopyQuantitySelector({
  mode,
  value,
  onChange,
  label,
  allowZero = false,
  max = 3,
  maxCollection,
}: CopyQuantitySelectorProps) {
  const collectionCap = Math.min(
    MAX_CUSTOM_COPIES,
    Math.max(0, Math.floor(maxCollection ?? MAX_CUSTOM_COPIES)),
  );
  const labelId = useId();
  const inputId = useId();
  const errorId = useId();
  const [customOpen, setCustomOpen] = useState(
    () => mode === 'collection' && value !== null && value >= 4,
  );
  const [customText, setCustomText] = useState(() =>
    value !== null && value >= 4 ? String(value) : '',
  );

  // Un valor >= 4 que llega de fuera abre Personalizado con ese número;
  // un valor 0-3 que llega de fuera (reset del padre) lo cierra. Al tocar
  // Personalizado reportamos `null` en el mismo evento, así que un 0-3
  // posterior nunca es el clic que lo abrió.
  useEffect(() => {
    if (mode !== 'collection') return;
    if (value !== null && value > collectionCap) {
      // Un valor por encima del tope que llega de fuera no se guarda en
      // silencio: se abre Personalizado con el error y se reporta null.
      setCustomOpen(true);
      setCustomText(String(value));
      onChange(null);
    } else if (value !== null && value >= 4) {
      setCustomOpen(true);
      setCustomText((prev) => (Number(prev) === value ? prev : String(value)));
    } else if (value !== null && value < 4) {
      setCustomOpen(false);
    }
    // onChange no va en deps: puede ser una closure nueva en cada render
    // del padre y re-dispararía el reporte de null.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, value, collectionCap]);

  const parsedCustom = /^\d+$/.test(customText.trim()) ? Number(customText.trim()) : null;
  const customValid =
    parsedCustom !== null && parsedCustom >= 4 && parsedCustom <= collectionCap;
  const showCustomError = mode === 'collection' && customOpen && !customValid;
  const customError =
    parsedCustom !== null && parsedCustom > collectionCap
      ? collectionCap >= MAX_CUSTOM_COPIES
        ? `Máximo ${MAX_CUSTOM_COPIES} copias.`
        : `Solo hay ${collectionCap} copias disponibles; escribe entre 4 y ${collectionCap}.`
      : collectionCap > 4
        ? `Escribe una cantidad entre 4 y ${collectionCap}.`
        : 'Escribe una cantidad de 4 o más.';

  const selectPreset = (n: number) => {
    setCustomOpen(false);
    onChange(n);
  };

  const openCustom = () => {
    setCustomOpen(true);
    if (value !== null && value >= 4) {
      setCustomText(String(value));
      return;
    }
    setCustomText('');
    onChange(null);
  };

  const handleCustomChange = (text: string) => {
    setCustomText(text);
    const parsed = /^\d+$/.test(text.trim()) ? Number(text.trim()) : null;
    onChange(parsed !== null && parsed >= 4 && parsed <= collectionCap ? parsed : null);
  };

  let options: number[];
  if (mode === 'collection') {
    options = [...(allowZero ? [0] : []), 1, 2, 3].filter(
      (n) => n === 0 || n <= collectionCap,
    );
  } else {
    const cap = Math.max(0, Math.floor(max));
    options = Array.from({ length: cap }, (_, i) => i + 1);
    if (value !== null && value > cap && !options.includes(value)) {
      options = [...options, value].sort((a, b) => a - b);
    }
  }

  return (
    <div className="flex flex-col gap-1.5">
      {label && (
        <span id={labelId} className="font-semibold text-zinc-300">
          {label}
        </span>
      )}
      <div
        role="group"
        aria-labelledby={label ? labelId : undefined}
        aria-label={label ? undefined : 'Cantidad de copias'}
        className="flex flex-wrap gap-1.5"
      >
        {options.map((n) => (
          <OptionButton
            key={n}
            active={!customOpen && value === n}
            onClick={() => selectPreset(n)}
          >
            {n}
          </OptionButton>
        ))}
        {mode === 'collection' && collectionCap >= 4 && (
          <OptionButton active={customOpen} onClick={openCustom}>
            Personalizado
          </OptionButton>
        )}
      </div>
      {mode === 'collection' && customOpen && (
        <div className="flex flex-col gap-1">
          <label htmlFor={inputId} className="text-zinc-400">
            Cantidad personalizada (4 a {collectionCap})
          </label>
          <input
            id={inputId}
            type="number"
            inputMode="numeric"
            min={4}
            max={collectionCap}
            step={1}
            value={customText}
            onChange={(e) => handleCustomChange(e.target.value)}
            aria-invalid={showCustomError}
            aria-describedby={showCustomError ? errorId : undefined}
            placeholder="Ej. 5"
            className="w-28 min-h-10 rounded-lg bg-zinc-950 border border-zinc-700 px-3 py-2 text-sm text-zinc-100 outline-none focus:border-amber-500"
          />
          {showCustomError && (
            <p id={errorId} role="alert" className="text-rose-400 font-medium">
              {customError}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

export interface ZoneSelectorProps {
  options: readonly CardZone[];
  value: CardZone;
  onChange: (z: CardZone) => void;
  label?: string;
}

const ZONE_LABELS: Record<CardZone, string> = {
  MAIN: 'Main Deck',
  EXTRA: 'Extra Deck',
  SIDE: 'Side Deck',
};

/** Selector único de sección/zona (Main / Extra / Side Deck). */
export function ZoneSelector({ options, value, onChange, label }: ZoneSelectorProps) {
  const labelId = useId();
  return (
    <div className="flex flex-col gap-1.5">
      {label && (
        <span id={labelId} className="font-semibold text-zinc-300">
          {label}
        </span>
      )}
      <div
        role="group"
        aria-labelledby={label ? labelId : undefined}
        aria-label={label ? undefined : 'Sección'}
        className="flex flex-wrap gap-1.5"
      >
        {options.map((zone) => (
          <OptionButton
            key={zone}
            active={value === zone}
            onClick={() => onChange(zone)}
            className="min-h-10 px-3"
          >
            {ZONE_LABELS[zone]}
          </OptionButton>
        ))}
      </div>
    </div>
  );
}

interface QtySelectorProps {
  options: readonly number[];
  value: number;
  onSelect: (n: number) => void;
  /** Clases de tamaño de cada botón. Por defecto `w-8 h-8`. */
  buttonClassName?: string;
  /** Clases del botón no seleccionado. Por defecto `bg-zinc-800`. */
  inactiveClassName?: string;
  /** Clases del contenedor. Por defecto `flex gap-1.5`. */
  className?: string;
}

/**
 * Botones numéricos con opciones arbitrarias, sobre el mismo botón que
 * `CopyQuantitySelector`. Para cantidades de copias prefiere
 * `CopyQuantitySelector` (modos colección/mazo).
 */
export function QtySelector({
  options,
  value,
  onSelect,
  buttonClassName = 'w-8 h-8',
  inactiveClassName = 'bg-zinc-800',
  className = 'flex gap-1.5',
}: QtySelectorProps) {
  return (
    <div className={className}>
      {options.map((n) => (
        <OptionButton
          key={n}
          active={value === n}
          onClick={() => onSelect(n)}
          className={buttonClassName}
          inactiveClassName={inactiveClassName}
        >
          {n}
        </OptionButton>
      ))}
    </div>
  );
}

export type SortOrder = 'nombre-az' | 'nombre-za' | 'fecha-nueva' | 'fecha-vieja' | 'actualizada';

export const SORT_OPTIONS: ReadonlyArray<{ value: SortOrder; label: string }> = [
  { value: 'nombre-az', label: 'Nombre A-Z' },
  { value: 'nombre-za', label: 'Nombre Z-A' },
  { value: 'fecha-nueva', label: 'Más recientes' },
  { value: 'fecha-vieja', label: 'Más antiguos' },
  { value: 'actualizada', label: 'Última edición' },
];

export function readStoredSortOrder(key: string): SortOrder {
  try {
    const stored = window.localStorage.getItem(key);
    return SORT_OPTIONS.some((option) => option.value === stored)
      ? (stored as SortOrder)
      : 'nombre-az';
  } catch {
    return 'nombre-az';
  }
}

export function storeSortOrder(key: string, order: SortOrder): void {
  try {
    window.localStorage.setItem(key, order);
  } catch {
    // Sin almacenamiento el orden solo dura esta sesión.
  }
}

export function sortByOrder<T>(
  items: readonly T[],
  order: SortOrder,
  get: (item: T) => { name: string; createdAt: number; updatedAt: number },
): T[] {
  const sorted = [...items];
  sorted.sort((a, b) => {
    const ga = get(a);
    const gb = get(b);
    switch (order) {
      case 'nombre-za':
        return gb.name.localeCompare(ga.name, 'es');
      case 'fecha-nueva':
        return gb.createdAt - ga.createdAt;
      case 'fecha-vieja':
        return ga.createdAt - gb.createdAt;
      case 'actualizada':
        return gb.updatedAt - ga.updatedAt;
      default:
        return ga.name.localeCompare(gb.name, 'es');
    }
  });
  return sorted;
}

export function SortSelect({
  value,
  onChange,
  label,
}: {
  value: SortOrder;
  onChange: (order: SortOrder) => void;
  label: string;
}) {
  return (
    <label className="flex items-center gap-2 text-xs font-semibold text-slate-300">
      <span>Ordenar</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value as SortOrder)}
        aria-label={label}
        className="min-h-10 rounded-xl bg-slate-950/90 border border-cyan-500/25 px-2.5 py-2 text-xs text-slate-100 outline-none focus:border-cyan-400"
      >
        {SORT_OPTIONS.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}
