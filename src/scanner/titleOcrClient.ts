// Cliente del worker OCR del título. El worker se inicializa bajo demanda;
// si el modelo/dict no están instalados en local, init() rechaza con el
// mensaje claro del worker y el llamador debe seguir en modo solo-hash.
import type { OcrTitleResult, TitleTensor } from './types';
import { ML_BASE } from './pipeline';

export class TitleOcrClient {
  private worker: Worker | null = null;
  private nextId = 1;
  private pending = new Map<
    number,
    { resolve: (val: OcrTitleResult) => void; reject: (err: Error) => void }
  >();
  /** true solo después de un init() exitoso. */
  ocrAvailable = false;

  private getWorker(): Worker {
    if (!this.worker) {
      this.worker = new Worker(new URL('./scanner.worker.ts', import.meta.url), {
        type: 'module',
      });
      this.worker.onmessage = (
        ev: MessageEvent<{ id: number; ok: boolean; text?: string; error?: string }>,
      ) => {
        const entry = this.pending.get(ev.data.id);
        if (!entry) return;
        this.pending.delete(ev.data.id);
        if (ev.data.ok) {
          entry.resolve({ text: ev.data.text ?? '', elapsedMs: 0 });
        } else {
          entry.reject(new Error(ev.data.error ?? 'Error en OCR del título'));
        }
      };
    }
    return this.worker;
  }

  /** Envía un mensaje al worker y resuelve con su respuesta (por `id`). */
  private request(message: Record<string, unknown>, transfer: Transferable[] = []): Promise<OcrTitleResult> {
    const worker = this.getWorker();
    const id = this.nextId++;
    return new Promise<OcrTitleResult>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      worker.postMessage({ id, ...message }, transfer);
    });
  }

  async init(): Promise<void> {
    // Base ML absoluta resuelta contra la URL de la pagina. El worker vive
    // en …/assets/ y una ruta relativa ('./ml/') se resolveria contra su
    // propio script (…/assets/ml/…, 404) en vez de contra la raiz de la app,
    // asi que la base se le pasa ya resuelta. Funciona igual en local, en
    // Netlify (raiz) y en GitHub Pages (subpath /duel-vault/).
    const mlBase = new URL(ML_BASE, location.href).href;
    await this.request({ type: 'init', mlBase });
    this.ocrAvailable = true;
  }

  /** Envía el tensor ya preprocesado; su ArrayBuffer se transfiere al worker. */
  async recognizeTitle(tensor: TitleTensor): Promise<OcrTitleResult> {
    const started = performance.now();
    const buffer = tensor.data.buffer.slice(
      tensor.data.byteOffset,
      tensor.data.byteOffset + tensor.data.byteLength,
    ) as ArrayBuffer;
    const res = await this.request(
      { type: 'recognize', title: { buffer, width: tensor.width, height: tensor.height } },
      [buffer],
    );
    return { ...res, elapsedMs: Math.round(performance.now() - started) };
  }

  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
    this.pending.clear();
    this.ocrAvailable = false;
  }
}
