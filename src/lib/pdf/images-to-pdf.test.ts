import { PDFDocument } from 'pdf-lib';
import { beforeAll, describe, expect, it } from 'vitest';
import { computePlacement, imagesToPdf, readJpegOrientation, sniffImage, stripJpegMetadata } from './images-to-pdf.ts';
import { closePdfJs, getPdfJs, openPdfJs } from './pdfjs.ts';
import { fakeJpeg, makePng, useLegacyPdfJs } from './test-fixtures.ts';

beforeAll(useLegacyPdfJs);

const A4: [number, number] = [595.28, 841.89];
const mm = (n: number) => (n * 72) / 25.4;
const close = (a: number, b: number) => expect(a).toBeCloseTo(b, 2);

/** Applies a cm matrix to a unit-square corner. */
const apply = (m: number[], u: number, v: number) => [
  (m[0] as number) * u + (m[2] as number) * v + (m[4] as number),
  (m[1] as number) * u + (m[3] as number) * v + (m[5] as number),
];

describe('sniffImage / readJpegOrientation', () => {
  it('detects formats by magic bytes', () => {
    expect(sniffImage(fakeJpeg(10, 10))).toBe('jpeg');
    expect(sniffImage(makePng(2, 2))).toBe('png');
    expect(sniffImage(new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 '))).toBe('webp');
    expect(sniffImage(new TextEncoder().encode('GIF89a'))).toBe('unknown');
  });

  it('reads EXIF orientation in both byte orders', () => {
    expect(readJpegOrientation(fakeJpeg(10, 10))).toBe(1);
    for (let o = 1; o <= 8; o++) {
      expect(readJpegOrientation(fakeJpeg(10, 10, { orientation: o }))).toBe(o);
      expect(readJpegOrientation(fakeJpeg(10, 10, { orientation: o, littleEndian: true }))).toBe(o);
    }
    expect(readJpegOrientation(new Uint8Array([0xff, 0xd8, 0xff]))).toBe(1);
  });
});

describe('computePlacement', () => {
  it('fits a portrait image on A4 portrait with margins, centred', () => {
    const p = computePlacement(1000, 2000, 1, { pageSize: 'a4', marginMm: 10 });
    close(p.pageWidth, A4[0]);
    close(p.pageHeight, A4[1]);
    const boxH = A4[1] - 2 * mm(10);
    close(p.height, boxH); // height-limited
    close(p.width, boxH / 2);
    close(p.x, (A4[0] - p.width) / 2);
    close(p.y, mm(10));
  });

  it('picks landscape automatically for wide images', () => {
    const p = computePlacement(3000, 2000, 1, { pageSize: 'a4' });
    close(p.pageWidth, A4[1]);
    close(p.pageHeight, A4[0]);
  });

  it('honours forced orientation and Letter size', () => {
    const p = computePlacement(3000, 2000, 1, {
      pageSize: 'letter',
      orientation: 'portrait',
      marginMm: 0,
    });
    expect([p.pageWidth, p.pageHeight]).toEqual([612, 792]);
    close(p.width, 612);
    close(p.height, 408);
    close(p.y, (792 - 408) / 2);
  });

  it('fit-image pages are the image size plus margins', () => {
    const p = computePlacement(640, 480, 1, { pageSize: 'fit', marginMm: 5 });
    close(p.pageWidth, 640 + 2 * mm(5));
    close(p.pageHeight, 480 + 2 * mm(5));
    close(p.width, 640);
  });

  it('swaps dimensions for EXIF orientations 5-8', () => {
    // A 4000x3000 sensor image tagged "rotate 90 CW" is a portrait photo.
    const p = computePlacement(4000, 3000, 6, { pageSize: 'fit' });
    expect([p.pageWidth, p.pageHeight]).toEqual([3000, 4000]);
    const auto = computePlacement(4000, 3000, 6, { pageSize: 'a4' });
    close(auto.pageWidth, A4[0]); // portrait page chosen
  });

  it('maps the stored top-left pixel to the right displayed corner for every orientation', () => {
    // Stored top-left is unit-square (0, 1). Where it lands on the page, per EXIF spec:
    const expectations: Record<number, 'TL' | 'TR' | 'BL' | 'BR'> = {
      1: 'TL',
      2: 'TR',
      3: 'BR',
      4: 'BL',
      5: 'TL',
      6: 'TR',
      7: 'BR',
      8: 'BL',
    };
    for (let o = 1; o <= 8; o++) {
      const p = computePlacement(200, 100, o, { pageSize: 'fit' });
      const [x, y] = apply(p.matrix, 0, 1);
      const corner = `${(y ?? 0) > p.pageHeight / 2 ? 'T' : 'B'}${(x ?? 0) > p.pageWidth / 2 ? 'R' : 'L'}`;
      expect(corner, `orientation ${o}`).toBe(expectations[o]);
      // The unit square always covers exactly the placement rectangle.
      const xs = [apply(p.matrix, 0, 0)[0], apply(p.matrix, 1, 1)[0], apply(p.matrix, 1, 0)[0]];
      expect(Math.min(...(xs as number[]))).toBeCloseTo(p.x, 5);
      expect(Math.max(...(xs as number[]))).toBeCloseTo(p.x + p.width, 5);
    }
  });

  it('rejects margins that leave no room', () => {
    expect(() => computePlacement(10, 10, 1, { pageSize: 'a4', marginMm: 200 })).toThrow(
      /leaves no room/,
    );
    expect(() => computePlacement(10, 10, 1, { marginMm: -1 })).toThrow(
      'Margin cannot be negative.',
    );
  });
});

describe('imagesToPdf', () => {
  it('makes one page per image with the computed geometry', async () => {
    const out = await imagesToPdf(
      [
        { bytes: fakeJpeg(1200, 1600) },
        { bytes: makePng(300, 100) },
        { bytes: fakeJpeg(800, 600, { orientation: 6 }) },
      ],
      { pageSize: 'a4', marginMm: 10 },
    );
    const doc = await PDFDocument.load(out);
    const sizes = doc.getPages().map((p) => [Math.round(p.getWidth()), Math.round(p.getHeight())]);
    expect(sizes).toEqual([
      [595, 842],
      [842, 595], // wide PNG -> landscape
      [595, 842], // 800x600 rotated 90 -> portrait
    ]);
  });

  it('draws the image with the transform from computePlacement (checked via pdf.js)', async () => {
    const out = await imagesToPdf([{ bytes: fakeJpeg(800, 600, { orientation: 6 }) }], {
      pageSize: 'fit',
    });
    const { OPS } = await getPdfJs();
    const doc = await openPdfJs(out);
    try {
      const page = await doc.getPage(1);
      const ops = await page.getOperatorList();
      const i = ops.fnArray.indexOf(OPS.transform);
      expect(i).toBeGreaterThanOrEqual(0);
      const expected = computePlacement(800, 600, 6, { pageSize: 'fit' }).matrix;
      for (const [k, v] of (ops.argsArray[i] as number[]).entries()) {
        expect(v).toBeCloseTo(expected[k] as number, 3);
      }
      expect(ops.fnArray).toContain(OPS.paintImageXObject);
    } finally {
      await closePdfJs(doc);
    }
  });

  it('uses the injected decoder for WebP and reports unsupported images', async () => {
    const webp = new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 ');
    await expect(imagesToPdf([{ bytes: webp, name: 'x.webp' }])).rejects.toMatchObject({
      code: 'UNSUPPORTED_IMAGE',
      message: '"x.webp" is not a JPG or PNG image (WebP needs a decoder in this browser).',
    });
    const png = makePng(40, 20);
    const out = await imagesToPdf([{ bytes: webp }], {
      pageSize: 'fit',
      decode: async (_b, kind) => {
        expect(kind).toBe('webp');
        return { bytes: png, kind: 'png' };
      },
    });
    const page = (await PDFDocument.load(out)).getPage(0);
    expect([page.getWidth(), page.getHeight()]).toEqual([40, 20]);
  });

  it('rejects an empty list', async () => {
    await expect(imagesToPdf([])).rejects.toMatchObject({ code: 'EMPTY_INPUT' });
  });
});

describe('stripJpegMetadata', () => {
  const has = (bytes: Uint8Array, text: string) => new TextDecoder('latin1').decode(bytes).includes(text);

  it('drops EXIF (APP1) but keeps the image data and still embeds', async () => {
    const src = fakeJpeg(40, 30, { orientation: 6 });
    expect(has(src, 'Exif')).toBe(true);
    const out = stripJpegMetadata(src);
    expect(has(out, 'Exif')).toBe(false);
    expect(readJpegOrientation(out)).toBe(1);
    // Exactly the APP1 segment is removed; every other byte is unchanged.
    const app1 = 2 + ((src[4]! << 8) | src[5]!);
    expect(out).toEqual(new Uint8Array([...src.subarray(0, 2), ...src.subarray(2 + app1)]));
    const pdf = await imagesToPdf([{ name: 'photo.jpg', bytes: src }]);
    expect(has(pdf, 'Exif')).toBe(false);
  });

  it('returns non-JPEG input unchanged', () => {
    const png = makePng(2, 2);
    expect(stripJpegMetadata(png)).toBe(png);
  });
});
