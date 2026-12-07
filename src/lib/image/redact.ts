/**
 * The redaction itself and its self-check, on plain RGBA buffers so they run the same in the
 * browser and in tests: fill regions with one solid colour, then (after the file is saved and
 * decoded again) confirm every pixel in each region is that colour. Also the EXIF orientation
 * transforms that turn a camera's stored pixels upright. Pure; no DOM.
 */
import type { ImageFormat } from './containers';
import type { Region, Size } from './regions';

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

type Pixels = Uint8Array | Uint8ClampedArray;

/** "#1a2B3c" → { r, g, b }; null for anything that isn't a 6-digit hex colour. */
export function parseHex(hex: string): Rgb | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = Number.parseInt(m[1]!, 16);
  return { r: n >> 16, g: (n >> 8) & 0xff, b: n & 0xff };
}

export function toHex({ r, g, b }: Rgb): string {
  return `#${[r, g, b]
    .map((v) => v.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase()}`;
}

/**
 * A fresh RGBA buffer the size of the region, every pixel the colour at full opacity. In the
 * browser this is written into the canvas with putImageData, replacing the pixels outright.
 */
export function solidPixels(
  width: number,
  height: number,
  colour: Rgb,
): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < out.length; i += 4) {
    out[i] = colour.r;
    out[i + 1] = colour.g;
    out[i + 2] = colour.b;
    out[i + 3] = 255;
  }
  return out;
}

/** Overwrites each region of an RGBA image (width × height) with the colour at full opacity. */
export function fillRegions(data: Pixels, width: number, regions: Region[], colour: Rgb): void {
  for (const r of regions) {
    for (let y = r.y; y < r.y + r.height; y++) {
      for (let x = r.x; x < r.x + r.width; x++) {
        const i = (y * width + x) * 4;
        data[i] = colour.r;
        data[i + 1] = colour.g;
        data[i + 2] = colour.b;
        data[i + 3] = 255;
      }
    }
  }
}

export interface CheckRule {
  /** Largest allowed difference in R, G or B (0–255). Alpha must always be 255. */
  tolerance: number;
  /** Pixels skipped along each edge of the region. */
  inset: number;
}

/**
 * PNG is lossless, so every pixel must match exactly. JPEG compresses in 8 × 8 blocks and stores
 * colour at half resolution, which smears a sharp edge a pixel or two into the box; so the check
 * skips 2 pixels along each edge and allows each channel to be up to 24 levels off (under 10%).
 * The text a box hides differs from a solid fill by far more than that.
 */
export const CHECK_RULES: Record<'png' | 'jpeg', CheckRule> = {
  png: { tolerance: 0, inset: 0 },
  jpeg: { tolerance: 24, inset: 2 },
};

export interface RegionCheck {
  /** 'too-small' when the inset leaves nothing to check. */
  status: 'ok' | 'mismatch' | 'too-small';
  /** Pixels compared. */
  checked: number;
  /** Pixels outside the tolerance (or not fully opaque). */
  mismatched: number;
  /** Largest channel difference seen. */
  maxDiff: number;
}

/** The part of a region left after skipping `inset` pixels along each edge; null if nothing is left. */
export function insetRegion(r: Region, inset: number): Region | null {
  const width = r.width - 2 * inset;
  const height = r.height - 2 * inset;
  return width > 0 && height > 0 ? { x: r.x + inset, y: r.y + inset, width, height } : null;
}

/** Combines the checks of the pieces of one region (checked in strips to limit memory). */
export function mergeChecks(parts: RegionCheck[]): RegionCheck {
  if (parts.length === 0 || parts.every((p) => p.status === 'too-small'))
    return { status: 'too-small', checked: 0, mismatched: 0, maxDiff: 0 };
  const checked = parts.reduce((s, p) => s + p.checked, 0);
  const mismatched = parts.reduce((s, p) => s + p.mismatched, 0);
  const maxDiff = Math.max(...parts.map((p) => p.maxDiff));
  return { status: mismatched === 0 ? 'ok' : 'mismatch', checked, mismatched, maxDiff };
}

/**
 * Checks one region of a decoded RGBA image (width × height) against the fill colour.
 * Pass a buffer holding just the region with region {x: 0, y: 0, …} to check it in isolation.
 */
export function verifyRegion(
  data: Pixels,
  width: number,
  region: Region,
  colour: Rgb,
  rule: CheckRule,
): RegionCheck {
  const inner = insetRegion(region, rule.inset);
  if (!inner) return { status: 'too-small', checked: 0, mismatched: 0, maxDiff: 0 };
  const x0 = inner.x;
  const y0 = inner.y;
  const x1 = inner.x + inner.width;
  const y1 = inner.y + inner.height;
  let mismatched = 0;
  let maxDiff = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * width + x) * 4;
      const d = Math.max(
        Math.abs(data[i]! - colour.r),
        Math.abs(data[i + 1]! - colour.g),
        Math.abs(data[i + 2]! - colour.b),
      );
      if (d > maxDiff) maxDiff = d;
      if (d > rule.tolerance || data[i + 3] !== 255) mismatched++;
    }
  }
  return {
    status: mismatched === 0 ? 'ok' : 'mismatch',
    checked: (x1 - x0) * (y1 - y0),
    mismatched,
    maxDiff,
  };
}

/** JPEG stays JPEG; PNG stays PNG; WebP is saved as PNG, which is lossless. */
export function outputFormat(input: ImageFormat): 'jpeg' | 'png' {
  return input === 'jpeg' ? 'jpeg' : 'png';
}

/** Quality passed to the browser's JPEG encoder. */
export const JPEG_QUALITY = 0.92;

// ---------------------------------------------------------------- Orientation

/** Size of the upright picture for stored pixels w × h with this EXIF orientation. */
export function orientedSize(width: number, height: number, orientation: number): Size {
  return orientation >= 5 && orientation <= 8
    ? { width: height, height: width }
    : { width, height };
}

/**
 * Canvas transform [a, b, c, d, e, f] (as for setTransform) that draws stored pixels w × h
 * upright on a canvas of orientedSize(). A stored point (x, y) lands at
 * (a·x + c·y + e, b·x + d·y + f). Orientation values as in EXIF 2.3 / TIFF 6.0:
 * 2 mirrored, 3 turned 180°, 4 flipped, 5 transposed, 6 needs 90° clockwise,
 * 7 transversed, 8 needs 90° anticlockwise.
 */
export function orientationMatrix(
  orientation: number,
  width: number,
  height: number,
): [number, number, number, number, number, number] {
  switch (orientation) {
    case 2:
      return [-1, 0, 0, 1, width, 0];
    case 3:
      return [-1, 0, 0, -1, width, height];
    case 4:
      return [1, 0, 0, -1, 0, height];
    case 5:
      return [0, 1, 1, 0, 0, 0];
    case 6:
      return [0, 1, -1, 0, height, 0];
    case 7:
      return [0, -1, -1, 0, height, width];
    case 8:
      return [0, -1, 1, 0, 0, width];
    default:
      return [1, 0, 0, 1, 0, 0];
  }
}

/** Applies orientationMatrix to an RGBA buffer, pixel by pixel. For tests and small images. */
export function orientPixels(
  data: Pixels,
  width: number,
  height: number,
  orientation: number,
): { data: Uint8ClampedArray; size: Size } {
  const size = orientedSize(width, height, orientation);
  const [a, b, c, d, e, f] = orientationMatrix(orientation, width, height);
  const out = new Uint8ClampedArray(size.width * size.height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      // Map the pixel's centre, then take the pixel it lands in.
      const ox = Math.floor(a * (x + 0.5) + c * (y + 0.5) + e);
      const oy = Math.floor(b * (x + 0.5) + d * (y + 0.5) + f);
      const from = (y * width + x) * 4;
      out.set(data.subarray(from, from + 4), (oy * size.width + ox) * 4);
    }
  }
  return { data: out, size };
}
