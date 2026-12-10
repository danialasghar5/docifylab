/**
 * The PDF engine's public surface, shaped for an RPC bridge into a Web Worker: every argument and
 * result is structured-cloneable (Uint8Array, plain objects, strings, numbers). The only function
 * argument is the optional progress callback, which the bridge proxies.
 *
 * Errors are PdfEngineError with a stable `code`; use serializeError() when posting them back,
 * because custom Error fields do not survive structured cloning.
 */
import { type SignatureReport, verifyPdfSignatures } from '../signature/verify.ts';
import { checkAccessibility } from '../accessibility/index.ts';
import type { AccessibilityReport } from '../accessibility/types.ts';
import {
  type CompressMode,
  type CompressResult,
  compressPdf,
  compressToTarget,
  type ImageCodec,
  type Rasterizer,
  type TargetResult,
} from './compress.ts';
import { checkEdits, type EditReport } from './edit-check.ts';
import { PdfEngineError, type ProgressFn } from './errors.ts';
import {
  type ImageDecoder,
  type ImageInput,
  type ImagesToPdfOptions,
  imagesToPdf,
} from './images-to-pdf.ts';
import { inspectPdf, type SpecimenReport } from './inspect.ts';
import { type MergeInput, mergePdfs } from './merge.ts';
import { type OcrAssets, type OcrPage, ocrPages } from './ocr.ts';
import {
  extractPages,
  getPageCount,
  type PageSelection,
  removePages,
  reorderPages,
} from './pages.ts';
import { configurePdfJs, type PdfJsConfig } from './pdfjs.ts';
import {
  configureQpdf,
  optimizeLossless,
  type ProtectOptions,
  protect,
  type QpdfConfig,
  unlock,
} from './qpdf.ts';
import { type PageRange, parsePageRanges } from './ranges.ts';
import { checkRedaction, type RedactionReport } from './redaction.ts';
import type { RasterFormat, RenderedPage } from './render.ts';
import { type ResizeOptions, type ResizeResult, resizePdf } from './resize.ts';
import { type RotateSpec, rotatePdf } from './rotate.ts';
import { type SplitMode, type SplitOutput, splitPdf } from './split.ts';
import {
  checkStatement,
  type StatementCheck,
  type StatementCheckOptions,
} from './statement-check.ts';
import { extractText, extractTextItems, type PageItems, type TextResult } from './text.ts';
import { type ZipEntry, zipFiles } from './zip.ts';

export type { RevisionChange } from '../signature/changes.ts';
export type { CertSummary, SignatureCheck, SignatureReport } from '../signature/verify.ts';
export type {
  CodecSource,
  CodecTarget,
  EncodedJpeg,
  ImageCodec,
  Rasterizer,
  RasterPage,
} from './compress.ts';
export type {
  AnnotationOverText,
  ChangeKind,
  EditSignal,
  MetadataSummary,
  RetypeFinding,
  RevisionSummary,
  SignatureSummary,
  Strength,
} from './edit-signals.ts';
export type { PdfErrorCode, ProgressFn, SerializedError } from './errors.ts';
export { PdfEngineError, serializeError } from './errors.ts';
export type { ImageDecoder, OrientationOption, PageSizeOption } from './images-to-pdf.ts';
export type { FontReport, PageReport } from './inspect.ts';
export type { Permissions } from './qpdf.ts';
export type {
  FindingReason,
  OtherPlace,
  PageRedaction,
  RedactionFinding,
  RedactionReport,
} from './redaction.ts';
export type { StatementCheck, StatementCheckOptions } from './statement-check.ts';
export type { PageItems, PageText, PositionedText } from './text.ts';
export type {
  CompressMode,
  CompressResult,
  EditReport,
  ImageInput,
  ImagesToPdfOptions,
  MergeInput,
  OcrPage,
  PageRange,
  PageSelection,
  ProtectOptions,
  RasterFormat,
  RenderedPage,
  ResizeOptions,
  ResizeResult,
  RotateSpec,
  SpecimenReport,
  SplitMode,
  SplitOutput,
  TargetResult,
  TextResult,
  ZipEntry,
};

export interface EngineConfig {
  pdfjs?: PdfJsConfig;
  qpdf?: QpdfConfig;
  ocr?: OcrAssets;
  /**
   * Browser pieces. Leave unset to load render.ts's OffscreenCanvas implementations on first use;
   * tests inject stubs.
   */
  imageCodec?: ImageCodec;
  rasterizer?: Rasterizer;
  imageDecoder?: ImageDecoder;
}

export interface CompressRequest {
  /** Fixed settings. Ignored when targetBytes is set. */
  quality?: number;
  maxDpi?: number;
  /** Aim for this size; binary-searches quality and DPI. */
  targetBytes?: number;
  /** Rasterise every page (scans). With targetBytes, allows it as a last resort. */
  rasterize?: boolean;
  /** Skip the image pass (lossless only). */
  losslessOnly?: boolean;
}

export interface PdfEngine {
  pageCount(bytes: Uint8Array): Promise<number>;
  /** Validates a range string against a page count; throws INVALID_RANGE with a precise message. */
  parseRanges(input: string, pageCount: number): Promise<PageRange[]>;
  merge(inputs: MergeInput[], onProgress?: ProgressFn): Promise<Uint8Array>;
  split(
    bytes: Uint8Array,
    mode: SplitMode,
    fileName?: string,
    onProgress?: ProgressFn,
  ): Promise<SplitOutput[]>;
  rotate(bytes: Uint8Array, spec: RotateSpec): Promise<Uint8Array>;
  /** Puts every page on A4 or US Letter, keeping content vector. */
  resize(bytes: Uint8Array, opts: ResizeOptions, onProgress?: ProgressFn): Promise<ResizeResult>;
  removePages(bytes: Uint8Array, pages: PageSelection): Promise<Uint8Array>;
  extractPages(bytes: Uint8Array, pages: PageSelection): Promise<Uint8Array>;
  reorderPages(bytes: Uint8Array, order: number[]): Promise<Uint8Array>;
  imagesToPdf(
    images: ImageInput[],
    opts?: Omit<ImagesToPdfOptions, 'onProgress'>,
    onProgress?: ProgressFn,
  ): Promise<Uint8Array>;
  inspect(bytes: Uint8Array, password?: string, onProgress?: ProgressFn): Promise<SpecimenReport>;
  extractText(
    bytes: Uint8Array,
    opts?: { password?: string; pages?: PageSelection },
    onProgress?: ProgressFn,
  ): Promise<TextResult>;
  /** Positioned text runs per page (for table and statement extraction). */
  extractTextItems(
    bytes: Uint8Array,
    opts?: { password?: string; pages?: PageSelection },
    onProgress?: ProgressFn,
  ): Promise<{ pages: PageItems[] }>;
  /** Text still in the file under boxes, images and annotations (redaction check). */
  checkRedaction(
    bytes: Uint8Array,
    opts?: { password?: string },
    onProgress?: ProgressFn,
  ): Promise<RedactionReport>;
  /** Save history, metadata, fonts and covered text: signals that a PDF was changed after it was made. */
  checkEdits(
    bytes: Uint8Array,
    opts?: { password?: string },
    onProgress?: ProgressFn,
  ): Promise<EditReport>;
  /** Bank statement checker: running-balance check on the parsed transactions, plus edit and table-font signals. */
  checkStatement(
    bytes: Uint8Array,
    opts?: StatementCheckOptions,
    onProgress?: ProgressFn,
  ): Promise<StatementCheck>;
  /** Checks every digital signature and document timestamp (Verify PDF signature). */
  verifySignatures(
    bytes: Uint8Array,
    opts?: { password?: string },
    onProgress?: ProgressFn,
  ): Promise<SignatureReport>;
  /** Accessibility checks: tags, metadata, structure, annotations, fonts, contrast estimate. */
  checkAccessibility(
    bytes: Uint8Array,
    opts?: { password?: string },
    onProgress?: ProgressFn,
  ): Promise<AccessibilityReport>;
  ocr(
    bytes: Uint8Array,
    pages: number[],
    opts?: { lang?: string; dpi?: number; password?: string },
    onProgress?: ProgressFn,
  ): Promise<OcrPage[]>;
  protect(bytes: Uint8Array, opts: ProtectOptions): Promise<Uint8Array>;
  unlock(bytes: Uint8Array, password?: string): Promise<Uint8Array>;
  optimizeLossless(bytes: Uint8Array): Promise<Uint8Array>;
  compress(
    bytes: Uint8Array,
    req: CompressRequest,
    onProgress?: ProgressFn,
  ): Promise<CompressResult | TargetResult>;
  renderPages(
    bytes: Uint8Array,
    opts: {
      dpi?: number;
      format?: RasterFormat;
      quality?: number;
      pages?: PageSelection;
      password?: string;
      fileName?: string;
    },
    onProgress?: ProgressFn,
  ): Promise<RenderedPage[]>;
  zip(entries: ZipEntry[]): Promise<Uint8Array>;
}

export function createPdfEngine(config: EngineConfig = {}): PdfEngine {
  if (config.pdfjs) configurePdfJs(config.pdfjs);
  if (config.qpdf) configureQpdf(config.qpdf);
  const browser = () => import('./render.ts');
  const codec = async () => config.imageCodec ?? (await browser()).browserImageCodec;
  const rasterizer = async () => config.rasterizer ?? (await browser()).browserRasterizer;
  const decoder = async () => config.imageDecoder ?? (await browser()).browserImageDecoder;
  const lossless = config.qpdf ? optimizeLossless : undefined;

  return {
    pageCount: getPageCount,
    parseRanges: async (input, count) => parsePageRanges(input, count),
    merge: mergePdfs,
    split: (bytes, mode, fileName, onProgress) => splitPdf(bytes, mode, { fileName, onProgress }),
    rotate: rotatePdf,
    resize: resizePdf,
    removePages,
    extractPages,
    reorderPages,
    imagesToPdf: async (images, opts = {}, onProgress) =>
      imagesToPdf(images, { ...opts, onProgress, decode: await decoder() }),
    inspect: (bytes, password, onProgress) => inspectPdf(bytes, { password, onProgress }),
    extractText: (bytes, opts = {}, onProgress) => extractText(bytes, { ...opts, onProgress }),
    extractTextItems: (bytes, opts = {}, onProgress) =>
      extractTextItems(bytes, { ...opts, onProgress }),
    checkRedaction: (bytes, opts = {}, onProgress) =>
      checkRedaction(bytes, { ...opts, onProgress }),
    checkEdits: (bytes, opts = {}, onProgress) => checkEdits(bytes, { ...opts, onProgress }),
    checkStatement: (bytes, opts = {}, onProgress) =>
      checkStatement(bytes, { ...opts, onProgress }),
    // qpdf decrypts only to read the names and reasons; signatures are checked on the original bytes.
    verifySignatures: (bytes, opts = {}, onProgress) =>
      verifyPdfSignatures(bytes, {
        ...opts,
        onProgress,
        decrypt: config.qpdf ? unlock : undefined,
      }),
    checkAccessibility: (bytes, opts = {}, onProgress) =>
      checkAccessibility(bytes, { ...opts, onProgress }),
    ocr: async (bytes, pages, opts = {}, onProgress) => {
      if (!config.ocr) throw new PdfEngineError('NOT_CONFIGURED', 'OCR assets are not configured.');
      const { renderPages } = await browser();
      return ocrPages(
        pages,
        async (page, dpi) => {
          const [img] = await renderPages(bytes, {
            pages: [page],
            dpi,
            format: 'png',
            password: opts.password,
          });
          if (!img)
            throw new PdfEngineError('INVALID_RANGE', `Page ${page} could not be rendered.`);
          return new Blob([img.bytes as Uint8Array<ArrayBuffer>], { type: 'image/png' });
        },
        { ...config.ocr, lang: opts.lang, dpi: opts.dpi, onProgress },
      );
    },
    protect,
    unlock,
    optimizeLossless,
    compress: async (bytes, req, onProgress) => {
      const deps = {
        lossless,
        codec: req.losslessOnly ? undefined : await codec(),
        rasterize: req.rasterize ? await rasterizer() : undefined,
      };
      if (req.targetBytes !== undefined) {
        return compressToTarget(bytes, req.targetBytes, {
          ...deps,
          allowRasterize: req.rasterize,
          onProgress,
        });
      }
      return compressPdf(bytes, {
        ...deps,
        quality: req.quality,
        maxDpi: req.maxDpi,
        rasterizeAll: req.rasterize,
        onProgress,
      });
    },
    renderPages: async (bytes, opts, onProgress) =>
      (await browser()).renderPages(bytes, { ...opts, onProgress }),
    zip: async (entries) => zipFiles(entries),
  };
}
