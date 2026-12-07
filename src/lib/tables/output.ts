/**
 * Tables out: CSV (via statements/csv.ts, with its formula guard), tab-separated text and a
 * minimal HTML table for the clipboard, and file names. Number cells are either kept as printed
 * or rewritten as 1234.56; text cells are never changed.
 */
import { type CsvCell, guardFormula, toCsv } from '../statements/csv.ts';
import {
  type DecimalMark,
  detectNumberFormat,
  isPlainNumberText,
  normaliseNumber,
} from './numbers.ts';
import type { Table } from './tables.ts';

export type NumberStyle = 'keep' | 'normalise';

export interface OutputOptions {
  numbers?: NumberStyle;
  /** The input decimal mark, needed when normalising. */
  decimal?: DecimalMark;
}

/** Number cells in the numeric columns of all tables, for detecting the decimal mark. */
export function numberSamples(tables: Table[]): string[] {
  return tables.flatMap((t) => t.rows.flatMap((r) => r.filter((c, j) => c !== '' && t.numeric[j])));
}

/** Auto-detects the decimal mark over every table; null when the cells don't say. */
export function detectDecimal(tables: Table[]): DecimalMark | null {
  return detectNumberFormat(numberSamples(tables)).decimal;
}

/**
 * The table as CSV cells, header first. In numeric columns a number is rewritten as 1234.56
 * (normalise) or kept as printed; a plain number like -12.50 is marked as a number so the
 * formula guard leaves it alone. Every other cell is text.
 */
export function tableCells(table: Table, opts: OutputOptions = {}): CsvCell[][] {
  const style = opts.numbers ?? 'keep';
  const decimal = opts.decimal ?? '.';
  const body = table.rows.map((row) =>
    row.map((text, j): CsvCell => {
      if (text === '') return null;
      if (!table.numeric[j]) return text;
      if (style === 'normalise') {
        const n = normaliseNumber(text, decimal);
        if (n !== null) return { number: n };
      }
      return isPlainNumberText(text) ? { number: text } : text;
    }),
  );
  return table.header ? [table.header.map((h) => h || null), ...body] : body;
}

export const cellText = (cell: CsvCell): string =>
  cell === null ? '' : typeof cell === 'string' ? cell : cell.number;

export function tableCsv(table: Table, opts: OutputOptions & { bom?: boolean } = {}): string {
  return toCsv(tableCells(table, opts), { bom: opts.bom });
}

/** Tab-separated text for pasting into a spreadsheet; formula-guarded like the CSV. */
export function tableTsv(cells: CsvCell[][]): string {
  return cells
    .map((row) =>
      row
        .map((cell) =>
          typeof cell === 'string' ? guardFormula(cell.replace(/[\t\r\n]+/g, ' ')) : cellText(cell),
        )
        .join('\t'),
    )
    .join('\n');
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** A minimal HTML table (text escaped) for rich-text pasting into documents. */
export function tableHtml(cells: CsvCell[][], hasHeader: boolean): string {
  const rows = cells.map((row, i) => {
    const tag = hasHeader && i === 0 ? 'th' : 'td';
    return `<tr>${row.map((c) => `<${tag}>${esc(cellText(c))}</${tag}>`).join('')}</tr>`;
  });
  return `<table>${rows.join('')}</table>`;
}

/** "Page 3" or "Pages 3-4". */
export function pagesLabel(pages: number[]): string {
  const first = pages[0];
  const last = pages[pages.length - 1];
  return first === last ? `Page ${first}` : `Pages ${first}-${last}`;
}

/** report.pdf, table 2 on page 3 → "report-table-2-p3.csv". */
export function tableFileName(pdfName: string, index: number, table: Table): string {
  const stem = pdfName.replace(/\.[^.]+$/, '') || 'tables';
  const first = table.pages[0];
  const last = table.pages[table.pages.length - 1];
  const where = first === last ? `p${first}` : `p${first}-${last}`;
  return `${stem}-table-${index + 1}-${where}.csv`;
}
