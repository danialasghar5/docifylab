import { beforeAll, describe, expect, it } from 'vitest';
import type { EditSignal } from '../pdf/edit-signals.ts';
import { checkStatement } from '../pdf/statement-check.ts';
import { useLegacyPdfJs } from '../pdf/test-fixtures.ts';
import { checkingStatementPdf, EDIT, editedCheckingStatementPdf } from './checker-fixtures.ts';
import type { CellFonts, Transaction } from './statement.ts';
import {
  columnName,
  fontRelation,
  rowsPhrase,
  statementSignals,
  tableFontSignals,
  tableRowsByPage,
} from './table-fonts.ts';

beforeAll(useLegacyPdfJs);

const tx = (page: number, fonts?: CellFonts): Transaction => ({
  page,
  dateText: '11/02',
  date: null,
  iso: null,
  description: 'x',
  debit: 100,
  credit: null,
  balance: 1000,
  check: { status: 'ok', expected: 1000, printed: 1000 },
  ...(fonts ? { fonts } : {}),
});

const A = 'ABCDEF+Arial#1';
const B = 'GHIJKL+Arial#2';
const even = (page = 1) => tx(page, { date: [A], debit: [A], balance: [A] });

describe('table font rules', () => {
  it('names relations between fonts', () => {
    expect(fontRelation(B, A)).toBe('subset');
    expect(fontRelation('ABCDEF+Arial#7', A)).toBe('copy');
    expect(fontRelation('Helvetica#3', A)).toBe('other');
    expect(fontRelation('Helvetica#3', 'Helvetica-Bold#4')).toBe('other');
  });

  it('words rows and columns plainly', () => {
    expect(rowsPhrase([2])).toBe('row 2');
    expect(rowsPhrase([5, 2])).toBe('rows 2 and 5');
    expect(rowsPhrase([2, 5, 9])).toBe('rows 2, 5 and 9');
    expect(columnName('debit', 'bank')).toBe('money out');
    expect(columnName('credit', 'card')).toBe('payment');
  });

  it('finds nothing when every row uses the same font, or there are no fonts', () => {
    expect(tableFontSignals([even(), even(), even(), even()], 'bank')).toEqual([]);
    expect(tableFontSignals([tx(1), tx(1), tx(1)], 'bank')).toEqual([]);
  });

  it('rates a second subset of the same font on a few rows as strong', () => {
    const rows = [even(), tx(1, { date: [A], debit: [B], balance: [B] }), even(), even()];
    const [s, ...rest] = tableFontSignals(rows, 'bank');
    expect(rest).toEqual([]);
    expect(s).toMatchObject({ kind: 'table-font', strength: 'strong', page: 1 });
    expect(s?.title).toBe(
      'On page 1, the money out and balance on row 2 are drawn in GHIJKL+Arial, a second subset of the font the other rows on this page use in those columns (ABCDEF+Arial).',
    );
  });

  it('rates a different font, or a second copy of the same font, as worth checking', () => {
    const other = tableFontSignals(
      [even(), even(), tx(1, { date: [A], debit: [A], balance: ['Helvetica#5'] }), even()],
      'card',
    );
    expect(other).toHaveLength(1);
    expect(other[0]).toMatchObject({ strength: 'check' });
    expect(other[0]?.title).toBe(
      'On page 1, the balance on row 3 is drawn in Helvetica, a different font from the one the other rows on this page use in that column (ABCDEF+Arial).',
    );
    const copy = tableFontSignals(
      [even(), even(), even(), tx(1, { date: ['ABCDEF+Arial#9'], debit: [A], balance: [A] })],
      'bank',
    );
    expect(copy[0]).toMatchObject({ strength: 'check' });
    expect(copy[0]?.title).toBe(
      'On page 1, the date on row 4 is drawn in a separate copy of ABCDEF+Arial, not the copy the other rows on this page use in that column.',
    );
  });

  it('leaves a column alone when it only ever uses one font, however few rows it has', () => {
    // Deposits on 2 of 6 rows, all in bold: a consistent style, not an odd font.
    const rows = [
      even(),
      tx(1, { date: [A], credit: ['Arial-Bold#3'], balance: [A] }),
      even(),
      tx(1, { date: [A], credit: ['Arial-Bold#3'], balance: [A] }),
      even(),
      even(),
    ];
    expect(tableFontSignals(rows, 'bank')).toEqual([]);
  });

  it('judges each page on its own, so fonts embedded page by page are not flagged', () => {
    const rows = [
      even(1),
      even(1),
      even(1),
      tx(2, { date: [B], debit: [B], balance: [B] }),
      tx(2, { date: [B], debit: [B], balance: [B] }),
      tx(2, { date: [B], debit: [B], balance: [B] }),
    ];
    expect(tableFontSignals(rows, 'bank')).toEqual([]);
  });

  it('needs at least three rows on the page to compare', () => {
    expect(
      tableFontSignals([even(), tx(1, { date: [A], debit: [B], balance: [B] })], 'bank'),
    ).toEqual([]);
  });

  it('adds the table rows a page-level signal touches, and puts table signals first', () => {
    const page: EditSignal = {
      kind: 'later-save',
      strength: 'strong',
      title: 'Save 2 changed what page 1 draws.',
      detail: 'Detail.',
      where: 'w',
      page: 1,
    };
    const rows = [even(1), tx(1, { date: [A], debit: [B], balance: [B] }), even(1), even(2)];
    expect([...tableRowsByPage(rows)]).toEqual([
      [1, [1, 3]],
      [2, [4, 4]],
    ]);
    const out = statementSignals([page], rows, 'bank');
    expect(out.map((s) => s.kind)).toEqual(['table-font', 'later-save']);
    expect(out[1]?.detail).toBe('Detail. Page 1 holds rows 1–3 of the transaction table.');
  });
});

describe('table font signal on generated statements', () => {
  const tableFont = (s: EditSignal[]) => s.filter((x) => x.kind === 'table-font');

  it('finds nothing in the statement as it was first saved', async () => {
    const c = await checkStatement(await checkingStatementPdf());
    expect(c.statement.status).toBe('ok');
    expect(c.statement.reconciliation).toMatchObject({ checked: 6, flagged: 0 });
    expect(c.statement.transactions[0]?.fonts).toEqual({
      date: ['ABCDEF+LiberationSans#1'],
      debit: ['ABCDEF+LiberationSans#1'],
      balance: ['ABCDEF+LiberationSans#1'],
    });
    expect(c.signals).toEqual([]);
  });

  it('is strong when the edit typed row 2 in a second subset', async () => {
    const c = await checkStatement(await editedCheckingStatementPdf());
    const [s, ...rest] = tableFont(c.signals);
    expect(rest).toEqual([]);
    expect(s).toMatchObject({ strength: 'strong', page: 1 });
    expect(s?.title).toContain(`on row ${EDIT.row} are drawn in GHIJKL+LiberationSans`);
  });

  it('is worth checking when the edit used another font', async () => {
    const c = await checkStatement(await editedCheckingStatementPdf({ font: 'other' }));
    const [s, ...rest] = tableFont(c.signals);
    expect(rest).toEqual([]);
    expect(s).toMatchObject({ strength: 'check' });
    expect(s?.title).toContain('drawn in Helvetica, a different font');
  });

  it('is worth checking when the edit used a second copy of the same font', async () => {
    const c = await checkStatement(await editedCheckingStatementPdf({ font: 'copy' }));
    const [s, ...rest] = tableFont(c.signals);
    expect(rest).toEqual([]);
    expect(s).toMatchObject({ strength: 'check' });
    expect(s?.title).toContain('a separate copy of ABCDEF+LiberationSans');
  });
});
