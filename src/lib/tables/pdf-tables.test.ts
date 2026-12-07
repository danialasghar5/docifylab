import { beforeAll, describe, expect, it } from 'vitest';
import { scannedPdf, useLegacyPdfJs } from '../pdf/test-fixtures.ts';
import { extractTextItems } from '../pdf/text.ts';
import { detectDecimal, tableCsv } from './output.ts';
import { extractTables, type TableOptions } from './tables.ts';
import { type Col, type Draw, layoutPdf, prose, tableDraws } from './test-tables.ts';

beforeAll(useLegacyPdfJs);

async function tablesOf(pages: Draw[][], opts: TableOptions = {}) {
  const bytes = await layoutPdf(pages);
  return extractTables((await extractTextItems(bytes)).pages, opts);
}

const L = (label: string, x: number): Col => ({ label, x, align: 'left' });
const R = (label: string, x: number): Col => ({ label, x, align: 'right' });

describe('two tables on one page', () => {
  const t1 = tableDraws({
    top: 120,
    columns: [L('Country', 50), R('Population', 260), R('Area km2', 360)],
    rows: [
      ['Avalon', '1,204,500', '35,200'],
      ['Brightmoor', '87,310', '1,020'],
      ['Corwen', '2,450', '310'],
    ],
  });
  const t2 = tableDraws({
    top: t1.bottom + 90,
    columns: [L('Item', 50), L('Supplier', 180), R('Qty', 380), R('Unit price', 470)],
    rows: [
      ['Widget A', 'Northwind Parts', '12', '3.40'],
      ['Gasket B', 'Example Supplies', '4', '12.00'],
      ['Bolt set', 'Northwind Parts', '150', '0.15'],
      ['Seal kit', 'Sample Traders', '2', '48.90'],
    ],
  });
  const page: Draw[] = [
    ...prose(['Quarterly data appendix', 'All figures are invented for this test.'], 60),
    ...t1.draws,
    ...prose(['Table 2. Parts ordered in the quarter, by supplier.'], t1.bottom + 50),
    ...t2.draws,
    ...prose(['Prices exclude tax.'], t2.bottom + 40),
  ];

  it('finds both tables with their headers and cells', async () => {
    const r = await tablesOf([page]);
    expect(r.status).toBe('ok');
    expect(r.tables).toHaveLength(2);
    const [a, b] = r.tables;
    expect(a!.header).toEqual(['Country', 'Population', 'Area km2']);
    expect(a!.rows).toEqual([
      ['Avalon', '1,204,500', '35,200'],
      ['Brightmoor', '87,310', '1,020'],
      ['Corwen', '2,450', '310'],
    ]);
    expect(a!.numeric).toEqual([false, true, true]);
    expect(b!.header).toEqual(['Item', 'Supplier', 'Qty', 'Unit price']);
    expect(b!.rows).toHaveLength(4);
    expect(b!.rows[2]).toEqual(['Bolt set', 'Northwind Parts', '150', '0.15']);
    expect(b!.numeric).toEqual([false, false, true, true]);
    expect(a!.pages).toEqual([1]);
    expect(b!.pages).toEqual([1]);
  });

  it('writes CSV with numbers normalised and text left alone', async () => {
    const r = await tablesOf([page]);
    expect(detectDecimal(r.tables)).toBe('.');
    expect(tableCsv(r.tables[0]!, { numbers: 'normalise', decimal: '.' })).toBe(
      'Country,Population,Area km2\r\nAvalon,1204500,35200\r\nBrightmoor,87310,1020\r\nCorwen,2450,310\r\n',
    );
    expect(tableCsv(r.tables[0]!, { numbers: 'keep' })).toContain('Avalon,"1,204,500","35,200"');
  });
});

describe('a table continued on the next page with a repeated header', () => {
  const cols = [L('Code', 50), L('Description', 110), R('Price', 420), R('Stock', 500)];
  const rows1 = Array.from({ length: 6 }, (_, i) => [
    `A-${100 + i}`,
    `Item number ${i + 1}`,
    `${10 + i}.50`,
    `${i * 3}`,
  ]);
  const rows2 = Array.from({ length: 4 }, (_, i) => [
    `A-${200 + i}`,
    `Spare part ${i + 1}`,
    `${20 + i}.25`,
    `${i + 1}`,
  ]);
  const p1 = [
    ...prose(['Price list, spring 2026'], 60),
    ...tableDraws({ top: 100, columns: cols, rows: rows1 }).draws,
    ...prose(['Page 1 of 2'], 740),
  ];
  const p2 = [
    ...tableDraws({ top: 60, columns: cols, rows: rows2 }).draws,
    ...prose(['Page 2 of 2'], 740),
  ];

  it('joins the two parts and drops the repeated header', async () => {
    const r = await tablesOf([p1, p2]);
    expect(r.tables).toHaveLength(1);
    const t = r.tables[0]!;
    expect(t.pages).toEqual([1, 2]);
    expect(t.header).toEqual(['Code', 'Description', 'Price', 'Stock']);
    expect(t.rows).toHaveLength(10);
    expect(t.rows[6]).toEqual(['A-200', 'Spare part 1', '20.25', '1']);
  });

  it('keeps them apart when joining is off', async () => {
    const r = await tablesOf([p1, p2], { join: false });
    expect(r.tables.map((t) => [t.pages, t.rows.length])).toEqual([
      [[1], 6],
      [[2], 4],
    ]);
  });

  it('only reads the pages asked for', async () => {
    const bytes = await layoutPdf([p1, p2]);
    const { pages } = await extractTextItems(bytes, { pages: '2' });
    const r = extractTables(pages);
    expect(r.tables).toHaveLength(1);
    expect(r.tables[0]!.pages).toEqual([2]);
  });
});

describe('multi-line cells', () => {
  const t = tableDraws({
    top: 80,
    columns: [L('Study', 50), L('Design and sample', 170), R('N', 400), R('Effect', 480)],
    rows: [
      [
        'Example et al. (2021)',
        ['Randomised trial of adults', 'recruited from three clinics'],
        '120',
        '0.42',
      ],
      ['Sample and Test (2023)', 'Cohort study', '86', '0.31'],
      [
        ['Placeholder, Demo and', 'Instance (2024)'],
        ['Cross-sectional survey of', 'university students'],
        '310',
        '0.18',
      ],
    ],
  });

  it('joins wrapped lines into one cell', async () => {
    const r = await tablesOf([t.draws]);
    expect(r.tables).toHaveLength(1);
    const table = r.tables[0]!;
    expect(table.header).toEqual(['Study', 'Design and sample', 'N', 'Effect']);
    expect(table.rows).toEqual([
      [
        'Example et al. (2021)',
        'Randomised trial of adults recruited from three clinics',
        '120',
        '0.42',
      ],
      ['Sample and Test (2023)', 'Cohort study', '86', '0.31'],
      [
        'Placeholder, Demo and Instance (2024)',
        'Cross-sectional survey of university students',
        '310',
        '0.18',
      ],
    ]);
  });

  it('joins a two-line header', async () => {
    const heading: Draw[] = [
      { text: 'Region', x: 50, y: 80, bold: true },
      { text: 'Unit', x: 300, y: 80, align: 'right', bold: true },
      { text: 'Total', x: 400, y: 80, align: 'right', bold: true },
      { text: 'price', x: 300, y: 91, align: 'right', bold: true },
      { text: 'sold', x: 400, y: 91, align: 'right', bold: true },
    ];
    const body = tableDraws({
      top: 107,
      header: false,
      columns: [L('', 50), R('', 300), R('', 400)],
      rows: [
        ['North', '4.00', '1,200'],
        ['South', '4.50', '980'],
      ],
    }).draws;
    const r = await tablesOf([[...heading, ...body]]);
    expect(r.tables[0]!.header).toEqual(['Region', 'Unit price', 'Total sold']);
    expect(r.tables[0]!.rows).toEqual([
      ['North', '4.00', '1,200'],
      ['South', '4.50', '980'],
    ]);
  });

  it('keeps a long description that runs under the next column in its own column', async () => {
    const t2 = tableDraws({
      top: 80,
      columns: [L('Date', 50), L('Note', 110), R('Amount', 330)],
      rows: [
        ['2026-01-04', 'Short note', '12.00'],
        ['2026-01-09', 'A much longer note that runs on and on well under the amount column', null],
        ['2026-01-15', 'Another note', '7.25'],
        ['2026-01-20', 'Last one', '3.10'],
      ],
    });
    const r = await tablesOf([t2.draws]);
    expect(r.tables[0]!.header).toEqual(['Date', 'Note', 'Amount']);
    expect(r.tables[0]!.rows[1]).toEqual([
      '2026-01-09',
      'A much longer note that runs on and on well under the amount column',
      '',
    ]);
    expect(r.tables[0]!.rows[3]).toEqual(['2026-01-20', 'Last one', '3.10']);
  });
});

describe('a table with EU number format', () => {
  const t = tableDraws({
    top: 80,
    columns: [L('Produkt', 50), R('Menge', 250), R('Preis', 350), R('Summe', 460)],
    rows: [
      ['Schrauben', '1.200', '0,05', '60,00'],
      ['Muttern', '850', '0,04', '34,00'],
      ['Platten', '12', '104,50', '1.254,00'],
      ['Rabatt', '', '', '-25,30'],
    ],
  });

  it('detects the comma decimal and normalises only the numbers', async () => {
    const r = await tablesOf([t.draws]);
    const table = r.tables[0]!;
    expect(table.header).toEqual(['Produkt', 'Menge', 'Preis', 'Summe']);
    expect(detectDecimal(r.tables)).toBe(',');
    expect(tableCsv(table, { numbers: 'normalise', decimal: ',', bom: true })).toBe(
      '﻿Produkt,Menge,Preis,Summe\r\nSchrauben,1200,0.05,60.00\r\nMuttern,850,0.04,34.00\r\nPlatten,12,104.50,1254.00\r\nRabatt,,,-25.30\r\n',
    );
    // Kept as printed: the minus stays a number, not a guarded formula.
    expect(tableCsv(table, { numbers: 'keep' })).toContain('Rabatt,,,"-25,30"');
  });
});

describe('pages without tables', () => {
  it('says there is no table on a page of prose', async () => {
    const page = prose(
      [
        'This page is ordinary running text, as in the introduction of a report.',
        'It has several lines of prose and no columns of any kind, so nothing on',
        'it should be mistaken for a table. A line can mention 12.5 or 2026 too.',
        '',
        'A second paragraph follows after a gap, still with no table in it.',
      ].filter(Boolean),
      80,
    );
    const r = await tablesOf([page]);
    expect(r.status).toBe('no-table');
    expect(r.tables).toEqual([]);
  });

  it('does not mistake a two-column article page for a table', async () => {
    const left = [
      'Results from the pilot were mixed, and we',
      'report them in full so that later studies can',
      'compare their own figures with ours directly.',
      'The sample was small, with 48 participants.',
    ];
    const right = [
      'In the second phase the design was changed',
      'so that each site recruited its own group of',
      'volunteers, which removed the main source of',
      'bias noted by reviewers of the first report.',
    ];
    const page = [...prose(left, 80, 50, 9, 12), ...prose(right, 80, 320, 9, 12)];
    const r = await tablesOf([page]);
    expect(r.status).toBe('no-table');
  });

  it('reports a scanned PDF', async () => {
    const r = extractTables((await extractTextItems(await scannedPdf(2, 2_000))).pages);
    expect(r.status).toBe('scanned');
    expect(r.emptyPages).toEqual([1, 2]);
  });
});
