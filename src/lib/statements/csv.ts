/**
 * RFC 4180 CSV writing, with protection against spreadsheet formula injection: a text cell
 * that starts with = + - @ (or a tab or carriage return) is prefixed with an apostrophe, so a
 * spreadsheet shows it as text instead of running it. Numbers are written as they are.
 */

/** A text cell (guarded against formulas) or a number already formatted as a string. */
export type CsvCell = string | { number: string } | null;

const FORMULA_START = /^[=+\-@\t\r]/;

/** Text a spreadsheet could run as a formula gets a leading apostrophe. Also used for TSV. */
export function guardFormula(text: string): string {
  return FORMULA_START.test(text) ? `'${text}` : text;
}

/** One field: quoted when it holds a comma, quote, line break or edge space. */
export function csvField(cell: CsvCell): string {
  if (cell === null) return '';
  let s: string;
  if (typeof cell === 'string') {
    s = guardFormula(cell);
  } else {
    s = cell.number;
  }
  return /[",\r\n]|^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Rows joined with CRLF (RFC 4180), with a trailing CRLF. `bom` adds a UTF-8 byte order mark for Excel. */
export function toCsv(rows: CsvCell[][], opts: { bom?: boolean } = {}): string {
  const body = rows.map((r) => r.map(csvField).join(',')).join('\r\n');
  return `${opts.bom ? '﻿' : ''}${body}\r\n`;
}
