/**
 * Fixtures for the bank statement checker's tests, built in memory: a one-page US checking
 * statement drawn in an embedded font subset (as statement systems write them), and the same
 * statement after an editor changed one deposit and its balance in a later save. Not imported by
 * production code. Every name and number is invented.
 */
import { PDFDocument, PDFName, type PDFRef } from 'pdf-lib';
import { liberationSans } from '../pdf/edit-fixtures.ts';
import { appendUpdate, type UpdateObject } from '../pdf/test-fixtures.ts';

/** Glyph width of the fixture fonts (every character 556/1000 em), so right edges line up. */
const EM = 0.556;
const SIZE = 9;

type Font = 'F1' | 'F2';
interface Cell {
  text: string;
  font?: Font;
}

const COLS: { x: number; align: 'left' | 'right' }[] = [
  { x: 40, align: 'left' },
  { x: 100, align: 'left' },
  { x: 400, align: 'right' },
  { x: 470, align: 'right' },
  { x: 560, align: 'right' },
];

export const HEADER = ['Date', 'Description', 'Withdrawals', 'Deposits', 'Balance'];

/** The statement as the bank wrote it. Row 2 is the payroll deposit the edit changes. */
export const ROWS: (string | null)[][] = [
  ['11/02', 'Coffee Corner', '4.50', null, '1,495.50'],
  ['11/05', 'Payroll Acme Widgets', null, '2,000.00', '3,495.50'],
  ['11/14', 'Rent payment', '1,200.00', null, '2,295.50'],
  ['11/18', 'Transfer from savings', null, '300.00', '2,595.50'],
  ['11/20', 'Grocery Market', '85.20', null, '2,510.30'],
  ['11/28', 'ATM withdrawal', '60.00', null, '2,450.30'],
];

const TOP = [
  'Sample Community Bank',
  'Everyday Checking for Jordan Example',
  'Statement period: 11/01/2026 to 11/30/2026',
  'Beginning balance on 11/01/2026 $1,500.00',
];
const FOOTER = ['Ending balance on 11/30/2026 $2,450.30', 'Page 1 of 1'];

/** What the edit typed over row 2: a bigger deposit and the balance to match it. */
export const EDIT = { row: 2, deposit: '2,600.00', balance: '4,095.50' };

const esc = (s: string) => s.replace(/[\\()]/g, (c) => `\\${c}`);

function show(x: number, y: number, text: string, font: Font = 'F1', size = SIZE): string {
  return `BT /${font} ${size} Tf ${x.toFixed(2)} ${y.toFixed(2)} Td (${esc(text)}) Tj ET`;
}

/** The page's drawing instructions. `edited` draws row 2's deposit and balance in font F2. */
function pageContent(edited: boolean): string {
  const ops: string[] = [];
  let y = 742;
  for (const line of TOP) {
    ops.push(show(40, y, line, 'F1', 10));
    y -= 14;
  }
  y -= 10;
  const put = (col: number, text: string, font: Font = 'F1') => {
    const c = COLS[col] ?? { x: 40, align: 'left' };
    const x = c.align === 'right' ? c.x - EM * SIZE * text.length : c.x;
    ops.push(show(x, y, text, font));
  };
  HEADER.forEach((h, i) => {
    put(i, h);
  });
  y -= 16;
  ROWS.forEach((row, r) => {
    const cells: Cell[] = row.map((t) => ({ text: t ?? '' }));
    if (edited && r + 1 === EDIT.row) {
      cells[3] = { text: EDIT.deposit, font: 'F2' };
      cells[4] = { text: EDIT.balance, font: 'F2' };
    }
    cells.forEach((c, i) => {
      if (c.text) put(i, c.text, c.font);
    });
    y -= 13;
  });
  y -= 30;
  for (const line of FOOTER) {
    ops.push(show(40, y, line, 'F1', 8));
    y -= 11;
  }
  return ops.join('\n');
}

const CREATED = new Date('2026-12-01T08:00:00Z');

/** A TrueType font dictionary named `<prefix>+LiberationSans`, sharing one embedded font file. */
function fontObjects(prefix: string, fileNum: number, descriptorNum: number, fontNum: number) {
  const widths = Array.from({ length: 95 }, () => EM * 1000).join(' ');
  return [
    {
      num: descriptorNum,
      body: `<< /Type /FontDescriptor /FontName /${prefix}+LiberationSans /Flags 32 /FontBBox [-203 -303 1050 910] /ItalicAngle 0 /Ascent 905 /Descent -212 /CapHeight 716 /StemV 80 /FontFile2 ${fileNum} 0 R >>`,
    },
    {
      num: fontNum,
      body: `<< /Type /Font /Subtype /TrueType /BaseFont /${prefix}+LiberationSans /FirstChar 32 /LastChar 126 /Widths [${widths}] /Encoding /WinAnsiEncoding /FontDescriptor ${descriptorNum} 0 R >>`,
    },
  ];
}

/** The statement saved once, by a program calling itself Statement Writer 4.2. */
export async function checkingStatementPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create({ updateMetadata: false });
  doc.setProducer('Statement Writer 4.2');
  doc.setCreator('Statement Writer 4.2');
  doc.setCreationDate(CREATED);
  doc.setModificationDate(CREATED);
  const ctx = doc.context;
  const ttf = liberationSans();
  const file = ctx.register(ctx.flateStream(ttf, { Length1: ttf.length }));
  const widths = ctx.obj(Array.from({ length: 95 }, () => EM * 1000));
  const descRef = ctx.register(
    ctx.obj({
      Type: 'FontDescriptor',
      FontName: 'ABCDEF+LiberationSans',
      Flags: 32,
      FontBBox: [-203, -303, 1050, 910],
      ItalicAngle: 0,
      Ascent: 905,
      Descent: -212,
      CapHeight: 716,
      StemV: 80,
      FontFile2: file,
    }),
  );
  const fontRef: PDFRef = ctx.register(
    ctx.obj({
      Type: 'Font',
      Subtype: 'TrueType',
      BaseFont: 'ABCDEF+LiberationSans',
      FirstChar: 32,
      LastChar: 126,
      Widths: widths,
      Encoding: 'WinAnsiEncoding',
      FontDescriptor: descRef,
    }),
  );
  const page = doc.addPage([612, 792]);
  page.node.set(PDFName.of('Resources'), ctx.obj({ Font: ctx.obj({ F1: fontRef }) }));
  page.node.set(PDFName.of('Contents'), ctx.register(ctx.stream(pageContent(false))));
  return doc.save({ useObjectStreams: false });
}

/**
 * The font the edit types row 2 in. subset: a second subset of the statement's font
 * (GHIJKL+LiberationSans). copy: a second font object with the same name as the statement's
 * (ABCDEF+LiberationSans). other: Helvetica, not embedded.
 */
export type EditFont = 'subset' | 'copy' | 'other';

/**
 * The worked example: the statement, then one later save, the way a PDF editor writes one. The
 * page draws a new content stream in which row 2's deposit reads 2,600.00 and its balance
 * 4,095.50, typed in a second subset of the font (GHIJKL+LiberationSans); the rows after it are
 * untouched. The document properties are rewritten to name the editor and a later date.
 */
export async function editedCheckingStatementPdf(
  opts: { font?: EditFont } = {},
): Promise<Uint8Array> {
  const font = opts.font ?? 'subset';
  const base = await checkingStatementPdf();
  const doc = await PDFDocument.load(base, { updateMetadata: false });
  const page = doc.getPages()[0];
  if (!page) throw new Error('no page');
  const ctx = doc.context;
  const size = ctx.largestObjectNumber + 1;
  const res = page.node.Resources();
  const fonts = res?.lookup(PDFName.of('Font'));
  const f1 = (fonts as { get(n: PDFName): unknown } | undefined)?.get(PDFName.of('F1')) as
    | PDFRef
    | undefined;
  const fontDict = f1 ? ctx.lookup(f1) : undefined;
  const descRef = (fontDict as { get(n: PDFName): unknown } | undefined)?.get(
    PDFName.of('FontDescriptor'),
  ) as PDFRef | undefined;
  const desc = descRef ? ctx.lookup(descRef) : undefined;
  const fileRef = (desc as { get(n: PDFName): unknown } | undefined)?.get(
    PDFName.of('FontFile2'),
  ) as PDFRef | undefined;
  if (!f1 || !fileRef) throw new Error('no font');
  const contentNum = size;
  const descNum = size + 1;
  const fontNum = size + 2;
  const info = ctx.trailerInfo.Info as PDFRef;
  const objects: UpdateObject[] = [
    {
      num: page.ref.objectNumber,
      body: `<< /Type /Page /Parent ${(page.node.get(PDFName.of('Parent')) as PDFRef).toString()} /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${f1.toString()} /F2 ${fontNum} 0 R >> >> /Contents ${contentNum} 0 R >>`,
    },
    { num: contentNum, body: '<< >>', stream: pageContent(true) },
    ...(font === 'other'
      ? [
          {
            num: fontNum,
            body: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
          },
        ]
      : fontObjects(font === 'copy' ? 'ABCDEF' : 'GHIJKL', fileRef.objectNumber, descNum, fontNum)),
    {
      num: info.objectNumber,
      body: '<< /Producer (Example PDF Editor 9.1) /Creator (Statement Writer 4.2) /CreationDate (D:20261201080000Z) /ModDate (D:20261203142000Z) >>',
    },
  ];
  return appendUpdate(base, objects);
}
