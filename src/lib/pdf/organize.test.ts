import { PDFDocument } from 'pdf-lib';
import { beforeAll, describe, expect, it } from 'vitest';
import { mergePdfs } from './merge.ts';
import { extractPages, getPageCount, removePages, reorderPages } from './pages.ts';
import { normaliseAngle, rotatePdf } from './rotate.ts';
import { planSplit, splitPdf } from './split.ts';
import { markerPdf, pageTexts, textPdf, useLegacyPdfJs } from './test-fixtures.ts';

beforeAll(useLegacyPdfJs);

async function rotations(bytes: Uint8Array): Promise<number[]> {
  const doc = await PDFDocument.load(bytes);
  return doc.getPages().map((p) => p.getRotation().angle);
}

const P = (...n: number[]) => n.map((i) => `P${i}`);

function bytesAt(list: ({ bytes: Uint8Array } | undefined)[], i: number): Uint8Array {
  const item = list[i];
  if (!item) throw new Error(`no output ${i}`);
  return item.bytes;
}

describe('merge', () => {
  it('merges files in order', async () => {
    const a = await markerPdf(2);
    const b = await textPdf(['B1', 'B2', 'B3']);
    const out = await mergePdfs([{ bytes: a }, { bytes: b }]);
    expect(await pageTexts(out)).toEqual(['P1', 'P2', 'B1', 'B2', 'B3']);
  });

  it('takes per-file page selections in the order written', async () => {
    const a = await markerPdf(5);
    const b = await textPdf(['B1', 'B2', 'B3']);
    const out = await mergePdfs([
      { bytes: a, pages: '5, 1-2' },
      { bytes: b, pages: [3] },
    ]);
    expect(await pageTexts(out)).toEqual(['P5', 'P1', 'P2', 'B3']);
  });

  it('keeps the title of the first file and existing rotation', async () => {
    const a = await textPdf(['A'], { title: 'First', rotations: { 0: 90 } });
    const b = await textPdf(['B'], { title: 'Second' });
    const out = await mergePdfs([{ bytes: a }, { bytes: b }]);
    expect((await PDFDocument.load(out)).getTitle()).toBe('First');
    expect(await rotations(out)).toEqual([90, 0]);
  });

  it('names the failing file in range errors', async () => {
    const a = await markerPdf(2);
    await expect(mergePdfs([{ bytes: a, name: 'a.pdf', pages: '3' }])).rejects.toThrow(
      '"a.pdf": Page 3 is out of range. This PDF has 2 pages.',
    );
  });

  it('rejects non-PDF input and empty lists', async () => {
    await expect(mergePdfs([])).rejects.toMatchObject({ code: 'EMPTY_INPUT' });
    await expect(
      mergePdfs([{ bytes: new TextEncoder().encode('hello'), name: 'notes.txt' }]),
    ).rejects.toMatchObject({ code: 'INVALID_PDF' });
  });
});

describe('split', () => {
  it('plans splits', () => {
    expect(planSplit({ kind: 'ranges', ranges: '1-2, 4-' }, 5)).toEqual([
      [1, 2],
      [4, 5],
    ]);
    expect(planSplit({ kind: 'every', n: 2 }, 5)).toEqual([[1, 2], [3, 4], [5]]);
    expect(planSplit({ kind: 'extract', pages: '4, 1' }, 5)).toEqual([[4, 1]]);
    expect(() => planSplit({ kind: 'every', n: 0 }, 5)).toThrow(/whole number/);
  });

  it('splits by ranges into separate files', async () => {
    const src = await markerPdf(7);
    const out = await splitPdf(
      src,
      { kind: 'ranges', ranges: '1-3, 5, 6-' },
      { fileName: 'report.pdf' },
    );
    expect(out.map((o) => o.name)).toEqual([
      'report_pages-1-3.pdf',
      'report_page-5.pdf',
      'report_pages-6-7.pdf',
    ]);
    expect(await pageTexts(bytesAt(out, 0))).toEqual(P(1, 2, 3));
    expect(await pageTexts(bytesAt(out, 1))).toEqual(P(5));
    expect(await pageTexts(bytesAt(out, 2))).toEqual(P(6, 7));
  });

  it('splits every N pages', async () => {
    const out = await splitPdf(await markerPdf(5), { kind: 'every', n: 2 });
    expect(out.map((o) => o.pages)).toEqual([[1, 2], [3, 4], [5]]);
    expect(await pageTexts(bytesAt(out, 2))).toEqual(P(5));
  });

  it('extracts selected pages into one file, keeping rotation', async () => {
    const src = await markerPdf(4, { rotations: { 2: 270 } });
    const [one] = await splitPdf(src, { kind: 'extract', pages: '3, 1' });
    expect(await pageTexts(bytesAt([one], 0))).toEqual(P(3, 1));
    expect(await rotations(bytesAt([one], 0))).toEqual([270, 0]);
  });

  it('handles a 200-page document', async () => {
    const src = await markerPdf(200);
    const progress: number[] = [];
    const out = await splitPdf(
      src,
      { kind: 'every', n: 50 },
      { onProgress: (d) => progress.push(d) },
    );
    expect(out).toHaveLength(4);
    expect(await getPageCount(bytesAt(out, 3))).toBe(50);
    expect((await pageTexts(bytesAt(out, 3)))[49]).toBe('P200');
    expect(progress).toEqual([0, 1, 2, 3, 4]);
  }, 60_000);
});

describe('rotate', () => {
  it('normalises angles', () => {
    expect(normaliseAngle(-90)).toBe(270);
    expect(normaliseAngle(450)).toBe(90);
    expect(() => normaliseAngle(45)).toThrow('Rotation must be a multiple of 90 degrees, not 45.');
  });

  it('rotates all pages', async () => {
    const out = await rotatePdf(await markerPdf(3), { angle: 90 });
    expect(await rotations(out)).toEqual([90, 90, 90]);
  });

  it('adds to existing rotation, including anticlockwise', async () => {
    const src = await markerPdf(3, { rotations: { 0: 90, 1: 270 } });
    const out = await rotatePdf(src, { angle: 90 });
    expect(await rotations(out)).toEqual([180, 0, 90]);
    const back = await rotatePdf(out, { angle: -90, pages: '1' });
    expect(await rotations(back)).toEqual([90, 0, 90]);
  });

  it('rotates only the selected pages, or per page', async () => {
    const src = await markerPdf(4);
    expect(await rotations(await rotatePdf(src, { angle: 180, pages: '2-3' }))).toEqual([
      0, 180, 180, 0,
    ]);
    expect(await rotations(await rotatePdf(src, { perPage: { 1: 90, 4: -90 } }))).toEqual([
      90, 0, 0, 270,
    ]);
  });

  it('respects /Rotate inherited from the page tree', async () => {
    const doc = await PDFDocument.load(await markerPdf(2));
    doc.catalog
      .Pages()
      .set(
        (await import('pdf-lib')).PDFName.of('Rotate'),
        (await import('pdf-lib')).PDFNumber.of(90),
      );
    const out = await rotatePdf(await doc.save(), { angle: 90 });
    expect(await rotations(out)).toEqual([180, 180]);
  });

  it('keeps page order and text', async () => {
    const out = await rotatePdf(await markerPdf(3), { angle: 90 });
    expect(await pageTexts(out)).toEqual(P(1, 2, 3));
  });

  it('rejects out-of-range pages', async () => {
    await expect(rotatePdf(await markerPdf(2), { perPage: { 3: 90 } })).rejects.toThrow(
      'Page 3 is out of range. This PDF has 2 pages.',
    );
  });
});

describe('pages', () => {
  it('removes pages', async () => {
    const out = await removePages(await markerPdf(5), '2, 4-');
    expect(await pageTexts(out)).toEqual(P(1, 3));
  });

  it('refuses to remove every page', async () => {
    await expect(removePages(await markerPdf(2), '1-2')).rejects.toThrow(
      'That would remove every page. Keep at least one.',
    );
  });

  it('extracts pages in the given order', async () => {
    expect(await pageTexts(await extractPages(await markerPdf(5), [5, 2]))).toEqual(P(5, 2));
  });

  it('reorders pages and requires a full permutation', async () => {
    const src = await markerPdf(3);
    expect(await pageTexts(await reorderPages(src, [3, 1, 2]))).toEqual(P(3, 1, 2));
    await expect(reorderPages(src, [3, 1])).rejects.toThrow(
      'The new order lists 2 of 3 pages. List every page once.',
    );
    await expect(reorderPages(src, [1, 1, 2])).rejects.toThrow('Page 1 is listed more than once.');
  });
});
