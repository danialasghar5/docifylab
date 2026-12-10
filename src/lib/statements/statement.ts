/**
 * Bank and credit-card statement extraction: positioned PDF text → transactions with integer
 * cents → running-balance check. Pure (no pdf.js, no DOM), so it runs and is tested anywhere.
 */
import {
  type DecimalMark,
  detectDecimalMark,
  formatCents,
  looksLikeAmount,
  type ParsedAmount,
  parseAmount,
} from './amount.ts';
import { type CsvCell, toCsv } from './csv.ts';
import {
  chronologyScore,
  type DateOrder,
  dateOrderEvidence,
  findFullDates,
  inferYear,
  isoDate,
  latest,
  looksLikeDate,
  type PartialDate,
  parseDate,
} from './dates.ts';
import {
  type BalanceConvention,
  type Reconciliation,
  type RowCheck,
  reconcile,
} from './reconcile.ts';
import {
  assignCells,
  type Cell,
  type Column,
  clusterPositions,
  columnZones,
  findHeader,
  groupRows,
  median,
  type Row,
  rowText,
  type TextItem,
  type Zone,
} from './table.ts';

export type StatementFormat = 'us' | 'uk' | 'eu';
export type FormatOption = 'auto' | StatementFormat;
export type ConventionOption = 'auto' | BalanceConvention;
export type Role = 'date' | 'description' | 'debit' | 'credit' | 'amount' | 'balance' | 'other';

export const FORMATS: Record<
  StatementFormat,
  { order: DateOrder; decimal: DecimalMark; label: string }
> = {
  us: { order: 'MDY', decimal: '.', label: 'US' },
  uk: { order: 'DMY', decimal: '.', label: 'UK/IE/AU/CA' },
  eu: { order: 'DMY', decimal: ',', label: 'EU' },
};

export interface StatementPage {
  page: number;
  items: TextItem[];
}

export interface StatementOptions {
  format?: FormatOption;
  convention?: ConventionOption;
}

export interface Transaction {
  page: number;
  /** The date as printed (inherited from the row above when the statement printed it once per day). */
  dateText: string;
  date: PartialDate | null;
  /** "2026-12-03", or null when the year or the date itself is unknown. */
  iso: string | null;
  description: string;
  /** Money out / charge, in minor units (≥ 0). */
  debit: number | null;
  /** Money in / payment or refund, in minor units (≥ 0). */
  credit: number | null;
  /** Printed balance, signed, in minor units. */
  balance: number | null;
  check: RowCheck;
  /** Fonts the row's date and money cells are drawn in, when the text came with fonts. */
  fonts?: CellFonts;
}

/** Columns whose fonts are kept per row (descriptions vary in style too much to compare). */
export type FontColumn = 'date' | 'debit' | 'credit' | 'amount' | 'balance';
export type CellFonts = Partial<Record<FontColumn, string[]>>;
const FONT_COLUMNS = new Set<Role>(['date', 'debit', 'credit', 'amount', 'balance']);

export interface StatementResult {
  /** scanned: no text layer at all. no-table: text, but no transaction table found. */
  status: 'ok' | 'scanned' | 'no-table';
  pageCount: number;
  transactions: Transaction[];
  format: StatementFormat;
  /** Plain-language note on which format was used and why. */
  formatNote: string;
  convention: BalanceConvention;
  conventionNote: string;
  /** Column headings found, in page order (empty when columns were guessed from positions). */
  columns: string[];
  hasBalanceColumn: boolean;
  reconciliation: Reconciliation;
  warnings: string[];
}

// ---------------------------------------------------------------------------------------------
// Header keywords

const HEADER_PATTERNS: [Role, RegExp][] = [
  [
    'date',
    /^(?:(?:transaction|trans|tran|posting|post|posted|value|entry|booking|txn|effective)\.? )?date(?: posted)?$|^(?:datum|buchungstag|valuta|fecha|data)$/,
  ],
  ['balance', /^(?:running |closing |ledger |account )?balance$|^(?:saldo|solde|kontostand)$/],
  [
    'debit',
    /^(?:debits?|debit amount|withdrawals?|withdrawals? (?:and|&) (?:other )?debits|paid out|money out|out|amount out|payments?|payments? out|purchases|charges?|soll|belastung|debit|cargos?|af)$/,
  ],
  [
    'credit',
    /^(?:credits?|credit amount|deposits?|deposits? (?:and|&) (?:other )?credits|paid in|money in|in|amount in|payments? in|payments? (?:and|&) (?:other )?credits|receipts|haben|gutschrift|credit|abonos?|bij)$/,
  ],
  ['amount', /^(?:amount|transaction amount|betrag|montant|importe|bedrag|importo)$/],
  [
    'description',
    /^(?:(?:transaction )?description|(?:transaction )?details|narrative|particulars|transactions?|payee|memo|merchant(?: name)?|reference|verwendungszweck|beschreibung|buchungstext|libelle|operation|concepto|descripcion|omschrijving|descrizione)$/,
  ],
];

const NUMERIC_ROLES = new Set<Role>(['debit', 'credit', 'amount', 'balance']);

/** The column a header cell names, or null. "Paid out (£)" → debit. */
export function classifyHeader(text: string): Role | null {
  const t = text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[$£€:*.]/g, ' ')
    .replace(/(?<![a-z])(?:usd|gbp|eur|cad|aud|nzd|chf|in [a-z]{3})(?![a-z])/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  for (const [role, re] of HEADER_PATTERNS) if (re.test(t)) return role;
  return null;
}

function isHeader(roles: Role[]): boolean {
  return roles.includes('date') && roles.some((r) => NUMERIC_ROLES.has(r)) && roles.length >= 3;
}

/** Tidies header columns: one column per role (the transaction date wins), and a description slot. */
function normaliseColumns(columns: Column<Role>[]): Column<Role>[] {
  const cols = [...columns].sort((a, b) => a.x0 - b.x0);
  const dates = cols.filter((c) => c.role === 'date');
  const mainDate = dates.find((c) => /trans|txn/i.test(c.label)) ?? dates[0];
  const seen = new Set<Role>();
  const out = cols.map((c) => {
    const dup = c.role === 'date' ? c !== mainDate : seen.has(c.role);
    seen.add(c.role);
    return dup ? { ...c, role: 'other' as Role } : c;
  });
  if (!seen.has('description')) {
    // No "Description" heading: the text between the date and the first number column is it.
    const date = out.find((c) => c.role === 'date');
    const firstNum = out.find((c) => NUMERIC_ROLES.has(c.role) && date && c.x0 > date.x1);
    if (date && firstNum) {
      out.push({
        role: 'description',
        label: '',
        x0: date.x1 + 4,
        x1: Math.max(date.x1 + 5, firstNum.x0 - 4),
      });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Rows and cells → raw strings per column

interface RawRow {
  row: Row;
  /** Direction named by a section heading above the table ("Deposits", "Withdrawals"), if any. */
  section: Section;
  date: string | null;
  desc: string;
  debit: string | null;
  credit: string | null;
  amount: string | null;
  balance: string | null;
  fonts: CellFonts;
}

type Section = 'in' | 'out' | null;

const SECTION_IN =
  /\b(?:deposits?|credits?|additions|payments received|refunds|money in|paid in)\b/i;
const SECTION_OUT =
  /\b(?:withdrawals?|debits?|checks|cheques|payments|purchases|fees|charges|money out|paid out)\b/i;

/** A short heading line just above a header row that says which way its amounts go. */
function sectionOf(rows: Row[], headerIndex: number): Section {
  for (const row of rows.slice(Math.max(0, headerIndex - 2), headerIndex).reverse()) {
    const text = rowText(row);
    if (text.split(' ').length > 6) continue;
    if (SECTION_IN.test(text)) return 'in';
    if (SECTION_OUT.test(text)) return 'out';
  }
  return null;
}

const MARKER_ONLY = /^(?:DR|CR)\.?$/i;

/** "03/12 Coffee" → ["03/12", "Coffee"] when a date cell swallowed the start of the description. */
function splitLeadingDate(text: string): [string, string] | null {
  const words = text.split(' ');
  for (let n = Math.min(3, words.length); n >= 1; n--) {
    const head = words.slice(0, n).join(' ');
    if (looksLikeDate(head)) return [head, words.slice(n).join(' ')];
  }
  return null;
}

function toRaw(row: Row, zones: Zone<Role>[], section: Section = null): RawRow {
  const raw: RawRow = {
    row,
    section,
    date: null,
    desc: '',
    debit: null,
    credit: null,
    amount: null,
    balance: null,
    fonts: {},
  };
  const desc: string[] = [];
  const placed = assignCells(row, zones, (cell, zone) =>
    NUMERIC_ROLES.has(zone.role) ? looksLikeAmount(cell.text) || MARKER_ONLY.test(cell.text) : true,
  );
  for (const { zone, cell } of placed) {
    const role = zone.role;
    if (cell.fonts && FONT_COLUMNS.has(role)) {
      const key = role as FontColumn;
      raw.fonts[key] = [...new Set([...(raw.fonts[key] ?? []), ...cell.fonts])];
    }
    if (role === 'debit' || role === 'credit' || role === 'amount' || role === 'balance') {
      raw[role] = raw[role] === null ? cell.text : `${raw[role]} ${cell.text}`;
    } else if (role === 'date' && raw.date === null) {
      const split = looksLikeDate(cell.text) ? [cell.text, ''] : splitLeadingDate(cell.text);
      if (split) {
        raw.date = split[0] as string;
        if (split[1]) desc.push(split[1]);
      } else desc.push(cell.text);
    } else if (role === 'other') {
      // A second date column or a duplicate amount column: keep words, drop dates and numbers.
      if (!looksLikeDate(cell.text) && !looksLikeAmount(cell.text)) desc.push(cell.text);
    } else {
      desc.push(cell.text);
    }
  }
  raw.desc = desc.join(' ').replace(/\s+/g, ' ').trim();
  return raw;
}

/**
 * No header row anywhere: rows that start with a date and end in numbers are transactions;
 * right-aligned number columns are found by clustering their right edges.
 */
function guessColumns(rows: Row[]): Column<Role>[] | null {
  const dated = rows.filter((r) => r.cells.length >= 2 && looksLikeDate((r.cells[0] as Cell).text));
  if (dated.length < 2) return null;
  const nums: Cell[] = [];
  for (const r of dated)
    for (const c of r.cells.slice(1))
      if (looksLikeAmount(c.text) && /[.,]\d{2}\b/.test(c.text)) nums.push(c);
  const tol = 8;
  // A Paid in column may hold only a couple of entries, so the bar is low.
  const min = Math.max(1, Math.ceil(dated.length * 0.05));
  const clusters = clusterPositions(
    nums.map((c) => c.x1),
    tol,
  ).filter((c) => c.length >= min);
  if (clusters.length === 0) return null;
  const cols = clusters.map((cl) => {
    const lo = cl[0] as number;
    const hi = cl[cl.length - 1] as number;
    const cells = nums.filter((c) => c.x1 >= lo && c.x1 <= hi);
    return { count: cl.length, x0: Math.min(...cells.map((c) => c.x0)), x1: hi };
  });
  const last = cols[cols.length - 1]!;
  const lastIsBalance = cols.length >= 2 && last.count >= dated.length * 0.8;
  let roles: Role[];
  if (cols.length === 1) roles = ['amount'];
  else if (cols.length === 2) roles = lastIsBalance ? ['amount', 'balance'] : ['debit', 'credit'];
  else roles = [...cols.slice(0, -3).map(() => 'other' as Role), 'debit', 'credit', 'balance'];
  const dateCells = dated.map((r) => r.cells[0] as Cell);
  const date: Column<Role> = {
    role: 'date',
    label: '',
    x0: Math.min(...dateCells.map((c) => c.x0)),
    x1: Math.max(...dateCells.map((c) => c.x1)),
  };
  const columns: Column<Role>[] = [
    date,
    ...cols.map((c, i) => ({ role: roles[i] as Role, label: '', x0: c.x0, x1: c.x1 })),
  ];
  return normaliseColumns(columns);
}

// ---------------------------------------------------------------------------------------------
// Keyword rows

const OPENING =
  /\b(?:balance brought forward|brought forward|opening balance|previous (?:statement )?balance|beginning balance|starting balance|start balance|balance forward|balance b\/?f|anfangssaldo|alter saldo|saldo (?:inicial|anterior|iniziale)|solde (?:precedent|initial|ancien))\b/i;
const CLOSING =
  /\b(?:balance carried forward|carried forward|closing balance|ending balance|new balance|statement balance|end balance|balance c\/?f|endsaldo|neuer saldo|saldo final|solde (?:final|nouveau))\b/i;
const TOTALS =
  /^(?:sub ?)?totals?\b|\btotal (?:debits|credits|payments|withdrawals|deposits|paid|money|charges|purchases|fees|interest)\b/i;
const FOOTER = /^page \d+(?: of \d+)?$|\bcontinued\b|^\d+ ?\/ ?\d+$/i;
const CARD_WORDS =
  /credit card|card ?member|cardholder|minimum (?:payment|amount) due|payment due date|credit limit|available credit|card number ending|account ending in/i;

/** Amounts that follow a keyword in a row, e.g. "Opening balance £1,000.00   Closing balance £1,250.00". */
function keywordAmounts(
  row: Row,
  decimal: DecimalMark,
): { opening: ParsedAmount | null; closing: ParsedAmount | null } {
  const out: { opening: ParsedAmount | null; closing: ParsedAmount | null } = {
    opening: null,
    closing: null,
  };
  const cells = row.cells;
  for (let i = 0; i < cells.length; i++) {
    const text = (cells[i] as Cell).text;
    const key = OPENING.test(text) ? 'opening' : CLOSING.test(text) ? 'closing' : null;
    if (!key || out[key]) continue;
    // Same cell ("Opening balance 1,000.00"), then the following cells up to the next keyword.
    const rest = text.replace(key === 'opening' ? OPENING : CLOSING, '').trim();
    const words = rest.split(' ');
    let found =
      parseAmount(rest, decimal) ??
      parseAmount(words.slice(-2).join(' '), decimal) ??
      parseAmount(words.at(-1) ?? '', decimal);
    for (let j = i + 1; !found && j < cells.length; j++) {
      const t = (cells[j] as Cell).text;
      if (OPENING.test(t) || CLOSING.test(t)) break;
      found = parseAmount(t, decimal) ?? parseAmount(t.split(' ').pop() ?? '', decimal);
    }
    out[key] = found;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Format detection

interface OrderClue {
  order: DateOrder;
  why: string;
}

function detectFormat(
  dates: string[],
  amounts: string[],
  text: string,
): { format: StatementFormat; note: string } {
  const decimal = detectDecimalMark(amounts);
  const ev = dateOrderEvidence(dates);
  const ex = ev.examples;
  const numeric = dates.filter((d) => /^\d{1,2}[./-]\d{1,2}/.test(d.trim()));
  // Direct evidence, strongest first: numeric dates with a day over 12, then month-name dates.
  const clues: OrderClue[] = [];
  const conflicts: string[] = [];
  const weigh = (dayFirst: number, monthFirst: number, verb: string, d?: string, m?: string) => {
    if (dayFirst > monthFirst) clues.push({ order: 'DMY', why: `dates ${verb} day first (${d})` });
    else if (monthFirst > dayFirst)
      clues.push({ order: 'MDY', why: `dates ${verb} month first (${m})` });
    if (dayFirst > 0 && monthFirst > 0) conflicts.push(`${d} is day first but ${m} is month first`);
  };
  weigh(ev.dmy, ev.mdy, 'are', ex.dmy, ex.mdy);
  weigh(ev.dayName, ev.nameDay, 'are written', ex.dayName, ex.nameDay);
  // Weaker, indirect evidence, used only when nothing above decides.
  if (clues.length === 0 && numeric.length > 0) {
    if (ev.dots > numeric.length / 2) {
      clues.push({ order: 'DMY', why: 'dates are written with dots, day first' });
    } else {
      const mdy = chronologyScore(numeric.map((d) => parseDate(d, 'MDY')));
      const dmy = chronologyScore(numeric.map((d) => parseDate(d, 'DMY')));
      if (mdy !== dmy) {
        const order: DateOrder = mdy > dmy ? 'MDY' : 'DMY';
        clues.push({
          order,
          why: `the dates only run in order when read ${order === 'MDY' ? 'month' : 'day'} first`,
        });
      }
    }
  }
  const amountWhy =
    decimal === ','
      ? 'amounts use a decimal comma (1.234,56)'
      : 'amounts use a decimal point (1,234.56)';
  const caveat = (order: DateOrder) => {
    const parts: string[] = [];
    const against = clues.filter((c) => c.order !== order).map((c) => c.why);
    if (against.length > 0) parts.push(`Some evidence points the other way: ${against.join('; ')}.`);
    if (conflicts.length > 0) parts.push(`The dates conflict: ${conflicts.join('; ')}.`);
    if (parts.length === 0) return '';
    return ` ${parts.join(' ')} If dates come out wrong, choose the other statement format and convert again.`;
  };
  const chosen = clues[0];
  if (decimal === ',') {
    const why = chosen?.order === 'DMY' ? ` and ${chosen.why}` : '';
    return { format: 'eu', note: `Detected EU format: ${amountWhy}${why}.${caveat('DMY')}` };
  }
  if (chosen) {
    const format: StatementFormat = chosen.order === 'DMY' ? 'uk' : 'us';
    return {
      format,
      note: `Detected ${FORMATS[format].label} format: ${chosen.why}, and ${amountWhy}.${caveat(chosen.order)}`,
    };
  }
  // No date settles the order: fall back on the currency.
  const currency = /£|€|\b(?:GBP|EUR|AUD|NZD)\b/.exec(text);
  const format: StatementFormat = currency ? 'uk' : 'us';
  const noOrder =
    conflicts.length > 0
      ? `the dates conflict (${conflicts.join('; ')})`
      : numeric.length > 0
        ? `every date could be read either way (e.g. ${numeric[0]})`
        : 'no date shows whether the day or the month comes first';
  const fallback = currency
    ? `the statement shows ${currency[0]}, so day first was assumed`
    : 'the statement shows no £, €, GBP, EUR, AUD or NZD, so month first was assumed';
  const effect =
    numeric.length > 0
      ? 'If that is wrong, choose the other statement format and convert again.'
      : 'No date is written in numbers alone, so this does not change how the dates are read.';
  return {
    format,
    note: `Assumed ${FORMATS[format].label} format: ${noOrder}, and ${fallback}. ${effect}`,
  };
}

// ---------------------------------------------------------------------------------------------
// Main entry

interface Draft {
  raw: RawRow;
  page: number;
  /** Baseline of the draft's last line. */
  y: number;
  dateText: string;
  desc: string[];
  debit: string | null;
  credit: string | null;
  amount: string | null;
  balance: string | null;
  fonts: CellFonts;
}

const hasMoney = (r: { debit: string | null; credit: string | null; amount: string | null }) =>
  r.debit !== null || r.credit !== null || r.amount !== null;

function signedBalance(p: ParsedAmount, convention: BalanceConvention): number {
  if (p.marker) {
    const negativeMarker = convention === 'bank' ? 'DR' : 'CR';
    return p.marker === negativeMarker ? -p.cents : p.cents;
  }
  return p.negative ? -p.cents : p.cents;
}

function movement(d: Draft, decimal: DecimalMark, convention: BalanceConvention) {
  const parse = (s: string | null) => (s === null ? null : parseAmount(s, decimal));
  const debitP = parse(d.debit);
  const creditP = parse(d.credit);
  const amountP = parse(d.amount);
  const balanceP = parse(d.balance);
  let debit = debitP ? debitP.cents : null;
  let credit = creditP ? creditP.cents : null;
  if (amountP) {
    const section = d.raw.section;
    const isCredit = amountP.marker
      ? amountP.marker === 'CR'
      : section && !amountP.negative
        ? section === 'in'
        : convention === 'bank'
          ? !amountP.negative
          : amountP.negative;
    if (isCredit) credit = (credit ?? 0) + amountP.cents;
    else debit = (debit ?? 0) + amountP.cents;
  }
  // A debit column printed with a CR marker (a refund in the charges column) is money in.
  if (debitP?.marker === 'CR' && credit === null) {
    credit = debit;
    debit = null;
  }
  const unreadable =
    (d.debit !== null && !debitP) ||
    (d.credit !== null && !creditP) ||
    (d.amount !== null && !amountP);
  return {
    debit,
    credit,
    balance: balanceP ? signedBalance(balanceP, convention) : null,
    unreadable: unreadable || (d.balance !== null && !balanceP),
  };
}

export function parseStatement(
  pages: StatementPage[],
  opts: StatementOptions = {},
): StatementResult {
  const warnings: string[] = [];
  const pageCount = pages.length;
  const totalChars = pages.reduce(
    (n, p) => n + p.items.reduce((m, i) => m + i.str.replace(/\s/g, '').length, 0),
    0,
  );
  const empty = (
    status: 'scanned' | 'no-table',
    format: StatementFormat = 'us',
  ): StatementResult => ({
    status,
    pageCount,
    transactions: [],
    format,
    formatNote: '',
    convention: 'bank',
    conventionNote: '',
    columns: [],
    hasBalanceColumn: false,
    reconciliation: reconcile([], { convention: 'bank' }),
    warnings,
  });
  if (totalChars === 0) return empty('scanned');

  const pageRows = pages.map((p) => groupRows(p.items, p.page));
  const allRows = pageRows.flat();
  const fullText = allRows.map(rowText).join('\n');

  // 1. Locate the table on each page. A page's rows above its header row are page furniture.
  const context: Row[] = [];
  const table: RawRow[] = [];
  let zones: Zone<Role>[] | null = null;
  let columns: string[] = [];
  let section: Section = null;
  const headerOf = (row: Row) => findHeader([row], classifyHeader, isHeader);
  for (const rows of pageRows) {
    const headers = rows.map((r) => headerOf(r));
    const firstHeader = headers.findIndex((h) => h !== null);
    // Short heading lines just above a header ("Withdrawals and debits") are not descriptions.
    const headings = new Set<number>();
    headers.forEach((h, i) => {
      if (!h) return;
      for (const j of [i - 1, i - 2]) {
        const r = rows[j];
        if (
          r &&
          rowText(r).split(' ').length <= 6 &&
          !r.cells.some((c) => looksLikeAmount(c.text) || looksLikeDate(c.text))
        )
          headings.add(j);
      }
    });
    for (const [i, row] of rows.entries()) {
      if (headings.has(i)) {
        context.push(row);
        continue;
      }
      const header = headers[i];
      if (header) {
        const cols = normaliseColumns(header.columns);
        zones = columnZones(cols);
        section = cols.some((c) => c.role === 'amount') ? sectionOf(rows, i) : null;
        if (columns.length === 0) columns = cols.filter((c) => c.label).map((c) => c.label);
        continue;
      }
      if (zones === null || (firstHeader !== -1 && i < firstHeader)) context.push(row);
      else table.push(toRaw(row, zones, section));
    }
  }
  if (zones === null) {
    const guessed = guessColumns(allRows);
    if (guessed) {
      const z = columnZones(guessed);
      context.length = 0;
      for (const row of allRows) table.push(toRaw(row, z));
      warnings.push(
        'No column headings were found, so the columns were worked out from where the numbers sit. Check the Debit, Credit and Balance columns carefully.',
      );
    }
  }
  if (table.length === 0) return empty('no-table');
  const hasBalanceColumn = table.some((r) => r.balance !== null);

  // 2. Statement format.
  const option = opts.format ?? 'auto';
  const dateTexts = table.map((r) => r.date).filter((d): d is string => d !== null);
  const amountTexts = table
    .flatMap((r) => [r.debit, r.credit, r.amount, r.balance])
    .filter((a): a is string => a !== null);
  const detected = option === 'auto' ? detectFormat(dateTexts, amountTexts, fullText) : null;
  const format: StatementFormat = detected?.format ?? (option as StatementFormat);
  const formatNote = detected?.note ?? `Read as ${FORMATS[format].label} format, as chosen.`;
  const { order, decimal } = FORMATS[format];

  // 3. Rows → transactions. Continuation lines join the transaction above; a row with money
  //    but no date is another transaction on the same day.
  const spacing = new Map<number, number>();
  for (const page of pages) {
    const ys = table.filter((r) => r.row.page === page.page).map((r) => r.row.y);
    spacing.set(
      page.page,
      median(
        ys
          .slice(1)
          .map((y, i) => y - (ys[i] as number))
          .filter((g) => g > 0),
      ),
    );
  }
  const drafts: Draft[] = [];
  let opening: ParsedAmount | null = null;
  let closing: ParsedAmount | null = null;
  let closingAt = 0;
  let last: Draft | null = null;
  let skippedMoneyRows = 0;
  for (const raw of table) {
    const { row } = raw;
    const size = row.size || 10;
    const typical = spacing.get(row.page) || size * 1.5;
    const gap = last && last.page === row.page ? row.y - last.y : Number.POSITIVE_INFINITY;
    const keyText = raw.desc || rowText(row);
    if (OPENING.test(keyText) || CLOSING.test(keyText)) {
      const value =
        [raw.balance, raw.amount, raw.credit, raw.debit]
          .map((s) => (s === null ? null : parseAmount(s, decimal)))
          .find((p) => p) ?? null;
      const key = keywordAmounts(row, decimal);
      if (OPENING.test(keyText)) {
        if (drafts.length === 0 && !opening) opening = value ?? key.opening;
      } else {
        closing = value ?? key.closing ?? closing;
        closingAt = drafts.length;
      }
      last = null;
      continue;
    }
    if (TOTALS.test(keyText) || FOOTER.test(keyText)) {
      last = null;
      continue;
    }
    if (raw.date !== null) {
      last = {
        raw,
        page: row.page,
        y: row.y,
        dateText: raw.date,
        desc: raw.desc ? [raw.desc] : [],
        debit: raw.debit,
        credit: raw.credit,
        amount: raw.amount,
        balance: raw.balance,
        fonts: raw.fonts,
      };
      drafts.push(last);
      continue;
    }
    if (hasMoney(raw)) {
      if (last && !hasMoney(last) && gap <= Math.max(2.5 * size, typical * 1.75)) {
        // Amounts printed on the description's last line.
        if (raw.desc) last.desc.push(raw.desc);
        Object.assign(last, {
          debit: raw.debit,
          credit: raw.credit,
          amount: raw.amount,
          balance: raw.balance ?? last.balance,
          y: row.y,
          fonts: { ...last.fonts, ...raw.fonts },
        });
      } else if (last && raw.desc && gap <= Math.max(3.5 * size, typical * 2.5)) {
        last = {
          raw,
          page: row.page,
          y: row.y,
          dateText: last.dateText,
          desc: [raw.desc],
          debit: raw.debit,
          credit: raw.credit,
          amount: raw.amount,
          balance: raw.balance,
          fonts: raw.fonts,
        };
        drafts.push(last);
      } else {
        skippedMoneyRows++;
      }
      continue;
    }
    if (raw.desc && last && raw.balance === null && gap <= Math.max(2.5 * size, typical * 1.75)) {
      last.desc.push(raw.desc);
      last.y = row.y;
    } else if (raw.desc) {
      // Text far below the table (footers, notes) ends the run of continuation lines.
      last = null;
    }
  }

  // A "carried forward" line at the foot of a page is not the closing balance if rows follow it.
  if (closing && closingAt !== drafts.length) closing = null;
  for (const row of context) {
    const k = keywordAmounts(row, decimal);
    if (!opening && k.opening) opening = k.opening;
    if (k.closing && !closing) closing = k.closing;
  }

  const withMoney = drafts.filter(hasMoney);
  const noMoney = drafts.length - withMoney.length;
  if (noMoney > 0)
    warnings.push(
      `${noMoney} dated ${noMoney === 1 ? 'line has' : 'lines have'} no amount and ${noMoney === 1 ? 'was' : 'were'} left out.`,
    );
  if (skippedMoneyRows > 0)
    warnings.push(
      `${skippedMoneyRows} ${skippedMoneyRows === 1 ? 'line' : 'lines'} with amounts but no date or description ${skippedMoneyRows === 1 ? 'was' : 'were'} left out.`,
    );
  if (withMoney.length === 0) return { ...empty('no-table', format), formatNote, columns };

  // 4. Dates, with years from the statement period when the rows leave them out.
  const periodEnd = latest(findFullDates(fullText, order));
  let missingYear = 0;
  let badDates = 0;
  const dates = withMoney.map((d) => {
    const parsed = parseDate(d.dateText, order);
    if (!parsed) {
      badDates++;
      return null;
    }
    const full = inferYear(parsed, periodEnd);
    if (full.y === null) missingYear++;
    return full;
  });
  if (badDates > 0)
    warnings.push(
      `${badDates} ${badDates === 1 ? 'date' : 'dates'} could not be read as ${FORMATS[format].label} dates and ${badDates === 1 ? 'is' : 'are'} kept as printed.`,
    );
  if (missingYear > 0)
    warnings.push(
      'The statement does not show a year, so dates are kept as printed instead of as full dates.',
    );

  // 5. Which way the balance runs, then the check.
  const conventionOpt = opts.convention ?? 'auto';
  const run = (c: BalanceConvention) => {
    const moves = withMoney.map((d) => movement(d, decimal, c));
    const result = reconcile(moves, {
      opening: opening ? signedBalance(opening, c) : null,
      closing: closing ? signedBalance(closing, c) : null,
      convention: c,
    });
    return { moves, result };
  };
  let convention: BalanceConvention;
  let conventionNote: string;
  const cardWords = CARD_WORDS.exec(fullText)?.[0];
  if (conventionOpt !== 'auto') {
    convention = conventionOpt;
    conventionNote =
      convention === 'card'
        ? 'Credit card statement (as chosen): charges increase the balance and payments reduce it.'
        : 'Bank account (as chosen): money in increases the balance and money out reduces it.';
  } else {
    const bank = run('bank').result;
    const card = run('card').result;
    if (hasBalanceColumn && bank.reconciled !== card.reconciled) {
      convention = card.reconciled > bank.reconciled ? 'card' : 'bank';
      conventionNote =
        convention === 'card'
          ? 'Detected a credit card statement: the printed balances add up when charges increase the balance and payments reduce it.'
          : 'Detected a bank account: the printed balances add up when money in increases the balance.';
    } else if (cardWords) {
      convention = 'card';
      conventionNote = `Treated as a credit card statement because it mentions “${cardWords.toLowerCase()}”: charges increase the balance and payments reduce it. Choose Bank account if that is wrong.`;
    } else {
      convention = 'bank';
      conventionNote =
        'Treated as a bank account: money in increases the balance. Choose Credit card if this is a card statement.';
    }
  }
  const { moves, result: reconciliation } = run(convention);
  const unreadable = moves.filter((m) => m.unreadable).length;
  if (unreadable > 0)
    warnings.push(
      `${unreadable} ${unreadable === 1 ? 'amount' : 'amounts'} could not be read as ${FORMATS[format].label} numbers and ${unreadable === 1 ? 'was' : 'were'} left blank.`,
    );

  const transactions: Transaction[] = withMoney.map((d, i) => {
    const date = dates[i] ?? null;
    const m = moves[i]!;
    return {
      page: d.page,
      dateText: d.dateText,
      date,
      iso: date ? isoDate(date) : null,
      description: d.desc.join(' ').replace(/\s+/g, ' ').trim(),
      debit: m.debit,
      credit: m.credit,
      balance: m.balance,
      check: reconciliation.checks[i]!,
      ...(Object.keys(d.fonts).length > 0 ? { fonts: d.fonts } : {}),
    };
  });

  return {
    status: 'ok',
    pageCount,
    transactions,
    format,
    formatNote,
    convention,
    conventionNote,
    columns,
    hasBalanceColumn,
    reconciliation,
    warnings,
  };
}

// ---------------------------------------------------------------------------------------------
// CSV

export interface CsvOptions {
  /** iso: 2026-12-03. original: as printed. */
  dates?: 'iso' | 'original';
  /** split: Debit and Credit columns. signed: one Amount column, money in positive. */
  amounts?: 'split' | 'signed';
  bom?: boolean;
}

/** Words for a row's balance check, for the CSV and the preview. */
export function checkText(check: RowCheck): string {
  switch (check.status) {
    case 'ok':
      return 'OK';
    case 'flagged':
      return `Mismatch: expected ${formatCents(check.expected ?? 0)}, statement shows ${formatCents(check.printed ?? 0)}`;
    case 'start':
      return 'Starting balance';
    default:
      return '';
  }
}

export function statementRows(result: StatementResult, opts: CsvOptions = {}): CsvCell[][] {
  const num = (c: number | null): CsvCell => (c === null ? null : { number: formatCents(c) });
  const split = (opts.amounts ?? 'split') === 'split';
  // Balance columns only when the statement prints a running balance; nothing is invented.
  const balance = result.hasBalanceColumn;
  const head: CsvCell[] = [
    'Date',
    'Description',
    ...(split ? ['Debit', 'Credit'] : ['Amount']),
    ...(balance ? ['Balance', 'Balance check'] : []),
  ];
  const rows = result.transactions.map((t): CsvCell[] => {
    const date = opts.dates === 'original' || !t.iso ? t.dateText : t.iso;
    const amounts: CsvCell[] = split
      ? [num(t.debit), num(t.credit)]
      : [num(t.debit === null && t.credit === null ? null : (t.credit ?? 0) - (t.debit ?? 0))];
    return [
      date,
      t.description,
      ...amounts,
      ...(balance ? [num(t.balance), checkText(t.check)] : []),
    ];
  });
  return [head, ...rows];
}

export function statementCsv(result: StatementResult, opts: CsvOptions = {}): string {
  return toCsv(statementRows(result, opts), { bom: opts.bom });
}
