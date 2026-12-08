import type { CardMatch, CardRecognizer } from './types';

export class OnnxCardRecognizer implements CardRecognizer {
  private worker: Worker | null = null;
  private nextId = 1;
  private pending = new Map<
    number,
    { resolve: (val: CardMatch[]) => void; reject: (err: Error) => void }
  >();

  private getWorker(): Worker {
    if (!this.worker) {
      this.worker = new Worker(new URL('./scanner.worker.ts', import.meta.url), {
        type: 'module',
      });
      this.worker.onmessage = (
        ev: MessageEvent<{ id: number; ok: boolean; matches?: CardMatch[]; error?: string }>,
      ) => {
        const entry = this.pending.get(ev.data.id);
        if (!entry) return;
        this.pending.delete(ev.data.id);
        if (ev.data.ok) {
          entry.resolve(ev.data.matches ?? []);
        } else {
          entry.reject(new Error(ev.data.error ?? 'Error en escáner ML'));
        }
      };
    }
    return this.worker;
  }

  async init(): Promise<void> {
    const worker = this.getWorker();
    const id = this.nextId++;
    await new Promise<CardMatch[]>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      worker.postMessage({ id, type: 'init' });
    });
  }

  async recognize(crop: ImageBitmap | Blob): Promise<CardMatch[]> {
    const bitmap = crop instanceof ImageBitmap ? crop : await createImageBitmap(crop);
    const worker = this.getWorker();
    const id = this.nextId++;
    return new Promise<CardMatch[]>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      worker.postMessage({ id, type: 'recognize', bitmap }, [bitmap]);
    });
  }

  async dispose(): Promise<void> {
    this.worker?.terminate();
    this.worker = null;
    this.pending.clear();
  }
}
