import {
  clip,
  degrees,
  endPath,
  PDFDocument,
  type PDFFont,
  PDFName,
  type PDFPage,
  popGraphicsState,
  pushGraphicsState,
  rectangle,
  rgb,
  StandardFonts,
  setTextRenderingMode,
  TextRenderingMode,
} from 'pdf-lib';
import { beforeAll, describe, expect, it } from 'vitest';
import { checkRedaction } from './redaction.ts';
import { scannedPdf, useLegacyPdfJs } from './test-fixtures.ts';

beforeAll(useLegacyPdfJs);

type Draw = (page: PDFPage, font: PDFFont, doc: PDFDocument) => void;

async function build(
  pages: Draw[],
  opts: { rotate?: number[]; title?: string } = {},
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  if (opts.title) doc.setTitle(opts.title);
  pages.forEach((draw, i) => {
    const page = doc.addPage([300, 400]);
    draw(page, font, doc);
    const r = opts.rotate?.[i];
    if (r) page.setRotation(degrees(r));
  });
  return doc.save();
}

const text = (
  page: PDFPage,
  font: PDFFont,
  s: string,
  x: number,
  y: number,
  color = rgb(0, 0, 0),
) => page.drawText(s, { x, y, font, size: 12, color });
/** A box around 12 pt text whose baseline is at y. */
const box = (page: PDFPage, x: number, y: number, width: number, color = rgb(0, 0, 0)) =>
  page.drawRectangle({ x, y: y - 4, width, height: 16, color });

function addAnnot(doc: PDFDocument, page: PDFPage, subtype: string, rect: number[]) {
  const annot = doc.context.obj({
    Type: 'Annot',
    Subtype: subtype,
    Rect: rect,
    C: [0, 0, 0],
    IC: [0, 0, 0],
  });
  page.node.set(PDFName.of('Annots'), doc.context.obj([doc.context.register(annot)]));
}

describe('checkRedaction', () => {
  it('recovers text under a black box drawn over it', async () => {
    const pdf = await build([
      (p, f) => {
        text(p, f, 'Public line', 20, 340);
        text(p, f, 'Jane Doe', 20, 300);
        box(p, 18, 300, 60);
      },
    ]);
    const r = await checkRedaction(pdf);
    expect(r.recoverable).toBe(1);
    expect(r.boxes).toBe(1);
    expect(r.pagesWithFindings).toEqual([1]);
    const f = r.pages[0]?.findings[0];
    expect(f).toMatchObject({ page: 1, reason: 'under-box', colour: '#000000', text: 'Jane Doe' });
    // Top-down page space: baseline 300 on a 400 pt page, box from y=296 to 312 in PDF space.
    expect(f?.rect).toEqual({ x: 18, y: 88, width: 60, height: 16 });
  });

  it('finds nothing when the text was removed and only the box remains', async () => {
    const pdf = await build([
      (p, f) => {
        text(p, f, 'Public line', 20, 340);
        box(p, 18, 300, 60);
      },
    ]);
    const r = await checkRedaction(pdf);
    expect(r.recoverable).toBe(0);
    expect(r.boxes).toBe(1);
    expect(r.pages[0]?.findings).toEqual([]);
  });

  it('recovers text under a white box and reports its colour', async () => {
    const pdf = await build([
      (p, f) => {
        text(p, f, 'Account 12345678', 20, 300);
        box(p, 18, 300, 120, rgb(1, 1, 1));
      },
    ]);
    const r = await checkRedaction(pdf);
    expect(r.recoverable).toBe(1);
    expect(r.pages[0]?.findings[0]).toMatchObject({
      reason: 'under-box',
      colour: '#ffffff',
      text: 'Account 12345678',
    });
  });

  it('recovers only the covered words of a line', async () => {
    const pdf = await build([
      (p, f) => {
        text(p, f, 'Name:', 20, 300);
        text(p, f, 'Jane Doe', 60, 300);
        box(p, 58, 300, 52);
      },
    ]);
    const r = await checkRedaction(pdf);
    expect(r.pages[0]?.findings.map((x) => x.text)).toEqual(['Jane Doe']);
  });

  it('ignores a box with no text under it, and text beside a box', async () => {
    const pdf = await build([
      (p, f) => {
        text(p, f, 'Beside the box', 100, 300);
        box(p, 20, 200, 60);
      },
    ]);
    const r = await checkRedaction(pdf);
    expect(r.recoverable).toBe(0);
    expect(r.boxes).toBe(1);
  });

  it('does not flag a shaded header drawn under visible text', async () => {
    const pdf = await build([
      (p, f) => {
        box(p, 18, 300, 120, rgb(0.85, 0.85, 0.85));
        text(p, f, 'Column heading', 20, 300);
        box(p, 18, 250, 120);
        text(p, f, 'White on black', 20, 250, rgb(1, 1, 1));
      },
    ]);
    const r = await checkRedaction(pdf);
    expect(r.recoverable).toBe(0);
    expect(r.pages[0]?.findings).toEqual([]);
  });

  it('flags text painted the same colour as the box behind it', async () => {
    const pdf = await build([
      (p, f) => {
        box(p, 18, 300, 60);
        text(p, f, 'Hidden', 20, 300);
      },
    ]);
    const r = await checkRedaction(pdf);
    expect(r.recoverable).toBe(1);
    expect(r.pages[0]?.findings[0]).toMatchObject({
      reason: 'same-colour',
      text: 'Hidden',
      colour: '#000000',
    });
  });

  it('reports an unapplied /Redact annotation and the text under it', async () => {
    const pdf = await build([
      (p, f, doc) => {
        text(p, f, 'Case 2026-001', 20, 300);
        text(p, f, 'Keep this', 20, 200);
        addAnnot(doc, p, 'Redact', [18, 296, 110, 312]);
      },
    ]);
    const r = await checkRedaction(pdf);
    expect(r.unappliedRedactions).toBe(1);
    expect(r.recoverable).toBe(1);
    expect(r.pages[0]?.findings[0]).toMatchObject({
      reason: 'redact-unapplied',
      annotation: 'Redact',
      text: 'Case 2026-001',
    });
  });

  it('reports an unapplied /Redact annotation even with no text under it', async () => {
    const pdf = await build([(p, _f, doc) => addAnnot(doc, p, 'Redact', [18, 296, 110, 312])]);
    const r = await checkRedaction(pdf);
    expect(r.unappliedRedactions).toBe(1);
    expect(r.recoverable).toBe(0);
    expect(r.pages[0]?.findings[0]).toMatchObject({ reason: 'redact-unapplied', text: '' });
  });

  it('flags a Square annotation drawn over text', async () => {
    const pdf = await build([
      (p, f, doc) => {
        text(p, f, 'Under a mark', 20, 300);
        addAnnot(doc, p, 'Square', [15, 290, 120, 318]);
      },
    ]);
    const r = await checkRedaction(pdf);
    expect(r.pages[0]?.findings[0]).toMatchObject({
      reason: 'under-annotation',
      annotation: 'Square',
      text: 'Under a mark',
    });
  });

  it('works on rotated pages', async () => {
    const pdf = await build(
      [
        (p, f) => {
          text(p, f, 'Rotated secret', 20, 300);
          box(p, 18, 300, 90);
        },
      ],
      { rotate: [90] },
    );
    const r = await checkRedaction(pdf);
    expect(r.pages[0]).toMatchObject({ width: 400, height: 300 });
    expect(r.pages[0]?.findings[0]).toMatchObject({ reason: 'under-box', text: 'Rotated secret' });
    const rect = r.pages[0]?.findings[0]?.rect;
    // Rotated 90°: the 90×16 box becomes 16 wide and 90 tall.
    expect([rect?.width, rect?.height]).toEqual([16, 90]);
  });

  it('counts boxes and pages across a multi-page document', async () => {
    const pdf = await build([
      (p, f) => {
        text(p, f, 'Page one secret', 20, 300);
        box(p, 18, 300, 100);
        box(p, 18, 200, 60);
      },
      (p, f) => text(p, f, 'Nothing hidden here', 20, 300),
      (p, f) => {
        text(p, f, 'Third', 20, 300);
        box(p, 18, 300, 40);
      },
    ]);
    const r = await checkRedaction(pdf);
    expect(r.pageCount).toBe(3);
    expect(r.boxes).toBe(3);
    expect(r.recoverable).toBe(2);
    expect(r.pagesWithFindings).toEqual([1, 3]);
  });

  it('notes invisible text that is not under a box', async () => {
    const pdf = await build([
      (p, f) => {
        p.pushOperators(pushGraphicsState(), setTextRenderingMode(TextRenderingMode.Invisible));
        text(p, f, 'Invisible words', 20, 300);
        p.pushOperators(popGraphicsState());
      },
    ]);
    const r = await checkRedaction(pdf);
    expect(r.recoverable).toBe(0);
    expect(r.pages[0]).toMatchObject({ invisibleChars: 14, invisibleSample: 'Invisible words' });
  });

  it('marks invisible text found under a box', async () => {
    const pdf = await build([
      (p, f) => {
        p.pushOperators(pushGraphicsState(), setTextRenderingMode(TextRenderingMode.Invisible));
        text(p, f, 'OCR words', 20, 300);
        p.pushOperators(popGraphicsState());
        box(p, 18, 300, 80);
      },
    ]);
    const r = await checkRedaction(pdf);
    expect(r.pages[0]?.findings[0]).toMatchObject({
      reason: 'under-box',
      text: 'OCR words',
      invisibleText: true,
    });
  });

  it('says when pages have no text layer', async () => {
    const r = await checkRedaction(await scannedPdf(2, 2000));
    expect(r.noTextLayer).toBe(true);
    expect(r.pages.every((p) => p.imageOnly)).toBe(true);
    expect(r.pagesWithoutText).toEqual([1, 2]);
    expect(r.recoverable).toBe(0);
  });

  it('ignores a box clipped away from the text', async () => {
    const pdf = await build([
      (p, f) => {
        text(p, f, 'Still visible', 20, 300);
        p.pushOperators(pushGraphicsState(), rectangle(200, 0, 50, 50), clip(), endPath());
        box(p, 18, 300, 100);
        p.pushOperators(popGraphicsState());
      },
    ]);
    const r = await checkRedaction(pdf);
    expect(r.recoverable).toBe(0);
  });

  it('follows the transform into form XObjects', async () => {
    const src = await build([(p, f) => text(p, f, 'Inside a form', 20, 300)]);
    const doc = await PDFDocument.create();
    const [form] = await doc.embedPdf(src);
    if (!form) throw new Error('embed failed');
    const page = doc.addPage([300, 400]);
    // Half size, moved right: the text lands at x = 10 + 50, baseline y = 150 + 20.
    page.drawPage(form, { x: 50, y: 20, xScale: 0.5, yScale: 0.5 });
    page.drawRectangle({ x: 58, y: 166, width: 45, height: 10, color: rgb(0, 0, 0) });
    const r = await checkRedaction(await doc.save());
    expect(r.pages[0]?.findings[0]).toMatchObject({ reason: 'under-box', text: 'Inside a form' });
  });

  it('lists other places information can remain', async () => {
    const pdf = await build([(p, f) => text(p, f, 'Hello', 20, 300)], {
      title: 'Draft v3 – J. Smith',
    });
    const r = await checkRedaction(pdf);
    const props = r.other.find((o) => o.label === 'Document properties');
    expect(props?.detail).toContain('Title: Draft v3 – J. Smith');
  });
});
