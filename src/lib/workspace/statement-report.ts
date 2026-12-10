/**
 * Wording for the bank statement checker: the headline, each balance mismatch as arithmetic, the
 * checked-rows CSV and the plain-text report. Pure, so it is unit-tested. It states the arithmetic
 * and the signals found; it never rules on the statement.
 */
import type { StatementCheck } from '../pdf';
import { formatCents } from '../statements/amount';
import { type CsvCell, toCsv } from '../statements/csv';
import type { BalanceConvention } from '../statements/reconcile';
import type { Transaction } from '../statements/statement';
import {
  revisionLines,
  revisionTitle,
  savesSentence,
  signalLine,
  strengthCounts,
} from './edit-report';

const count = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString('en')} ${n === 1 ? one : many}`;

/** 1240.50 → "1,240.50"; negative with a leading minus sign. */
export const money = (cents: number) => formatCents(cents, { group: true });

/** Shown with every result. */
export const LIMIT_NOTE =
  'A clean result does not prove a statement is unaltered: someone who knows the format can change a statement and keep both the arithmetic and the file structure consistent. A balance mismatch can have innocent causes, such as the parser misreading a row, pending items, more than one currency, or fees and interest printed on separate lines. For a statement that matters, ask for the original download from the bank’s online banking, or ask the bank to confirm it.';

/** What the arithmetic adds and takes away, in the account's own terms. */
export function movementWords(convention: BalanceConvention): string {
  return convention === 'card' ? 'plus charges minus payments' : 'plus money in minus money out';
}

export interface FlaggedRow {
  /** 1-based, the same numbers as the CSV. */
  row: number;
  page: number;
  date: string;
  printed: number;
  expected: number;
  /** Printed minus expected. */
  difference: number;
}

export function flaggedRows(c: StatementCheck): FlaggedRow[] {
  const out: FlaggedRow[] = [];
  c.statement.transactions.forEach((t, i) => {
    const { status, printed, expected } = t.check;
    if (status !== 'flagged' || printed === null || expected === null) return;
    out.push({
      row: i + 1,
      page: t.page,
      date: t.dateText,
      printed,
      expected,
      difference: printed - expected,
    });
  });
  return out;
}

/** "Row 3: printed balance 2,295.50; previous balance plus money in minus money out gives 2,895.50 (difference -600.00)" */
export function mismatchLine(f: FlaggedRow, convention: BalanceConvention): string {
  const before = f.row === 1 ? 'opening balance' : 'previous balance';
  return `Row ${f.row}: printed balance ${money(f.printed)}; ${before} ${movementWords(convention)} gives ${money(f.expected)} (difference ${money(f.difference)})`;
}

/** The printed closing balance against the running balance (or, with no running balance, against opening + movements). */
export function closingLine(c: StatementCheck): string | null {
  const rec = c.statement.reconciliation;
  const cc = rec.closingCheck;
  if (!cc) return null;
  const from = rec.ran
    ? 'the last running balance gives'
    : `opening balance ${movementWords(c.statement.convention)} gives`;
  if (cc.ok) return `Closing balance: printed ${money(cc.printed)}; ${from} the same.`;
  return `Closing balance: printed ${money(cc.printed)}; ${from} ${money(cc.expected)} (difference ${money(cc.printed - cc.expected)})`;
}

export type BalanceState = 'checked' | 'no-text' | 'no-table' | 'no-balances';

export function balanceState(c: StatementCheck): BalanceState {
  if (c.statement.status === 'scanned') return 'no-text';
  if (c.statement.status === 'no-table') return 'no-table';
  if (!c.statement.reconciliation.ran) return 'no-balances';
  return 'checked';
}

/** What the balance part found, as one sentence. */
export function balanceSentence(c: StatementCheck): string {
  const rec = c.statement.reconciliation;
  switch (balanceState(c)) {
    case 'no-text':
      return 'Text extraction found no text in this PDF, so no transactions were read and no balances were checked.';
    case 'no-table':
      return 'No transactions found, so no balances were checked.';
    case 'no-balances':
      return `No printed balances to check: ${count(c.statement.transactions.length, 'transaction')} read, but the statement prints no running balance.`;
    default:
      return rec.flagged === 0
        ? `No balance mismatches found in ${count(rec.checked, 'row')} checked.`
        : `${count(rec.flagged, 'balance mismatch', 'balance mismatches')} found in ${count(rec.checked, 'row')} checked.`;
  }
}

export function signalsSentence(c: StatementCheck): string {
  const n = c.signals.length;
  if (n === 0) return 'No edit signals found.';
  return `${count(n, 'signal')} found: ${strengthCounts(c.signals)}.`;
}

export interface Headline {
  /** strong: a balance mismatch or a strong signal; check: worth-checking signals, or the balances couldn't be checked; clear: neither. */
  tone: 'strong' | 'check' | 'clear';
  headline: string;
  details: string[];
}

export function headline(c: StatementCheck): Headline {
  const rec = c.statement.reconciliation;
  const closingOff = rec.closingCheck !== null && !rec.closingCheck.ok;
  const state = balanceState(c);
  const tone: Headline['tone'] =
    rec.flagged > 0 || closingOff || c.signals.some((s) => s.strength === 'strong')
      ? 'strong'
      : state !== 'checked' || c.signals.some((s) => s.strength === 'check')
        ? 'check'
        : 'clear';
  const details: string[] = [];
  if (c.statement.status === 'ok') details.push(c.statement.formatNote, c.statement.conventionNote);
  details.push(savesSentence(c.edits));
  if (c.edits.noTextLayer && c.statement.status !== 'scanned')
    details.push(
      'No page has a text layer, so there was no text to check for cover-ups or font changes.',
    );
  return { tone, headline: `${balanceSentence(c)} ${signalsSentence(c)}`, details };
}

/** What to do next when the balances couldn't be checked; null when they were. */
export function balanceDirection(c: StatementCheck): string | null {
  switch (balanceState(c)) {
    case 'no-text':
      return 'This looks like a scanned or photographed statement: it has no text layer to read, and this tool does not read scans (OCR). Ask for the statement as downloaded from online banking, which has text. The edit signals below still describe the file.';
    case 'no-table':
      return 'The tool looks for column headings such as Date, Description, Debit, Credit, Amount or Balance, with dated rows below them. This layout may not be supported yet, or the PDF may not be a statement. Try choosing the statement format and account type yourself, or check the rows by hand. The edit signals below still describe the file.';
    case 'no-balances':
      return 'Without a running balance, rows can’t be checked one by one. When the statement prints an opening and a closing balance, the totals are checked instead (see the closing balance line).';
    default:
      return null;
  }
}

/**
 * The short summary quoted in the page guide's worked example: the headline, each mismatch, the
 * closing balance when it differs, each signal, and what each later save changed.
 */
export function summaryLines(c: StatementCheck): string[] {
  const out = [balanceSentence(c), signalsSentence(c)];
  for (const f of flaggedRows(c)) out.push(mismatchLine(f, c.statement.convention));
  const cc = c.statement.reconciliation.closingCheck;
  if (cc && !cc.ok) out.push(closingLine(c) as string);
  for (const s of c.signals) out.push(signalLine(s));
  for (const rev of c.edits.revisions.slice(1))
    for (const line of revisionLines(rev)) out.push(`Save ${rev.index}: ${line}`);
  return out;
}

function checkWord(t: Transaction): string {
  switch (t.check.status) {
    case 'ok':
      return 'Matches';
    case 'flagged':
      return 'Mismatch';
    case 'start':
      return 'Starting balance';
    default:
      return 'No printed balance';
  }
}

/** Every checked row, for the CSV download: the arithmetic per row, with the statement's own figures. */
export function checkedRows(c: StatementCheck): CsvCell[][] {
  const card = c.statement.convention === 'card';
  const num = (v: number | null): CsvCell => (v === null ? null : { number: formatCents(v) });
  const head: CsvCell[] = [
    'Row',
    'Page',
    'Date',
    'Description',
    card ? 'Charges' : 'Money out',
    card ? 'Payments' : 'Money in',
    'Printed balance',
    'Expected balance',
    'Difference',
    'Check',
  ];
  const rows = c.statement.transactions.map((t, i): CsvCell[] => {
    const { printed, expected } = t.check;
    return [
      { number: String(i + 1) },
      { number: String(t.page) },
      t.iso ?? t.dateText,
      t.description,
      num(t.debit),
      num(t.credit),
      num(t.balance),
      num(expected),
      num(printed !== null && expected !== null ? printed - expected : null),
      checkWord(t),
    ];
  });
  return [head, ...rows];
}

export function checkedRowsCsv(c: StatementCheck): string {
  return toCsv(checkedRows(c), { bom: true });
}

/** Plain-text report for download. */
export function reportText(c: StatementCheck, fileName: string, when: Date): string {
  const h = headline(c);
  const rec = c.statement.reconciliation;
  const L: string[] = [];
  L.push('Bank statement check', '');
  L.push(`File: ${fileName}`);
  L.push(`Size: ${count(c.edits.fileSize, 'byte')}`);
  L.push(`Pages: ${c.edits.pageCount.toLocaleString('en')}`);
  L.push(
    `Checked: ${when.toISOString().replace('T', ' ').slice(0, 16)} UTC, in the browser (nothing uploaded)`,
  );
  L.push('', h.headline, ...h.details, '');
  L.push('Running balance', '');
  const direction = balanceDirection(c);
  if (direction) L.push(direction);
  if (c.statement.status === 'ok') {
    L.push(
      `Transactions read: ${c.statement.transactions.length.toLocaleString('en')}. Rows with a printed balance checked: ${rec.checked.toLocaleString('en')}. Mismatches: ${rec.flagged.toLocaleString('en')}.`,
    );
    if (rec.opening !== null)
      L.push(
        `Opening balance: ${money(rec.opening)} (${rec.openingSource === 'statement' ? 'printed on the statement' : 'worked back from the first row'}).`,
      );
    for (const f of flaggedRows(c)) L.push(mismatchLine(f, c.statement.convention));
    const closing = closingLine(c);
    if (closing) L.push(closing);
    for (const w of c.statement.warnings) L.push(`Note: ${w}`);
  }
  L.push('');
  if (c.signals.length) {
    L.push('Signals, strongest first', '');
    for (const s of c.signals) L.push(signalLine(s), `  Where: ${s.where}`, `  ${s.detail}`, '');
  }
  L.push('Saves', '');
  for (const rev of c.edits.revisions) {
    L.push(revisionTitle(rev, c.edits.revisions.length));
    for (const line of revisionLines(rev)) L.push(`  ${line}`);
  }
  L.push('');
  if (c.edits.notes.length) L.push('What couldn’t be read', '', ...c.edits.notes, '');
  L.push(LIMIT_NOTE, '');
  return L.join('\n');
}
