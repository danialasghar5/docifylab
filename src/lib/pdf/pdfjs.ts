import type { PDFDocumentProxy } from 'pdfjs-dist';
import { PdfEngineError } from './errors.ts';

export type PdfJsLib = typeof import('pdfjs-dist');
type DocumentInitParameters = Record<string, unknown>;

export interface PdfJsConfig {
  /** Loads the library. Default: `import('pdfjs-dist')`. Node tests pass the legacy build. */
  load?: () => Promise<PdfJsLib>;
  /** Same-origin URL of pdf.worker(.min).mjs. Ignored in Node (fake worker). */
  workerSrc?: string;
  /** A MessagePort-like Worker to use instead of workerSrc. */
  workerPort?: Worker;
  /** Self-hosted asset folders (trailing slash). Needed for non-embedded fonts and CJK text. */
  standardFontDataUrl?: string;
  cMapUrl?: string;
  wasmUrl?: string;
  iccUrl?: string;
}

let config: PdfJsConfig = {};
let libPromise: Promise<PdfJsLib> | null = null;

export function configurePdfJs(next: PdfJsConfig): void {
  config = { ...config, ...next };
  libPromise = null;
}

export function getPdfJs(): Promise<PdfJsLib> {
  if (!libPromise) {
    const load = config.load ?? (() => import('pdfjs-dist'));
    libPromise = load().then((lib) => {
      if (config.workerPort) lib.GlobalWorkerOptions.workerPort = config.workerPort;
      else if (config.workerSrc) lib.GlobalWorkerOptions.workerSrc = config.workerSrc;
      return lib;
    });
  }
  return libPromise;
}

/**
 * Opens a document with pdf.js. The bytes are copied first, because pdf.js transfers (detaches)
 * the buffer it is given.
 */
export async function openPdfJs(
  bytes: Uint8Array,
  opts: { password?: string; extra?: Partial<DocumentInitParameters> } = {},
): Promise<PDFDocumentProxy> {
  const lib = await getPdfJs();
  const params: DocumentInitParameters = {
    data: bytes.slice(),
    verbosity: 0,
    isEvalSupported: false,
    // Without a DOM (we run in a Worker), pdf.js 6 would read document.baseURI to decide this.
    ...(typeof document === 'undefined' ? { useWorkerFetch: true } : {}),
    ...(opts.password !== undefined ? { password: opts.password } : {}),
    ...(config.standardFontDataUrl ? { standardFontDataUrl: config.standardFontDataUrl } : {}),
    ...(config.cMapUrl ? { cMapUrl: config.cMapUrl, cMapPacked: true } : {}),
    ...(config.wasmUrl ? { wasmUrl: config.wasmUrl } : {}),
    ...(config.iccUrl ? { iccUrl: config.iccUrl } : {}),
    // In a Web Worker there is no `document`: unless told, pdf.js reads document.baseURI
    // to decide whether its own worker fetches cMaps, fonts and wasm, and throws.
    ...(inWebWorker() ? { useWorkerFetch: true } : {}),
    ...opts.extra,
  };
  const task = lib.getDocument(params as Parameters<PdfJsLib['getDocument']>[0]);
  try {
    const doc = await task.promise;
    tasks.set(doc, task);
    return doc;
  } catch (err) {
    void task.destroy();
    throw translatePdfJsError(err);
  }
}

function inWebWorker(): boolean {
  return (
    typeof document === 'undefined' &&
    typeof (globalThis as { WorkerGlobalScope?: unknown }).WorkerGlobalScope !== 'undefined'
  );
}

const tasks = new WeakMap<PDFDocumentProxy, { destroy(): Promise<void> }>();

/** Releases a document opened with openPdfJs (pdf.js 6 destroys via the loading task). */
export async function closePdfJs(doc: PDFDocumentProxy): Promise<void> {
  await tasks.get(doc)?.destroy();
  tasks.delete(doc);
}

export function translatePdfJsError(err: unknown): Error {
  const name = (err as { name?: string } | null)?.name;
  const code = (err as { code?: number } | null)?.code;
  if (name === 'PasswordException') {
    // PasswordResponses: NEED_PASSWORD = 1, INCORRECT_PASSWORD = 2
    return code === 2
      ? new PdfEngineError(
          'WRONG_PASSWORD',
          'That password is not correct for this PDF. Try again.',
        )
      : new PdfEngineError(
          'PASSWORD_REQUIRED',
          'This PDF is password-protected. Enter the password to continue.',
        );
  }
  if (name === 'InvalidPDFException') {
    return new PdfEngineError(
      'INVALID_PDF',
      'This file could not be read as a PDF. It may be damaged or not a PDF.',
    );
  }
  return err instanceof Error ? err : new Error(String(err));
}
