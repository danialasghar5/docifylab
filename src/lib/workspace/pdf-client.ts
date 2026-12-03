import type { PdfEngine } from '../pdf';

export type Progress = (done: number, total: number, label?: string) => void;

/** Error from the engine worker; `code` matches PdfEngineError codes (or 'UNKNOWN'). */
export class EngineError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'EngineError';
  }
}

type Pending = { resolve(v: unknown): void; reject(e: unknown): void; onProgress?: Progress };

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, Pending>();

function getWorker(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL('../../workers/pdf.worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (e) => {
    const { id, progress, result, error } = e.data;
    const p = pending.get(id);
    if (!p) return;
    if (progress) return p.onProgress?.(progress.done, progress.total, progress.label);
    pending.delete(id);
    if (error) p.reject(new EngineError(error.code, error.message));
    else p.resolve(result);
  };
  worker.onerror = (e) => {
    for (const p of pending.values()) p.reject(new EngineError('UNKNOWN', e.message || 'The PDF engine stopped.'));
    pending.clear();
    worker = null;
  };
  return worker;
}

type Args<M extends keyof PdfEngine> = Parameters<PdfEngine[M]>;

/**
 * Call an engine method in the worker. Pass every positional argument except
 * the progress callback (use undefined for skipped optional ones). Input
 * Uint8Arrays are transferred: don't reuse them after the call.
 */
export function callEngine<M extends keyof PdfEngine>(
  method: M,
  args: Partial<Args<M>>,
  onProgress?: Progress,
): Promise<Awaited<ReturnType<PdfEngine[M]>>> {
  const id = nextId++;
  const transfer = new Set<ArrayBuffer>();
  const collect = (v: unknown, d = 0) => {
    if (d > 3 || v == null) return;
    if (v instanceof Uint8Array && v.buffer instanceof ArrayBuffer) transfer.add(v.buffer);
    else if (Array.isArray(v)) v.forEach((x) => collect(x, d + 1));
    else if (typeof v === 'object') Object.values(v).forEach((x) => collect(x, d + 1));
  };
  collect(args);
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve: resolve as (v: unknown) => void, reject, onProgress });
    getWorker().postMessage({ id, method, args }, { transfer: [...transfer] });
  });
}

export async function fileBytes(file: File): Promise<Uint8Array> {
  return new Uint8Array(await file.arrayBuffer());
}
