import { useEffect, useState, type ReactNode } from 'react';
import { searchCardsFuzzy } from '../core/db';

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
  /** Clases del fondo: color, alineación y padding (p. ej. `bg-black/80 items-end sm:items-center p-0 sm:p-4`). */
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

/** Botones numéricos (1-3, 0-3...) con el activo resaltado en ámbar. */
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
        <button
          key={n}
          onClick={() => onSelect(n)}
          className={`${buttonClassName} rounded-lg font-bold ${
            value === n ? 'bg-amber-500 text-zinc-950' : inactiveClassName
          }`}
        >
          {n}
        </button>
      ))}
    </div>
  );
}
