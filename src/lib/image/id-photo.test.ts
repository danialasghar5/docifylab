import { PDFArray, PDFDocument, PDFName } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { streamBytes } from '../accessibility/objects';
import { fakeJpeg } from '../pdf/test-fixtures';
import {
  buildSheetPdf,
  clampFraming,
  cropRect,
  guides,
  mmToPx,
  PHOTO_SPECS,
  PRINT_SPACING,
  photoPixels,
  readJpegDpi,
  SHEETS,
  setJpegDpi,
  sheetLayout,
  sourceDpi,
  specById,
} from './id-photo';
import { jpegFile } from './test-fixtures';

const us = specById('us');
const uk = specById('uk');
const ca = specById('ca');

describe('presets', () => {
  it('every head band fits inside the photo, under the chin guide', () => {
    for (const s of PHOTO_SPECS) {
      const g = guides(s);
      expect(g.crownHigh, s.id).toBeGreaterThan(0);
      expect(g.crownHigh).toBeLessThan(g.crownLow);
      expect(g.crownLow).toBeLessThan(g.chin);
      expect(g.chin).toBeLessThan(1);
      expect(s.source.url).toMatch(/^https:\/\//);
    }
  });

  it('US eyes land in the State Department band (1⅛–1⅜ in above the bottom) for a mid-size head', () => {
    const head = (us.headMinMm + us.headMaxMm) / 2;
    const eyesFromBottom = us.heightMm - (us.chinFromTopMm - head / 2);
    expect(eyesFromBottom).toBeGreaterThanOrEqual(1.125 * 25.4);
    expect(eyesFromBottom).toBeLessThanOrEqual(1.375 * 25.4);
  });

  it('unknown ids fall back to the first preset', () => {
    expect(specById('nope').id).toBe('us');
  });
});

describe('pixels', () => {
  it('converts print size to pixels', () => {
    expect(photoPixels(us, 300)).toEqual({ width: 600, height: 600 });
    expect(photoPixels(uk, 300)).toEqual({ width: 413, height: 531 });
    expect(photoPixels(uk, 600)).toEqual({ width: 827, height: 1063 });
    expect(mmToPx(4 * 25.4, 300)).toBe(1200);
  });
});

describe('cropRect', () => {
  const img = { width: 3000, height: 4000 };
  const aspect = 35 / 45;

  it('at zoom 1 takes the largest rectangle of the photo shape', () => {
    const r = cropRect(img, aspect, { zoom: 1, cx: 1500, cy: 2000 });
    expect(r.width).toBeCloseTo(3000);
    expect(r.height).toBeCloseTo(3000 / aspect);
    expect(r.x).toBeCloseTo(0);
    expect(r.width / r.height).toBeCloseTo(aspect);
  });

  it('clamps the centre so the crop never leaves the picture', () => {
    const r = cropRect(img, aspect, { zoom: 2, cx: -500, cy: 99_999 });
    expect(r.x).toBe(0);
    expect(r.y + r.height).toBeCloseTo(4000);
    expect(r.width).toBeCloseTo(1500);
  });

  it('limits zoom to 1–8', () => {
    expect(cropRect(img, aspect, { zoom: 0.2, cx: 1500, cy: 2000 }).width).toBeCloseTo(3000);
    expect(cropRect(img, aspect, { zoom: 50, cx: 1500, cy: 2000 }).width).toBeCloseTo(375);
  });

  it('works for a landscape picture and a square photo', () => {
    const r = cropRect({ width: 4000, height: 3000 }, 1, { zoom: 1, cx: 2000, cy: 1500 });
    expect(r).toEqual({ x: 500, y: 0, width: 3000, height: 3000 });
  });

  it('clampFraming returns the centre actually used', () => {
    const f = clampFraming(img, aspect, { zoom: 2, cx: -500, cy: 2000 });
    expect(f.cx).toBeCloseTo(750);
    expect(f.cy).toBe(2000);
  });

  it('reports the source resolution across the print width', () => {
    const r = cropRect(img, aspect, { zoom: 4, cx: 1500, cy: 2000 });
    expect(sourceDpi(r, uk)).toBeCloseTo(750 / (35 / 25.4));
  });
});

describe('sheetLayout', () => {
  it('fits six 2 × 2 in photos edge to edge on a 4 × 6 print', () => {
    const { gap, margin } = PRINT_SPACING.photoPrint;
    const l = sheetLayout(SHEETS['4x6'], us, gap, margin);
    expect([l.cols, l.rows, l.cells.length]).toEqual([2, 3, 6]);
    expect(l.cells[0]).toEqual({ x: 0, y: 0 });
  });

  it('fits six 35 × 45 mm photos on a 4 × 6 print, centred', () => {
    const l = sheetLayout(SHEETS['4x6'], uk, 0, 0);
    expect(l.cells.length).toBe(6);
    expect(l.cells[0]!.x).toBeCloseTo((101.6 - 70) / 2);
    expect(l.cells[0]!.y).toBeCloseTo((152.4 - 135) / 2);
  });

  it('fits four Canadian photos on a 4 × 6 print', () => {
    expect(sheetLayout(SHEETS['4x6'], ca, 0, 0).cells.length).toBe(4);
  });

  it('uses margins and gaps on paper', () => {
    const { gap, margin } = PRINT_SPACING.paper;
    const a4 = sheetLayout(SHEETS.a4, uk, gap, margin);
    // (210 − 20 + 4) ÷ 39 = 4.97 → 4 columns; (297 − 20 + 4) ÷ 49 = 5.7 → 5 rows.
    expect([a4.cols, a4.rows]).toEqual([4, 5]);
    for (const c of a4.cells) {
      expect(c.x).toBeGreaterThanOrEqual(margin);
      expect(c.x + uk.widthMm).toBeLessThanOrEqual(210 - margin);
    }
    expect(a4.cells[1]!.x - a4.cells[0]!.x).toBeCloseTo(uk.widthMm + gap);
    const letter = sheetLayout(SHEETS.letter, us, gap, margin);
    expect([letter.cols, letter.rows]).toEqual([3, 4]);
  });

  it('returns no cells when the photo is bigger than the sheet', () => {
    expect(sheetLayout({ id: 'x', label: 'x', widthMm: 20, heightMm: 20 }, uk, 0, 0).cells).toEqual(
      [],
    );
  });
});

describe('setJpegDpi', () => {
  it('patches an existing JFIF header', () => {
    const src = jpegFile();
    const out = setJpegDpi(src, 300);
    expect(out.length).toBe(src.length);
    expect(readJpegDpi(out)).toBe(300);
    expect(readJpegDpi(src)).not.toBe(300);
  });

  it('inserts a JFIF header when there is none', () => {
    const src = fakeJpeg(10, 10);
    expect(readJpegDpi(src)).toBeNull();
    const out = setJpegDpi(src, 600);
    expect(out.length).toBe(src.length + 18);
    expect(readJpegDpi(out)).toBe(600);
    expect([...out.subarray(20)]).toEqual([...src.subarray(2)]);
  });

  it('rejects other formats', () => {
    expect(() => setJpegDpi(new Uint8Array([0x89, 0x50]), 300)).toThrow();
  });
});

describe('buildSheetPdf', () => {
  it('makes one page of the sheet size with the photo in every cell', async () => {
    const bytes = await buildSheetPdf(fakeJpeg(413, 531), uk, SHEETS.a4);
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(1);
    const { width, height } = doc.getPage(0).getSize();
    expect(width).toBeCloseTo(595.28, 1);
    expect(height).toBeCloseTo(841.89, 1);
    const contents = doc.context.lookup(doc.getPage(0).node.get(PDFName.of('Contents')));
    const parts =
      contents instanceof PDFArray
        ? contents.asArray().map((r) => doc.context.lookup(r))
        : [contents];
    const ops = parts
      .map((p) => new TextDecoder('latin1').decode(streamBytes(p) ?? new Uint8Array()))
      .join('\n');
    // 4 × 5 photos on A4, each drawn from the same embedded image, 8 crop-mark lines per photo.
    expect(ops.match(/ Do\b/g)?.length).toBe(20);
    expect(ops.match(/ l\b/g)?.length).toBe(20 * 8);
    expect(new TextDecoder('latin1').decode(bytes).match(/\/Subtype \/Image/g)?.length).toBe(1);
  });
});
