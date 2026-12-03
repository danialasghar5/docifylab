import { zlibSync } from 'fflate';
import { PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  type CodecSource,
  type CodecTarget,
  compressPdf,
  compressToTarget,
  type ImageCodec,
  minEffectiveDpi,
  type Rasterizer,
  recompressImages,
  settingsFor,
  unpredict,
} from './compress.ts';
import { fakeJpeg, makePng, markerPdf, scannedPdf } from './test-fixtures.ts';

/**
 * Stub codec: output size is proportional to pixels × quality, like a real JPEG encoder, and the
 * calls are recorded. The bytes are not a decodable picture, which the size logic does not need.
 */
function stubCodec(bytesPerPixel = 1 / 20) {
  const calls: { src: CodecSource; target: CodecTarget }[] = [];
  const codec: ImageCodec = {
    async transcode(src, target) {
      calls.push({ src, target });
      const size = Math.max(
        64,
        Math.round(target.width * target.height * target.quality * bytesPerPixel),
      );
      return {
        bytes: fakeJpeg(target.width, target.height, { padBytes: size }),
        width: target.width,
        height: target.height,
        channels: 3,
      };
    },
  };
  return { codec, calls };
}

/** Stub rasterizer: one JPEG per page, size proportional to DPI² × quality. */
const stubRasterizer =
  (pages: number): Rasterizer =>
  async (_bytes, { dpi, quality }) =>
    Array.from({ length: pages }, () => ({
      jpeg: fakeJpeg(Math.round(8.27 * dpi), Math.round(11.69 * dpi), {
        padBytes: Math.round(8.27 * 11.69 * dpi * dpi * quality * 0.05),
      }),
      widthPt: 595.28,
      heightPt: 841.89,
    }));

async function imageStreams(bytes: Uint8Array) {
  const doc = await PDFDocument.load(bytes);
  const out: { filter: string; width: number; height: number; size: number }[] = [];
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (
      obj instanceof PDFRawStream &&
      obj.dict.get(PDFName.of('Subtype'))?.toString() === '/Image'
    ) {
      out.push({
        filter: String(obj.dict.get(PDFName.of('Filter'))),
        width: Number(String(obj.dict.get(PDFName.of('Width')))),
        height: Number(String(obj.dict.get(PDFName.of('Height')))),
        size: obj.getContents().byteLength,
      });
    }
  }
  return out;
}

describe('helpers', () => {
  it('estimates the lowest possible DPI on the page', () => {
    // 2480×3508 px on A4 (8.27×11.69 in) is 300 DPI.
    expect(minEffectiveDpi([2480, 3508], [8.27, 11.69])).toBeCloseTo(300, 0);
    // A landscape image on a portrait page could be drawn rotated: use the lower bound.
    expect(minEffectiveDpi([3508, 2480], [8.27, 11.69])).toBeCloseTo(300, 0);
  });

  it('maps strength to settings monotonically', () => {
    const range = { maxQuality: 0.85, minQuality: 0.35, maxDpi: 200, minDpi: 72 };
    expect(settingsFor(0, range)).toEqual({ quality: 0.85, dpi: 200 });
    expect(settingsFor(1, range)).toEqual({ quality: 0.35, dpi: 72 });
    const mid = settingsFor(0.5, range);
    expect(mid.quality).toBe(0.6);
    expect(mid.dpi).toBe(120); // geometric mean of 200 and 72
  });

  it('reverses PNG predictors', () => {
    // 2×2 RGB: row 0 with Sub, row 1 with Up.
    const raw = new Uint8Array([1, 10, 20, 30, 5, 5, 5, 2, 1, 1, 1, 1, 1, 1]);
    expect([...unpredict(raw, 12, 2, 3)]).toEqual([10, 20, 30, 15, 25, 35, 11, 21, 31, 16, 26, 36]);
    const paeth = new Uint8Array([4, 7, 0, 4, 1, 1]); // 2×2 gray, Paeth on both rows
    expect([...unpredict(paeth, 15, 2, 1)]).toEqual([7, 7, 8, 9]);
    expect([...unpredict(new Uint8Array([1, 2, 3, 4]), 2, 4, 1)]).toEqual([1, 3, 6, 10]);
  });
});

describe('recompressImages', () => {
  it('downscales JPEG images to the DPI cap and replaces the streams', async () => {
    const src = await scannedPdf(2, 300_000);
    const { codec, calls } = stubCodec();
    const r = await recompressImages(src, { codec, quality: 0.6, maxDpi: 150 });
    expect(r.imagesFound).toBe(2);
    expect(r.imagesReplaced).toBe(2);
    expect(calls[0]?.src.kind).toBe('jpeg');
    expect(calls[0]?.target).toEqual({ width: 1240, height: 1754, quality: 0.6 });
    const streams = await imageStreams(r.bytes);
    expect(
      streams.every((s) => s.filter === '/DCTDecode' && s.width === 1240 && s.height === 1754),
    ).toBe(true);
    expect(r.bytes.byteLength).toBeLessThan(src.byteLength);
  });

  it('decodes Flate images to raw pixels for the codec', async () => {
    const doc = await PDFDocument.create();
    const png = await doc.embedPng(makePng(300, 200, () => [200, 100, 50]));
    doc.addPage([300, 200]).drawImage(png, { x: 0, y: 0, width: 300, height: 200 });
    const { codec, calls } = stubCodec(1 / 1000);
    await recompressImages(await doc.save(), { codec, maxDpi: 1000, minBytes: 0 });
    const src = calls[0]?.src;
    expect(src?.kind).toBe('raw');
    if (src?.kind === 'raw') {
      expect(src.image).toMatchObject({ width: 300, height: 200, channels: 3 });
      expect(src.image.data.length).toBe(300 * 200 * 3);
      expect([...src.image.data.subarray(0, 3)]).toEqual([200, 100, 50]);
    }
  });

  it('decodes predictor-encoded Flate images', async () => {
    const doc = await PDFDocument.create();
    const w = 64;
    const h = 64;
    const rows = new Uint8Array(h * (1 + w));
    for (let y = 0; y < h; y++) {
      rows[y * (w + 1)] = 2; // Up
      for (let x = 0; x < w; x++) rows[y * (w + 1) + 1 + x] = y === 0 ? x : 1;
    }
    const stream = doc.context.stream(zlibSync(rows), {
      Type: 'XObject',
      Subtype: 'Image',
      Width: w,
      Height: h,
      ColorSpace: 'DeviceGray',
      BitsPerComponent: 8,
      Filter: 'FlateDecode',
      DecodeParms: { Predictor: 15, Columns: w, Colors: 1 },
    });
    const ref = doc.context.register(stream);
    const page = doc.addPage([64, 64]);
    page.node.newXObject('Im', ref);
    const { codec, calls } = stubCodec(1 / 10_000);
    await recompressImages(await doc.save(), { codec, maxDpi: 1000, minBytes: 0 });
    const src = calls[0]?.src;
    expect(src?.kind === 'raw' && src.image.data[w * 63 + 5]).toBe(5 + 63);
  });

  it('leaves soft masks, small images and text alone', async () => {
    const src = await markerPdf(3);
    const { codec, calls } = stubCodec();
    const r = await recompressImages(src, { codec });
    expect(r.imagesFound).toBe(0);
    expect(calls).toHaveLength(0);
  });

  it('keeps the original when re-encoding does not help', async () => {
    const src = await scannedPdf(1, 5_000);
    const { codec } = stubCodec(1); // huge outputs
    const r = await recompressImages(src, { codec });
    expect(r.imagesReplaced).toBe(0);
  });

  it('skips images the codec cannot decode', async () => {
    const src = await scannedPdf(1, 50_000);
    const codec: ImageCodec = { transcode: async () => Promise.reject(new Error('bad jpeg')) };
    expect((await recompressImages(src, { codec })).imagesReplaced).toBe(0);
  });
});

describe('compressPdf', () => {
  it('runs lossless then images and never grows the file', async () => {
    const src = await scannedPdf(2, 200_000);
    const order: string[] = [];
    const { codec } = stubCodec();
    const r = await compressPdf(src, {
      codec,
      lossless: async (b) => {
        order.push('lossless');
        return b;
      },
    });
    expect(order).toEqual(['lossless']);
    expect(r.mode).toBe('images');
    expect(r.size).toBeLessThan(r.originalSize);
    expect(r.imagesReplaced).toBe(2);
    expect(r).toMatchObject({ quality: 0.75, dpi: 150 });

    const text = await markerPdf(2);
    const r2 = await compressPdf(text, {
      lossless: async () => new Uint8Array(text.byteLength + 10),
    });
    expect(r2.mode).toBe('unchanged');
    expect(r2.bytes).toBe(text);
  });

  it('rasterises every page when asked', async () => {
    const src = await scannedPdf(2, 400_000);
    const r = await compressPdf(src, {
      rasterizeAll: true,
      rasterize: stubRasterizer(2),
      maxDpi: 100,
      quality: 0.5,
    });
    expect(r.mode).toBe('rasterized');
    expect((await PDFDocument.load(r.bytes)).getPageCount()).toBe(2);
    await expect(compressPdf(src, { rasterizeAll: true })).rejects.toMatchObject({
      code: 'NOT_CONFIGURED',
    });
  });
});

describe('compressToTarget', () => {
  it('returns the file unchanged when already under target', async () => {
    const src = await markerPdf(1);
    const r = await compressToTarget(src, src.byteLength + 1);
    expect(r).toMatchObject({ met: true, mode: 'unchanged', size: src.byteLength });
  });

  it('stops after the lossless pass when that is enough', async () => {
    const src = await scannedPdf(1, 100_000);
    const { codec, calls } = stubCodec();
    const r = await compressToTarget(src, src.byteLength - 10, {
      codec,
      lossless: async (b) => b.slice(0, b.byteLength - 100),
    });
    expect(r).toMatchObject({ met: true, mode: 'lossless' });
    expect(calls).toHaveLength(0);
  });

  it('binary-searches the gentlest image settings that meet the target', async () => {
    const src = await scannedPdf(3, 400_000);
    const { codec } = stubCodec();
    const target = 300_000;
    const r = await compressToTarget(src, target, { codec, steps: 6 });
    expect(r.met).toBe(true);
    expect(r.size).toBeLessThanOrEqual(target);
    expect(r.mode).toBe('images');
    // Strongest first, then gentlest, then 6 bisection steps.
    expect(r.attempts.filter((a) => a.mode === 'images')).toHaveLength(8);
    // The chosen setting is gentler than the strongest and its size is the closest under target.
    expect(r.quality).toBeGreaterThan(0.35);
    const under = r.attempts.filter((a) => a.mode === 'images' && a.size <= target);
    expect(r.size).toBe(Math.max(...under.map((a) => a.size)));
    // Sizes fall as strength rises (the property the search relies on).
    const sorted = [...r.attempts.filter((a) => a.mode === 'images')].sort(
      (a, b) => b.quality - a.quality,
    );
    for (let i = 1; i < sorted.length; i++)
      expect(sorted[i]?.size).toBeLessThanOrEqual(sorted[i - 1]?.size ?? 0);
  });

  it('uses the gentlest setting directly when it already meets the target', async () => {
    const src = await scannedPdf(1, 400_000);
    const { codec } = stubCodec();
    const r = await compressToTarget(src, 350_000, { codec });
    expect(r).toMatchObject({ met: true, quality: 0.85, dpi: 200 });
    expect(r.attempts).toHaveLength(3); // lossless, strongest, gentlest
  });

  it('reports a missed target with the smallest file it could make', async () => {
    const src = await scannedPdf(2, 400_000);
    const { codec } = stubCodec();
    const r = await compressToTarget(src, 1_000, { codec });
    expect(r.met).toBe(false);
    expect(r.size).toBe(Math.min(...r.attempts.map((a) => a.size)));
    expect(r.size).toBeLessThan(src.byteLength);
    expect(r.attempts.filter((a) => a.mode === 'images')).toHaveLength(1); // only the strongest try
  });

  it('falls back to rasterising only when allowed', async () => {
    const src = await scannedPdf(2, 400_000);
    const { codec } = stubCodec();
    const target = 150_000;
    const without = await compressToTarget(src, target, {
      codec,
      minQuality: 0.8,
      minDpi: 190,
      rasterize: stubRasterizer(2),
    });
    expect(without.met).toBe(false);
    const withRaster = await compressToTarget(src, target, {
      codec,
      minQuality: 0.8,
      minDpi: 190,
      allowRasterize: true,
      rasterize: stubRasterizer(2),
    });
    expect(withRaster.met).toBe(true);
    expect(withRaster.mode).toBe('rasterized');
    expect(withRaster.size).toBeLessThanOrEqual(target);
  });

  it('rejects a non-positive target', async () => {
    await expect(compressToTarget(await markerPdf(1), 0)).rejects.toMatchObject({
      code: 'INVALID_OPTION',
    });
  });
});
