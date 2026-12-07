import { describe, expect, it } from 'vitest';
import {
  applyPoint,
  colourDistance,
  colourName,
  composite,
  contrastRatio,
  filledShapes,
  IDENTITY,
  multiply,
  overlapRatio,
  parsePath,
  strokeCoverage,
  strokeSegments,
  toHex,
  transformBox,
} from './redaction-geometry.ts';

// pdf.js DrawOPS: moveTo 0, lineTo 1, curveTo 2, closePath 4.
const rect = (x: number, y: number, w: number, h: number) => [
  0,
  x,
  y,
  1,
  x + w,
  y,
  1,
  x + w,
  y + h,
  1,
  x,
  y + h,
  4,
];

describe('matrices', () => {
  it('applies the inner matrix first, like a PDF cm', () => {
    const translate = [1, 0, 0, 1, 10, 20];
    const scale = [2, 0, 0, 2, 0, 0];
    // CTM = translate, then "2 0 0 2 0 0 cm": points are scaled, then translated.
    expect(applyPoint(multiply(translate, scale), 1, 1)).toEqual([12, 22]);
    expect(applyPoint(multiply(scale, translate), 1, 1)).toEqual([22, 42]);
  });

  it('keeps identity neutral', () => {
    const m = [0, 1, -1, 0, 5, 6];
    expect(multiply(IDENTITY, m)).toEqual(m);
    expect(multiply(m, IDENTITY)).toEqual(m);
  });

  it('maps a PDF box into top-down viewport space', () => {
    // A 300×400 page viewport at scale 1: y flips.
    const viewport = [1, 0, 0, -1, 0, 400];
    expect(transformBox(viewport, { x0: 10, y0: 300, x1: 60, y1: 316 })).toEqual({
      x0: 10,
      y0: 84,
      x1: 60,
      y1: 100,
    });
  });

  it('bounds a rotated box', () => {
    const rot90 = [0, 1, -1, 0, 0, 0];
    expect(transformBox(rot90, { x0: 0, y0: 0, x1: 10, y1: 2 })).toEqual({
      x0: -2,
      y0: 0,
      x1: 0,
      y1: 10,
    });
  });
});

describe('overlapRatio', () => {
  const glyph = { x0: 0, y0: 0, x1: 10, y1: 10 };
  it('is 1 when fully covered', () => {
    expect(overlapRatio(glyph, { x0: -5, y0: -5, x1: 20, y1: 20 })).toBe(1);
  });
  it('is the covered share', () => {
    expect(overlapRatio(glyph, { x0: 5, y0: 0, x1: 20, y1: 10 })).toBe(0.5);
    expect(overlapRatio(glyph, { x0: 0, y0: 0, x1: 10, y1: 4 })).toBeCloseTo(0.4);
  });
  it('is 0 when apart, touching, or the glyph has no area', () => {
    expect(overlapRatio(glyph, { x0: 10, y0: 0, x1: 20, y1: 10 })).toBe(0);
    expect(overlapRatio({ x0: 0, y0: 0, x1: 0, y1: 10 }, glyph)).toBe(0);
  });
});

describe('paths', () => {
  it('splits subpaths', () => {
    const subs = parsePath([...rect(0, 0, 10, 10), ...rect(20, 0, 5, 5)]);
    expect(subs).toHaveLength(2);
    expect(subs[0]).toHaveLength(4);
  });

  it('treats a rectangle as fully filled and a triangle as half', () => {
    const [r] = filledShapes(rect(0, 0, 10, 10), IDENTITY, false);
    expect(r?.fillRatio).toBeCloseTo(1);
    const [t] = filledShapes([0, 0, 0, 1, 10, 0, 1, 0, 10, 4], IDENTITY, false);
    expect(t?.fillRatio).toBeCloseTo(0.5);
  });

  it('transforms through the CTM', () => {
    const [r] = filledShapes(rect(0, 0, 1, 1), [50, 0, 0, 16, 18, 296], false);
    expect(r?.box).toEqual({ x0: 18, y0: 296, x1: 68, y1: 312 });
  });

  it('drops frames: an even-odd outer and inner rectangle hide nothing inside', () => {
    const frame = [...rect(0, 0, 100, 100), ...rect(5, 5, 90, 90)];
    expect(filledShapes(frame, IDENTITY, true)).toEqual([]);
    // Non-zero with the same winding: the inner rectangle adds nothing, the outer one is solid.
    expect(filledShapes(frame, IDENTITY, false)).toHaveLength(2);
  });

  it('drops frames drawn with opposite winding under non-zero', () => {
    const inner = [0, 5, 5, 1, 5, 95, 1, 95, 95, 1, 95, 5, 4]; // reversed direction
    expect(filledShapes([...rect(0, 0, 100, 100), ...inner], IDENTITY, false)).toEqual([]);
  });
});

describe('colour', () => {
  it('names common fills', () => {
    expect(colourName('#000000')).toBe('black');
    expect(colourName('#333333')).toBe('dark grey');
    expect(colourName('#ffffff')).toBe('white');
    expect(colourName('#cc0000')).toBe('coloured');
    expect(colourName(null)).toBe('patterned');
  });
  it('measures distance per channel and never matches unknowns', () => {
    expect(colourDistance('#000000', '#0a0a0a')).toBeCloseTo(10 / 255);
    expect(colourDistance('#000000', null)).toBe(1);
  });
  it('converts 0..255 triples to hex', () => {
    expect(toHex([255, 0, 128])).toBe('#ff0080');
  });
});

describe('strokes', () => {
  it('turns a closed rectangle into four segments', () => {
    expect(strokeSegments(rect(0, 0, 10, 5), IDENTITY)).toEqual([
      [0, 0, 10, 0],
      [10, 0, 10, 5],
      [10, 5, 0, 5],
      [0, 5, 0, 0],
    ]);
  });

  it('flattens curves into eight pieces ending at the end point', () => {
    const segs = strokeSegments([0, 0, 0, 2, 0, 10, 10, 10, 10, 0], IDENTITY);
    expect(segs).toHaveLength(8);
    expect(segs[7]?.slice(2)).toEqual([10, 0]);
  });

  it('measures how much of a box a pen covers', () => {
    const box = { x0: 0, y0: 0, x1: 10, y1: 10 };
    const across = (y: number, half: number) => ({
      segments: [[-5, y, 15, y]] as [number, number, number, number][],
      half,
    });
    expect(strokeCoverage(box, [across(5, 6)])).toBe(1);
    // A thin line paints one row of the ten sampled.
    expect(strokeCoverage(box, [across(4.5, 0.3)])).toBe(0.1);
    // Two bands painting the lowest and highest 30%: 60% together.
    expect(strokeCoverage(box, [across(1.5, 1.5), across(8.5, 1.5)])).toBeCloseTo(0.6);
    // A clip that keeps only the left half of the pen.
    const clipped = { ...across(5, 6), clip: { x0: 0, y0: 0, x1: 5, y1: 10 } };
    expect(strokeCoverage(box, [clipped])).toBe(0.5);
  });
});

describe('compositing', () => {
  it('blends a fill over a backdrop', () => {
    expect(composite('#000000', 1, 'multiply', '#ffffff')).toBe('#000000');
    expect(composite('#ffff00', 1, 'multiply', '#000000')).toBe('#000000');
    expect(composite('#ffff00', 1, 'multiply', '#ffffff')).toBe('#ffff00');
    expect(composite('#000000', 0.5, 'source-over', '#ffffff')).toBe('#808080');
    expect(composite('#000000', 1, 'hue', '#ffffff')).toBeNull();
    expect(composite(null, 1, 'multiply', '#ffffff')).toBeNull();
  });

  it('gives WCAG contrast ratios', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21);
    expect(contrastRatio('#ffffff', '#000000')).toBeCloseTo(21);
    expect(contrastRatio('#777777', '#777777')).toBe(1);
  });
});
