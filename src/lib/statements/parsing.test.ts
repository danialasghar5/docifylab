import { describe, expect, it } from 'vitest';
import { detectDecimalMark, formatCents, parseAmount } from './amount.ts';
import { csvField, toCsv } from './csv.ts';
import { chronologyScore, findFullDates, inferYear, isoDate, latest, parseDate } from './dates.ts';
import { reconcile } from './reconcile.ts';
import { classifyHeader } from './statement.ts';
import { assignCells, columnZones, groupRows } from './table.ts';

const cents = (text: string, decimal: '.' | ',' = '.') => {
  const p = parseAmount(text, decimal);
  if (!p) return null;
  const sign = p.negative || p.marker === 'DR' ? -1 : 1;
  return sign * p.cents;
};

describe('parseAmount', () => {
  it('reads point-decimal amounts as integer cents', () => {
    expect(cents('1,234.56')).toBe(123456);
    expect(cents('12.5')).toBe(1250);
    expect(cents('0.07')).toBe(7);
    expect(cents('1234')).toBe(123400);
    expect(cents('1,234,567.89')).toBe(123456789);
  });

  it('reads comma-decimal amounts', () => {
    expect(cents('1.234,56', ',')).toBe(123456);
    expect(cents('12,50', ',')).toBe(1250);
    expect(cents('1 234,56', ',')).toBe(123456);
    expect(cents('1 234,56', ',')).toBe(123456);
    expect(cents("1'234,56", ',')).toBe(123456);
  });

  it('understands the usual ways of writing a negative', () => {
    expect(cents('-12.50')).toBe(-1250);
    expect(cents('(12.50)')).toBe(-1250);
    expect(cents('12.50-')).toBe(-1250);
    expect(cents('−12.50')).toBe(-1250);
    expect(cents('-$12.50')).toBe(-1250);
    expect(cents('$-12.50')).toBe(-1250);
    expect(cents('($1,000.00)')).toBe(-100000);
    expect(cents('+12.50')).toBe(1250);
  });

  it('keeps DR and CR markers', () => {
    expect(parseAmount('12.50 DR')).toEqual({ cents: 1250, negative: false, marker: 'DR' });
    expect(parseAmount('12.50CR')).toEqual({ cents: 1250, negative: false, marker: 'CR' });
    expect(parseAmount('1.234,56 Cr', ',')).toEqual({
      cents: 123456,
      negative: false,
      marker: 'CR',
    });
  });

  it('strips currency symbols and codes', () => {
    expect(cents('$1,234.56')).toBe(123456);
    expect(cents('£ 99.99')).toBe(9999);
    expect(cents('€1.234,56', ',')).toBe(123456);
    expect(cents('1.234,56 €', ',')).toBe(123456);
    expect(cents('USD 10.00')).toBe(1000);
    expect(cents('10.00 GBP')).toBe(1000);
    expect(cents('C$5.00')).toBe(500);
    expect(cents('A$5.00')).toBe(500);
  });

  it('rejects text that is not an amount', () => {
    for (const t of ['', 'Coffee', '12/03/2026', '1,23,4.56', '12.345', 'Ref 1234', '1.234,56']) {
      expect(parseAmount(t, '.'), t).toBeNull();
    }
    expect(parseAmount('1,234.56', ',')).toBeNull();
  });

  it('never uses floating point', () => {
    // 0.1 + 0.2 style errors would show up here.
    expect(cents('0.10')! + cents('0.20')!).toBe(30);
    expect(cents('99999999999.99')).toBe(9999999999999);
  });
});

describe('detectDecimalMark / formatCents', () => {
  it('detects the decimal mark', () => {
    expect(detectDecimalMark(['1.234,56', '12,50', '3,00'])).toBe(',');
    expect(detectDecimalMark(['1,234.56', '12.50', '3.00 DR'])).toBe('.');
    expect(detectDecimalMark(['100'])).toBeNull();
  });

  it('formats cents', () => {
    expect(formatCents(123456)).toBe('1234.56');
    expect(formatCents(-50)).toBe('-0.50');
    expect(formatCents(123456789, { group: true })).toBe('1,234,567.89');
    expect(formatCents(0)).toBe('0.00');
  });
});

describe('parseDate', () => {
  it('reads numeric dates in the given order', () => {
    expect(parseDate('12/03/2026', 'MDY')).toEqual({ y: 2026, m: 12, d: 3 });
    expect(parseDate('12/03/2026', 'DMY')).toEqual({ y: 2026, m: 3, d: 12 });
    expect(parseDate('03.12.2026', 'DMY')).toEqual({ y: 2026, m: 12, d: 3 });
    expect(parseDate('03/12/26', 'DMY')).toEqual({ y: 2026, m: 12, d: 3 });
    expect(parseDate('12/03', 'MDY')).toEqual({ y: null, m: 12, d: 3 });
    expect(parseDate('13/03/2026', 'MDY')).toBeNull();
  });

  it('reads ISO dates and month names', () => {
    expect(parseDate('2026-12-03', 'MDY')).toEqual({ y: 2026, m: 12, d: 3 });
    expect(parseDate('03 Dec', 'MDY')).toEqual({ y: null, m: 12, d: 3 });
    expect(parseDate('Dec 03', 'DMY')).toEqual({ y: null, m: 12, d: 3 });
    expect(parseDate('3 December 2026', 'MDY')).toEqual({ y: 2026, m: 12, d: 3 });
    expect(parseDate('Dec 3, 2026', 'MDY')).toEqual({ y: 2026, m: 12, d: 3 });
    expect(parseDate('03-Dec-26', 'MDY')).toEqual({ y: 2026, m: 12, d: 3 });
    expect(parseDate('3rd Dec', 'MDY')).toEqual({ y: null, m: 12, d: 3 });
    expect(parseDate('03 Dez', 'DMY')).toEqual({ y: null, m: 12, d: 3 });
    expect(parseDate('03 déc.', 'DMY')).toEqual({ y: null, m: 12, d: 3 });
  });

  it('rejects impossible dates and plain words', () => {
    expect(parseDate('31 Feb', 'DMY')).toBeNull();
    expect(parseDate('29/02/2027', 'DMY')).toBeNull();
    expect(parseDate('29/02/2028', 'DMY')).not.toBeNull();
    expect(parseDate('Coffee', 'DMY')).toBeNull();
    expect(parseDate('Fee 12', 'DMY')).toBeNull();
  });

  it('infers missing years from the end of the statement period', () => {
    const end = { y: 2027, m: 1, d: 5 };
    expect(isoDate(inferYear({ y: null, m: 12, d: 28 }, end))).toBe('2026-12-28');
    expect(isoDate(inferYear({ y: null, m: 1, d: 2 }, end))).toBe('2027-01-02');
    expect(isoDate(inferYear({ y: null, m: 1, d: 2 }, null))).toBeNull();
  });

  it('finds full dates in free text', () => {
    const found = findFullDates(
      'Statement period: Nov 1, 2026 to 30 November 2026. Printed 2026-12-02',
      'MDY',
    );
    expect(latest(found)).toEqual({ y: 2026, m: 12, d: 2 });
    expect(findFullDates('From 01/11/2026 to 30/11/2026', 'DMY').map((d) => d.m)).toEqual([11, 11]);
  });

  it('scores the reading in which dates run in order', () => {
    const texts = ['02/01', '05/01', '03/02'];
    const mdy = chronologyScore(texts.map((t) => parseDate(t, 'MDY')));
    const dmy = chronologyScore(texts.map((t) => parseDate(t, 'DMY')));
    expect(dmy).toBeGreaterThan(mdy);
  });
});

describe('CSV', () => {
  it('quotes per RFC 4180', () => {
    expect(csvField('plain')).toBe('plain');
    expect(csvField('a,b')).toBe('"a,b"');
    expect(csvField('say "hi"')).toBe('"say ""hi"""');
    expect(csvField('two\nlines')).toBe('"two\nlines"');
    expect(csvField(' padded')).toBe('" padded"');
    expect(csvField(null)).toBe('');
  });

  it('guards text cells against formula injection but leaves numbers alone', () => {
    expect(csvField('=HYPERLINK("http://example.invalid")')).toBe(
      '"\'=HYPERLINK(""http://example.invalid"")"',
    );
    expect(csvField('+44 transfer')).toBe("'+44 transfer");
    expect(csvField('-refund')).toBe("'-refund");
    expect(csvField('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(csvField({ number: '-12.50' })).toBe('-12.50');
  });

  it('joins rows with CRLF and can add a BOM', () => {
    expect(
      toCsv([
        ['a', { number: '1.00' }],
        ['b', null],
      ]),
    ).toBe('a,1.00\r\nb,\r\n');
    expect(toCsv([['a']], { bom: true })).toBe('﻿a\r\n');
  });
});

describe('table', () => {
  const item = (str: string, x: number, y: number, size = 9) => ({
    str,
    x,
    y,
    width: str.length * size * 0.5,
    size,
  });

  it('groups runs into rows and cells', () => {
    const rows = groupRows(
      [
        item('Paid', 300, 100),
        item('out', 320.5, 100.4),
        item('Date', 40, 100),
        item('next', 40, 115),
      ],
      1,
    );
    expect(rows.map((r) => r.cells.map((c) => c.text))).toEqual([['Date', 'Paid out'], ['next']]);
  });

  it('assigns cells to the column zone they overlap most', () => {
    const zones = columnZones([
      { role: 'date', label: 'Date', x0: 40, x1: 60 },
      { role: 'desc', label: 'Description', x0: 100, x1: 150 },
      { role: 'out', label: 'Out', x0: 380, x1: 400 },
    ]);
    const [row] = groupRows(
      [item('01/02', 40, 10), item('A long description here', 100, 10), item('1,234.56', 365, 10)],
      1,
    );
    const placed = assignCells(row!, zones).map((p) => [p.zone.role, p.cell.text]);
    expect(placed).toEqual([
      ['date', '01/02'],
      ['desc', 'A long description here'],
      ['out', '1,234.56'],
    ]);
  });

  it('classifies header words', () => {
    expect(classifyHeader('Paid out (£)')).toBe('debit');
    expect(classifyHeader('Money in')).toBe('credit');
    expect(classifyHeader('Withdrawals ($)')).toBe('debit');
    expect(classifyHeader('Trans. Date')).toBe('date');
    expect(classifyHeader('Balance')).toBe('balance');
    expect(classifyHeader('Particulars')).toBe('description');
    expect(classifyHeader('Amount (EUR)')).toBe('amount');
    expect(classifyHeader('Balance brought forward')).toBeNull();
  });
});

describe('reconcile', () => {
  const row = (debit: number | null, credit: number | null, balance: number | null) => ({
    debit,
    credit,
    balance,
  });

  it('checks every printed balance and resyncs after a mismatch', () => {
    const r = reconcile([row(500, null, 9500), row(null, 1000, 10600), row(100, null, 10500)], {
      opening: 10000,
      convention: 'bank',
    });
    expect(r.checks.map((c) => c.status)).toEqual(['ok', 'flagged', 'ok']);
    expect(r.checks[1]).toMatchObject({ expected: 10500, printed: 10600 });
    expect(r).toMatchObject({
      checked: 3,
      reconciled: 2,
      flagged: 1,
      totalIn: 1000,
      totalOut: 600,
      closing: 10500,
    });
  });

  it('derives the opening balance from the first row when none is printed', () => {
    const r = reconcile([row(500, null, 9500), row(200, null, 9300)], { convention: 'bank' });
    expect(r.checks[0]?.status).toBe('start');
    expect(r).toMatchObject({
      opening: 10000,
      openingSource: 'derived',
      checked: 1,
      reconciled: 1,
    });
  });

  it('runs the card convention the other way', () => {
    const r = reconcile([row(4520, null, 54520), row(null, 50000, 4520)], {
      opening: 50000,
      convention: 'card',
    });
    expect(r.reconciled).toBe(2);
  });

  it('does not run without balances, but checks the printed closing balance', () => {
    const r = reconcile([row(4520, null, null), row(null, 1000, null)], {
      opening: 10000,
      closing: 13520,
      convention: 'card',
    });
    expect(r.ran).toBe(false);
    expect(r.checked).toBe(0);
    expect(r.closingCheck).toEqual({ printed: 13520, expected: 13520, ok: true });
  });
});
