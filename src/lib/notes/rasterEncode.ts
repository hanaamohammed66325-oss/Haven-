import { canvasPng } from './media';

/** PNG encoding moved off the main thread when the browser supports it; the
 * main-thread encoder stays as the fallback, so a page always displays. */
let worker: Worker | null | undefined;
let sequence = 0;
const pending = new Map<number, (blob: Blob | null) => void>();

function encoder(): Worker | null {
  if (worker !== undefined) return worker;
  try {
    if (typeof OffscreenCanvas === 'undefined' || typeof createImageBitmap !== 'function' || !('convertToBlob' in OffscreenCanvas.prototype)) return worker = null;
    worker = new Worker('/notes-raster/png.worker.js');
    worker.onmessage = event => { const done = pending.get(event.data?.id); if (done) { pending.delete(event.data.id); done(event.data.blob instanceof Blob ? event.data.blob : null); } };
    worker.onerror = () => { for (const done of pending.values()) done(null); pending.clear(); worker?.terminate(); worker = null; };
  } catch { worker = null; }
  return worker;
}

export async function canvasPngOffThread(canvas: HTMLCanvasElement, error: string): Promise<Blob> {
  const active = encoder();
  if (active) {
    try {
      const bitmap = await createImageBitmap(canvas);
      const id = ++sequence;
      const blob = await new Promise<Blob | null>(resolve => { pending.set(id, resolve); active.postMessage({ id, bitmap }, [bitmap]); });
      if (blob) return blob;
    } catch { /* fall back to the main-thread encoder */ }
  }
  return canvasPng(canvas, error);
}
