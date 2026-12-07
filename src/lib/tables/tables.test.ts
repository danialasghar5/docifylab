import { describe, expect, it } from 'vitest';
import type { TextItem } from '../statements/table.ts';
import {
  decimalEvidence,
  detectNumberFormat,
  isNumber,
  isPlainNumberText,
  normaliseNumber,
} from './numbers.ts';
import { pagesLabel, tableCells, tableFileName, tableHtml, tableTsv } from './output.ts';
import {
  extractTables,
  mergeWrappedLines,
  splitHeader,
  splitSpacedRuns,
  type Table,
} from './tables.ts';

describe('normaliseNumber', () => {
  it('rewrites point-decimal numbers', () => {
    expect(normaliseNumber('1,234.56', '.')).toBe('1234.56');
    expect(normaliseNumber('$1,234', '.')).toBe('1234');
    expect(normaliseNumber('(1,200.5)', '.')).toBe('-1200.5');
    expect(normaliseNumber('12.50-', '.')).toBe('-12.50');
    expect(normaliseNumber('0.12345', '.')).toBe('0.12345');
    expect(normaliseNumber('.5', '.')).toBe('0.5');
    expect(normaliseNumber('12.5 %', '.')).toBe('12.5%');
    expect(normaliseNumber('2026', '.')).toBe('2026');
    expect(normaliseNumber('007', '.')).toBe('007');
  });

  it('rewrites comma-decimal numbers', () => {
    expect(normaliseNumber('1.234,56', ',')).toBe('1234.56');
    expect(normaliseNumber('1 234,5', ',')).toBe('1234.5');
    expect(normaliseNumber("1'234'567", ',')).toBe('1234567');
    expect(normaliseNumber('−3,75 €', ',')).toBe('-3.75');
    expect(normaliseNumber('-0,00', ',')).toBe('0.00');
  });

  it('refuses text, dates and badly grouped figures', () => {
    for (const t of ['abc', '12/03/2026', '2026-03-12', '1.2.3', '12 15', 'A1', '', '-', 'v1.2'])
      expect(normaliseNumber(t, '.')).toBeNull();
    expect(normaliseNumber('0.123', ',')).toBeNull();
    expect(normaliseNumber('1,234.56', ',')).toBeNull();
    expect(normaliseNumber('12.03.2026', ',')).toBeNull();
  });

  it('isNumber and isPlainNumberText', () => {
    expect(isNumber('1.234,56')).toBe(true);
    expect(isNumber('Total')).toBe(false);
    expect(isPlainNumberText('-25,30')).toBe(true);
    expect(isPlainNumberText('+12')).toBe(false);
    expect(isPlainNumberText('(12)')).toBe(false);
    expect(isPlainNumberText('-1+2')).toBe(false);
  });
});

describe('decimal detection', () => {
  it('reads the evidence in each cell', () => {
    expect(decimalEvidence('1.234,56')).toBe(',');
    expect(decimalEvidence('1,234.56')).toBe('.');
    expect(decimalEvidence('12,5')).toBe(',');
    expect(decimalEvidence('0,125')).toBe(',');
    expect(decimalEvidence('1,234,567')).toBe('.');
    expect(decimalEvidence('1.234.567')).toBe(',');
    expect(decimalEvidence('1,234')).toBeNull();
    expect(decimalEvidence('1.234')).toBeNull();
    expect(decimalEvidence('42')).toBeNull();
  });

  it('takes the majority, null on a tie', () => {
    expect(detectNumberFormat(['1.200', '0,05', '60,00']).decimal).toBe(',');
    expect(detectNumberFormat(['3.40', '12', '1,204,500']).decimal).toBe('.');
    expect(detectNumberFormat(['1,234', '42']).decimal).toBeNull();
  });
});

const item = (str: string, x: number, y: number, size = 10): TextItem => ({
  str,
  x,
  y,
  width: str.length * size * 0.5,
  size,
});

describe('splitSpacedRuns', () => {
  it('splits an item at runs of spaces', () => {
    const out = splitSpacedRuns([{ str: 'Apple   12   3.40', x: 0, y: 0, width: 170, size: 10 }]);
    expect(out.map((o) => [o.str, o.x])).toEqual([
      ['Apple', 0],
      ['12', 80],
      ['3.40', 130],
    ]);
  });

  it('leaves single spaces alone', () => {
    const one = item('Two words', 0, 0);
    expect(splitSpacedRuns([one])).toEqual([one]);
  });
});

describe('mergeWrappedLines', () => {
  it('folds text-only lines with an empty first column into the row above', () => {
    const out = mergeWrappedLines([
      { y: 0, cells: ['A', 'first line', '1'] },
      { y: 11, cells: ['', 'second line', ''] },
      { y: 27, cells: ['B', 'other', '2'] },
    ]);
    expect(out.map((r) => r.cells)).toEqual([
      ['A', 'first line second line', '1'],
      ['B', 'other', '2'],
    ]);
  });

  it('keeps a line with a number as its own row', () => {
    const out = mergeWrappedLines([
      { y: 0, cells: ['A', 'x', '1'] },
      { y: 16, cells: ['', 'y', '2'] },
    ]);
    expect(out).toHaveLength(2);
  });
});

describe('splitHeader', () => {
  const rows = [
    ['Name', 'Score'],
    ['Ada', '91'],
    ['Lin', '87'],
  ];
  it('auto: words over numbers make a header', () => {
    expect(splitHeader(rows, 'auto').header).toEqual(['Name', 'Score']);
  });
  it('auto: years count as headings', () => {
    expect(
      splitHeader(
        [
          ['Region', '2024', '2025'],
          ['North', '1.2', '1.4'],
          ['South', '0.9', '1.1'],
        ],
        'auto',
      ).header,
    ).toEqual(['Region', '2024', '2025']);
  });
  it('auto: a first row of figures is data', () => {
    expect(
      splitHeader(
        [
          ['Ada', '91'],
          ['Lin', '87'],
        ],
        'auto',
      ).header,
    ).toBeNull();
  });
  it('yes and no override the guess', () => {
    expect(
      splitHeader(
        [
          ['Ada', '91'],
          ['Lin', '87'],
        ],
        'yes',
      ).header,
    ).toEqual(['Ada', '91']);
    expect(splitHeader(rows, 'no')).toEqual({ header: null, body: rows });
  });
});

describe('extractTables on positioned items', () => {
  const row = (y: number, cells: [string, number][]) => cells.map(([s, x]) => item(s, x, y));
  it('finds no table in single-column text and keeps the page count', () => {
    const items = [
      item('Just a line of prose here', 50, 100),
      item('And another line of prose', 50, 114),
    ];
    expect(extractTables([{ page: 1, items }])).toMatchObject({ status: 'no-table', pageCount: 1 });
  });
  it('builds a table from aligned rows', () => {
    const items = [
      ...row(100, [
        ['Name', 50],
        ['Score', 200],
      ]),
      ...row(116, [
        ['Ada', 50],
        ['91', 200],
      ]),
      ...row(132, [
        ['Lin', 50],
        ['87', 200],
      ]),
    ];
    const r = extractTables([{ page: 3, items }]);
    expect(r.tables[0]).toMatchObject({
      pages: [3],
      header: ['Name', 'Score'],
      numeric: [false, true],
    });
  });
});

describe('output', () => {
  const table: Table = {
    pages: [2, 3],
    header: ['Name', 'Note', 'Value'],
    rows: [
      ['=cmd()', 'a, b', '1.234,5'],
      ['Tab\there', '<b>', '-7'],
    ],
    numeric: [false, false, true],
    columns: [],
  };

  it('guards formulas in TSV and keeps plain numbers as numbers', () => {
    const cells = tableCells(table, { numbers: 'normalise', decimal: ',' });
    expect(tableTsv(cells)).toBe("Name\tNote\tValue\n'=cmd()\ta, b\t1234.5\nTab here\t<b>\t-7");
  });

  it('escapes HTML', () => {
    expect(tableHtml(tableCells(table), true)).toBe(
      '<table><tr><th>Name</th><th>Note</th><th>Value</th></tr><tr><td>=cmd()</td><td>a, b</td><td>1.234,5</td></tr><tr><td>Tab\there</td><td>&lt;b&gt;</td><td>-7</td></tr></table>',
    );
  });

  it('names files and pages', () => {
    expect(tableFileName('report.pdf', 0, table)).toBe('report-table-1-p2-3.csv');
    expect(pagesLabel([4])).toBe('Page 4');
    expect(pagesLabel([4, 5])).toBe('Pages 4-5');
  });
});
