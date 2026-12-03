/**
 * Maps the Cronbach's alpha calculator's inputs (pasted matrix text, reverse
 * items, scale limits) to cronbachAlpha() and prepares the item table.
 */
import {
  type CalcOutput,
  type CronbachResult,
  cronbachAlpha,
  formatNumber,
  INTERPRETATION_CAUTION,
  type ItemStatistics,
} from '../methods';
import { attempt, failed, type Mapped, type Raw, readFields } from './calc-input';
import { DELIMITER_NAMES, type ParsedMatrix, parseMatrix } from './matrix';

export interface CronbachRun {
  matrix: ParsedMatrix;
  output: CalcOutput<CronbachResult>;
  /** Warnings without the interpretation caution (shown with the interpretation instead). */
  warnings: string[];
  caution: string;
}

/** Item labels for a parsed matrix: the header, or "Item 1", "Item 2", … */
export function itemLabels(m: ParsedMatrix): string[] {
  return m.header ?? Array.from({ length: m.columns }, (_, j) => `Item ${j + 1}`);
}

/** One-line description of what was read, e.g. "40 respondents × 6 items, separated by tabs; header row found." */
export function describeMatrix(m: ParsedMatrix): string {
  const rows = `${m.rows.length} respondent${m.rows.length === 1 ? '' : 's'}`;
  const cols = `${m.columns} item${m.columns === 1 ? '' : 's'}`;
  const parts = [`Read ${rows} × ${cols}, separated by ${DELIMITER_NAMES[m.delimiter]}`];
  if (m.header) parts.push('first row used as item names');
  if (m.decimalComma) parts.push('decimal commas read as points');
  return `${parts.join('; ')}.`;
}

/** Problems with an item, in words (an empty list means none). */
export function itemFlags(item: ItemStatistics, alpha: number): string[] {
  const flags: string[] = [];
  if (Number.isFinite(item.correctedItemTotal)) {
    if (item.correctedItemTotal < 0) flags.push('Negative item–total r: check reverse coding');
    else if (item.correctedItemTotal < 0.3) flags.push('Item–total r below .30');
  }
  if (Number.isFinite(item.alphaIfDeleted) && item.alphaIfDeleted > alpha + 0.01) {
    flags.push('Alpha rises without this item');
  }
  if (!Number.isFinite(item.sd) || item.sd === 0) flags.push('No variance');
  return flags;
}

const dec = (x: number, d: number, leadingZero = true) =>
  Number.isFinite(x) ? formatNumber(x, { decimals: d, leadingZero }) : '—';

/** Item table cells as display strings. */
export function itemRow(item: ItemStatistics): string[] {
  return [
    item.reversed ? `${item.label} (reversed)` : item.label,
    dec(item.mean, 2),
    dec(item.sd, 2),
    dec(item.correctedItemTotal, 3, false),
    dec(item.alphaIfDeleted, 3, false),
  ];
}

export const ITEM_HEADERS = [
  'Item',
  'Mean',
  'SD',
  'Corrected item–total r',
  'Alpha if item deleted',
];

/** The item table as tab-separated text, for pasting into a spreadsheet or document. */
export function itemTableTsv(items: ItemStatistics[]): string {
  return [ITEM_HEADERS, ...items.map(itemRow)].map((r) => r.join('\t')).join('\n');
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The item table as a minimal HTML table (text escaped), for rich-text pasting. */
export function itemTableHtml(items: ItemStatistics[]): string {
  const head = `<tr>${ITEM_HEADERS.map((h) => `<th>${esc(h)}</th>`).join('')}</tr>`;
  const body = items
    .map(
      (it) =>
        `<tr>${itemRow(it)
          .map((c) => `<td>${esc(c)}</td>`)
          .join('')}</tr>`,
    )
    .join('');
  return `<table>${head}${body}</table>`;
}

/**
 * Parse the pasted text and run the analysis. `raw` holds scaleMin and
 * scaleMax; `reverse` the zero-based indices of reverse-coded items.
 */
export function runCronbach(text: string, raw: Raw, reverse: number[]): Mapped<CronbachRun> {
  const read = readFields(raw, {
    scaleMin: { label: 'Scale minimum', optional: true },
    scaleMax: { label: 'Scale maximum', optional: true },
  });
  const bad = failed(read);
  if (bad) return bad;
  const { scaleMin, scaleMax } = read.values;
  if (scaleMin !== undefined && scaleMax !== undefined && scaleMin >= scaleMax) {
    return {
      ok: false,
      errors: { scaleMax: 'The maximum must be larger than the minimum.' },
      missing: [],
    };
  }
  const matrix = parseMatrix(text);
  if (matrix.rows.length === 0) {
    return {
      ok: false,
      errors: { data: 'Paste item scores or choose a CSV file.' },
      missing: ['data'],
    };
  }
  if (matrix.columns < 2) {
    return {
      ok: false,
      errors: { data: 'Alpha needs at least two items. Put each item in its own column.' },
      missing: [],
    };
  }
  const labels = itemLabels(matrix);
  if (scaleMin !== undefined || scaleMax !== undefined) {
    const values = matrix.rows.flat().filter((x): x is number => x !== null);
    const outside = values.filter(
      (x) => (scaleMin !== undefined && x < scaleMin) || (scaleMax !== undefined && x > scaleMax),
    );
    if (outside.length > 0 && reverse.length > 0) {
      return {
        ok: false,
        errors: {
          [scaleMin !== undefined && outside.some((x) => x < scaleMin) ? 'scaleMin' : 'scaleMax']:
            'Some answers fall outside the scale limits. Check the limits or the data.',
        },
        missing: [],
      };
    }
  }
  const valid = reverse.filter((j) => j >= 0 && j < matrix.columns);
  const result = attempt(() =>
    cronbachAlpha({
      data: matrix.rows,
      reverseItems: valid,
      scaleMin: valid.length > 0 ? scaleMin : undefined,
      scaleMax: valid.length > 0 ? scaleMax : undefined,
      itemLabels: labels,
    }),
  );
  if (!result.ok) return { ok: false, errors: { data: result.errors._form }, missing: [] };
  const output = result.value;
  const warnings = output.warnings.filter((w) => w !== INTERPRETATION_CAUTION);
  if (matrix.invalid.length > 0) {
    const shown = matrix.invalid
      .slice(0, 3)
      .map((c) => `row ${c.row}, column ${c.column} (“${c.text}”)`)
      .join('; ');
    const more = matrix.invalid.length > 3 ? ` and ${matrix.invalid.length - 3} more` : '';
    warnings.unshift(`Some cells are not numbers and were treated as missing: ${shown}${more}.`);
  }
  return { ok: true, value: { matrix, output, warnings, caution: INTERPRETATION_CAUTION } };
}
