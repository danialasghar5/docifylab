/**
 * PDF accessibility check: reads the file with pdf-lib (catalog, structure tree, annotations,
 * fonts) and pdf.js (text, marked content, colours), runs every check in registry.ts and returns
 * the findings in registry order. Runs in the engine worker; nothing leaves the device.
 *
 * Encrypted files are decrypted with qpdf first (with the password, or none when only
 * permissions are set), because pdf-lib can't read encrypted strings such as alternate text.
 */
import { PDFDict } from 'pdf-lib';
import { PdfEngineError, type ProgressFn } from '../pdf/errors.ts';
import { loadPdf } from '../pdf/load.ts';
import { closePdfJs, getPdfJs, openPdfJs } from '../pdf/pdfjs.ts';
import { isEncrypted, unlock } from '../pdf/qpdf.ts';
import { checkAnnotations, readAnnotations } from './annotations.ts';
import { readContent } from './content.ts';
import { checkContent } from './content-checks.ts';
import { checkDocument, readDocument, readEncryption } from './document.ts';
import { readFonts } from './fonts.ts';
import { refKey, resolve } from './objects.ts';
import { CHECKS } from './registry.ts';
import { readStructure } from './structure.ts';
import { checkStructure, readingOrder } from './structure-checks.ts';
import type { AccessibilityReport, CheckResult, Finding } from './types.ts';

export type { AccessibilityReport, Finding, Outcome, ReadingOrderEntry } from './types.ts';

export async function checkAccessibility(
  bytes: Uint8Array,
  opts: { password?: string; onProgress?: ProgressFn } = {},
): Promise<AccessibilityReport> {
  let plain = bytes;
  const encryption = isEncrypted(bytes) ? readEncryption(bytes) : null;
  if (encryption) plain = await unlock(bytes, opts.password ?? '');

  const doc = await loadPdf(plain, 'This PDF');
  const ctx = doc.context;
  const catalog = doc.catalog as unknown as PDFDict;
  const pages = doc.getPages();
  const pageIndex = new Map(pages.map((p, i) => [refKey(p.ref), i + 1]));
  const infoObj = resolve(ctx, ctx.trailerInfo.Info);
  const info = infoObj instanceof PDFDict ? infoObj : undefined;
  const docFacts = readDocument(ctx, catalog, info, pages.length, encryption);
  const structure = readStructure(ctx, catalog, (ref) => pageIndex.get(refKey(ref)) ?? null);
  const annots = readAnnotations(ctx, pages);
  const fonts = readFonts(ctx, pages);

  const lib = await getPdfJs();
  const pdfjs = await openPdfJs(plain);
  let content: Awaited<ReturnType<typeof readContent>>;
  try {
    content = await readContent(pdfjs, lib, opts.onProgress);
  } finally {
    await closePdfJs(pdfjs);
  }
  if (content.length !== pages.length) {
    throw new PdfEngineError('INVALID_PDF', 'This PDF’s page tree could not be read consistently.');
  }
  const byPage = new Map(content.map((p) => [p.page, p]));
  const tagged = docFacts.marked && docFacts.hasStructTreeRoot;

  const results: Record<string, CheckResult> = {
    ...checkDocument({ ...docFacts, pagesWithText: content.filter((p) => p.chars > 0).length }),
    ...checkStructure(structure, byPage),
    ...checkAnnotations(annots, structure.nodes, tagged),
    ...checkContent(content, fonts, structure.nodes, tagged),
  };
  if (structure.truncated && results['reading-order']) {
    results['reading-order'].detail +=
      ' The structure tree is very large; only the first 100,000 elements were read.';
  }

  const findings: Finding[] = CHECKS.map((meta) => {
    const r = results[meta.id];
    if (!r) throw new Error(`No result for check ${meta.id}`);
    return { ...meta, ...r };
  });
  const counts = { failed: 0, passed: 0, review: 0, na: 0 };
  for (const f of findings) counts[f.result]++;
  opts.onProgress?.(pages.length, pages.length, 'Done');
  return {
    pageCount: pages.length,
    tagged,
    findings,
    readingOrder: readingOrder(structure, byPage),
    counts,
  };
}
