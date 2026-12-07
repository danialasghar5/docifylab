import { describe, expect, it } from 'vitest';
import {
  clampRegion,
  defaultRegion,
  describeRegion,
  dragHandle,
  keyStep,
  moveRegion,
  rectFromPoints,
  resizeRegion,
} from './regions';

const size = { width: 200, height: 100 };

describe('clampRegion', () => {
  it('rounds to whole pixels and keeps the region inside the image', () => {
    expect(clampRegion({ x: 10.4, y: 5.6, width: 20.5, height: 9.4 }, size)).toEqual({
      x: 10,
      y: 6,
      width: 21,
      height: 9,
    });
    expect(clampRegion({ x: 190, y: 95, width: 30, height: 30 }, size)).toEqual({
      x: 170,
      y: 70,
      width: 30,
      height: 30,
    });
    expect(clampRegion({ x: -5, y: -5, width: 500, height: 500 }, size)).toEqual({
      x: 0,
      y: 0,
      width: 200,
      height: 100,
    });
  });

  it('never goes below 1 × 1 and treats non-numbers as zero', () => {
    expect(clampRegion({ x: Number.NaN, y: 3, width: 0, height: -4 }, size)).toEqual({
      x: 0,
      y: 3,
      width: 1,
      height: 1,
    });
  });
});

describe('rectFromPoints', () => {
  it('works in either drag direction and rounds edges outwards', () => {
    expect(rectFromPoints(30.2, 40.7, 10.6, 20.1, size)).toEqual({
      x: 10,
      y: 20,
      width: 21,
      height: 21,
    });
  });

  it('clips to the image and returns null when nothing is inside', () => {
    expect(rectFromPoints(-10, -10, 15, 12, size)).toEqual({ x: 0, y: 0, width: 15, height: 12 });
    expect(rectFromPoints(250, 10, 300, 20, size)).toBeNull();
    expect(rectFromPoints(10, 10, 10, 30, size)).toBeNull();
  });
});

describe('moving and resizing', () => {
  const r = { x: 50, y: 40, width: 30, height: 20 };

  it('moves without changing size and stops at the edges', () => {
    expect(moveRegion(r, 8, -8, size)).toEqual({ x: 58, y: 32, width: 30, height: 20 });
    expect(moveRegion(r, 1000, 1000, size)).toEqual({ x: 170, y: 80, width: 30, height: 20 });
    expect(moveRegion(r, -1000, -1000, size)).toEqual({ x: 0, y: 0, width: 30, height: 20 });
  });

  it('resizes from the bottom-right, at least 1 px, never past the edge', () => {
    expect(resizeRegion(r, 5, -5, size)).toEqual({ x: 50, y: 40, width: 35, height: 15 });
    expect(resizeRegion(r, -100, -100, size)).toEqual({ x: 50, y: 40, width: 1, height: 1 });
    expect(resizeRegion(r, 1000, 1000, size)).toEqual({ x: 50, y: 40, width: 150, height: 60 });
  });

  it('drags a corner while the opposite corner stays put', () => {
    expect(dragHandle(r, 'nw', -10, -5, size)).toEqual({ x: 40, y: 35, width: 40, height: 25 });
    expect(dragHandle(r, 'se', 10, 5, size)).toEqual({ x: 50, y: 40, width: 40, height: 25 });
    expect(dragHandle(r, 'ne', 500, -500, size)).toEqual({ x: 50, y: 0, width: 150, height: 60 });
    // Dragging past the opposite corner stops 1 px short instead of flipping.
    expect(dragHandle(r, 'sw', 100, -100, size)).toEqual({ x: 79, y: 40, width: 1, height: 1 });
  });
});

describe('defaults and keyboard step', () => {
  it('adds a new region in the middle', () => {
    expect(defaultRegion(size)).toEqual({ x: 75, y: 44, width: 50, height: 13 });
    expect(defaultRegion({ width: 1, height: 1 })).toEqual({ x: 0, y: 0, width: 1, height: 1 });
  });

  it('moves about 8 screen pixels per key press, at least 1 image pixel', () => {
    expect(keyStep(1)).toBe(8);
    expect(keyStep(0.25)).toBe(32);
    expect(keyStep(4)).toBe(2);
    expect(keyStep(16)).toBe(1);
  });

  it('describes a region in image pixels', () => {
    expect(describeRegion({ x: 120, y: 40, width: 300, height: 60 })).toBe(
      'x 120, y 40, 300 × 60 px',
    );
  });
});
