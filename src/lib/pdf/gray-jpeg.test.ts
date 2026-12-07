import { describe, expect, it } from 'vitest';
import {
  encodeGrayJpeg,
  grayJpegFromRgba,
  grayQuantTable,
  isNeutral,
  toGray,
} from './gray-jpeg.ts';
import { pdfJsJpegDecoder } from './test-fixtures.ts';

type Decoded = { width: number; height: number; numComponents: number; data: Uint8Array };

async function decode(bytes: Uint8Array): Promise<Decoded> {
  const img = (await pdfJsJpegDecoder())(bytes);
  return {
    width: img.width,
    height: img.height,
    numComponents: img.numComponents,
    data: img.getData({ width: img.width, height: img.height, forceRGB: false }),
  };
}

/** Diagonal gradient, with odd dimensions so edge blocks are partial. */
function gradient(w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) out[y * w + x] = Math.round(((x + y) / (w + h - 2)) * 255);
  return out;
}

function maxError(a: Uint8Array, b: Uint8Array): number {
  let m = 0;
  for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs((a[i] as number) - (b[i] as number)));
  return m;
}

describe('encodeGrayJpeg', () => {
  it('round-trips a gradient through pdf.js as a 1-component JPEG', async () => {
    const px = gradient(61, 37);
    const jpeg = encodeGrayJpeg(px, 61, 37, 0.9);
    expect([jpeg[0], jpeg[1]]).toEqual([0xff, 0xd8]);
    expect([jpeg.at(-2), jpeg.at(-1)]).toEqual([0xff, 0xd9]);
    const d = await decode(jpeg);
    expect(d).toMatchObject({ width: 61, height: 37, numComponents: 1 });
    expect(d.data.length).toBe(61 * 37);
    expect(maxError(d.data, px)).toBeLessThanOrEqual(6);
  });

  it('keeps flat areas and hard edges close at default quality', async () => {
    const w = 40;
    const h = 24;
    const px = new Uint8Array(w * h).map((_, i) => (i % w < 20 ? 0 : 255));
    const d = await decode(encodeGrayJpeg(px, w, h, 0.75));
    // Mean error stays small even across the hard edge (ringing is local).
    const mean = d.data.reduce((s, v, i) => s + Math.abs(v - (px[i] as number)), 0) / px.length;
    expect(mean).toBeLessThan(8);
    expect(d.data[w * 10 + 2]).toBeLessThan(10);
    expect(d.data[w * 10 + 37]).toBeGreaterThan(245);
  });

  it('gets smaller as quality drops', () => {
    const w = 128;
    const h = 128;
    // Noisy texture so the quantisation step matters.
    let seed = 7;
    const px = new Uint8Array(w * h).map((_, i) => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return ((i % w) * 2 + (seed % 64)) & 0xff;
    });
    const sizes = [0.95, 0.75, 0.5, 0.25].map((q) => encodeGrayJpeg(px, w, h, q).byteLength);
    for (let i = 1; i < sizes.length; i++) expect(sizes[i]).toBeLessThan(sizes[i - 1] as number);
  });

  it('scales the quantisation table like libjpeg', () => {
    expect(grayQuantTable(0.5)[0]).toBe(16);
    expect(grayQuantTable(1).every((v) => v === 1)).toBe(true);
    expect(grayQuantTable(0.25)[0]).toBe(32);
  });

  it('encodes a 1×1 image and a 0xFF-heavy image (byte stuffing)', async () => {
    expect((await decode(encodeGrayJpeg(new Uint8Array([200]), 1, 1, 0.8))).data[0]).toBeCloseTo(
      200,
      -1,
    );
    const px = new Uint8Array(64 * 64).map((_, i) => (i * 37) & 0xff);
    const d = await decode(encodeGrayJpeg(px, 64, 64, 1));
    expect(maxError(d.data, px)).toBeLessThanOrEqual(4);
  });
});

describe('neutral detection', () => {
  it('treats near-equal R, G, B as grey and anything tinted as colour', () => {
    expect(isNeutral(new Uint8Array([10, 12, 9, 255, 200, 200, 204, 255]), 4)).toBe(true);
    expect(isNeutral(new Uint8Array([10, 12, 9, 255, 200, 180, 204, 255]), 4)).toBe(false);
    expect(isNeutral(new Uint8Array([90, 90, 90, 91, 90, 120]), 3)).toBe(false);
    expect([...toGray(new Uint8Array([255, 0, 0, 100, 100, 100]), 3)]).toEqual([76, 100]);
  });

  it('only encodes grey when the source is grey or the pixels are neutral', () => {
    const grey = new Uint8Array([50, 50, 50, 255, 52, 51, 50, 255]);
    const red = new Uint8Array([200, 20, 20, 255, 200, 20, 20, 255]);
    expect(grayJpegFromRgba(grey, 2, 1, 0.8, false)).toBeInstanceOf(Uint8Array);
    expect(grayJpegFromRgba(red, 2, 1, 0.8, false)).toBeNull();
    expect(grayJpegFromRgba(red, 2, 1, 0.8, true)).toBeInstanceOf(Uint8Array);
  });
});
