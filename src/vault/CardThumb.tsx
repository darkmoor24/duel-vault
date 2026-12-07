import { useEffect, useState } from 'react';
import { getCardMediaBlob } from '../core/db';

interface CardThumbProps {
  cardId: string;
  alt: string;
  className?: string;
  refreshKey?: number;
}

export function CardThumb({ cardId, alt, className = 'w-12 h-16', refreshKey = 0 }: CardThumbProps) {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;
    void getCardMediaBlob(cardId).then((blob) => {
      if (!active || !blob) return;
      objectUrl = URL.createObjectURL(blob);
      setUrl(objectUrl);
    });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [cardId, refreshKey]);

  if (!url) {
    return (
      <div
        className={`${className} rounded-lg bg-zinc-800 border border-zinc-700 flex items-center justify-center text-xs text-zinc-500 shrink-0`}
      >
        🃏
      </div>
    );
  }

  return (
    <img
      src={url}
      alt={alt}
      className={`${className} rounded-lg object-cover border border-zinc-700 shrink-0`}
    />
  );
}
