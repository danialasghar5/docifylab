import { PdfEngineError } from './errors.ts';
import { copyPagesToNew, loadPdf, savePdf } from './load.ts';
import { resolvePages } from './ranges.ts';

/** Page selection: a range string ("1-3, 5") or explicit 1-based numbers. */
export type PageSelection = string | number[];

/** Removes the selected pages. At least one page must remain. */
export async function removePages(bytes: Uint8Array, remove: PageSelection): Promise<Uint8Array> {
  const src = await loadPdf(bytes);
  const count = src.getPageCount();
  const drop = new Set(resolvePages(remove, count, { allowDuplicates: true }));
  const keep: number[] = [];
  for (let p = 1; p <= count; p++) if (!drop.has(p)) keep.push(p);
  if (keep.length === 0) {
    throw new PdfEngineError('INVALID_RANGE', 'That would remove every page. Keep at least one.');
  }
  return savePdf(await copyPagesToNew(src, keep));
}

/** Copies the selected pages, in the order given, into one new PDF. */
export async function extractPages(bytes: Uint8Array, pages: PageSelection): Promise<Uint8Array> {
  const src = await loadPdf(bytes);
  return savePdf(await copyPagesToNew(src, resolvePages(pages, src.getPageCount())));
}

/**
 * Reorders pages. `order` must name every page exactly once (a permutation), e.g. [3, 1, 2].
 * Use extractPages to drop or duplicate pages.
 */
export async function reorderPages(bytes: Uint8Array, order: number[]): Promise<Uint8Array> {
  const src = await loadPdf(bytes);
  const count = src.getPageCount();
  const pages = resolvePages(order, count);
  if (pages.length !== count) {
    throw new PdfEngineError(
      'INVALID_RANGE',
      `The new order lists ${pages.length} of ${count} pages. List every page once.`,
    );
  }
  return savePdf(await copyPagesToNew(src, pages));
}

/** Page count without parsing more than needed (still a full pdf-lib parse). */
export async function getPageCount(bytes: Uint8Array): Promise<number> {
  return (await loadPdf(bytes)).getPageCount();
}
