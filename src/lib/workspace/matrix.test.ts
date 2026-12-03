import { describe, expect, it } from 'vitest';
import { detectDelimiter, parseMatrix, splitLine } from './matrix';

describe('parseMatrix', () => {
  it('reads tab-separated data pasted from a spreadsheet, with a header row', () => {
    const m = parseMatrix('Q1\tQ2\tQ3\n4\t5\t3\n2\t3\t1\n');
    expect(m.delimiter).toBe('tab');
    expect(m.header).toEqual(['Q1', 'Q2', 'Q3']);
    expect(m.rows).toEqual([
      [4, 5, 3],
      [2, 3, 1],
    ]);
    expect(m.columns).toBe(3);
    expect(m.invalid).toEqual([]);
  });

  it('treats a first row of numbers as data (no header)', () => {
    const m = parseMatrix('1,2,3\n4,5,6');
    expect(m.delimiter).toBe('comma');
    expect(m.header).toBeNull();
    expect(m.rows).toEqual([
      [1, 2, 3],
      [4, 5, 6],
    ]);
  });

  it('reads comma-separated data with spaces after the commas', () => {
    const m = parseMatrix('item a, item b\n1, 2\n3, 4');
    expect(m.delimiter).toBe('comma');
    expect(m.header).toEqual(['item a', 'item b']);
    expect(m.rows).toEqual([
      [1, 2],
      [3, 4],
    ]);
  });

  it('reads space-separated data and collapses repeated spaces', () => {
    const m = parseMatrix('1  2 3\n4 5   6');
    expect(m.delimiter).toBe('space');
    expect(m.rows).toEqual([
      [1, 2, 3],
      [4, 5, 6],
    ]);
  });

  it('reads semicolon-separated data with decimal commas (European CSV)', () => {
    const m = parseMatrix('A;B\n3,5;4\n2;1,25');
    expect(m.delimiter).toBe('semicolon');
    expect(m.decimalComma).toBe(true);
    expect(m.rows).toEqual([
      [3.5, 4],
      [2, 1.25],
    ]);
  });

  it('reads tab-separated data with decimal commas', () => {
    const m = parseMatrix('2,5\t3\n4\t1,75');
    expect(m.decimalComma).toBe(true);
    expect(m.rows).toEqual([
      [2.5, 3],
      [4, 1.75],
    ]);
  });

  it('reads space-separated data with decimal commas, with or without a header', () => {
    expect(parseMatrix('3,5 4,0 2\n1 2,5 3').rows).toEqual([
      [3.5, 4, 2],
      [1, 2.5, 3],
    ]);
    const withHeader = parseMatrix('Q1 Q2\n3,5 4\n1 2,5');
    expect(withHeader.delimiter).toBe('space');
    expect(withHeader.header).toEqual(['Q1', 'Q2']);
    expect(withHeader.rows).toEqual([
      [3.5, 4],
      [1, 2.5],
    ]);
  });

  it('turns blank cells and missing codes into null', () => {
    const m = parseMatrix('Q1\tQ2\tQ3\n1\t\t3\nNA\t2\t.\n4\t5\t6');
    expect(m.rows).toEqual([
      [1, null, 3],
      [null, 2, null],
      [4, 5, 6],
    ]);
    expect(m.invalid).toEqual([]);
  });

  it('pads short rows (trailing blanks dropped by the spreadsheet) with null', () => {
    const m = parseMatrix('1\t2\t3\n4\t5\n7\t8\t9');
    expect(m.rows[1]).toEqual([4, 5, null]);
  });

  it('skips blank lines and handles Windows line endings and a BOM', () => {
    const m = parseMatrix('﻿Q1,Q2\r\n1,2\r\n\r\n3,4\r\n');
    expect(m.header).toEqual(['Q1', 'Q2']);
    expect(m.rows).toEqual([
      [1, 2],
      [3, 4],
    ]);
  });

  it('drops a trailing empty column from a trailing delimiter', () => {
    const m = parseMatrix('1,2,\n3,4,');
    expect(m.columns).toBe(2);
    expect(m.rows).toEqual([
      [1, 2],
      [3, 4],
    ]);
  });

  it('lists non-numeric data cells and treats them as missing', () => {
    const m = parseMatrix('1\t2\n3\tabc\n5\t6');
    expect(m.rows[1]).toEqual([3, null]);
    expect(m.invalid).toEqual([{ row: 2, column: 2, text: 'abc' }]);
  });

  it('names empty header cells after their position', () => {
    const m = parseMatrix('Q1\t\tQ3\n1\t2\t3');
    expect(m.header).toEqual(['Q1', 'Item 2', 'Q3']);
  });

  it('reads negative numbers, including the Unicode minus', () => {
    expect(parseMatrix('-1\t−2\n0.5\t.25').rows).toEqual([
      [-1, -2],
      [0.5, 0.25],
    ]);
  });

  it('returns an empty matrix for blank text', () => {
    const m = parseMatrix('  \n\n');
    expect(m.rows).toEqual([]);
    expect(m.columns).toBe(0);
  });
});

describe('splitLine', () => {
  it('respects quoted fields', () => {
    expect(splitLine('"Item, one","Item ""two""",3', 'comma')).toEqual([
      'Item, one',
      'Item "two"',
      '3',
    ]);
  });
});

describe('detectDelimiter', () => {
  it('prefers tabs when present', () => {
    expect(detectDelimiter(['a\tb,c']).delimiter).toBe('tab');
  });
});
