/**
 * Parse an item-score matrix pasted from a spreadsheet or read from a CSV file.
 *
 * - Delimiter: tab, semicolon, comma or spaces, detected from the text.
 * - Decimal commas ("3,5") are accepted when the comma is not the delimiter.
 * - A first row with any non-numeric cell is taken as a header of item labels.
 * - Blank cells and common missing codes (NA, N/A, ".", "-", "?") become null.
 * - Other non-numeric cells become null and are listed in `invalid`.
 * - Short rows are padded with null so every row has the same number of items.
 */

export type Delimiter = 'tab' | 'semicolon' | 'comma' | 'space';

export interface ParsedMatrix {
  /** Item labels from the header row, or null when there was no header. */
  header: string[] | null;
  /** rows = respondents, columns = items; null = missing. */
  rows: (number | null)[][];
  /** Number of columns (items). */
  columns: number;
  delimiter: Delimiter;
  /** True when decimal commas were read (e.g. "3,5" = 3.5). */
  decimalComma: boolean;
  /** Cells that were not numbers (1-based data row and column, as the person sees them). */
  invalid: { row: number; column: number; text: string }[];
}

const MISSING = new Set(['', 'na', 'n/a', '.', '-', '?', 'nan', 'null', 'missing', '#n/a']);
const NUM_DOT = /^[+-]?(\d+\.?\d*|\.\d+)$/;
const NUM_COMMA = /^[+-]?(\d+,?\d*|,\d+)$/;

/** Split one line on a delimiter, respecting double-quoted fields ("a, b"). */
export function splitLine(line: string, delimiter: Delimiter): string[] {
  if (delimiter === 'space') return line.trim().split(/[ \t]+/);
  const sep = delimiter === 'tab' ? '\t' : delimiter === 'semicolon' ? ';' : ',';
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"' && cur.trim() === '') {
      quoted = true;
      cur = '';
    } else if (ch === sep) {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  return out.map((c) => c.trim());
}

function looksNumeric(cell: string, decimalComma: boolean): boolean {
  const c = cell.trim().replace(/−/g, '-');
  return decimalComma ? NUM_COMMA.test(c) || NUM_DOT.test(c) : NUM_DOT.test(c);
}

/** Pick the delimiter for these (non-empty) lines. */
export function detectDelimiter(lines: string[]): { delimiter: Delimiter; decimalComma: boolean } {
  const sample = lines.slice(0, 50);
  if (sample.some((l) => l.includes('\t'))) {
    return { delimiter: 'tab', decimalComma: sample.some((l) => /\d,\d/.test(l)) };
  }
  if (sample.some((l) => l.includes(';'))) {
    return { delimiter: 'semicolon', decimalComma: sample.some((l) => /\d,\d/.test(l)) };
  }
  if (sample.some((l) => l.includes(','))) {
    // "3,5 4,0 2" is spaces with decimal commas; "3,4,2" or "3, 4, 2" is comma-separated.
    const spaceComma = (l: string) => {
      const cells = l.trim().split(/ +/);
      return (
        cells.length > 1 &&
        !/,\s/.test(l) &&
        cells.every((c) => /^[+-]?\d+(,\d+)?$/.test(c) || MISSING.has(c.toLowerCase()))
      );
    };
    // A header row of words has no commas; judge by the data rows then.
    const all = sample.every(spaceComma);
    const afterHeader =
      sample.length > 1 && !sample[0].includes(',') && sample.slice(1).every(spaceComma);
    if (all || afterHeader) return { delimiter: 'space', decimalComma: true };
    return { delimiter: 'comma', decimalComma: false };
  }
  return { delimiter: 'space', decimalComma: false };
}

/** Parse pasted or file text into a matrix. Returns an empty matrix for blank text. */
export function parseMatrix(text: string): ParsedMatrix {
  const lines = text
    .replace(/^﻿/, '')
    .split(/\r\n|\r|\n/)
    .filter((l) => l.trim() !== '');
  if (lines.length === 0) {
    return {
      header: null,
      rows: [],
      columns: 0,
      delimiter: 'tab',
      decimalComma: false,
      invalid: [],
    };
  }
  const { delimiter, decimalComma } = detectDelimiter(lines);
  let cells = lines.map((l) => splitLine(l, delimiter));

  let header: string[] | null = null;
  const first = cells[0];
  const firstHasText = first.some(
    (c) => c !== '' && !MISSING.has(c.toLowerCase()) && !looksNumeric(c, decimalComma),
  );
  if (firstHasText) {
    header = first.map((c) => c.trim());
    cells = cells.slice(1);
  }

  const columns = Math.max(header?.length ?? 0, ...cells.map((r) => r.length));
  // Drop trailing empty columns (e.g. a trailing delimiter on every line).
  let width = columns;
  while (
    width > 0 &&
    (header === null || (header[width - 1] ?? '') === '') &&
    cells.every((r) => (r[width - 1] ?? '') === '')
  ) {
    width--;
  }

  const invalid: ParsedMatrix['invalid'] = [];
  const rows = cells.map((r, i) =>
    Array.from({ length: width }, (_, j) => {
      const raw = (r[j] ?? '').trim().replace(/−/g, '-');
      if (MISSING.has(raw.toLowerCase())) return null;
      if (looksNumeric(raw, decimalComma)) return Number(raw.replace(',', '.'));
      invalid.push({ row: i + 1, column: j + 1, text: raw });
      return null;
    }),
  );
  if (header) {
    header = Array.from({ length: width }, (_, j) => header?.[j] || `Item ${j + 1}`);
  }
  return { header, rows, columns: width, delimiter, decimalComma, invalid };
}

export const DELIMITER_NAMES: Record<Delimiter, string> = {
  tab: 'tabs',
  semicolon: 'semicolons',
  comma: 'commas',
  space: 'spaces',
};
