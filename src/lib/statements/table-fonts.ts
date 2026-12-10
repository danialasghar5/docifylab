/**
 * Statement-specific structural signals for the bank statement checker: figures in the
 * transaction table drawn in a font the rest of the table doesn't use, and where the edit check's
 * page-level signals land in the table. Pure, so every rule is unit-tested directly.
 *
 * Wording: a signal says what the file contains and where. It never rules on the document.
 */
import type { EditSignal, Strength } from '../pdf/edit-signals.ts';
import { byStrength, STRENGTH_LABEL } from '../pdf/edit-signals.ts';
import type { BalanceConvention } from './reconcile.ts';
import type { FontColumn, Transaction } from './statement.ts';

/**
 * The rule table for the statement's own signals, shown on the page as written here. A test checks
 * the page guide lists exactly these lines.
 */
export const TABLE_RULES: { signal: string; when: string; strength: Strength }[] = [
  {
    signal: 'Table font',
    when: 'on one page, the date, amounts or balance on fewer than half the rows are drawn in a second subset of the font the other rows use in that column',
    strength: 'strong',
  },
  {
    signal: 'Table font',
    when: 'the same, but in a different font, or in a separate copy of the same font',
    strength: 'check',
  },
];

export function tableRuleLines(): string[] {
  return TABLE_RULES.map(
    (r) => `${r.signal}: ${r.when} → ${STRENGTH_LABEL[r.strength].toLowerCase()}`,
  );
}

const COLUMNS: FontColumn[] = ['date', 'debit', 'credit', 'amount', 'balance'];

/** Plain names for the columns, by account type. */
export function columnName(c: FontColumn, convention: BalanceConvention): string {
  if (c === 'debit') return convention === 'card' ? 'charge' : 'money out';
  if (c === 'credit') return convention === 'card' ? 'payment' : 'money in';
  return c;
}

const SUBSET = /^([A-Z]{6})\+(.+)$/;

/** "ABCDEF+Arial#3" → "ABCDEF+Arial". The number after # tells copies of one font apart. */
export const fontName = (label: string) => label.replace(/#[^#]*$/, '');

/** How `odd` relates to `usual`: another subset of it, another copy of it, or another font. */
export function fontRelation(odd: string, usual: string): 'subset' | 'copy' | 'other' {
  const a = fontName(odd);
  const b = fontName(usual);
  if (a === b) return 'copy';
  const ma = SUBSET.exec(a);
  const mb = SUBSET.exec(b);
  if (ma && mb && ma[2] === mb[2]) return 'subset';
  return 'other';
}

/** "row 2", "rows 2 and 5", "rows 2, 5 and 9". */
export function rowsPhrase(rows: readonly number[]): string {
  const r = [...new Set(rows)].sort((a, b) => a - b);
  if (r.length === 1) return `row ${r[0]}`;
  return `rows ${r.slice(0, -1).join(', ')} and ${r[r.length - 1]}`;
}

const andList = (items: readonly string[]) =>
  items.length <= 1
    ? (items[0] ?? '')
    : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;

interface Finding {
  page: number;
  font: string;
  usual: string;
  columns: FontColumn[];
  rows: number[];
  /** Rows on the page whose cells came with fonts. */
  pageRows: number;
}

/**
 * Figures drawn in a font that most of the table doesn't use (TABLE_RULES). Rows are numbered from
 * 1 in the order of `transactions`, the same numbers the results table and CSV use. Each page is
 * judged on its own, because some statement systems embed fonts page by page.
 */
export function tableFontSignals(
  transactions: readonly Transaction[],
  convention: BalanceConvention,
): EditSignal[] {
  const pages = [...new Set(transactions.map((t) => t.page))].sort((a, b) => a - b);
  const findings: Finding[] = [];
  for (const page of pages) {
    const rows = transactions
      .map((t, i) => ({ t, row: i + 1 }))
      .filter((x) => x.t.page === page && x.t.fonts && Object.keys(x.t.fonts).length > 0);
    const n = rows.length;
    if (n < 3) continue;
    // Rows that use each font anywhere in their date and money cells.
    const rowsWith = new Map<string, Set<number>>();
    for (const { t, row } of rows)
      for (const c of COLUMNS)
        for (const f of t.fonts?.[c] ?? [])
          rowsWith.set(f, (rowsWith.get(f) ?? new Set()).add(row));
    const byFont = new Map<string, Finding>();
    for (const c of COLUMNS) {
      // Font → rows using it in this column.
      const inCol = new Map<string, number[]>();
      for (const { t, row } of rows)
        for (const f of t.fonts?.[c] ?? []) inCol.set(f, [...(inCol.get(f) ?? []), row]);
      if (inCol.size < 2) continue;
      for (const [font, colRows] of inCol) {
        const used = rowsWith.get(font)?.size ?? 0;
        if (used * 2 >= n) continue;
        // The column's usual font: the other font in this column that most rows on the page use.
        const others = [...inCol.keys()]
          .filter((f) => f !== font && inCol.get(f)?.some((r) => !colRows.includes(r)))
          .sort((a, b) => (rowsWith.get(b)?.size ?? 0) - (rowsWith.get(a)?.size ?? 0));
        const usual = others[0];
        if (!usual || (rowsWith.get(usual)?.size ?? 0) <= used) continue;
        const f = byFont.get(font) ?? { page, font, usual, columns: [], rows: [], pageRows: n };
        f.columns.push(c);
        f.rows = [...new Set([...f.rows, ...colRows])].sort((a, b) => a - b);
        byFont.set(font, f);
      }
    }
    findings.push(...byFont.values());
  }
  return findings.map((f) => findingSignal(f, convention));
}

function findingSignal(f: Finding, convention: BalanceConvention): EditSignal {
  const relation = fontRelation(f.font, f.usual);
  const strength: Strength = relation === 'subset' ? 'strong' : 'check';
  const cols = andList(f.columns.map((c) => columnName(c, convention)));
  const verb = f.columns.length === 1 && f.rows.length === 1 ? 'is' : 'are';
  const rest = f.pageRows - f.rows.length;
  const others = rest === 1 ? 'the other row on this page uses' : 'the other rows on this page use';
  const there = f.columns.length === 1 ? 'that column' : 'those columns';
  const odd = fontName(f.font);
  const usual = fontName(f.usual);
  const how =
    relation === 'subset'
      ? `${odd}, a second subset of the font ${others} in ${there} (${usual})`
      : relation === 'copy'
        ? `a separate copy of ${odd}, not the copy ${others} in ${there}`
        : `${odd}, a different font from the one ${others} in ${there} (${usual})`;
  return {
    kind: 'table-font',
    strength,
    title: `On page ${f.page}, the ${cols} on ${rowsPhrase(f.rows)} ${verb} drawn in ${how}.`,
    detail:
      relation === 'subset'
        ? 'A statement system draws every row of its table from the same fonts, and embeds one subset of each font per file. A second subset used for only a few figures is what a PDF editor leaves when it types new characters into the page: it embeds the characters it needs as a new subset. Some converters and merged files also make extra subsets, so compare these rows with a copy from the source.'
        : 'Statements sometimes set rows apart on purpose, for example pending items, reversals or totals in bold or italics. Figures typed in later with an editor that lacks the original font look the same in the file, so compare these rows with a copy from the source.',
    where: `Page ${f.page} text, ${rowsPhrase(f.rows)} of the transaction table: font ${odd}; the other rows use ${usual}`,
    page: f.page,
  };
}

/** Page → the first and last table row on it. */
export function tableRowsByPage(
  transactions: readonly Transaction[],
): Map<number, [number, number]> {
  const out = new Map<number, [number, number]>();
  transactions.forEach((t, i) => {
    const cur = out.get(t.page);
    out.set(t.page, cur ? [cur[0], i + 1] : [i + 1, i + 1]);
  });
  return out;
}

/**
 * The edit check's signals with the table rows they touch added to each detail ("Page 1 holds
 * rows 1–12 of the transaction table."), then the table font signals, strongest first.
 */
export function statementSignals(
  editSignals: readonly EditSignal[],
  transactions: readonly Transaction[],
  convention: BalanceConvention,
): EditSignal[] {
  const pages = tableRowsByPage(transactions);
  const withRows = editSignals.map((s) => {
    const span = s.page !== undefined ? pages.get(s.page) : undefined;
    if (!span) return s;
    const rows = span[0] === span[1] ? `row ${span[0]}` : `rows ${span[0]}–${span[1]}`;
    return { ...s, detail: `${s.detail} Page ${s.page} holds ${rows} of the transaction table.` };
  });
  // Table signals first: within a strength, the statement's own findings lead.
  return [...tableFontSignals(transactions, convention), ...withRows].sort(byStrength);
}
