import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { beforeAll, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { statementCheckReceipt } from '../local/receipt-summaries';
import type { StatementCheck } from '../pdf';
import { configureQpdf, protect } from '../pdf/qpdf';
import { checkStatement } from '../pdf/statement-check';
import { scannedPdf, textPdf, useLegacyPdfJs } from '../pdf/test-fixtures';
import { checkingStatementPdf, editedCheckingStatementPdf } from '../statements/checker-fixtures';
import { tableRuleLines } from '../statements/table-fonts';
import { type Col, statementPdf } from '../statements/test-statements';
import {
  balanceDirection,
  balanceSentence,
  checkedRowsCsv,
  closingLine,
  flaggedRows,
  headline,
  LIMIT_NOTE,
  mismatchLine,
  reportText,
  summaryLines,
} from './statement-report';

const require = createRequire(import.meta.url);
beforeAll(async () => {
  await useLegacyPdfJs();
  configureQpdf({ wasmUrl: require.resolve('@neslinesli93/qpdf-wasm/dist/qpdf.wasm') });
});

const WHEN = new Date('2026-12-07T10:00:00Z');

/** The lines the page's worked example quotes, in order. */
const WORKED_EXAMPLE = [
  '1 balance mismatch found in 6 rows checked.',
  '5 signals found: 3 strong, 1 worth checking, 1 common and usually innocent.',
  'Row 3: printed balance 2,295.50; previous balance plus money in minus money out gives 2,895.50 (difference -600.00)',
  'Strong: On page 1, the money in and balance on row 2 are drawn in GHIJKL+LiberationSans, a second subset of the font the other rows on this page use in those columns (ABCDEF+LiberationSans).',
  'Strong: Save 2 changed what page 1 draws.',
  'Strong: Page 1 uses LiberationSans as 2 separate subsets: ABCDEF+LiberationSans, GHIJKL+LiberationSans.',
  'Worth checking: The modification date is 2 days 6 hours 20 minutes after the creation date (created 2026-12-01 08:00 UTC, modified 2026-12-03 14:20 UTC).',
  'Common and usually innocent: Producer says it was last written by “Example PDF Editor 9.1”, but the document was created with “Statement Writer 4.2”.',
  'Save 2: Page content: what page 1 draws was replaced',
  'Save 2: Pages: page settings rewritten for page 1',
  'Save 2: Fonts: GHIJKL+LiberationSans added',
  'Save 2: Metadata: document properties (Info dictionary) replaced',
];

interface Section {
  heading: string;
  body: string;
  formula?: string[];
  after?: string;
}
const pageText = readFileSync(
  new URL('../../content/tools/bank-statement-checker.yaml', import.meta.url),
  'utf8',
);
const page = parse(pageText) as { sections: Section[]; faq: { q: string; a: string }[] };
const section = (heading: string) => {
  const s = page.sections.find((x) => x.heading === heading);
  if (!s) throw new Error(`no section ${heading}`);
  return s;
};

const L = (label: string, x: number): Col => ({ label, x, align: 'left' });
const R = (label: string, x: number): Col => ({ label, x, align: 'right' });

describe('worked example (quoted on the page)', () => {
  let edited: Uint8Array;
  let c: StatementCheck;
  beforeAll(async () => {
    edited = await editedCheckingStatementPdf();
    c = await checkStatement(edited);
  });

  it('prints the quoted lines for the edited statement, line for line', () => {
    expect(summaryLines(c)).toEqual(WORKED_EXAMPLE);
    expect(headline(c).tone).toBe('strong');
  });

  it('has the sizes and save boundaries the page gives', async () => {
    expect(edited.length).toBe(96_260);
    expect(c.edits.revisions.map((r) => [r.start, r.end])).toEqual([
      [0, 93_197],
      [93_197, 96_260],
    ]);
    // The first save is the statement as first written: deposit 2,000.00, nothing flagged.
    const first = await checkStatement(edited.slice(0, 93_197));
    expect(first.statement.transactions[1]?.credit).toBe(200_000);
    expect(first.statement.reconciliation.flagged).toBe(0);
    expect(first.signals).toEqual([]);
  });

  it('is quoted word for word in the page content', () => {
    const s = section('Worked example');
    expect(s.formula).toEqual(WORKED_EXAMPLE);
    const all = JSON.stringify(page);
    for (const l of WORKED_EXAMPLE) expect(all, l).toContain(JSON.stringify(l).slice(1, -1));
    // The mismatch line quoted in the methodology is the worked example's own.
    expect(section('How the running balance is checked').after).toContain(`"${WORKED_EXAMPLE[2]}"`);
  });

  it('lists the table font rules on the page exactly as the code applies them', () => {
    expect(section('How strong each signal is').formula).toEqual(tableRuleLines());
  });

  it('finds nothing in the statement before the edit', async () => {
    const clean = await checkStatement(await checkingStatementPdf());
    expect(summaryLines(clean)).toEqual([
      'No balance mismatches found in 6 rows checked.',
      'No edit signals found.',
    ]);
    expect(headline(clean).tone).toBe('clear');
  });

  it('writes the checked rows as a CSV with the arithmetic per row', () => {
    const lines = checkedRowsCsv(c).replace(/^﻿/, '').split('\r\n');
    expect(lines[0]).toBe(
      'Row,Page,Date,Description,Money out,Money in,Printed balance,Expected balance,Difference,Check',
    );
    expect(lines[2]).toBe(
      '2,1,2026-11-05,Payroll Acme Widgets,,2600.00,4095.50,4095.50,0.00,Matches',
    );
    expect(lines[3]).toBe('3,1,2026-11-14,Rent payment,1200.00,,2295.50,2895.50,-600.00,Mismatch');
  });

  it('keeps counts only in the receipt', () => {
    const r = statementCheckReceipt(c);
    expect(r).toEqual({
      pages: 1,
      balance_check: 'running balance checked',
      transactions_read: 6,
      rows_checked: 6,
      balance_mismatches: 1,
      closing_balance_checked: true,
      closing_balance_mismatch: false,
      saves: 2,
      signals: 5,
      signals_strong: 3,
      signals_worth_checking: 1,
      signals_common: 1,
      text_layer: true,
    });
    const json = JSON.stringify(r);
    for (const leak of [
      '2,295',
      '2295',
      'Payroll',
      'Rent',
      'Jordan',
      'Statement Writer',
      'Liberation',
    ])
      expect(json).not.toContain(leak);
  });

  it('writes a full report with the arithmetic, the signals and the limits', () => {
    const t = reportText(c, 'statement.pdf', WHEN);
    expect(t).toContain('File: statement.pdf');
    expect(t).toContain('Checked: 2026-12-07 10:00 UTC, in the browser (nothing uploaded)');
    expect(t).toContain('Opening balance: 1,500.00 (printed on the statement).');
    expect(t).toContain(WORKED_EXAMPLE[2]);
    expect(t).toContain(
      'Closing balance: printed 2,450.30; the last running balance gives the same.',
    );
    expect(t).toContain('Page 1 holds rows 1–6 of the transaction table.');
    expect(t).toContain(LIMIT_NOTE);
  });
});

describe('mismatch wording', () => {
  const f = {
    row: 14,
    page: 2,
    date: '03/14',
    printed: 124_050,
    expected: 120_450,
    difference: 3_600,
  };
  it('describes a mismatch as arithmetic', () => {
    expect(mismatchLine(f, 'bank')).toBe(
      'Row 14: printed balance 1,240.50; previous balance plus money in minus money out gives 1,204.50 (difference 36.00)',
    );
    expect(mismatchLine(f, 'card')).toBe(
      'Row 14: printed balance 1,240.50; previous balance plus charges minus payments gives 1,204.50 (difference 36.00)',
    );
    expect(mismatchLine({ ...f, row: 1 }, 'bank')).toMatch(
      /^Row 1: printed balance 1,240.50; opening balance plus/,
    );
  });
});

describe('failure states', () => {
  it('says text extraction found no text in a scan', async () => {
    const c = await checkStatement(await scannedPdf(1, 1000));
    expect(c.statement.status).toBe('scanned');
    expect(balanceSentence(c)).toBe(
      'Text extraction found no text in this PDF, so no transactions were read and no balances were checked.',
    );
    expect(balanceDirection(c)).toMatch(/does not read scans \(OCR\)/);
    expect(headline(c).tone).toBe('check');
    expect(checkedRowsCsv(c).split('\r\n').filter(Boolean)).toHaveLength(1);
    expect(statementCheckReceipt(c)).toMatchObject({
      balance_check: 'no text found',
      rows_checked: 0,
      text_layer: false,
    });
  });

  it('says no transactions were found in a PDF without a statement table', async () => {
    const c = await checkStatement(await textPdf(['Dear tenant,\nYour rent is due on the first.']));
    expect(c.statement.status).toBe('no-table');
    expect(balanceSentence(c)).toBe('No transactions found, so no balances were checked.');
    expect(balanceDirection(c)).toMatch(/column headings such as Date, Description/);
    expect(statementCheckReceipt(c)).toMatchObject({ balance_check: 'no transactions found' });
  });

  it('says there are no printed balances to check, and checks the totals instead', async () => {
    const bytes = await statementPdf([
      {
        top: ['Example Card Services', 'Opening balance 100.00'],
        columns: [L('Date', 40), L('Description', 100), R('Amount', 450)],
        rows: [
          ['01/03/2026', 'Bookshop', '-20.00'],
          ['02/03/2026', 'Cafe', '-5.00'],
        ],
        footer: ['Closing balance 85.00'],
      },
    ]);
    const c = await checkStatement(bytes, { format: 'uk', convention: 'bank' });
    expect(c.statement.status).toBe('ok');
    expect(c.statement.reconciliation.ran).toBe(false);
    expect(balanceSentence(c)).toBe(
      'No printed balances to check: 2 transactions read, but the statement prints no running balance.',
    );
    expect(closingLine(c)).toBe(
      'Closing balance: printed 85.00; opening balance plus money in minus money out gives 75.00 (difference 10.00)',
    );
    expect(summaryLines(c)).toContain(closingLine(c));
    expect(flaggedRows(c)).toEqual([]);
    expect(statementCheckReceipt(c)).toMatchObject({
      balance_check: 'no printed balances to check',
      closing_balance_mismatch: true,
    });
  });

  it('refuses a password-protected PDF without its password, and reads it with one', async () => {
    const enc = await protect(await checkingStatementPdf(), { userPassword: 'open sesame' });
    await expect(checkStatement(enc)).rejects.toMatchObject({ code: 'PASSWORD_REQUIRED' });
    await expect(checkStatement(enc, { password: 'nope' })).rejects.toMatchObject({
      code: 'WRONG_PASSWORD',
    });
    const c = await checkStatement(enc, { password: 'open sesame' });
    expect(c.statement.reconciliation).toMatchObject({ checked: 6, flagged: 0 });
  });

  it('points a locked file to the password field and to Unlock PDF', () => {
    const ui = readFileSync(
      new URL('../../tools/bank-statement-checker.astro', import.meta.url),
      'utf8',
    );
    expect(ui).toMatch(/PASSWORD_REQUIRED/);
    expect(ui).toMatch(/Unlock PDF tool/);
  });
});

describe('wording', () => {
  /** Verdict words the checker must never use about a statement. */
  const VERDICT =
    /\b(fake|forged?|forgery|fraud(ulent)?|genuine|authentic(ity)?|real|safe(ly)?|verified|tamper(ed|ing)?|legitimate)\b/i;
  // A tool's own name, not a verdict.
  const strip = (s: string) => s.replace(/Verify PDF signature|verify-pdf-signature/g, '');

  it('never uses verdict words in the report, the page or the code that writes them', async () => {
    const reports = await Promise.all(
      [editedCheckingStatementPdf(), checkingStatementPdf(), scannedPdf(1, 1000)].map(async (b) =>
        reportText(await checkStatement(await b), 'x.pdf', WHEN),
      ),
    );
    for (const t of reports) expect(t).not.toMatch(VERDICT);
    const sources = [
      './statement-report.ts',
      '../statements/table-fonts.ts',
      '../pdf/statement-check.ts',
      '../../tools/bank-statement-checker.astro',
    ].map((p) => readFileSync(new URL(p, import.meta.url), 'utf8'));
    for (const s of [...sources, pageText]) expect(strip(s)).not.toMatch(VERDICT);
  });

  it('says a clean result is not proof, and names innocent causes of a mismatch', () => {
    expect(LIMIT_NOTE).toMatch(/A clean result does not prove a statement is unaltered/);
    expect(LIMIT_NOTE).toMatch(
      /the parser misreading a row, pending items, more than one currency, or fees and interest printed on separate lines/,
    );
    expect(LIMIT_NOTE).toMatch(/original download from the bank/);
  });
});
