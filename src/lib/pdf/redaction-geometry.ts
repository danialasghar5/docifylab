/**
 * Pure geometry and colour helpers for the redaction check: affine matrices (pdf.js order),
 * axis-aligned boxes, overlap ratios, path parsing and colour names. No pdf.js, so it is
 * unit-tested directly.
 */

/** [a, b, c, d, e, f], mapping (x, y) to (a·x + c·y + e, b·x + d·y + f). */
export type Matrix = [number, number, number, number, number, number];

export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

/** Axis-aligned box in top-down page space (points). x0 ≤ x1, y0 ≤ y1. */
export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/**
 * outer × inner: the matrix that applies `inner` first, then `outer`. A PDF `cm` with matrix M
 * turns the CTM into multiply(ctm, M).
 */
export function multiply(outer: readonly number[], inner: readonly number[]): Matrix {
  const [a1 = 1, b1 = 0, c1 = 0, d1 = 1, e1 = 0, f1 = 0] = outer;
  const [a2 = 1, b2 = 0, c2 = 0, d2 = 1, e2 = 0, f2 = 0] = inner;
  return [
    a1 * a2 + c1 * b2,
    b1 * a2 + d1 * b2,
    a1 * c2 + c1 * d2,
    b1 * c2 + d1 * d2,
    a1 * e2 + c1 * f2 + e1,
    b1 * e2 + d1 * f2 + f1,
  ];
}

export function applyPoint(m: readonly number[], x: number, y: number): [number, number] {
  const [a = 1, b = 0, c = 0, d = 1, e = 0, f = 0] = m;
  return [a * x + c * y + e, b * x + d * y + f];
}

/** Bounding box of points (pairs). */
export function boundsOf(points: readonly (readonly [number, number])[]): Box {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const [x, y] of points) {
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  return { x0, y0, x1, y1 };
}

/** Bounding box of the rectangle (x0,y0)-(x1,y1) after a transform (handles rotation and skew). */
export function transformBox(m: readonly number[], b: Box): Box {
  return boundsOf([
    applyPoint(m, b.x0, b.y0),
    applyPoint(m, b.x1, b.y0),
    applyPoint(m, b.x1, b.y1),
    applyPoint(m, b.x0, b.y1),
  ]);
}

export function area(b: Box): number {
  return Math.max(0, b.x1 - b.x0) * Math.max(0, b.y1 - b.y0);
}

export function intersect(a: Box, b: Box): Box | null {
  const x0 = Math.max(a.x0, b.x0);
  const y0 = Math.max(a.y0, b.y0);
  const x1 = Math.min(a.x1, b.x1);
  const y1 = Math.min(a.y1, b.y1);
  return x1 > x0 && y1 > y0 ? { x0, y0, x1, y1 } : null;
}

/** Share of `inner`'s area that `cover` hides, 0..1. Degenerate inner boxes count as 0. */
export function overlapRatio(inner: Box, cover: Box): number {
  const a = area(inner);
  if (a <= 0) return 0;
  const i = intersect(inner, cover);
  return i ? area(i) / a : 0;
}

/** True when `outer` contains `inner` (with a small tolerance). */
export function contains(outer: Box, inner: Box, tol = 0.5): boolean {
  return (
    inner.x0 >= outer.x0 - tol &&
    inner.y0 >= outer.y0 - tol &&
    inner.x1 <= outer.x1 + tol &&
    inner.y1 <= outer.y1 + tol
  );
}

/** pdf.js DrawOPS codes in constructPath data (pdf.js ≥ 5). */
const MOVE = 0;
const LINE = 1;
const CURVE = 2;
const QUAD = 3;
const CLOSE = 4;

/** One subpath of a constructPath buffer, as its points (curve control points included). */
export type Subpath = [number, number][];

/** Splits a pdf.js constructPath buffer into subpaths. Unknown codes stop parsing. */
export function parsePath(data: ArrayLike<number>): Subpath[] {
  const out: Subpath[] = [];
  let cur: Subpath | null = null;
  let i = 0;
  const take = (n: number) => {
    if (!cur) {
      cur = [];
      out.push(cur);
    }
    for (let k = 0; k < n; k++)
      cur.push([data[i + 2 * k] as number, data[i + 2 * k + 1] as number]);
    i += 2 * n;
  };
  while (i < data.length) {
    const op = data[i++];
    if (op === MOVE) {
      cur = null;
      take(1);
    } else if (op === LINE) take(1);
    else if (op === CURVE) take(3);
    else if (op === QUAD) take(2);
    else if (op === CLOSE) {
      // A new subpath after closePath starts at the next moveTo.
    } else break;
  }
  return out.filter((s) => s.length > 0);
}

/** Signed shoelace area; the sign gives the winding direction. */
export function signedArea(points: readonly (readonly [number, number])[]): number {
  let s = 0;
  for (let k = 0; k < points.length; k++) {
    const [x1, y1] = points[k] as [number, number];
    const [x2, y2] = points[(k + 1) % points.length] as [number, number];
    s += x1 * y2 - x2 * y1;
  }
  return s / 2;
}

export interface FilledShape {
  box: Box;
  /** Polygon area ÷ bounding-box area: about 1 for rectangles, lower for other shapes. */
  fillRatio: number;
  /** Signed area, for telling holes from outlines. */
  winding: number;
}

/**
 * The filled regions of a path, in the space `m` maps to. Subpaths that are holes of another
 * subpath (a frame drawn as an outer and an inner rectangle) are dropped together with the
 * outer one, because neither hides what lies inside the frame.
 */
export function filledShapes(
  data: ArrayLike<number>,
  m: readonly number[],
  evenOdd: boolean,
): FilledShape[] {
  const shapes = parsePath(data).map((sub) => {
    const pts = sub.map(([x, y]) => applyPoint(m, x, y));
    const box = boundsOf(pts);
    const winding = signedArea(pts);
    const a = area(box);
    return { box, winding, fillRatio: a > 0 ? Math.min(1, Math.abs(winding) / a) : 0 };
  });
  if (shapes.length < 2) return shapes;
  const drop = new Set<number>();
  shapes.forEach((outer, i) => {
    shapes.forEach((inner, j) => {
      if (i === j || drop.has(i)) return;
      const hole = evenOdd || Math.sign(inner.winding) !== Math.sign(outer.winding);
      if (hole && area(inner.box) < area(outer.box) && contains(outer.box, inner.box)) {
        drop.add(i);
        drop.add(j);
      }
    });
  });
  return shapes.filter((_, i) => !drop.has(i));
}

// ---- colour ----

/** '#rrggbb' → [r, g, b] in 0..1, or null. */
export function parseHex(hex: string | null | undefined): [number, number, number] | null {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex ?? '');
  if (!m) return null;
  return [
    Number.parseInt(m[1] ?? '0', 16) / 255,
    Number.parseInt(m[2] ?? '0', 16) / 255,
    Number.parseInt(m[3] ?? '0', 16) / 255,
  ];
}

export function toHex(rgb: ArrayLike<number>, scale = 255): string {
  const part = (v: number) =>
    Math.round(Math.max(0, Math.min(1, v / scale)) * 255)
      .toString(16)
      .padStart(2, '0');
  return `#${part(rgb[0] ?? 0)}${part(rgb[1] ?? 0)}${part(rgb[2] ?? 0)}`;
}

/** Relative luminance (WCAG), 0 = black, 1 = white. */
export function luminance(hex: string): number {
  const c = parseHex(hex);
  if (!c) return 0.5;
  const lin = (v: number) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
}

/** Largest per-channel difference, 0..1. Unknown colours never match. */
export function colourDistance(a: string | null, b: string | null): number {
  const x = parseHex(a);
  const y = parseHex(b);
  if (!x || !y) return 1;
  return Math.max(Math.abs(x[0] - y[0]), Math.abs(x[1] - y[1]), Math.abs(x[2] - y[2]));
}

/** Plain name for a fill colour: black, dark grey, grey, light grey, white, or "coloured". */
export function colourName(hex: string | null): string {
  const c = parseHex(hex);
  if (!c) return 'patterned';
  const spread = Math.max(...c) - Math.min(...c);
  if (spread > 0.12) return 'coloured';
  const l = luminance(hex as string);
  if (l < 0.02) return 'black';
  if (l < 0.12) return 'dark grey';
  if (l < 0.45) return 'grey';
  if (l < 0.9) return 'light grey';
  return 'white';
}
