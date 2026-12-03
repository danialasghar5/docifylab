import { PDFDocument } from 'pdf-lib';
import { PdfEngineError, type ProgressFn } from './errors.ts';
import { carryOverInfo, loadPdf, savePdf } from './load.ts';
import type { PageSelection } from './pages.ts';
import { resolvePages } from './ranges.ts';

export interface MergeInput {
  bytes: Uint8Array;
  /** Shown in error messages, e.g. the file name. */
  name?: string;
  /** Pages to take from this file, in order. Default: all. */
  pages?: PageSelection;
}

/** Merges files in the given order. Title/author come from the first file. */
export async function mergePdfs(
  inputs: MergeInput[],
  onProgress?: ProgressFn,
): Promise<Uint8Array> {
  if (inputs.length === 0)
    throw new PdfEngineError('EMPTY_INPUT', 'Add at least one PDF to merge.');
  const out = await PDFDocument.create({ updateMetadata: false });
  for (const [i, input] of inputs.entries()) {
    const label = input.name ? `"${input.name}"` : `File ${i + 1}`;
    onProgress?.(i, inputs.length, `Adding ${label}`);
    const src = await loadPdf(input.bytes, label);
    let pages: number[];
    try {
      pages = resolvePages(input.pages, src.getPageCount(), { allowDuplicates: true });
    } catch (err) {
      if (err instanceof PdfEngineError) {
        throw new PdfEngineError(err.code, `${label}: ${err.message}`);
      }
      throw err;
    }
    const copied = await out.copyPages(
      src,
      pages.map((p) => p - 1),
    );
    for (const page of copied) out.addPage(page);
    if (i === 0) carryOverInfo(src, out);
  }
  onProgress?.(inputs.length, inputs.length, 'Saving');
  return savePdf(out);
}
