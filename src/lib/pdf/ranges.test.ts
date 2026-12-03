import { describe, expect, it } from 'vitest';
import { PdfEngineError } from './errors.ts';
import {
  expandRanges,
  formatPageList,
  parseEvery,
  parsePageRanges,
  parsePageSelection,
  resolvePages,
} from './ranges.ts';

const pages = (input: string, count: number) => expandRanges(parsePageRanges(input, count));

function errorOf(fn: () => unknown): PdfEngineError {
  try {
    fn();
  } catch (err) {
    if (err instanceof PdfEngineError) return err;
    throw err;
  }
  throw new Error('expected an error');
}

describe('parsePageRanges', () => {
  it('parses singles, closed, open-ended and open-start ranges', () => {
    expect(parsePageRanges('1-3, 5, 8-', 10)).toEqual([
      { start: 1, end: 3 },
      { start: 5, end: 5 },
      { start: 8, end: 10 },
    ]);
    expect(parsePageRanges('-3', 10)).toEqual([{ start: 1, end: 3 }]);
    expect(parsePageRanges('7-7', 10)).toEqual([{ start: 7, end: 7 }]);
  });

  it('keeps the order written', () => {
    expect(pages('5, 1-2, 4', 5)).toEqual([5, 1, 2, 4]);
  });

  it('accepts whitespace, semicolons, en dashes, "last" and "end"', () => {
    expect(pages('  2 -  4 ;6', 6)).toEqual([2, 3, 4, 6]);
    expect(pages('1–3', 5)).toEqual([1, 2, 3]);
    expect(pages('last', 9)).toEqual([9]);
    expect(pages('8-end', 9)).toEqual([8, 9]);
    expect(pages('LAST', 2)).toEqual([2]);
  });

  it('expands "every N", with a short final chunk', () => {
    expect(parsePageRanges('every 2', 5)).toEqual([
      { start: 1, end: 2 },
      { start: 3, end: 4 },
      { start: 5, end: 5 },
    ]);
    expect(parsePageRanges('Every 3 pages', 6)).toHaveLength(2);
    expect(parsePageRanges('every 10', 3)).toEqual([{ start: 1, end: 3 }]);
    expect(parsePageRanges('every 1 page', 3)).toHaveLength(3);
  });

  it('handles a 200-page document', () => {
    expect(parsePageRanges('every 7', 200)).toHaveLength(29);
    expect(pages('195-', 200)).toEqual([195, 196, 197, 198, 199, 200]);
  });

  const cases: [string, number, string | RegExp][] = [
    ['', 5, 'Enter at least one page or range, such as 1-3.'],
    ['   ', 5, 'Enter at least one page or range, such as 1-3.'],
    ['0', 5, 'Page numbers start at 1, so "0" is not a page.'],
    ['12', 10, 'Page 12 is out of range. This PDF has 10 pages.'],
    ['2', 1, 'Page 2 is out of range. This PDF has 1 page.'],
    ['3-12', 10, 'Page 12 is out of range. This PDF has 10 pages.'],
    ['5-3', 10, 'The range 5-3 runs backwards. Write it as 3-5.'],
    ['1,,3', 5, 'There is an empty item in the list. Remove the extra comma.'],
    ['1,', 5, 'There is an empty item in the list. Remove the extra comma.'],
    ['abc', 5, '"abc" is not a page number or range. Use numbers like 1-3, 5, 8-.'],
    ['1.5', 5, '"1.5" is not a page number or range. Use numbers like 1-3, 5, 8-.'],
    ['1-2-3', 5, '"1-2-3" has more than one dash. Write a range as start-end, such as 2-6.'],
    ['-', 5, '"-" on its own is not a range. Write a range as start-end, such as 2-6.'],
    ['every 0', 5, /whole number of pages of 1 or more/],
    ['every x', 5, /whole number/],
    ['1, every 2', 5, '"every N" must be used on its own, without other ranges.'],
    ['x-3', 5, /"x-3" is not a page number/],
  ];
  it.each(cases)('rejects %j (pageCount %i) with a precise message', (input, count, message) => {
    const err = errorOf(() => parsePageRanges(input, count));
    expect(err.code).toBe('INVALID_RANGE');
    if (typeof message === 'string') expect(err.message).toBe(message);
    else expect(err.message).toMatch(message);
  });

  it('rejects an empty document', () => {
    expect(() => parsePageRanges('1', 0)).toThrow('This PDF has no pages.');
  });
});

describe('parseEvery', () => {
  it('returns null for ordinary lists', () => {
    expect(parseEvery('1-3')).toBeNull();
    expect(parseEvery('every 4')).toBe(4);
  });
});

describe('parsePageSelection / resolvePages', () => {
  it('rejects duplicates unless allowed', () => {
    expect(() => parsePageSelection('1-3, 2', 5)).toThrow('Page 2 is listed more than once.');
    expect(parsePageSelection('1-3, 2', 5, { allowDuplicates: true })).toEqual([1, 2, 3, 2]);
  });
  it('defaults to all pages', () => {
    expect(resolvePages(undefined, 3)).toEqual([1, 2, 3]);
  });
  it('validates explicit arrays', () => {
    expect(resolvePages([3, 1], 3)).toEqual([3, 1]);
    expect(() => resolvePages([], 3)).toThrow('Select at least one page.');
    expect(() => resolvePages([0], 3)).toThrow('0 is not a valid page number.');
    expect(() => resolvePages([1.5], 3)).toThrow('1.5 is not a valid page number.');
    expect(() => resolvePages([4], 3)).toThrow('Page 4 is out of range. This PDF has 3 pages.');
    expect(() => resolvePages([1, 1], 3)).toThrow('Page 1 is listed more than once.');
  });
});

describe('formatPageList', () => {
  it('compresses runs', () => {
    expect(formatPageList([1, 2, 3, 5, 8, 9])).toBe('1-3, 5, 8-9');
    expect(formatPageList([4])).toBe('4');
    expect(formatPageList([3, 2, 1])).toBe('3, 2, 1');
  });
});
