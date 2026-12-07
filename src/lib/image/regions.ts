/**
 * Geometry for redaction regions: rectangles in whole image pixels of the upright picture,
 * always kept inside it. Pointer drags, keyboard nudges and typed numbers all go through these
 * functions, so a region can never fall partly outside the image or shrink below 1 pixel. Pure.
 */

export interface Region {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Size {
  width: number;
  height: number;
}

export type Handle = 'nw' | 'ne' | 'sw' | 'se';

const int = (v: number, fallback = 0) => (Number.isFinite(v) ? Math.round(v) : fallback);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * Rounds to whole pixels and fits the region inside the image: the size is cut to the image
 * first (at least 1 px), then the position is moved so the whole region fits.
 */
export function clampRegion(r: Region, size: Size): Region {
  const width = clamp(int(r.width, 1), 1, size.width);
  const height = clamp(int(r.height, 1), 1, size.height);
  return {
    x: clamp(int(r.x), 0, size.width - width),
    y: clamp(int(r.y), 0, size.height - height),
    width,
    height,
  };
}

/**
 * The region spanned by two points (in image pixels, fractions allowed, either order), clipped
 * to the image. Edges round outwards, so a box drawn over part of a pixel covers all of it.
 * Returns null when nothing of it lies inside the image.
 */
export function rectFromPoints(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  size: Size,
): Region | null {
  const x0 = clamp(Math.floor(Math.min(ax, bx)), 0, size.width);
  const y0 = clamp(Math.floor(Math.min(ay, by)), 0, size.height);
  const x1 = clamp(Math.ceil(Math.max(ax, bx)), 0, size.width);
  const y1 = clamp(Math.ceil(Math.max(ay, by)), 0, size.height);
  if (x1 <= x0 || y1 <= y0) return null;
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/** Moves without resizing; stops at the image's edges. */
export function moveRegion(r: Region, dx: number, dy: number, size: Size): Region {
  return clampRegion({ ...r, x: r.x + dx, y: r.y + dy }, size);
}

/** Grows (or with negative values shrinks) from the bottom-right corner; at least 1 px, never past the edge. */
export function resizeRegion(r: Region, dw: number, dh: number, size: Size): Region {
  return {
    ...r,
    width: clamp(int(r.width + dw, 1), 1, size.width - r.x),
    height: clamp(int(r.height + dh, 1), 1, size.height - r.y),
  };
}

/** Drags one corner by (dx, dy) while the opposite corner stays put. */
export function dragHandle(r: Region, handle: Handle, dx: number, dy: number, size: Size): Region {
  const left = r.x;
  const top = r.y;
  const right = r.x + r.width;
  const bottom = r.y + r.height;
  const west = handle === 'nw' || handle === 'sw';
  const north = handle === 'nw' || handle === 'ne';
  const nx0 = west ? clamp(int(left + dx), 0, right - 1) : left;
  const nx1 = west ? right : clamp(int(right + dx), left + 1, size.width);
  const ny0 = north ? clamp(int(top + dy), 0, bottom - 1) : top;
  const ny1 = north ? bottom : clamp(int(bottom + dy), top + 1, size.height);
  return { x: nx0, y: ny0, width: nx1 - nx0, height: ny1 - ny0 };
}

/** A new region in the middle of the image, a quarter of its width and an eighth of its height. */
export function defaultRegion(size: Size): Region {
  const width = Math.max(1, Math.round(size.width / 4));
  const height = Math.max(1, Math.round(size.height / 8));
  return clampRegion(
    { x: (size.width - width) / 2, y: (size.height - height) / 2, width, height },
    size,
  );
}

/** Image pixels moved by one arrow-key press: about 8 screen pixels at the current zoom, at least 1. */
export function keyStep(zoom: number): number {
  return Math.max(1, Math.round(8 / (zoom > 0 ? zoom : 1)));
}

/** "x 120, y 40, 300 × 60 px" */
export function describeRegion(r: Region): string {
  return `x ${r.x}, y ${r.y}, ${r.width} × ${r.height} px`;
}
