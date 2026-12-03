/**
 * Thin wrapper around tesseract.js. The page rasterizer is injected (render.ts in the browser),
 * and every asset path is self-hosted so the sealed workspace never reaches a CDN.
 * Not unit-tested: tesseract needs its WASM core and language data.
 */
import type { ProgressFn } from './errors.ts';

/** Returns an image tesseract can read (PNG/JPEG bytes as a Blob, ImageBitmap, OffscreenCanvas …). */
export type PageImageSource = (
  page: number,
  dpi: number,
) => Promise<Blob | ImageBitmap | OffscreenCanvas>;

export interface OcrAssets {
  /** Same-origin URL of tesseract's worker script (worker.min.js). */
  workerPath: string;
  /** Same-origin folder holding tesseract-core*.wasm(.js). */
  corePath: string;
  /** Same-origin folder holding <lang>.traineddata(.gz). */
  langPath: string;
}

export interface OcrOptions extends OcrAssets {
  /** Tesseract language codes joined with "+", e.g. "eng" or "eng+urd". Default "eng". */
  lang?: string;
  /** Render DPI. 300 is the usual sweet spot for OCR. */
  dpi?: number;
  onProgress?: ProgressFn;
}

export interface OcrPage {
  page: number;
  text: string;
  /** Tesseract's mean confidence, 0–100. */
  confidence: number;
}

export async function ocrPages(
  pages: number[],
  rasterize: PageImageSource,
  opts: OcrOptions,
): Promise<OcrPage[]> {
  const { createWorker } = await import('tesseract.js');
  const worker = await createWorker(opts.lang ?? 'eng', 1, {
    workerPath: opts.workerPath,
    corePath: opts.corePath,
    langPath: opts.langPath,
    workerBlobURL: false,
    cacheMethod: 'none',
  });
  const out: OcrPage[] = [];
  try {
    for (const [i, n] of pages.entries()) {
      opts.onProgress?.(i, pages.length, `Reading page ${n} with OCR`);
      const image = await rasterize(n, opts.dpi ?? 300);
      const { data } = await worker.recognize(
        image as unknown as Parameters<typeof worker.recognize>[0],
      );
      out.push({ page: n, text: data.text.trim(), confidence: data.confidence });
    }
    opts.onProgress?.(pages.length, pages.length, 'Done');
    return out;
  } finally {
    await worker.terminate();
  }
}
