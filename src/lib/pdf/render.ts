/**
 * Browser-only pieces: page rendering with pdf.js onto OffscreenCanvas, and the OffscreenCanvas
 * implementations of ImageCodec, Rasterizer and ImageDecoder. Works inside a Web Worker (no DOM).
 * Not exercised by the Node tests (Node has no OffscreenCanvas).
 */
import type {
  CodecSource,
  CodecTarget,
  EncodedJpeg,
  ImageCodec,
  Rasterizer,
  RasterPage,
} from './compress.ts';
import { PdfEngineError, type ProgressFn } from './errors.ts';
import { grayJpegFromRgba } from './gray-jpeg.ts';
import type { ImageDecoder } from './images-to-pdf.ts';
import { closePdfJs, getPdfJs, openPdfJs } from './pdfjs.ts';
import { resolvePages } from './ranges.ts';

export type RasterFormat = 'jpeg' | 'png';

export interface RenderOptions {
  /** Dots per inch; 72 = 1 px per point. Default 150. */
  dpi?: number;
  format?: RasterFormat;
  /** JPEG quality 0..1. Default 0.9. */
  quality?: number;
  pages?: string | number[];
  password?: string;
  /** File name stem for outputs. */
  fileName?: string;
  /**
   * JPEG only: write pages whose pixels are all neutral as 1-component greyscale JPEGs (canvas
   * can only write colour). Used by Compress PDF's rasterise mode. Default false.
   */
  grayWhenNeutral?: boolean;
  /** Refuse pages above this many pixels (memory guard). Default 40 MP. */
  maxPixels?: number;
  onProgress?: ProgressFn;
}

export interface RenderedPage {
  page: number;
  name: string;
  width: number;
  height: number;
  bytes: Uint8Array;
}

/** pdf.js canvas factory that works without a document. */
class OffscreenCanvasFactory {
  create(width: number, height: number) {
    const canvas = new OffscreenCanvas(Math.max(1, width), Math.max(1, height));
    return { canvas, context: canvas.getContext('2d', { willReadFrequently: true }) };
  }
  reset(cc: { canvas: OffscreenCanvas | null }, width: number, height: number) {
    if (!cc.canvas) throw new Error('Canvas is not specified');
    cc.canvas.width = Math.max(1, width);
    cc.canvas.height = Math.max(1, height);
  }
  destroy(cc: { canvas: OffscreenCanvas | null; context: unknown }) {
    if (cc.canvas) {
      cc.canvas.width = 0;
      cc.canvas.height = 0;
    }
    cc.canvas = null;
    cc.context = null;
  }
  getNoAlphaContext(canvas: OffscreenCanvas) {
    return canvas.getContext('2d', { alpha: false, willReadFrequently: true });
  }
}

/** pdf.js options for rendering in a worker: no DOM fonts, offscreen canvases. */
const WORKER_RENDER_PARAMS = {
  CanvasFactory: OffscreenCanvasFactory,
  isOffscreenCanvasSupported: true,
  disableFontFace: true,
  disableWorkerRendering: true,
  useSystemFonts: false,
};

async function blobBytes(blob: Blob): Promise<Uint8Array> {
  return new Uint8Array(await blob.arrayBuffer());
}

function requireOffscreen(): void {
  if (typeof OffscreenCanvas === 'undefined') {
    throw new PdfEngineError(
      'NOT_CONFIGURED',
      'This browser cannot render pages off-screen. Update the browser and try again.',
    );
  }
}

/** Renders pages one at a time (bounded memory) and yields each encoded image. */
export async function* renderPageImages(
  bytes: Uint8Array,
  opts: RenderOptions = {},
): AsyncGenerator<RenderedPage> {
  requireOffscreen();
  const dpi = opts.dpi ?? 150;
  const format = opts.format ?? 'jpeg';
  const quality = opts.quality ?? 0.9;
  const maxPixels = opts.maxPixels ?? 40_000_000;
  const stem = (opts.fileName ?? 'page').replace(/\.pdf$/i, '');
  await getPdfJs();
  const doc = await openPdfJs(bytes, { password: opts.password, extra: WORKER_RENDER_PARAMS });
  try {
    const pages = resolvePages(opts.pages, doc.numPages);
    const digits = String(doc.numPages).length;
    for (const [i, n] of pages.entries()) {
      opts.onProgress?.(i, pages.length, `Rendering page ${n}`);
      const page = await doc.getPage(n);
      const viewport = page.getViewport({ scale: dpi / 72 });
      const width = Math.ceil(viewport.width);
      const height = Math.ceil(viewport.height);
      if (width * height > maxPixels) {
        throw new PdfEngineError(
          'INVALID_OPTION',
          `Page ${n} would be ${width} × ${height} pixels at ${dpi} DPI. Choose a lower DPI.`,
        );
      }
      const canvas = new OffscreenCanvas(width, height);
      const ctx = canvas.getContext('2d', { alpha: false });
      if (!ctx) throw new PdfEngineError('NOT_CONFIGURED', 'Could not create a drawing surface.');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, width, height);
      await page.render({
        canvas: null,
        canvasContext: ctx as unknown as CanvasRenderingContext2D,
        viewport,
      }).promise;
      const grey =
        format === 'jpeg' && opts.grayWhenNeutral
          ? grayJpegFromRgba(
              ctx.getImageData(0, 0, width, height).data,
              width,
              height,
              quality,
              false,
            )
          : null;
      const encoded =
        grey ??
        (await blobBytes(
          await canvas.convertToBlob(
            format === 'png' ? { type: 'image/png' } : { type: 'image/jpeg', quality },
          ),
        ));
      page.cleanup();
      canvas.width = 0;
      canvas.height = 0;
      yield {
        page: n,
        name: `${stem}-${String(n).padStart(digits, '0')}.${format === 'png' ? 'png' : 'jpg'}`,
        width,
        height,
        bytes: encoded,
      };
    }
    opts.onProgress?.(pages.length, pages.length, 'Done');
  } finally {
    await closePdfJs(doc);
  }
}

export async function renderPages(
  bytes: Uint8Array,
  opts: RenderOptions = {},
): Promise<RenderedPage[]> {
  const out: RenderedPage[] = [];
  for await (const p of renderPageImages(bytes, opts)) out.push(p);
  return out;
}

/**
 * Rasterizer for compress's rasterise fallback: every page to JPEG at the page's own size.
 * Pages with no colour (all pixels neutral) become greyscale JPEGs.
 */
export const browserRasterizer: Rasterizer = async (bytes, { dpi, quality, onProgress }) => {
  const out: RasterPage[] = [];
  const opts = { dpi, quality, format: 'jpeg' as const, grayWhenNeutral: true, onProgress };
  for await (const p of renderPageImages(bytes, opts)) {
    out.push({ jpeg: p.bytes, widthPt: (p.width * 72) / dpi, heightPt: (p.height * 72) / dpi });
  }
  return out;
};

function toImageData(src: Extract<CodecSource, { kind: 'raw' }>['image']): ImageData {
  const { width, height, channels, data } = src;
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 0, j = 0; i < width * height; i++, j += channels) {
    const o = i * 4;
    if (channels === 1) {
      const g = data[j] as number;
      rgba[o] = g;
      rgba[o + 1] = g;
      rgba[o + 2] = g;
      rgba[o + 3] = 255;
    } else {
      rgba[o] = data[j] as number;
      rgba[o + 1] = data[j + 1] as number;
      rgba[o + 2] = data[j + 2] as number;
      rgba[o + 3] = channels === 4 ? (data[j + 3] as number) : 255;
    }
  }
  return new ImageData(rgba, width, height);
}

/**
 * ImageCodec using createImageBitmap + OffscreenCanvas. Greyscale sources and images whose
 * decoded pixels are all neutral are written by gray-jpeg.ts as 1-channel JPEGs (canvas can only
 * write colour); everything else is a 3-channel canvas JPEG.
 */
export const browserImageCodec: ImageCodec = {
  async transcode(src: CodecSource, target: CodecTarget): Promise<EncodedJpeg> {
    requireOffscreen();
    const source =
      src.kind === 'jpeg'
        ? new Blob([src.bytes as Uint8Array<ArrayBuffer>], { type: 'image/jpeg' })
        : toImageData(src.image);
    const bitmap = await createImageBitmap(source, {
      resizeWidth: target.width,
      resizeHeight: target.height,
      resizeQuality: 'high',
      imageOrientation: 'none', // PDF images carry no EXIF meaning; draw pixels as stored
    } as ImageBitmapOptions);
    const canvas = new OffscreenCanvas(target.width, target.height);
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('no 2d context');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, target.width, target.height);
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close();
    const { width, height } = target;
    const grey = grayJpegFromRgba(
      ctx.getImageData(0, 0, width, height).data,
      width,
      height,
      target.quality,
      target.grayscale,
    );
    if (grey) return { bytes: grey, width, height, channels: 1 };
    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: target.quality });
    return {
      bytes: await blobBytes(blob),
      width: target.width,
      height: target.height,
      channels: 3,
    };
  },
};

/** ImageDecoder for images-to-pdf: anything the browser can decode (WebP, GIF, AVIF, BMP) → PNG. */
export const browserImageDecoder: ImageDecoder = async (bytes) => {
  requireOffscreen();
  const bitmap = await createImageBitmap(new Blob([bytes as Uint8Array<ArrayBuffer>]));
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('no 2d context');
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  return { bytes: await blobBytes(await canvas.convertToBlob({ type: 'image/png' })), kind: 'png' };
};
