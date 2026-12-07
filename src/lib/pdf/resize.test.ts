import {
  decodePDFRawStream,
  degrees,
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  type PDFNumber,
  type PDFRawStream,
  type PDFRef,
  StandardFonts,
} from 'pdf-lib';
import { beforeAll, describe, expect, it } from 'vitest';
import { PAGE_SIZES } from './images-to-pdf.ts';
import { resizePdf, scaleFor, targetSize } from './resize.ts';
import { useLegacyPdfJs } from './test-fixtures.ts';
import { extractTextItems } from './text.ts';

beforeAll(useLegacyPdfJs);

const A4 = PAGE_SIZES.a4;
const LETTER = PAGE_SIZES.letter;
const MM = 72 / 25.4;

/** One page per size, each with markers TL/BR near its corners and a centred label. */
async function mixedPdf(
  sizes: { size: [number, number]; rotate?: number; label: string }[],
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const { size, rotate, label } of sizes) {
    const [w, h] = size;
    const page = doc.addPage(size);
    page.drawText(`${label}TL`, { x: 2, y: h - 12, font, size: 10 });
    page.drawText(`${label}BR`, { x: w - 40, y: 2, font, size: 10 });
    page.drawRectangle({ x: 0, y: 0, width: w, height: h, borderWidth: 1 });
    if (rotate) page.setRotation(degrees(rotate));
  }
  return doc.save();
}

async function boxes(bytes: Uint8Array) {
  const doc = await PDFDocument.load(bytes);
  return doc.getPages().map((p) => {
    const r = p.getRotation().angle;
    const { width, height } = p.getMediaBox();
    const quarter = r % 180 !== 0;
    return { w: quarter ? height : width, h: quarter ? width : height, rotation: r };
  });
}

function expectSize(actual: { w: number; h: number }, [w, h]: [number, number]) {
  expect(actual.w).toBeCloseTo(w, 1);
  expect(actual.h).toBeCloseTo(h, 1);
}

describe('targetSize and scaleFor', () => {
  it('keeps orientation in auto and forces it otherwise', () => {
    expect(targetSize('a4', 'auto', 800, 600)).toEqual([A4[1], A4[0]]);
    expect(targetSize('a4', 'auto', 600, 800)).toEqual(A4);
    expect(targetSize('a4', 'auto', 500, 500)).toEqual(A4);
    expect(targetSize('letter', 'portrait', 800, 600)).toEqual(LETTER);
    expect(targetSize('letter', 'landscape', 600, 800)).toEqual([792, 612]);
  });

  it('fits inside or covers the area', () => {
    expect(scaleFor('fit', 200, 100, 400, 400)).toBe(2);
    expect(scaleFor('fill', 200, 100, 400, 400)).toBe(4);
    expect(scaleFor('fit', 800, 1000, 400, 400)).toBe(0.4);
  });
});

describe('resizePdf', () => {
  it('puts mixed Letter, A4, odd-sized and landscape pages on A4, keeping orientation', async () => {
    const src = await mixedPdf([
      { size: LETTER, label: 'L' },
      { size: A4, label: 'A' },
      { size: [300, 400], label: 'S' },
      { size: [792, 612], label: 'W' },
      { size: [612, 1008], label: 'G' },
    ]);
    const out = await resizePdf(src, { size: 'a4' });
    expect(out.pageCount).toBe(5);
    expect(out.resized).toBe(4);
    expect(out.unchanged).toBe(1);
    const b = await boxes(out.bytes);
    expectSize(b[0]!, A4);
    expectSize(b[1]!, A4);
    expectSize(b[2]!, A4);
    expectSize(b[3]!, [A4[1], A4[0]]);
    expectSize(b[4]!, A4);
  });

  it('leaves a page already at the target size byte-for-byte in place', async () => {
    const src = await mixedPdf([{ size: A4, label: 'A' }]);
    const before = await PDFDocument.load(src);
    const out = await resizePdf(src, { size: 'a4', marginMm: 10 });
    const after = await PDFDocument.load(out.bytes);
    expect(out.unchanged).toBe(1);
    const contents = (d: PDFDocument) => d.getPage(0).node.get(PDFName.of('Contents'))?.toString();
    expect(contents(after)).toBe(contents(before));
  });

  it('scales content in fit mode instead of clipping it', async () => {
    const src = await mixedPdf([
      { size: [612, 1008], label: 'G' },
      { size: [300, 400], label: 'S' },
      { size: [792, 612], label: 'W' },
    ]);
    const out = await resizePdf(src, { size: 'a4', fit: 'fit' });
    const { pages } = await extractTextItems(out.bytes);
    for (const p of pages) {
      const labels = p.items.map((t) => t.str);
      expect(labels.some((s) => s.endsWith('TL'))).toBe(true);
      expect(labels.some((s) => s.endsWith('BR'))).toBe(true);
      for (const t of p.items) {
        expect(t.x).toBeGreaterThanOrEqual(0);
        expect(t.x + t.width).toBeLessThanOrEqual(p.width + 0.01);
        expect(t.y).toBeGreaterThanOrEqual(0);
        expect(t.y).toBeLessThanOrEqual(p.height);
      }
    }
    // Legal (612 x 1008) onto A4: height-bound, so the font shrinks by 841.89 / 1008.
    const legal = pages[0]!.items.find((t) => t.str === 'GTL')!;
    expect(legal.size).toBeCloseTo(10 * (A4[1] / 1008), 1);
    // A small page is scaled up to fill the width.
    const small = pages[1]!.items.find((t) => t.str === 'STL')!;
    expect(small.size).toBeCloseTo(10 * (A4[0] / 300), 1);
  });

  it('centres fitted content and respects margins', async () => {
    const src = await mixedPdf([{ size: LETTER, label: 'L' }]);
    const out = await resizePdf(src, { size: 'a4', marginMm: 10 });
    const doc = await PDFDocument.load(out.bytes);
    const ops = contentOps(doc);
    const cm = ops.match(/([\d.-]+) 0 0 ([\d.-]+) ([\d.-]+) ([\d.-]+) cm/)!;
    const [s, , tx, ty] = cm.slice(1).map(Number) as [number, number, number, number];
    const m = 10 * MM;
    expect(s).toBeCloseTo(Math.min((A4[0] - 2 * m) / 612, (A4[1] - 2 * m) / 792), 4);
    expect(tx).toBeGreaterThanOrEqual(m - 0.01);
    expect(tx + 612 * s).toBeLessThanOrEqual(A4[0] - m + 0.01);
    expect(ty).toBeGreaterThanOrEqual(m - 0.01);
    expect(ty + 792 * s).toBeLessThanOrEqual(A4[1] - m + 0.01);
    expect(tx).toBeCloseTo(A4[0] - (tx + 612 * s), 2);
    expect(ty).toBeCloseTo(A4[1] - (ty + 792 * s), 2);
    expect(ops).not.toMatch(/\bW n\b/);
  });

  it('covers the page and clips to the margin in fill mode', async () => {
    const src = await mixedPdf([{ size: [300, 400], label: 'S' }]);
    const out = await resizePdf(src, { size: 'letter', fit: 'fill', marginMm: 5 });
    const doc = await PDFDocument.load(out.bytes);
    const ops = contentOps(doc);
    const m = 5 * MM;
    const s = Number(ops.match(/([\d.-]+) 0 0 [\d.-]+ [\d.-]+ [\d.-]+ cm/)![1]);
    expect(s).toBeCloseTo(Math.max((612 - 2 * m) / 300, (792 - 2 * m) / 400), 4);
    expect(ops).toMatch(/re\s+W\s+n/);
    expectSize((await boxes(out.bytes))[0]!, LETTER);
  });

  it('forces portrait or landscape when asked', async () => {
    const src = await mixedPdf([
      { size: [792, 612], label: 'W' },
      { size: LETTER, label: 'L' },
    ]);
    const portrait = await boxes(
      (await resizePdf(src, { size: 'letter', orientation: 'portrait' })).bytes,
    );
    expectSize(portrait[0]!, LETTER);
    expectSize(portrait[1]!, LETTER);
    const landscape = await boxes(
      (await resizePdf(src, { size: 'letter', orientation: 'landscape' })).bytes,
    );
    expectSize(landscape[0]!, [792, 612]);
    expectSize(landscape[1]!, [792, 612]);
  });

  it('keeps /Rotate and sizes rotated pages by how they display', async () => {
    // Letter portrait media box turned 90°: displays landscape.
    const src = await mixedPdf([{ size: LETTER, rotate: 90, label: 'R' }]);
    const out = await resizePdf(src, { size: 'a4' });
    const [b] = await boxes(out.bytes);
    expect(b!.rotation).toBe(90);
    expectSize(b!, [A4[1], A4[0]]);
    const { pages } = await extractTextItems(out.bytes);
    expect(pages[0]!.width).toBeCloseTo(A4[1], 1);
    expect(pages[0]!.items.map((t) => t.str)).toContain('RTL');
  });

  it('uses the crop box, not the media box, as the visible page', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([800, 1000]);
    page.drawRectangle({ x: 150, y: 150, width: 50, height: 50 });
    page.setCropBox(100, 100, 612, 792);
    const out = await resizePdf(await doc.save(), { size: 'letter' });
    const after = await PDFDocument.load(out.bytes);
    // Letter-sized crop on a bigger sheet is still redrawn so the media box becomes Letter.
    expect(out.resized).toBe(1);
    const p = after.getPage(0);
    expect(p.getMediaBox()).toEqual({ x: 0, y: 0, width: 612, height: 792 });
    expect(p.getCropBox()).toEqual({ x: 0, y: 0, width: 612, height: 792 });
    // Same size, so scale 1 and no shift: the XObject's own matrix moves the crop origin to 0,0.
    expect(contentOps(after)).toMatch(/\b1 0 0 1 0 0 cm/);
  });

  it('keeps vector content as a form XObject, not an image', async () => {
    const src = await mixedPdf([{ size: [300, 400], label: 'S' }]);
    const doc = await PDFDocument.load((await resizePdf(src, { size: 'a4' })).bytes);
    const xobjects = doc.getPage(0).node.Resources()!.lookup(PDFName.of('XObject'), PDFDict);
    const [[, ref]] = [...xobjects.entries()] as [[PDFName, PDFRef]];
    const stream = doc.context.lookup(ref) as PDFRawStream;
    expect(stream.dict.get(PDFName.of('Subtype'))).toBe(PDFName.of('Form'));
  });

  it('moves link and form-field annotations with the content', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([300, 400]);
    const link = doc.context.register(
      doc.context.obj({
        Type: 'Annot',
        Subtype: 'Link',
        Rect: [10, 10, 110, 30],
        Border: [0, 0, 0],
      }),
    );
    page.node.addAnnot(link);
    const field = doc.getForm().createTextField('name');
    field.setText('Ada');
    field.addToPage(page, { x: 50, y: 300, width: 100, height: 20 });
    const fieldY = field.acroField.getWidgets()[0]!.getRectangle().y;
    const out = await resizePdf(await doc.save(), { size: 'a4' });
    expect(out.annotationsMoved).toBe(2);

    const after = await PDFDocument.load(out.bytes);
    const s = A4[0] / 300; // width-bound
    const ty = (A4[1] - 400 * s) / 2;
    const annots = after.getPage(0).node.Annots()!;
    const rects = annots.asArray().map((r) => {
      const a = after.context.lookup(r, PDFDict);
      return (a.lookup(PDFName.of('Rect'), PDFArray).asArray() as PDFNumber[]).map((n) =>
        n.asNumber(),
      );
    });
    expect(rects[0]![0]).toBeCloseTo(10 * s, 2);
    expect(rects[0]![1]).toBeCloseTo(10 * s + ty, 2);
    expect(rects[0]![2]).toBeCloseTo(110 * s, 2);
    // The form field survives as a field, still filled in.
    expect(after.getForm().getTextField('name').getText()).toBe('Ada');
    expect(rects[1]![1]).toBeCloseTo(fieldY * s + ty, 2);
  });

  it('rejects bad options', async () => {
    const src = await mixedPdf([{ size: LETTER, label: 'L' }]);
    await expect(resizePdf(src, { size: 'a5' as 'a4' })).rejects.toMatchObject({
      code: 'INVALID_OPTION',
    });
    await expect(resizePdf(src, { size: 'a4', marginMm: -1 })).rejects.toMatchObject({
      code: 'INVALID_OPTION',
    });
  });

  it('reports progress per page', async () => {
    const src = await mixedPdf([
      { size: LETTER, label: 'L' },
      { size: LETTER, label: 'M' },
    ]);
    const calls: [number, number][] = [];
    await resizePdf(src, { size: 'a4' }, (d, t) => calls.push([d, t]));
    expect(calls[0]).toEqual([0, 2]);
    expect(calls.at(-1)).toEqual([2, 2]);
  });
});

function contentOps(doc: PDFDocument): string {
  const contents = doc.getPage(0).node.Contents();
  const streams =
    contents instanceof PDFArray
      ? contents.asArray().map((r) => doc.context.lookup(r))
      : [contents];
  return streams
    .map((st) => new TextDecoder().decode(decodePDFRawStream(st as PDFRawStream).decode()))
    .join('\n');
}
