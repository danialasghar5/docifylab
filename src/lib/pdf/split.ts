import { PdfEngineError, type ProgressFn } from './errors.ts';
import { copyPagesToNew, loadPdf, savePdf } from './load.ts';
import { expandRanges, formatPageList, parsePageRanges, resolvePages } from './ranges.ts';

export type SplitMode =
  /** One output per range: "1-3, 4-6, 7-" gives three files. */
  | { kind: 'ranges'; ranges: string }
  /** Consecutive chunks of `n` pages. */
  | { kind: 'every'; n: number }
  /** The selected pages, in order, as one file. */
  | { kind: 'extract'; pages: string | number[] };

export interface SplitOutput {
  /** Suggested file name, e.g. "report_pages-1-3.pdf". */
  name: string;
  /** 1-based source page numbers in this output. */
  pages: number[];
  bytes: Uint8Array;
}

function baseName(name: string | undefined): string {
  return (name ?? 'document').replace(/\.pdf$/i, '');
}

export function planSplit(mode: SplitMode, pageCount: number): number[][] {
  switch (mode.kind) {
    case 'ranges':
      return parsePageRanges(mode.ranges, pageCount).map((r) => expandRanges([r]));
    case 'every': {
      if (!Number.isInteger(mode.n) || mode.n < 1) {
        throw new PdfEngineError(
          'INVALID_RANGE',
          'Pages per file must be a whole number of 1 or more.',
        );
      }
      return parsePageRanges(`every ${mode.n}`, pageCount).map((r) => expandRanges([r]));
    }
    case 'extract':
      return [resolvePages(mode.pages, pageCount)];
  }
}

export async function splitPdf(
  bytes: Uint8Array,
  mode: SplitMode,
  opts: { fileName?: string; onProgress?: ProgressFn } = {},
): Promise<SplitOutput[]> {
  const src = await loadPdf(bytes);
  const groups = planSplit(mode, src.getPageCount());
  const base = baseName(opts.fileName);
  const outputs: SplitOutput[] = [];
  for (const [i, pages] of groups.entries()) {
    opts.onProgress?.(i, groups.length, `Writing file ${i + 1} of ${groups.length}`);
    const doc = await copyPagesToNew(src, pages);
    const label = formatPageList(pages).replace(/, /g, '_');
    const prefix = pages.length === 1 ? 'page' : 'pages';
    outputs.push({ name: `${base}_${prefix}-${label}.pdf`, pages, bytes: await savePdf(doc) });
  }
  opts.onProgress?.(groups.length, groups.length, 'Done');
  return outputs;
}
