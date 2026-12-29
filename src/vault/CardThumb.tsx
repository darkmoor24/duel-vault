import { useEffect, useState } from 'react';
import { getCardMediaBlob } from '../core/db';
import { DeckStackIcon } from '../shell/Icons';

interface CardThumbProps {
  cardId: string;
  alt: string;
  className?: string;
  refreshKey?: number;
  /** Imagen en línea para rellenar cuando la carta no tiene foto propia. */
  fallbackUrl?: string | null;
}

export function CardThumb({ cardId, alt, className = 'w-12 h-16', refreshKey = 0, fallbackUrl }: CardThumbProps) {
  const [fallbackFailed, setFallbackFailed] = useState(false);
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;
    // Sin foto (o al cambiar de carta) no se queda la imagen anterior.
    setUrl(null);
    void getCardMediaBlob(cardId)
      .then((blob) => {
        if (!active) return;
        if (!blob) {
          setUrl(null);
          return;
        }
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch(() => {
        if (active) setUrl(null);
      });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [cardId, refreshKey]);

  if (!url && fallbackUrl && !fallbackFailed) {
    return (
      <img
        src={fallbackUrl}
        alt={alt}
        loading="lazy"
        onError={() => setFallbackFailed(true)}
        className={`${className} rounded-lg object-cover border border-cyan-500/30 shrink-0`}
      />
    );
  }

  if (!url) {
    return (
      <div
        className={`${className} rounded-lg bg-slate-900 border border-cyan-500/25 flex items-center justify-center text-cyan-400/70 shrink-0`}
      >
        <DeckStackIcon className="w-5 h-5" />
      </div>
    );
  }

  return (
    <img
      src={url}
      alt={alt}
      className={`${className} rounded-lg object-cover border border-cyan-500/30 shrink-0`}
    />
  );
}
