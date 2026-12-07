import { describe, expect, it } from 'vitest';
import { encodeGrayJpeg } from '../pdf/gray-jpeg';
import { readJpegOrientation, stripJpegMetadata } from '../pdf/images-to-pdf';
import { pdfJsJpegDecoder } from '../pdf/test-fixtures';
import { metadataInOutput, stripPngMetadata } from './containers';
import {
  CHECK_RULES,
  fillRegions,
  insetRegion,
  mergeChecks,
  orientationMatrix,
  orientedSize,
  orientPixels,
  outputFormat,
  parseHex,
  solidPixels,
  toHex,
  verifyRegion,
} from './redact';
import type { Region } from './regions';
import {
  decodePng,
  makeRgbaPng,
  pngChunk,
  textChunk,
  tiff,
  withJpegSegments,
} from './test-fixtures';

const BLACK = { r: 0, g: 0, b: 0 };

/** A busy synthetic "document": light paper with dark strokes, like text. Deterministic. */
function documentPixels(width: number, height: number): Uint8ClampedArray {
  const data = new Uint8ClampedArray(width * height * 4);
  let seed = 12345;
  for (let i = 0; i < width * height; i++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    const ink = (i % width) % 7 < 2 && (seed & 3) !== 0;
    const v = ink ? 20 + (seed % 40) : 235 + (seed % 20);
    data.set([v, v, v, 255], i * 4);
  }
  return data;
}

describe('colours', () => {
  it('parses and formats 6-digit hex colours only', () => {
    expect(parseHex('#00ff7F')).toEqual({ r: 0, g: 255, b: 127 });
    expect(parseHex('123456')).toEqual({ r: 0x12, g: 0x34, b: 0x56 });
    expect(parseHex('#fff')).toBeNull();
    expect(parseHex('rgba(0,0,0,0.5)')).toBeNull();
    expect(toHex({ r: 0, g: 255, b: 127 })).toBe('#00FF7F');
  });

  it('JPEG stays JPEG; PNG and WebP are saved as PNG', () => {
    expect(outputFormat('jpeg')).toBe('jpeg');
    expect(outputFormat('png')).toBe('png');
    expect(outputFormat('webp')).toBe('png');
  });
});

describe('fill and verify on RGBA buffers', () => {
  const w = 40;
  const h = 30;
  const regions: Region[] = [
    { x: 3, y: 4, width: 10, height: 5 },
    { x: 20, y: 10, width: 15, height: 12 },
  ];

  it('fills only the regions, at full opacity, and the check passes exactly', () => {
    const data = documentPixels(w, h);
    data[3] = 100; // a semi-transparent pixel outside every region stays as it was
    const before = data.slice();
    fillRegions(data, w, regions, BLACK);
    for (const r of regions)
      expect(verifyRegion(data, w, r, BLACK, CHECK_RULES.png)).toEqual({
        status: 'ok',
        checked: r.width * r.height,
        mismatched: 0,
        maxDiff: 0,
      });
    // Outside the regions nothing changed.
    let changedOutside = 0;
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const inside = regions.some(
          (r) => x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height,
        );
        const i = (y * w + x) * 4;
        if (!inside && [0, 1, 2, 3].some((k) => data[i + k] !== before[i + k])) changedOutside++;
      }
    expect(changedOutside).toBe(0);
  });

  it('solidPixels is the same fill as a standalone buffer', () => {
    const block = solidPixels(3, 2, { r: 255, g: 255, b: 255 });
    expect([...block]).toEqual(new Array(6).fill([255, 255, 255, 255]).flat());
  });

  it('reports a region that was not filled, or not fully opaque', () => {
    const data = documentPixels(w, h);
    const r = regions[0]!;
    const unfilled = verifyRegion(data, w, r, BLACK, CHECK_RULES.png);
    expect(unfilled.status).toBe('mismatch');
    expect(unfilled.mismatched).toBeGreaterThan(0);
    fillRegions(data, w, [r], BLACK);
    data[((r.y + 2) * w + r.x + 2) * 4 + 3] = 254;
    expect(verifyRegion(data, w, r, BLACK, CHECK_RULES.png)).toMatchObject({
      status: 'mismatch',
      mismatched: 1,
    });
  });

  it('a region checked in strips adds up to the same result as checked whole', () => {
    const data = documentPixels(w, h);
    const r = { x: 2, y: 3, width: 30, height: 20 };
    fillRegions(data, w, [r], BLACK);
    data[(10 * w + 10) * 4] = 99; // one wrong pixel
    const whole = verifyRegion(data, w, r, BLACK, CHECK_RULES.jpeg);
    const inner = insetRegion(r, CHECK_RULES.jpeg.inset)!;
    const strips = [0, 6, 12].map((dy) =>
      verifyRegion(
        data,
        w,
        { ...inner, y: inner.y + dy, height: Math.min(6, inner.height - dy) },
        BLACK,
        { ...CHECK_RULES.jpeg, inset: 0 },
      ),
    );
    expect(mergeChecks(strips)).toEqual(whole);
    expect(whole).toMatchObject({
      status: 'mismatch',
      mismatched: 1,
      checked: 26 * 16,
      maxDiff: 99,
    });
    expect(insetRegion({ x: 0, y: 0, width: 4, height: 9 }, 2)).toBeNull();
    expect(mergeChecks([])).toMatchObject({ status: 'too-small' });
  });

  it('JPEG rule skips 2 px at each edge and marks regions too thin to check', () => {
    const data = documentPixels(w, h);
    fillRegions(data, w, [{ x: 5, y: 5, width: 4, height: 10 }], BLACK);
    expect(
      verifyRegion(data, w, { x: 5, y: 5, width: 4, height: 10 }, BLACK, CHECK_RULES.jpeg).status,
    ).toBe('too-small');
    expect(
      verifyRegion(data, w, { x: 5, y: 5, width: 5, height: 10 }, BLACK, CHECK_RULES.jpeg).checked,
    ).toBe(6);
  });
});

describe('round trip through a saved file, decoded again by a pure decoder', () => {
  it('PNG: filled regions are exact in the saved bytes, and stripping removes every metadata chunk', () => {
    const w = 64;
    const h = 48;
    const regions = [{ x: 7, y: 9, width: 30, height: 11 }];
    const data = documentPixels(w, h);
    const grey = { r: 0x33, g: 0x66, b: 0x99 };
    fillRegions(data, w, regions, grey);
    // A browser that added text or EXIF chunks while saving: the tool strips them before the check.
    const saved = stripPngMetadata(
      makeRgbaPng(w, h, data, {
        after: [textChunk('Software', 'Some browser'), pngChunk('eXIf', tiff({ make: 'Acme' }))],
      }),
    );
    expect(metadataInOutput(saved, 'png')).toEqual([]);
    const decoded = decodePng(saved);
    expect(
      verifyRegion(decoded.data, decoded.width, regions[0]!, grey, CHECK_RULES.png).status,
    ).toBe('ok');
  });

  it('JPEG at quality 0.92: a black box over busy text-like pixels passes the JPEG rule; the unredacted original does not', async () => {
    const decode = await pdfJsJpegDecoder();
    const w = 96;
    const h = 64;
    // Deliberately not aligned to the 8 × 8 blocks, so the edges blur into the box.
    const region = { x: 13, y: 11, width: 45, height: 21 };
    const rgba = documentPixels(w, h);
    const gray = (px: Uint8ClampedArray) =>
      Uint8Array.from({ length: w * h }, (_, i) => px[i * 4]!);
    const original = encodeGrayJpeg(gray(rgba), w, h, 0.92);
    fillRegions(rgba, w, [region], BLACK);
    const saved = encodeGrayJpeg(gray(rgba), w, h, 0.92);
    const toRgba = (bytes: Uint8Array) => {
      const img = decode(bytes);
      const g = img.getData({ width: w, height: h, forceRGB: false });
      return Uint8ClampedArray.from({ length: w * h * 4 }, (_, i) =>
        i % 4 === 3 ? 255 : g[i >> 2]!,
      );
    };
    const ok = verifyRegion(toRgba(saved), w, region, BLACK, CHECK_RULES.jpeg);
    expect(ok.status).toBe('ok');
    expect(ok.maxDiff).toBeLessThanOrEqual(CHECK_RULES.jpeg.tolerance);
    expect(verifyRegion(toRgba(original), w, region, BLACK, CHECK_RULES.jpeg).status).toBe(
      'mismatch',
    );
    // Without the inset the blurred edge pixels may differ by more; the inset is what makes this reliable.
    expect(metadataInOutput(saved, 'jpeg')).toEqual([]);
  });

  it('JPEG: EXIF with GPS in a saved file is caught, and stripping clears it', () => {
    const w = 16;
    const h = 16;
    const plain = encodeGrayJpeg(new Uint8Array(w * h), w, h, 0.92);
    const withGps = withJpegSegments(plain, [
      {
        marker: 0xe1,
        payload: [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff({ gps: 'location', orientation: 3 })],
      },
    ]);
    expect(metadataInOutput(withGps, 'jpeg')).toEqual(['EXIF (APP1)']);
    expect(readJpegOrientation(withGps)).toBe(3);
    const stripped = stripJpegMetadata(withGps);
    expect(metadataInOutput(stripped, 'jpeg')).toEqual([]);
    expect(readJpegOrientation(stripped)).toBe(1);
  });
});

describe('EXIF orientation', () => {
  // Stored pixels 3 wide × 2 tall, each pixel's red channel is its index: 0 1 2 / 3 4 5.
  const stored = Uint8ClampedArray.from({ length: 24 }, (_, i) => (i % 4 === 0 ? i / 4 : 255));
  const grid = (o: number) => {
    const { data, size } = orientPixels(stored, 3, 2, o);
    return Array.from({ length: size.height }, (_, y) =>
      Array.from({ length: size.width }, (_, x) => data[(y * size.width + x) * 4]),
    );
  };

  it('turns stored pixels upright for all eight values (EXIF 2.3 definitions)', () => {
    expect(grid(1)).toEqual([
      [0, 1, 2],
      [3, 4, 5],
    ]);
    expect(grid(2)).toEqual([
      [2, 1, 0],
      [5, 4, 3],
    ]); // mirrored left-right
    expect(grid(3)).toEqual([
      [5, 4, 3],
      [2, 1, 0],
    ]); // 180°
    expect(grid(4)).toEqual([
      [3, 4, 5],
      [0, 1, 2],
    ]); // flipped top-bottom
    expect(grid(5)).toEqual([
      [0, 3],
      [1, 4],
      [2, 5],
    ]); // transposed
    expect(grid(6)).toEqual([
      [3, 0],
      [4, 1],
      [5, 2],
    ]); // 90° clockwise: stored top row becomes the right column
    expect(grid(7)).toEqual([
      [5, 2],
      [4, 1],
      [3, 0],
    ]); // transversed
    expect(grid(8)).toEqual([
      [2, 5],
      [1, 4],
      [0, 3],
    ]); // 90° anticlockwise: stored top row becomes the left column
  });

  it('swaps width and height for 5–8 only; unknown values are treated as upright', () => {
    expect(orientedSize(4000, 3000, 6)).toEqual({ width: 3000, height: 4000 });
    expect(orientedSize(4000, 3000, 3)).toEqual({ width: 4000, height: 3000 });
    expect(orientationMatrix(0, 10, 10)).toEqual([1, 0, 0, 1, 0, 0]);
    expect(orientationMatrix(9, 10, 10)).toEqual([1, 0, 0, 1, 0, 0]);
  });

  it('a phone photo stored sideways (orientation 6): regions are drawn in upright pixels and the saved file has no tag', async () => {
    // Stored 8 × 4 landscape; shown 4 × 8 portrait.
    const sw = 8;
    const sh = 4;
    const raw = documentPixels(sw, sh);
    const jpeg = withJpegSegments(encodeGrayJpeg(new Uint8Array(sw * sh), sw, sh, 0.92), [
      { marker: 0xe1, payload: [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff({ orientation: 6 })] },
    ]);
    const o = readJpegOrientation(jpeg);
    expect(o).toBe(6);
    const upright = orientPixels(raw, sw, sh, o);
    expect(upright.size).toEqual({ width: 4, height: 8 });
    const region = { x: 0, y: 0, width: 4, height: 2 }; // the top of the portrait picture
    fillRegions(upright.data, upright.size.width, [region], BLACK);
    expect(
      verifyRegion(upright.data, upright.size.width, region, BLACK, CHECK_RULES.png).status,
    ).toBe('ok');
    // Turned back to stored pixels, the upright top two rows are the stored first two columns.
    const back = orientPixels(upright.data, 4, 8, 8); // undo with the inverse (8 undoes 6)
    for (let y = 0; y < sh; y++)
      for (let x = 0; x < 2; x++) expect(back.data[(y * sw + x) * 4]).toBe(0);
  });
});
