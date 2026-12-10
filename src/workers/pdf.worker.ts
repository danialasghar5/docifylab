/**
 * Runs the PDF engine off the main thread. Protocol:
 *   in:  { id, method, args }            args exclude the progress callback
 *   out: { id, progress: {done,total,label} } | { id, result } | { id, error: {code,message} }
 * Uint8Array buffers in results are transferred, not copied.
 */
import { createPdfEngine, type PdfEngine } from '../lib/pdf';
import { serializeError } from '../lib/pdf/errors';

// Absolute URLs: pdf.js fetches these from its own nested worker.
const vendor = (path: string) => new URL(`/vendor/${path}`, self.location.origin).href;

const engine = createPdfEngine({
  pdfjs: {
    workerSrc: vendor('pdfjs/pdf.worker.min.mjs'),
    standardFontDataUrl: vendor('pdfjs/standard_fonts/'),
    cMapUrl: vendor('pdfjs/cmaps/'),
    wasmUrl: vendor('pdfjs/wasm/'),
    iccUrl: vendor('pdfjs/iccs/'),
  },
  qpdf: { wasmUrl: vendor('qpdf/qpdf.wasm') },
});

/** Index of the optional progress callback in each method's parameter list. */
const PROGRESS_ARG: Partial<Record<keyof PdfEngine, number>> = {
  merge: 1,
  split: 3,
  imagesToPdf: 2,
  inspect: 2,
  extractText: 2,
  extractTextItems: 2,
  checkRedaction: 2,
  checkEdits: 2,
  checkStatement: 2,
  verifySignatures: 2,
  checkAccessibility: 2,
  ocr: 3,
  compress: 2,
  resize: 2,
  renderPages: 2,
};

function buffers(value: unknown, found = new Set<ArrayBuffer>(), depth = 0): Set<ArrayBuffer> {
  if (depth > 4 || value == null) return found;
  if (value instanceof Uint8Array) {
    if (value.buffer instanceof ArrayBuffer) found.add(value.buffer);
  } else if (Array.isArray(value)) {
    for (const v of value) buffers(v, found, depth + 1);
  } else if (typeof value === 'object') {
    for (const v of Object.values(value)) buffers(v, found, depth + 1);
  }
  return found;
}

self.onmessage = async (
  e: MessageEvent<{ id: number; method: keyof PdfEngine; args: unknown[] }>,
) => {
  const { id, method, args } = e.data;
  const call = [...args];
  const at = PROGRESS_ARG[method];
  if (at !== undefined) {
    call.length = Math.max(call.length, at);
    call[at] = (done: number, total: number, label?: string) =>
      postMessage({ id, progress: { done, total, label } });
  }
  try {
    const fn = engine[method] as (...a: unknown[]) => Promise<unknown>;
    const result = await fn(...call);
    postMessage({ id, result }, { transfer: [...buffers(result)] });
  } catch (err) {
    postMessage({ id, error: serializeError(err) });
  }
};
