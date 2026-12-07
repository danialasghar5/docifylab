/**
 * Money parsing for statements. Amounts are kept as integer minor units (cents, pence),
 * never floats: "1,234.56" becomes 123456.
 */

/** The character that separates whole units from cents. */
export type DecimalMark = '.' | ',';

export interface ParsedAmount {
  /** Absolute value in minor units. */
  cents: number;
  /** Written as negative: -12.50, (12.50), 12.50-, −12.50. */
  negative: boolean;
  /** A DR / CR suffix, when printed. */
  marker: 'DR' | 'CR' | null;
}

// Longest first, so "US$" is removed before "$". Exported for other number parsers (tables).
export const CURRENCY =
  /(?:US|CA|AU|NZ|HK|SG|A|C|S)\$|[$£€¥₹]|(?<![A-Za-z])(?:USD|GBP|EUR|CAD|AUD|NZD|CHF|SEK|NOK|DKK|PLN|CZK|HUF|JPY|ZAR|INR|SGD|HKD)(?![A-Za-z])/gi;

const DOT_NUMBER = /^(\d{1,3}(?:[, \u00a0\u202f]\d{3})+|\d+)(?:\.(\d{1,2}))?$/;
const COMMA_NUMBER = /^(\d{1,3}(?:[. \u00a0\u202f'’]\d{3})+|\d+)(?:,(\d{1,2}))?$/;

/**
 * Parses one printed amount. Accepts currency symbols and ISO codes, thousands separators,
 * and the usual ways of writing a negative or a debit/credit. Returns null when the text
 * is not an amount.
 */
export function parseAmount(text: string, decimal: DecimalMark = '.'): ParsedAmount | null {
  let s = text.replace(/\s+/g, ' ').trim();
  if (s === '') return null;
  let marker: ParsedAmount['marker'] = null;
  const m = /(?<![A-Za-z])(DR|CR)\.?$/i.exec(s);
  if (m) {
    marker = m[1]!.toUpperCase() as 'DR' | 'CR';
    s = s.slice(0, m.index).trim();
  }
  s = s.replace(CURRENCY, '').trim();
  let negative = false;
  const paren = /^\((.*)\)$/.exec(s);
  if (paren) {
    negative = true;
    s = paren[1]!.replace(CURRENCY, '').trim();
  }
  if (/^[-−–]/.test(s)) {
    negative = true;
    s = s.slice(1).trim();
  } else if (s.startsWith('+')) {
    s = s.slice(1).trim();
  }
  if (/[-−–]$/.test(s)) {
    negative = true;
    s = s.slice(0, -1).trim();
  }
  s = s.replace(CURRENCY, '').trim();
  const n = (decimal === '.' ? DOT_NUMBER : COMMA_NUMBER).exec(s);
  if (!n) return null;
  const whole = Number.parseInt(n[1]!.replace(/\D/g, ''), 10);
  const frac = n[2] === undefined ? 0 : Number.parseInt(n[2].padEnd(2, '0'), 10);
  const cents = whole * 100 + frac;
  if (!Number.isSafeInteger(cents)) return null;
  return { cents, negative: negative && cents !== 0, marker };
}

/** True when the text parses as an amount with either decimal mark. */
export function looksLikeAmount(text: string): boolean {
  return parseAmount(text, '.') !== null || parseAmount(text, ',') !== null;
}

/**
 * Guesses the decimal mark from printed amounts: "1.234,56" and "12,50" mean a comma;
 * "1,234.56" and "12.50" mean a point. Null when the samples don't say.
 */
export function detectDecimalMark(samples: string[]): DecimalMark | null {
  let comma = 0;
  let dot = 0;
  for (const raw of samples) {
    const s = raw
      .replace(/(?<![A-Za-z])(DR|CR)\.?$/i, '')
      .trim()
      .replace(/[-)]+$/, '');
    if (/\d,\d{2}$/.test(s) && !/,\d{3}[.,]/.test(s)) comma++;
    else if (/\d\.\d{2}$/.test(s) && !/\.\d{3}[.,]/.test(s)) dot++;
  }
  if (comma === dot) return null;
  return comma > dot ? ',' : '.';
}

/**
 * Formats minor units as a plain decimal string: 123456 → "1234.56", -50 → "-0.50".
 * With `group`, adds thousands separators for display: "1,234.56".
 */
export function formatCents(cents: number, opts: { group?: boolean } = {}): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  let whole = String(Math.trunc(abs / 100));
  if (opts.group) whole = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${sign}${whole}.${String(abs % 100).padStart(2, '0')}`;
}
