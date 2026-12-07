/**
 * Pure mappings from a tool's options form to engine requests, plus output naming and
 * summaries. No DOM and no engine calls, so they are unit-tested directly.
 * Input problems the user can fix throw ToolInputError with the message to show.
 */
import type {
  CompressRequest,
  ImagesToPdfOptions,
  PageText,
  ProtectOptions,
  RasterFormat,
  ResizeOptions,
  ResizeResult,
  SplitMode,
} from '../pdf';
import { PdfEngineError } from '../pdf/errors';
import { expandRanges, formatPageList, parsePageRanges, resolvePages } from '../pdf/ranges';
import { ToolInputError } from './tool';

/** The options form (FormData) or anything with the same getter. */
export type Opts = Pick<FormData, 'get'>;

/** Trimmed text value of a field ('' when absent). Never use for passwords. */
export function text(opts: Opts, name: string): string {
  const v = opts.get(name);
  return typeof v === 'string' ? v.trim() : '';
}

/** Raw value, untrimmed: spaces can be part of a password. */
function raw(opts: Opts, name: string): string {
  const v = opts.get(name);
  return typeof v === 'string' ? v : '';
}

function choice<T extends string>(opts: Opts, name: string, allowed: readonly T[], fallback: T): T {
  const v = text(opts, name) as T;
  return allowed.includes(v) ? v : fallback;
}

/** Runs a ranges.ts parser and turns its errors into ToolInputError. */
function asInputError<T>(fn: () => T): T {
  try {
    return fn();
  } catch (err) {
    if (err instanceof PdfEngineError) throw new ToolInputError(err.message);
    throw err;
  }
}

/** The page selection from a "pages: all | some" pair; undefined means all pages. */
export function pageSelection(opts: Opts, what = 'pages'): string | undefined {
  if (text(opts, 'pages') !== 'some') return undefined;
  const range = text(opts, 'range');
  if (!range) throw new ToolInputError(`Enter the ${what} you want, such as 1-3, 5.`);
  return range;
}

/** Checks a range string against a known page count; throws ToolInputError with the reason. */
export function checkSelection(range: string, pageCount: number): number[] {
  return asInputError(() => resolvePages(range, pageCount));
}

export function pagesWord(n: number): string {
  return n === 1 ? '1 page' : `${n} pages`;
}

// ---- Split ----

export function splitModeFrom(opts: Opts): SplitMode {
  const mode = choice(opts, 'mode', ['ranges', 'every', 'extract'] as const, 'ranges');
  if (mode === 'every') {
    const v = text(opts, 'every');
    const n = Number(v);
    if (!/^\d+$/.test(v) || n < 1) {
      throw new ToolInputError(
        'Enter how many pages go in each file, as a whole number of 1 or more.',
      );
    }
    return { kind: 'every', n };
  }
  const field = mode === 'ranges' ? 'ranges' : 'extract';
  const value = text(opts, field);
  if (!value) {
    throw new ToolInputError(
      mode === 'ranges'
        ? 'Enter the page ranges to split by, such as 1-3, 5, 8-.'
        : 'Enter the pages to extract, such as 2, 5-7.',
    );
  }
  return mode === 'ranges' ? { kind: 'ranges', ranges: value } : { kind: 'extract', pages: value };
}

/** Which source pages go into each output file (mirrors the engine's split plan). */
export function splitPlan(mode: SplitMode, pageCount: number): number[][] {
  return asInputError(() => {
    switch (mode.kind) {
      case 'ranges':
        return parsePageRanges(mode.ranges, pageCount).map((r) => expandRanges([r]));
      case 'every':
        return parsePageRanges(`every ${mode.n}`, pageCount).map((r) => expandRanges([r]));
      case 'extract':
        return [resolvePages(mode.pages, pageCount)];
    }
  });
}

/** One line per output, e.g. "File 1: pages 1-3", capped at `max` lines. */
export function describePlan(plan: number[][], max = 6): string[] {
  const lines = plan
    .slice(0, max)
    .map(
      (pages, i) =>
        `File ${i + 1}: ${pages.length === 1 ? 'page' : 'pages'} ${formatPageList(pages)}`,
    );
  if (plan.length > max) lines.push(`and ${plan.length - max} more`);
  return lines;
}

export function splitZipName(fileName: string): string {
  return `${stem(fileName)}_split.zip`;
}

// ---- Compress ----

export const COMPRESS_LEVELS = ['recommended', 'strong', 'lossless'] as const;
export type CompressLevel = (typeof COMPRESS_LEVELS)[number];

/** Recommended matches the engine defaults in compress.ts (quality 0.75, 150 DPI). */
export const LEVEL_SETTINGS: Record<
  Exclude<CompressLevel, 'lossless'>,
  { quality: number; maxDpi: number }
> = {
  recommended: { quality: 0.75, maxDpi: 150 },
  strong: { quality: 0.5, maxDpi: 96 },
};

/**
 * Upload limits are quoted in "MB" that may mean 1,000,000 or 1,048,576 bytes. Aim for the
 * decimal value, so a file that meets it meets either.
 */
export const MB = 1_000_000;

/** Target size in bytes, or null for none. */
export function targetBytesFrom(opts: Opts): number | null {
  const t = choice(opts, 'target', ['none', '1', '2', 'custom'] as const, 'none');
  if (t === 'none') return null;
  if (t !== 'custom') return Number(t) * MB;
  const v = text(opts, 'customMb').replace(',', '.');
  const mb = Number(v);
  if (!v || !Number.isFinite(mb) || mb <= 0) {
    throw new ToolInputError('Enter a target size in MB above 0, such as 0.5 or 5.');
  }
  if (mb < 0.02) throw new ToolInputError('Enter a target size of at least 0.02 MB (20 KB).');
  return Math.round(mb * MB);
}

export function compressRequestFrom(opts: Opts): {
  level: CompressLevel;
  targetBytes: number | null;
  request: CompressRequest;
} {
  const level = choice(opts, 'level', COMPRESS_LEVELS, 'recommended');
  const targetBytes = targetBytesFrom(opts);
  const rasterize = level !== 'lossless' && opts.get('rasterize') === 'on';
  const request: CompressRequest =
    level === 'lossless' ? { losslessOnly: true } : { ...LEVEL_SETTINGS[level] };
  if (targetBytes !== null) request.targetBytes = targetBytes;
  if (rasterize) request.rasterize = true;
  return { level, targetBytes, request };
}

/** Whole-number percentage saved; 0 when the file did not shrink. */
export function percentSaved(before: number, after: number): number {
  if (before <= 0 || after >= before) return 0;
  return Math.round(((before - after) / before) * 100);
}

/** "5 MB" for whole numbers, "0.5 MB" otherwise (decimal MB, as entered). */
export function formatTarget(bytes: number): string {
  // Under 1 MB, say KB (portals state limits like "200 KB").
  if (bytes < MB) return `${Math.round(bytes / (MB / 1000))} KB`;
  return `${Number((bytes / MB).toFixed(2))} MB`;
}

// ---- PDF to images ----

export const DPI_CHOICES = [72, 150, 300] as const;
export const JPEG_QUALITY: Record<string, number> = { high: 0.92, standard: 0.8, small: 0.6 };

export function renderOptionsFrom(
  opts: Opts,
  format: RasterFormat,
): { dpi: number; format: RasterFormat; quality?: number; pages?: string; password?: string } {
  const dpi = Number(text(opts, 'dpi'));
  const out: ReturnType<typeof renderOptionsFrom> = {
    dpi: (DPI_CHOICES as readonly number[]).includes(dpi) ? dpi : 150,
    format,
  };
  if (format === 'jpeg') out.quality = JPEG_QUALITY[text(opts, 'quality')] ?? JPEG_QUALITY.high;
  const pages = pageSelection(opts);
  if (pages) out.pages = pages;
  const password = raw(opts, 'password');
  if (password) out.password = password;
  return out;
}

export function imagesZipName(fileName: string, format: RasterFormat): string {
  return `${stem(fileName)}_${format === 'png' ? 'png' : 'jpg'}.zip`;
}

// ---- Images to PDF ----

export const MARGIN_MM: Record<string, number> = { none: 0, small: 10, large: 20 };

export function imagesToPdfOptionsFrom(opts: Opts): Omit<ImagesToPdfOptions, 'onProgress'> {
  return {
    pageSize: choice(opts, 'pageSize', ['a4', 'letter', 'fit'] as const, 'a4'),
    orientation: choice(opts, 'orientation', ['auto', 'portrait', 'landscape'] as const, 'auto'),
    marginMm: MARGIN_MM[text(opts, 'margin')] ?? 0,
  };
}

/** One image keeps its name; several become "images.pdf". */
export function imagesPdfName(names: string[]): string {
  return names.length === 1 && names[0] ? `${stem(names[0])}.pdf` : 'images.pdf';
}

// ---- Rotate ----

export function rotateSpecFrom(opts: Opts): { angle: 90 | 180 | 270; pages?: string } {
  const angle = Number(choice(opts, 'angle', ['90', '180', '270'] as const, '90')) as
    | 90
    | 180
    | 270;
  const pages = pageSelection(opts, 'pages to rotate');
  return pages ? { angle, pages } : { angle };
}

// ---- Resize page size ----

export const PAPER_NAMES = { a4: 'A4', letter: 'US Letter' } as const;

export function resizeOptionsFrom(opts: Opts): ResizeOptions {
  return {
    size: choice(opts, 'size', ['a4', 'letter'] as const, 'a4'),
    fit: choice(opts, 'fit', ['fit', 'fill'] as const, 'fit'),
    marginMm: Number(choice(opts, 'margin', ['0', '5', '10'] as const, '0')),
    orientation: choice(opts, 'orientation', ['auto', 'portrait', 'landscape'] as const, 'auto'),
  };
}

/** One line per file, e.g. "3 pages resized, 1 already A4". */
export function resizeSummary(
  r: Pick<ResizeResult, 'resized' | 'unchanged'>,
  size: ResizeOptions['size'],
): string {
  const name = PAPER_NAMES[size];
  if (r.resized === 0) return `Every page is already ${name}, so nothing changed`;
  const done = `${pagesWord(r.resized)} resized to ${name}`;
  return r.unchanged ? `${done}, ${r.unchanged} already ${name}` : done;
}

// ---- Protect ----

export function protectOptionsFrom(opts: Opts): ProtectOptions {
  const password = raw(opts, 'password');
  const confirm = raw(opts, 'confirm');
  const owner = raw(opts, 'owner');
  if (!password) throw new ToolInputError('Enter the password people will need to open the PDF.');
  if (password !== confirm) {
    throw new ToolInputError(
      "The two passwords don't match. Enter the same password in both fields.",
    );
  }
  const print = opts.get('allowPrint') === 'on';
  const copy = opts.get('allowCopy') === 'on';
  const edit = opts.get('allowEdit') === 'on';
  const restricted = !print || !copy || !edit;
  if (restricted && !owner) {
    throw new ToolInputError(
      'To restrict printing, copying or editing, also set an owner password. Without one, anyone could lift the restrictions.',
    );
  }
  if (restricted && owner === password) {
    throw new ToolInputError(
      'Use an owner password that differs from the open password. Otherwise the restrictions have no effect.',
    );
  }
  const out: ProtectOptions = { userPassword: password };
  if (owner) out.ownerPassword = owner;
  if (restricted) {
    out.permissions = {
      print: print ? 'full' : 'none',
      extract: copy,
      modify: edit,
      annotate: edit,
      assemble: edit,
    };
  }
  return out;
}

// ---- Text ----

/** Plain text with a separator line before each page. */
export function textDocument(pages: PageText[]): string {
  return pages
    .map(
      (p) =>
        `--- Page ${p.page} ---\n${p.hasText ? p.text.trimEnd() : '[No text layer on this page]'}`,
    )
    .join('\n\n')
    .concat('\n');
}

export function emptyPagesNote(emptyPages: number[]): string | null {
  if (emptyPages.length === 0) return null;
  const list = formatPageList(emptyPages);
  return emptyPages.length === 1
    ? `Page ${list} has no text layer. It looks scanned; OCR for scanned pages is coming soon.`
    : `Pages ${list} have no text layer. They look scanned; OCR for scanned pages is coming soon.`;
}

// ---- Names ----

/** File name without its extension ("report.final.pdf" → "report.final"). */
export function stem(fileName: string): string {
  return fileName.replace(/\.[^.]+$/, '') || 'document';
}
