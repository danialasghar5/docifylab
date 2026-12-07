/**
 * Numbers in table cells: recognising them, guessing the decimal mark, and rewriting them as
 * plain 1234.56. Unlike the statement parser (amount.ts), these keep every digit as printed:
 * no rounding to cents, no padding "12" to "12.00", and leading zeros stay.
 */
import { CURRENCY, type DecimalMark } from '../statements/amount.ts';

export type { DecimalMark };

interface Stripped {
  /** Digits and separators only, e.g. "1.234,56". */
  core: string;
  negative: boolean;
  percent: boolean;
}

/** Removes currency, sign and percent from a cell; null when what is left can't be a number. */
function strip(text: string): Stripped | null {
  let s = text.replace(/\s+/g, ' ').trim();
  if (s === '') return null;
  let negative = false;
  let percent = false;
  const takePercent = () => {
    if (/ ?%$/.test(s)) {
      percent = true;
      s = s.replace(/ ?%$/, '').trim();
    }
  };
  takePercent();
  s = s.replace(CURRENCY, '').trim();
  const paren = /^\((.*)\)$/.exec(s);
  if (paren) {
    negative = true;
    s = (paren[1] as string).trim();
    takePercent();
    s = s.replace(CURRENCY, '').trim();
  }
  if (/^[-−–]/.test(s)) {
    negative = true;
    s = s.slice(1).trim();
  } else if (s.startsWith('+')) {
    s = s.slice(1).trim();
  } else if (!paren && /\d[-−–]$/.test(s)) {
    negative = true;
    s = s.slice(0, -1).trim();
  }
  s = s.replace(CURRENCY, '').trim();
  if (!/^[\d.,'’   ]*\d[\d.,'’   ]*$/.test(s)) return null;
  return { core: s, negative, percent };
}

const GROUP: Record<DecimalMark, string> = {
  '.': '[, \\u00a0\\u202f]',
  ',': "[. \\u00a0\\u202f'’]",
};
const PATTERN: Record<DecimalMark, RegExp> = {
  '.': new RegExp(`^(\\d{1,3}(?:${GROUP['.']}\\d{3})+|\\d+)?(?:\\.(\\d+))?$`),
  ',': new RegExp(`^(\\d{1,3}(?:${GROUP[',']}\\d{3})+|\\d+)?(?:,(\\d+))?$`),
};

/**
 * Rewrites a printed number as plain digits with a point: "1.234,56" (comma decimal) → "1234.56",
 * "(1,200)" → "-1200", "€ 12,5 %" → "12.5%". Returns null when the cell is not a number written
 * with this decimal mark, so the caller leaves it as printed.
 */
export function normaliseNumber(text: string, decimal: DecimalMark): string | null {
  const s = strip(text);
  if (!s) return null;
  const m = PATTERN[decimal].exec(s.core);
  if (!m || (m[1] === undefined && m[2] === undefined)) return null;
  const grouped = m[1] ?? '';
  const whole = grouped.replace(/\D/g, '');
  // "0.123" is never a thousands group.
  if (grouped !== whole && whole.startsWith('0')) return null;
  const frac = m[2];
  const sign = s.negative && /[1-9]/.test(whole + (frac ?? '')) ? '-' : '';
  return `${sign}${whole || '0'}${frac !== undefined ? `.${frac}` : ''}${s.percent ? '%' : ''}`;
}

/** True when the cell is a number with either decimal mark. */
export function isNumber(text: string): boolean {
  return normaliseNumber(text, '.') !== null || normaliseNumber(text, ',') !== null;
}

/**
 * What one cell says about the decimal mark: "1.234,56", "12,5" and "0,125" mean a comma;
 * "1,234.56", "12.5" and "1,234,567" mean a point. "1,234" or "1.234" alone could be either: null.
 */
export function decimalEvidence(text: string): DecimalMark | null {
  const s = strip(text);
  if (!s) return null;
  const core = s.core.replace(/[   '’]/g, '');
  const dots = (core.match(/\./g) ?? []).length;
  const commas = (core.match(/,/g) ?? []).length;
  if (dots > 0 && commas > 0) return core.lastIndexOf(',') > core.lastIndexOf('.') ? ',' : '.';
  const mark = dots > 0 ? '.' : commas > 0 ? ',' : null;
  if (mark === null) return null;
  const other: DecimalMark = mark === '.' ? ',' : '.';
  // The same mark twice is a thousands separator.
  if (Math.max(dots, commas) > 1) return other;
  const [whole = '', frac = ''] = core.split(mark);
  if (frac.length !== 3 || whole.length > 3 || whole === '0' || whole === '') return mark;
  return null;
}

export interface NumberFormatGuess {
  decimal: DecimalMark | null;
  /** Cells that point to each mark. */
  point: number;
  comma: number;
}

/** Counts the evidence over many cells; null when it is tied (including no evidence at all). */
export function detectNumberFormat(samples: string[]): NumberFormatGuess {
  let point = 0;
  let comma = 0;
  for (const t of samples) {
    const e = decimalEvidence(t);
    if (e === '.') point++;
    else if (e === ',') comma++;
  }
  return { decimal: point === comma ? null : point > comma ? '.' : ',', point, comma };
}

/**
 * A number that a spreadsheet reads as a number and can't run as a formula: optional minus,
 * then only digits, separators and an optional percent. Kept as printed in the CSV.
 */
export function isPlainNumberText(text: string): boolean {
  return /^[-−]?\d[\d.,'’   ]*%?$/.test(text) && isNumber(text);
}
