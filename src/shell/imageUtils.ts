// Utilidades neutras de imagen (sin OCR): downscale anti-OOM y JPEG.
// Antes vivían en el cliente OCR anterior (eliminado en v2);
// el escáner híbrido y CollectionView las siguen necesitando.
export interface DownscaledImage {
  width: number;
  height: number;
  drawRegion: (
    canvas: HTMLCanvasElement,
    sx: number,
    sy: number,
    sw: number,
    sh: number,
    outMaxWidth: number,
  ) => void;
  release: () => void;
}

export async function downscaleImageFile(
  file: File,
  maxWidth = 1200,
): Promise<DownscaledImage> {
  if (typeof createImageBitmap === 'function') {
    try {
      const probe = await createImageBitmap(file);
      const targetW = Math.min(maxWidth, probe.width);
      let bitmap = probe;
      if (targetW < probe.width) {
        probe.close();
        bitmap = await createImageBitmap(file, {
          resizeWidth: targetW,
          resizeQuality: 'high',
        });
      }
      return {
        width: bitmap.width,
        height: bitmap.height,
        drawRegion(canvas, sx, sy, sw, sh, outMaxWidth) {
          const scale = Math.min(1, outMaxWidth / Math.max(1, sw));
          canvas.width = Math.max(1, Math.round(sw * scale));
          canvas.height = Math.max(1, Math.round(sh * scale));
          const ctx = canvas.getContext('2d');
          if (!ctx) throw new Error('Contexto 2D no disponible.');
          ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
        },
        release() {
          bitmap.close();
        },
      };
    } catch {
      // Fall back to <img> loader below
    }
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('No se pudo cargar la imagen seleccionada.'));
      el.src = objectUrl;
    });
    const ratio = Math.min(1, maxWidth / Math.max(1, img.naturalWidth));
    const width = Math.max(1, Math.round(img.naturalWidth * ratio));
    const height = Math.max(1, Math.round(img.naturalHeight * ratio));
    const baseCanvas = document.createElement('canvas');
    baseCanvas.width = width;
    baseCanvas.height = height;
    const baseCtx = baseCanvas.getContext('2d');
    if (!baseCtx) throw new Error('Contexto 2D no disponible.');
    baseCtx.drawImage(img, 0, 0, width, height);

    return {
      width,
      height,
      drawRegion(canvas, sx, sy, sw, sh, outMaxWidth) {
        const scale = Math.min(1, outMaxWidth / Math.max(1, sw));
        canvas.width = Math.max(1, Math.round(sw * scale));
        canvas.height = Math.max(1, Math.round(sh * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Contexto 2D no disponible.');
        ctx.drawImage(baseCanvas, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
      },
      release() {
        baseCanvas.width = 0;
        baseCanvas.height = 0;
      },
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function canvasToJpegBlob(
  canvas: HTMLCanvasElement,
  quality = 0.75,
): Promise<Blob> {
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob((b) => resolve(b), 'image/jpeg', quality),
  );
  if (!blob) throw new Error('No se pudo codificar la imagen en JPEG.');
  return blob;
}
