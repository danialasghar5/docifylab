import { beforeAll, describe, expect, it } from 'vitest';
import { scannedPdf, useLegacyPdfJs } from '../pdf/test-fixtures.ts';
import { extractTextItems } from '../pdf/text.ts';
import { parseStatement, type StatementOptions, statementCsv } from './statement.ts';
import { type Col, type PageSpec, statementPdf } from './test-statements.ts';

beforeAll(useLegacyPdfJs);

async function convert(pages: PageSpec[], opts: StatementOptions = {}) {
  const bytes = await statementPdf(pages);
  return parseStatement((await extractTextItems(bytes)).pages, opts);
}

const L = (label: string, x: number): Col => ({ label, x, align: 'left' });
const R = (label: string, x: number): Col => ({ label, x, align: 'right' });

const US_COLS = [
  L('Date', 40),
  L('Description', 100),
  R('Withdrawals', 400),
  R('Deposits', 470),
  R('Balance', 560),
];

describe('US checking statement', () => {
  const page: PageSpec = {
    top: [
      'Sample Community Bank',
      'Everyday Checking for Jordan Example',
      'Statement period: 11/01/2026 to 11/30/2026',
      'Beginning balance on 11/01/2026 $1,500.00',
    ],
    columns: US_COLS,
    rows: [
      ['11/02', 'Coffee Corner #123', '4.50', null, '1,495.50'],
      ['11/05', 'Payroll Acme Widgets Inc', null, '2,000.00', '3,495.50'],
      ['11/14', 'Rent payment', '1,200.00', null, '2,295.50'],
      ['11/28', 'ATM withdrawal', '60.00', null, '2,235.50'],
    ],
    footer: ['Ending balance on 11/30/2026 $2,235.50', 'Page 1 of 1'],
  };

  it('extracts rows, detects the format and reconciles every balance', async () => {
    const r = await convert([page]);
    expect(r.status).toBe('ok');
    expect(r.format).toBe('us');
    expect(r.formatNote).toMatch(/US format: dates are month first \(11\/14\)/);
    expect(r.columns).toEqual(['Date', 'Description', 'Withdrawals', 'Deposits', 'Balance']);
    expect(r.transactions.map((t) => [t.iso, t.description, t.debit, t.credit, t.balance])).toEqual(
      [
        ['2026-11-02', 'Coffee Corner #123', 450, null, 149550],
        ['2026-11-05', 'Payroll Acme Widgets Inc', null, 200000, 349550],
        ['2026-11-14', 'Rent payment', 120000, null, 229550],
        ['2026-11-28', 'ATM withdrawal', 6000, null, 223550],
      ],
    );
    expect(r.convention).toBe('bank');
    expect(r.reconciliation).toMatchObject({
      ran: true,
      checked: 4,
      reconciled: 4,
      flagged: 0,
      opening: 150000,
      openingSource: 'statement',
      closing: 223550,
      totalIn: 200000,
      totalOut: 126450,
      closingCheck: { ok: true },
    });
    expect(r.warnings).toEqual([]);
  });

  it('writes CSV with split or signed amounts', async () => {
    const r = await convert([page]);
    expect(statementCsv(r).split('\r\n').slice(0, 3)).toEqual([
      'Date,Description,Debit,Credit,Balance,Balance check',
      '2026-11-02,Coffee Corner #123,4.50,,1495.50,OK',
      '2026-11-05,Payroll Acme Widgets Inc,,2000.00,3495.50,OK',
    ]);
    const signed = statementCsv(r, { amounts: 'signed', dates: 'original', bom: true });
    expect(
      signed.startsWith(
        '﻿Date,Description,Amount,Balance,Balance check\r\n11/02,Coffee Corner #123,-4.50,1495.50,OK',
      ),
    ).toBe(true);
  });

  it('flags a row whose printed balance is wrong, with expected and printed values', async () => {
    const wrong = { ...page, rows: page.rows.map((r) => [...r]) };
    wrong.rows[2]![4] = '2,259.50'; // should be 2,295.50
    const r = await convert([wrong]);
    expect(r.reconciliation).toMatchObject({ checked: 4, reconciled: 2, flagged: 2 });
    // The bad row and the next one (which is computed from the bad figure) are both flagged.
    expect(r.transactions[2]!.check).toEqual({
      status: 'flagged',
      expected: 229550,
      printed: 225950,
    });
    expect(r.transactions[3]!.check).toEqual({
      status: 'flagged',
      expected: 219950,
      printed: 223550,
    });
    expect(statementCsv(r)).toContain('Mismatch: expected 2295.50, statement shows 2259.50');
  });
});

describe('UK current account', () => {
  const cols = [
    L('Date', 40),
    L('Description', 110),
    L('Type', 290),
    R('Paid out (£)', 400),
    R('Paid in (£)', 470),
    R('Balance (£)', 560),
  ];

  it('handles Paid out / Paid in, DD/MM dates, brought forward and one date per day', async () => {
    const r = await convert([
      {
        top: [
          'Example Building Society',
          'Current account statement for A N Other',
          '1 November 2026 to 30 November 2026',
        ],
        columns: cols,
        rows: [
          ['01/11/2026', 'Balance brought forward', null, null, null, '1,000.00'],
          ['03/11/2026', 'Card payment Village Bakery', 'DEB', '3.20', null, '996.80'],
          [null, 'Standing order Rent', 'SO', '650.00', null, '346.80'],
          ['15/11/2026', 'Salary Northwind Ltd', 'BGC', null, '1,850.00', '2,196.80'],
          ['29/11/2026', 'Overdraft test transfer', 'TFR', '2,300.00', null, '103.20 DR'],
        ],
        footer: ['Balance carried forward 103.20 DR'],
      },
    ]);
    expect(r.format).toBe('uk');
    expect(r.formatNote).toMatch(/day first \(15\/11\/2026\)/);
    expect(r.transactions.map((t) => [t.iso, t.description, t.debit, t.credit, t.balance])).toEqual(
      [
        ['2026-11-03', 'Card payment Village Bakery DEB', 320, null, 99680],
        ['2026-11-03', 'Standing order Rent SO', 65000, null, 34680],
        ['2026-11-15', 'Salary Northwind Ltd BGC', null, 185000, 219680],
        ['2026-11-29', 'Overdraft test transfer TFR', 230000, null, -10320],
      ],
    );
    expect(r.reconciliation).toMatchObject({
      opening: 100000,
      reconciled: 4,
      flagged: 0,
      closing: -10320,
    });
    expect(r.transactions[1]!.dateText).toBe('03/11/2026');
  });
});

describe('EU statement', () => {
  it('reads 1.234,56 amounts and DD.MM.YYYY dates', async () => {
    const r = await convert([
      {
        top: ['Beispielbank AG', 'Kontoauszug 11/2026', 'Opening balance 2.500,00 EUR'],
        columns: [
          L('Date', 40),
          L('Description', 110),
          R('Debit', 400),
          R('Credit', 470),
          R('Balance', 560),
        ],
        rows: [
          ['03.11.2026', 'Supermarkt Beispiel', '84,15', null, '2.415,85'],
          ['10.11.2026', 'Gehalt Musterfirma GmbH', null, '3.120,00', '5.535,85'],
          ['12.11.2026', 'Miete November', '1.250,00', null, '4.285,85'],
        ],
      },
    ]);
    expect(r.format).toBe('eu');
    expect(r.formatNote).toMatch(/EU format: amounts use a decimal comma/);
    expect(r.transactions.map((t) => [t.iso, t.debit, t.credit, t.balance])).toEqual([
      ['2026-11-03', 8415, null, 241585],
      ['2026-11-10', null, 312000, 553585],
      ['2026-11-12', 125000, null, 428585],
    ]);
    expect(r.reconciliation).toMatchObject({ opening: 250000, reconciled: 3, flagged: 0 });
    // Output uses a decimal point whatever the statement used.
    expect(statementCsv(r)).toContain('2026-11-12,Miete November,1250.00,,4285.85,OK');
  });

  it('can be forced to a format', async () => {
    const r = await convert(
      [
        {
          columns: US_COLS,
          rows: [
            ['02/01/2026', 'Ambiguous date one', '1.00', null, '99.00'],
            ['03/01/2026', 'Ambiguous date two', '1.00', null, '98.00'],
          ],
        },
      ],
      { format: 'uk' },
    );
    expect(r.format).toBe('uk');
    expect(r.formatNote).toBe('Read as UK/IE/AU/CA format, as chosen.');
    expect(r.transactions.map((t) => t.iso)).toEqual(['2026-01-02', '2026-01-03']);
  });
});

describe('credit card statement', () => {
  const card: PageSpec = {
    top: [
      'Example Rewards Credit Card',
      'Card number ending 0000',
      'Statement closing date: Dec 03, 2026',
      'Previous balance $500.00',
      'New balance $612.40',
      'Minimum payment due $25.00',
    ],
    columns: [L('Trans Date', 40), L('Post Date', 95), L('Description', 150), R('Amount', 560)],
    rows: [
      ['Nov 05', 'Nov 06', 'Grocery Mart', '45.20'],
      ['Nov 10', 'Nov 10', 'Payment - thank you', '-500.00'],
      ['Nov 18', 'Nov 19', 'Skyway Airlines', '500.00'],
      ['Dec 01', 'Dec 02', 'Online Books', '67.20'],
    ],
  };

  it('uses the card convention and checks the totals against the new balance', async () => {
    const r = await convert([card]);
    expect(r.convention).toBe('card');
    expect(r.conventionNote).toMatch(/credit card statement because it mentions/);
    expect(r.hasBalanceColumn).toBe(false);
    expect(r.transactions.map((t) => [t.iso, t.description, t.debit, t.credit])).toEqual([
      ['2026-11-05', 'Grocery Mart', 4520, null],
      ['2026-11-10', 'Payment - thank you', null, 50000],
      ['2026-11-18', 'Skyway Airlines', 50000, null],
      ['2026-12-01', 'Online Books', 6720, null],
    ]);
    expect(r.reconciliation).toMatchObject({
      ran: false,
      checked: 0,
      opening: 50000,
      totalIn: 50000,
      totalOut: 61240,
      closingCheck: { printed: 61240, expected: 61240, ok: true },
    });
    expect(statementCsv(r).split('\r\n')[1]).toBe('2026-11-05,Grocery Mart,45.20,');
  });

  it('detects the card convention from a running balance', async () => {
    const r = await convert([
      {
        columns: [
          L('Date', 40),
          L('Description', 100),
          R('Charges', 370),
          R('Payments & credits', 480),
          R('Balance', 560),
        ],
        rows: [
          ['11/03/2026', 'Previous balance', null, null, '200.00'],
          ['11/04/2026', 'Hardware store', '30.00', null, '230.00'],
          ['11/20/2026', 'Payment received', null, '100.00', '130.00'],
        ],
      },
    ]);
    expect(r.convention).toBe('card');
    expect(r.conventionNote).toMatch(/Detected a credit card statement/);
    expect(r.reconciliation).toMatchObject({ reconciled: 2, flagged: 0, opening: 20000 });
  });
});

describe('layout details', () => {
  it('joins multi-line descriptions, including amounts printed on the last line', async () => {
    const r = await convert([
      {
        top: ['Statement period 01/12/2026 to 31/12/2026'],
        columns: [
          L('Date', 40),
          L('Details', 100),
          R('Money out', 400),
          R('Money in', 470),
          R('Balance', 560),
        ],
        rows: [
          ['01/12/2026', 'Opening balance', null, null, '500.00'],
          ['02/12/2026', 'Direct debit Example Energy', '45.00', null, '455.00'],
          [null, 'Ref 000123456 account 99', null, null, null],
          ['05/12/2026', 'Faster payment from', null, null, null],
          [null, 'J Example rent share', null, '300.00', '755.00'],
          ['24/12/2026', 'Card purchase', '-15.00', null, '740.00'],
          [null, '=cmd|calc', null, null, null],
        ],
        footer: ['Our registered office is a made-up address. This text is not a transaction.'],
      },
    ]);
    expect(r.transactions.map((t) => [t.description, t.debit, t.credit])).toEqual([
      ['Direct debit Example Energy Ref 000123456 account 99', 4500, null],
      ['Faster payment from J Example rent share', null, 30000],
      ['Card purchase =cmd|calc', 1500, null],
    ]);
    expect(r.reconciliation).toMatchObject({ reconciled: 3, flagged: 0 });
    expect(r.warnings).toEqual([]);
  });

  it('guards descriptions that start like a formula', async () => {
    const r = await convert([
      {
        columns: US_COLS,
        rows: [
          ['11/02/2026', '=SUM(A1:A9)', '1.00', null, '9.00'],
          ['11/03/2026', '@risk', '1.00', null, '8.00'],
        ],
      },
    ]);
    const csv = statementCsv(r);
    expect(csv).toContain(",'=SUM(A1:A9),");
    expect(csv).toContain(",'@risk,");
  });

  it('reads multi-page statements with repeated headers, page furniture and footers', async () => {
    const top = (n: number) => ['Sample Community Bank', `Account 00000000 - Page ${n} of 2`];
    const r = await convert([
      {
        top: [...top(1), 'Statement period: 10/01/2026 to 10/31/2026'],
        columns: US_COLS,
        rows: [
          ['10/01', 'Opening balance', null, null, '1,000.00'],
          ['10/03', 'Grocery Mart', '50.00', null, '950.00'],
          ['10/09', 'Pharmacy Example', '12.34', null, '937.66'],
          [null, 'Balance carried forward', null, null, '937.66'],
        ],
        footer: ['Member of a made-up deposit scheme. Continued on next page.'],
      },
      {
        top: top(2),
        columns: US_COLS,
        rows: [
          [null, 'Balance brought forward', null, null, '937.66'],
          ['10/15', 'Payroll Example Co', null, '1,234.56', '2,172.22'],
          ['10/31', 'Monthly fee', '5.00', null, '2,167.22'],
        ],
        footer: ['Thank you for banking with us.'],
      },
    ]);
    expect(r.transactions.map((t) => [t.page, t.iso, t.description])).toEqual([
      [1, '2026-10-03', 'Grocery Mart'],
      [1, '2026-10-09', 'Pharmacy Example'],
      [2, '2026-10-15', 'Payroll Example Co'],
      [2, '2026-10-31', 'Monthly fee'],
    ]);
    expect(r.reconciliation).toMatchObject({
      opening: 100000,
      checked: 4,
      reconciled: 4,
      closing: 216722,
    });
  });

  it('works out columns from positions when there is no header row', async () => {
    const r = await convert([
      {
        top: ['Statement period 01/03/2026 to 31/03/2026'],
        columns: [L('', 40), L('', 100), R('', 400), R('', 470), R('', 560)],
        header: false,
        rows: [
          ['02/03/2026', 'Bookshop', '10.00', null, '90.00'],
          ['15/03/2026', 'Refund', null, '5.00', '95.00'],
          ['20/03/2026', 'Bus pass', '20.00', null, '75.00'],
        ],
      },
    ]);
    expect(r.warnings[0]).toMatch(/No column headings/);
    expect(r.transactions.map((t) => [t.debit, t.credit, t.balance])).toEqual([
      [1000, null, 9000],
      [null, 500, 9500],
      [2000, null, 7500],
    ]);
    expect(r.reconciliation).toMatchObject({
      reconciled: 2,
      flagged: 0,
      openingSource: 'derived',
      opening: 10000,
    });
  });

  it('uses section headings when deposits and withdrawals are listed in separate tables', async () => {
    const cols = [L('Date', 40), L('Description', 100), R('Amount', 560)];
    const bytes = await statementPdf([
      {
        top: [
          'Statement period: 06/01/2026 through 06/30/2026',
          'Beginning balance $100.00',
          'Ending balance $1,040.00',
          'Deposits and additions',
        ],
        columns: cols,
        rows: [
          ['06/05', 'Payroll Example Co', '1,000.00'],
          ['06/19', 'Mobile check deposit', '50.00'],
        ],
      },
      {
        top: ['Withdrawals and debits'],
        columns: cols,
        rows: [
          ['06/07', 'Utility Example', '80.00'],
          ['06/21', 'Grocery Mart', '30.00'],
        ],
      },
    ]);
    const r = parseStatement((await extractTextItems(bytes)).pages);
    expect(r.transactions.map((t) => [t.description, t.debit, t.credit])).toEqual([
      ['Payroll Example Co', null, 100000],
      ['Mobile check deposit', null, 5000],
      ['Utility Example', 8000, null],
      ['Grocery Mart', 3000, null],
    ]);
    expect(r.reconciliation.closingCheck).toEqual({ printed: 104000, expected: 104000, ok: true });
  });

  it('says the check could not run when there is no balance column', async () => {
    const r = await convert([
      {
        columns: [L('Date', 40), L('Description', 100), R('Amount', 560)],
        rows: [
          ['2026-12-01', 'Deposit', '100.00'],
          ['2026-12-02', 'Withdrawal', '(40.00)'],
        ],
      },
    ]);
    expect(r.hasBalanceColumn).toBe(false);
    expect(r.reconciliation.ran).toBe(false);
    expect(r.transactions.map((t) => [t.debit, t.credit])).toEqual([
      [null, 10000],
      [4000, null],
    ]);
    expect(statementCsv(r, { amounts: 'signed' }).split('\r\n')[2]).toBe(
      '2026-12-02,Withdrawal,-40.00',
    );
  });

  it('reports scanned statements and text without a table', async () => {
    const scanned = parseStatement((await extractTextItems(await scannedPdf(1, 500))).pages);
    expect(scanned.status).toBe('scanned');
    const prose = await convert([
      { top: ['Just a letter, no transactions here.'], columns: [], rows: [] },
    ]);
    expect(prose.status).toBe('no-table');
  });
});

describe('format auto-detection', () => {
  const rows = (dates: string[], amounts = ['1.00', '2.00', '3.00']) =>
    dates.map((d, i) => [d, `Purchase ${i + 1}`, amounts[i] ?? '1.00', null, null]);

  it('reads day-first month names ("3 Mar") as UK/IE/AU/CA without a £ sign', async () => {
    const r = await convert([{ columns: US_COLS, rows: rows(['3 Mar', '03 Mar 2026', '3rd March']) }]);
    expect(r.format).toBe('uk');
    expect(r.formatNote).toMatch(
      /^Detected UK\/IE\/AU\/CA format: dates are written day first \(3 Mar\)/,
    );
  });

  it('reads month-first month names ("Mar 3") as US without a $ sign', async () => {
    const r = await convert([{ columns: US_COLS, rows: rows(['Mar 3', 'Mar 4, 2026', 'March 5th']) }]);
    expect(r.format).toBe('us');
    expect(r.formatNote).toMatch(/^Detected US format: dates are written month first \(Mar 3\)/);
  });

  it('uses month-name dates to settle ambiguous numeric dates', async () => {
    const r = await convert([
      { columns: US_COLS, rows: rows(['03/04/2026', '5 Apr 2026', '06/04/2026']) },
    ]);
    expect(r.format).toBe('uk');
    expect(r.formatNote).toMatch(/dates are written day first \(5 Apr 2026\)/);
    expect(r.transactions.map((t) => t.iso)).toEqual(['2026-04-03', '2026-04-05', '2026-04-06']);
  });

  it('lets a numeric day over 12 decide, and says when month names disagree', async () => {
    const r = await convert([
      { columns: US_COLS, rows: rows(['Mar 2', '14/03/2026', '15/03/2026']) },
    ]);
    expect(r.format).toBe('uk');
    expect(r.formatNote).toMatch(/dates are day first \(14\/03\/2026\)/);
    expect(r.formatNote).toMatch(/points the other way: dates are written month first \(Mar 2\)/);
  });

  it('reads 1.234,56 amounts with day-first month names as EU', async () => {
    const r = await convert([
      {
        columns: US_COLS,
        rows: rows(['03 Nov 2026', '10 Nov 2026', '12 Nov 2026'], ['84,15', '1.250,00', '3,20']),
      },
    ]);
    expect(r.format).toBe('eu');
    expect(r.formatNote).toMatch(
      /^Detected EU format: amounts use a decimal comma \(1\.234,56\) and dates are written day first \(03 Nov 2026\)/,
    );
    expect(r.transactions.map((t) => t.debit)).toEqual([8415, 125000, 320]);
  });

  it('says so when the dates give no order', async () => {
    const r = await convert([
      { columns: US_COLS, rows: rows(['2026-03-03', '2026-03-04', '2026-03-05']) },
    ]);
    expect(r.format).toBe('us');
    expect(r.formatNote).toMatch(/^Assumed US format: no date shows whether the day or the month/);
  });

  it('says so when month names are written both ways', async () => {
    const r = await convert([{ columns: US_COLS, rows: rows(['3 Mar', 'Mar 4', '5 Mar']) }]);
    expect(r.formatNote).toMatch(/conflict/);
    expect(r.formatNote).toMatch(/3 Mar/);
    expect(r.formatNote).toMatch(/Mar 4/);
  });
});
