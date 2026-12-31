/**
 * Portal document packager: the decisions behind /portal-doc-packager, kept free of the DOM so
 * they are unit-tested. The page turns files into PDFs, puts them on one page size, combines them
 * or keeps them apart, then fits each output under the upload limit.
 */
import type { PaperSize } from '../pdf/resize';
import { MB, type Opts, text } from './pdf-options';
import { ToolInputError } from './tool';

export type PackageMode = 'combined' | 'separate';
export type PackagePageSize = PaperSize | 'keep';

export interface PackageOptions {
  mode: PackageMode;
  pageSize: PackagePageSize;
  /** Bytes each output must stay under, or null for no limit. Decimal KB/MB (see MB). */
  limitBytes: number | null;
  /** Let the compressor turn pages into images if nothing else reaches the limit. */
  allowRasterize: boolean;
  /** Name for the combined file, without extension. */
  name: string;
}

export const LIMITS = [
  '100',
  '200',
  '300',
  '500',
  '1000',
  '2000',
  '5000',
  'none',
  'custom',
] as const;

function pick<T extends string>(opts: Opts, name: string, allowed: readonly T[], fallback: T): T {
  const v = text(opts, name);
  return (allowed as readonly string[]).includes(v) ? (v as T) : fallback;
}

/** Limit in bytes: the choices are in KB; custom takes KB too, since portals mostly quote KB. */
export function limitBytesFrom(opts: Opts): number | null {
  const v = pick(opts, 'limit', LIMITS, '1000');
  if (v === 'none') return null;
  if (v !== 'custom') return Number(v) * (MB / 1000);
  const raw = text(opts, 'customKb').replace(',', '.');
  const kb = Number(raw);
  if (!raw || !Number.isFinite(kb) || kb <= 0)
    throw new ToolInputError('Enter the upload limit in KB, such as 250 or 4000.');
  if (kb < 20)
    throw new ToolInputError(
      'Enter a limit of at least 20 KB. Smaller files can’t hold a readable page.',
    );
  return Math.round(kb * (MB / 1000));
}

/** Characters most portals and file systems accept; everything else becomes a hyphen. */
export function safeName(raw: string, fallback = 'documents'): string {
  const s = raw
    .trim()
    .replace(/\.pdf$/i, '')
    .replace(/[^\p{L}\p{N}._ -]+/gu, '-')
    .replace(/\s+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 80);
  return s || fallback;
}

export function packageOptionsFrom(opts: Opts): PackageOptions {
  return {
    mode: pick(opts, 'mode', ['combined', 'separate'] as const, 'combined'),
    pageSize: pick(opts, 'pageSize', ['a4', 'letter', 'keep'] as const, 'a4'),
    limitBytes: limitBytesFrom(opts),
    allowRasterize: opts.get('rasterize') === 'on',
    name: safeName(text(opts, 'name')),
  };
}

export type InputKind = 'pdf' | 'image';

/** By content when possible (a renamed file still works), else by extension. */
export function inputKind(bytes: Uint8Array, fileName: string): InputKind | null {
  if (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46)
    return 'pdf';
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'image';
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47)
    return 'image';
  if (
    String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF' &&
    String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP'
  )
    return 'image';
  if (/\.pdf$/i.test(fileName)) return 'pdf';
  return null;
}

export interface PlannedOutput {
  name: string;
  /** Indexes into the input list, in order. */
  inputs: number[];
}

/** Which inputs go into which output file, and its name. Names are unique. */
export function planOutputs(
  fileNames: string[],
  o: Pick<PackageOptions, 'mode' | 'name'>,
): PlannedOutput[] {
  if (o.mode === 'combined') return [{ name: `${o.name}.pdf`, inputs: fileNames.map((_, i) => i) }];
  const used = new Map<string, number>();
  return fileNames.map((f, i) => {
    const base = safeName(f.replace(/\.[^.]+$/, ''), `document-${i + 1}`);
    const n = (used.get(base) ?? 0) + 1;
    used.set(base, n);
    return { name: n === 1 ? `${base}.pdf` : `${base}-${n}.pdf`, inputs: [i] };
  });
}

export interface OutputRow {
  name: string;
  pages: number;
  before: number;
  size: number;
  /** null when there is no limit. */
  met: boolean | null;
  /** Pages turned into images to reach the limit. */
  rasterized: boolean;
}

export interface PackageSummary {
  title: string;
  detail: string;
  tone: 'ok' | 'warn';
  advice: string[];
}

/**
 * Sizes in the same decimal units as the limit, truncated rather than rounded, so a file under the
 * limit never reads as equal to it (499,700 bytes is "499.7 KB", not "500 KB").
 */
export function sizeText(bytes: number): string {
  const trunc = (v: number, places: number) => Math.floor(v * 10 ** places) / 10 ** places;
  if (bytes < 1000) return `${bytes} bytes`;
  if (bytes < MB) return `${trunc(bytes / 1000, 1)} KB`;
  return `${trunc(bytes / MB, 2)} MB`;
}

/** The limit itself, as chosen: "200 KB", "2 MB". */
const limitText = (bytes: number) => (bytes < MB ? `${bytes / 1000} KB` : `${bytes / MB} MB`);

export function summarise(rows: OutputRow[], o: PackageOptions): PackageSummary {
  const failed = rows.filter((r) => r.met === false);
  const pages = rows.reduce((s, r) => s + r.pages, 0);
  const files = rows.length === 1 ? '1 PDF' : `${rows.length} PDFs`;
  const pageWord = pages === 1 ? '1 page' : `${pages} pages`;
  const size =
    o.pageSize === 'keep' ? 'original page sizes' : o.pageSize === 'a4' ? 'A4' : 'US Letter';
  const limit =
    o.limitBytes === null
      ? 'no size limit'
      : `limit ${limitText(o.limitBytes)}${rows.length > 1 ? ' each' : ''}`;
  const detail = `${files} · ${pageWord} · ${size} · ${limit}`;
  const advice: string[] = [];
  if (!failed.length) {
    const title =
      o.limitBytes === null
        ? `Packaged ${files}`
        : rows.length === 1
          ? `Packaged: ${sizeText(rows[0]!.size)}, under ${limitText(o.limitBytes)}`
          : `Packaged ${files}, each under ${limitText(o.limitBytes)}`;
    if (rows.some((r) => r.rasterized))
      advice.push(
        'Some pages were turned into images to reach the limit, so their text can’t be selected or searched. Check they are still readable.',
      );
    return { title, detail, tone: 'ok', advice };
  }
  const names = failed.map((r) => `${r.name} (${sizeText(r.size)})`).join(', ');
  advice.push(
    `Over the limit: ${names}. These are the smallest versions this tool could make; you can still download them.`,
  );
  if (o.mode === 'combined' && rows[0] && rows[0].pages > 1)
    advice.push(
      'If the portal has a separate upload for each document, choose One PDF per file: each file then gets the whole limit.',
    );
  if (!o.allowRasterize)
    advice.push('Allowing pages to be turned into images usually gets scans much smaller.');
  advice.push('Scans made at a lower resolution or in black and white, or fewer pages, also help.');
  return {
    title:
      failed.length === rows.length
        ? 'Couldn’t get under the limit'
        : `${failed.length} of ${rows.length} files are over the limit`,
    detail,
    tone: 'warn',
    advice,
  };
}
