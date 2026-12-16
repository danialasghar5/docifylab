import { readFileSync } from 'node:fs';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { beforeAll, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { inspectPdf, type SpecimenReport } from '../pdf/inspect';
import { fakeJpeg, useLegacyPdfJs } from '../pdf/test-fixtures';
import { inspectReceipt } from '../local/receipt-summaries';
import { fontsLine, headline, nextSteps, pageRanges, pageSizeLines, reportText, textLayerLine } from './inspect-report';

beforeAll(useLegacyPdfJs);

const A4: [number, number] = [595.28, 841.89];

/** The page's worked example: a 3-page A4 application, page 2 a scanned ID, Helvetica not embedded. */
async function applicationPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  doc.setTitle('Application form');
  doc.setAuthor('A. Applicant');
  doc.setCreator('Example Writer 7');
  doc.setProducer('Example PDF Library 2.1');
  doc.setCreationDate(new Date('2026-11-30T09:12:00Z'));
  doc.setModificationDate(new Date('2026-11-30T09:15:00Z'));
  const text = (s: string) => {
    const p = doc.addPage(A4);
    p.drawText(s, { x: 72, y: 760, font, size: 12 });
  };
  text('Section 1. Personal details. Name, address and contact information for the applicant.');
  const scan = doc.addPage(A4);
  scan.drawImage(await doc.embedJpg(fakeJpeg(2480, 3508, { padBytes: 40_000 })), { x: 0, y: 0, width: A4[0], height: A4[1] });
  text('Section 3. Declaration. I confirm the information in this application is accurate.');
  return doc.save();
}

/** Lines the page quotes word for word, in this order. */
export const WORKED_EXAMPLE = [
  '3 pages, A4 portrait, 41 KB, PDF 1.7.',
  'Text layer: Missing on page 2; it has an image and looks like a scan',
  'Fonts: 1 font, not embedded: Helvetica',
  'Images: 1',
  'Pages 1–3: A4 portrait, 210 × 297 mm (595 × 842 pt)',
  'Helvetica (Type1): not embedded',
  'Made with: Example Writer 7',
  'PDF written by: Example PDF Library 2.1',
  'Page 2 is a picture with no text layer, so its words can’t be searched, copied or read aloud until it is run through OCR.',
];

let r: SpecimenReport;
beforeAll(async () => {
  r = await inspectPdf(await applicationPdf());
});

describe('worked example (quoted on the page)', () => {
  it('produces the quoted lines in order', () => {
    const lines = reportText(r, 'application.pdf', new Date('2026-12-16T10:00:00Z')).split('\n');
    let at = -1;
    for (const l of WORKED_EXAMPLE) {
      const i = lines.indexOf(l, at + 1);
      expect(i, l).toBeGreaterThan(at);
      at = i;
    }
  });

  it('is quoted word for word in the page content', () => {
    const page = JSON.stringify(
      parse(readFileSync(new URL('../../content/tools/pdf-inspector.yaml', import.meta.url), 'utf8')),
    );
    for (const l of WORKED_EXAMPLE) expect(page, l).toContain(JSON.stringify(l).slice(1, -1));
  });

  it('keeps the receipt to counts: no title, author, dates or font names', () => {
    const rec = JSON.stringify(inspectReceipt(r));
    expect(inspectReceipt(r)).toMatchObject({ pages: 3, pages_likely_scanned: 1, fonts_not_embedded: 1, images: 1 });
    for (const secret of ['Application form', 'Applicant', 'Example Writer', '2026', 'Helvetica']) expect(rec).not.toContain(secret);
  });
});

const page = (n: number, over: Partial<SpecimenReport['pages'][number]> = {}) => ({
  page: n, widthPt: 595.3, heightPt: 841.9, widthMm: 210, heightMm: 297, rotation: 0, paperSize: 'A4',
  hasText: true, charCount: 100, imageCount: 0, likelyScanned: false, ...over,
});
const base = (over: Partial<SpecimenReport> = {}): SpecimenReport => ({
  fileSize: 2_500_000, pdfVersion: '1.4', encrypted: false, needsPassword: false, pageCount: 4,
  pages: [page(1), page(2), page(3), page(4)],
  metadata: { title: null, author: null, subject: null, keywords: null, creator: null, producer: null, created: null, modified: null },
  pagesWithoutText: [], likelyScanned: false, fonts: [], imageCount: 0, pdfa: null, linearized: false, hasForms: false, hasSignatures: false,
  ...over,
});

describe('wording', () => {
  it('writes page ranges', () => {
    expect(pageRanges([1, 2, 3, 5, 7, 8])).toBe('1–3, 5, 7–8');
    expect(pageRanges([4])).toBe('4');
  });

  it('groups consecutive pages of one size and names rotation and custom sizes', () => {
    const r2 = base({ pages: [page(1), page(2), page(3, { widthPt: 841.9, heightPt: 595.3, widthMm: 297, heightMm: 210, rotation: 90 }), page(4, { paperSize: null, widthPt: 300, heightPt: 400, widthMm: 105.8, heightMm: 141.1 })] });
    expect(pageSizeLines(r2)).toEqual([
      'Pages 1–2: A4 portrait, 210 × 297 mm (595 × 842 pt)',
      'Page 3: A4 landscape, 297 × 210 mm (842 × 595 pt), rotated 90°',
      'Page 4: Custom portrait, 106 × 141 mm (300 × 400 pt)',
    ]);
    expect(headline(r2).text).toBe('4 pages, 3 page sizes, 2.4 MB, PDF 1.4.');
    expect(nextSteps(r2).map((s) => s.href)).toEqual(['/compress-pdf', '/resize-pdf-to-a4']);
  });

  it('agrees in number for scans and fonts', () => {
    const scans = base({ pagesWithoutText: [2, 3, 4], pages: [page(1), page(2, { likelyScanned: true }), page(3, { likelyScanned: true }), page(4, { hasText: false })] });
    expect(textLayerLine(scans)).toBe('Missing on pages 2–4; pages 2–3 have images and look like scans');
    expect(nextSteps(scans)[1]!.text).toMatch(/^Pages 2–3 are pictures .* until they are run through OCR\.$/);
    const fonts = (embedded: boolean[]) => base({ fonts: embedded.map((e, i) => ({ name: `F${i}`, type: 'TrueType', embedded: e, subset: e })) });
    expect(fontsLine(fonts([true, true]))).toBe('2 fonts, all embedded');
    expect(fontsLine(fonts([false, false]))).toBe('2 fonts, none embedded: F0, F1');
    expect(fontsLine(fonts([true, false]))).toBe('2 fonts; 1 not embedded: F1');
  });

  it('says only what it can when a password is needed', () => {
    const locked = base({ needsPassword: true, encrypted: true, pageCount: null, pages: [] });
    expect(headline(locked).text).toBe('This PDF needs a password to open.');
    expect(nextSteps(locked)).toEqual([]);
    expect(reportText(locked, 'x.pdf', new Date(0))).not.toContain('Text layer');
  });

  it('points to tools that exist, never to OCR, and never judges the document', () => {
    const all = base({ encrypted: true, hasSignatures: true, pagesWithoutText: [1], pages: [page(1, { likelyScanned: true, hasText: false }), page(2, { widthMm: 216, heightMm: 279, widthPt: 612, heightPt: 792, paperSize: 'Letter' })] });
    const hrefs = nextSteps(all).flatMap((s) => (s.href ? [s.href] : []));
    for (const h of hrefs) expect(readFileSync(`src/content/tools${h}.yaml`, 'utf8')).not.toMatch(/^status: planned/m);
    expect(hrefs).not.toContain('/ocr-pdf');
    expect(reportText(all, 'x.pdf', new Date(0))).not.toMatch(/\b(fake|genuine|authentic|safe|compliant|valid)\b/i);
  });
});
