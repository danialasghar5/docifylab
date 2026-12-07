/**
 * Date parsing for statements: numeric dates in either order, ISO dates, and dates with month
 * names ("03 Dec", "Dec 3, 2026"). Years can be missing; inferYear fills them from the
 * statement period.
 */

/** Which part of a numeric date comes first. */
export type DateOrder = 'MDY' | 'DMY';

export interface PartialDate {
  /** Null when the statement printed no year. */
  y: number | null;
  m: number;
  d: number;
}

export interface FullDate {
  y: number;
  m: number;
  d: number;
}

// English names plus common French, German, Spanish, Italian and Dutch abbreviations
// (accents removed). Looked up by the whole word, then its first four and three letters.
const MONTHS: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  sept: 9,
  oct: 10,
  nov: 11,
  dec: 12,
  janv: 1,
  ene: 1,
  gen: 1,
  fev: 2,
  fevr: 2,
  mrz: 3,
  mrt: 3,
  mars: 3,
  abr: 4,
  avr: 4,
  mai: 5,
  mei: 5,
  mag: 5,
  juin: 6,
  giu: 6,
  juil: 7,
  lug: 7,
  aout: 8,
  aou: 8,
  ago: 8,
  set: 9,
  okt: 10,
  ott: 10,
  dez: 12,
  dic: 12,
};

function monthNumber(word: string): number | null {
  const w = word.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\.$/, '');
  return MONTHS[w] ?? MONTHS[w.slice(0, 4)] ?? MONTHS[w.slice(0, 3)] ?? null;
}

const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

function valid(y: number | null, m: number, d: number): boolean {
  if (m < 1 || m > 12 || d < 1) return false;
  if (y !== null && m === 2) {
    const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
    return d <= (leap ? 29 : 28);
  }
  return d <= (DAYS_IN_MONTH[m - 1] as number);
}

function year(text: string | undefined): number | null {
  if (text === undefined) return null;
  const n = Number.parseInt(text, 10);
  return text.length === 2 ? 2000 + n : n;
}

const ORDINAL = '(?:st|nd|rd|th)?';
const WORD = '([A-Za-zÀ-ÿ]{3,9})\\.?';
const ISO = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/;
const NUMERIC = /^(\d{1,2})[./-](\d{1,2})(?:[./-](\d{4}|\d{2}))?\.?$/;
const DAY_MONTH = new RegExp(`^(\\d{1,2})${ORDINAL}[ .-]*${WORD}(?:[ ,.-]+(\\d{4}|\\d{2}))?$`);
const MONTH_DAY = new RegExp(`^${WORD}[ -]*(\\d{1,2})${ORDINAL}(?:,? +(\\d{4}|\\d{2}))?$`);

/** Parses one date cell. Numeric dates use `order`; null when the text is not a date. */
export function parseDate(text: string, order: DateOrder): PartialDate | null {
  const t = text.replace(/\s+/g, ' ').trim();
  const date = readDate(t, order);
  return date && valid(date.y, date.m, date.d) ? date : null;
}

function readDate(t: string, order: DateOrder): PartialDate | null {
  const iso = ISO.exec(t);
  if (iso) return { y: Number(iso[1]), m: Number(iso[2]), d: Number(iso[3]) };
  const num = NUMERIC.exec(t);
  if (num) {
    const a = Number(num[1]);
    const b = Number(num[2]);
    return order === 'MDY' ? { y: year(num[3]), m: a, d: b } : { y: year(num[3]), m: b, d: a };
  }
  const dm = DAY_MONTH.exec(t);
  if (dm) {
    const m = monthNumber(dm[2] ?? '');
    return m === null ? null : { y: year(dm[3]), m, d: Number(dm[1]) };
  }
  const md = MONTH_DAY.exec(t);
  if (md) {
    const m = monthNumber(md[1] ?? '');
    return m === null ? null : { y: year(md[3]), m, d: Number(md[2]) };
  }
  return null;
}

/** True when the text is a date in at least one order. */
export function looksLikeDate(text: string): boolean {
  return parseDate(text, 'DMY') !== null || parseDate(text, 'MDY') !== null;
}

/** Evidence for which part of a date comes first, with the first example of each kind. */
export interface DateOrderEvidence {
  /** Numeric dates whose first part is over 12 (day first), e.g. 31/12. */
  dmy: number;
  /** Numeric dates whose second part is over 12 (month first), e.g. 12/31. */
  mdy: number;
  /** Numeric dates written with dots. */
  dots: number;
  /** Month-name dates written day first, e.g. "3 Mar", "3rd March 2026". */
  dayName: number;
  /** Month-name dates written month first, e.g. "Mar 3", "March 3, 2026". */
  nameDay: number;
  examples: { dmy?: string; mdy?: string; dayName?: string; nameDay?: string };
}

/**
 * Order-independent evidence: a numeric date whose first part is over 12 means day first, and a
 * month name tells the order from where the day sits ("3 Mar" day first, "Mar 3" month first).
 */
export function dateOrderEvidence(texts: string[]): DateOrderEvidence {
  const ev: DateOrderEvidence = { dmy: 0, mdy: 0, dots: 0, dayName: 0, nameDay: 0, examples: {} };
  const add = (key: 'dmy' | 'mdy' | 'dayName' | 'nameDay', t: string) => {
    ev[key]++;
    ev.examples[key] ??= t;
  };
  for (const raw of texts) {
    const t = raw.replace(/\s+/g, ' ').trim();
    const r = NUMERIC.exec(t);
    if (r) {
      const a = Number(r[1]);
      const b = Number(r[2]);
      if (a > 12 && b <= 12) add('dmy', t);
      else if (b > 12 && a <= 12) add('mdy', t);
      if (t.includes('.')) ev.dots++;
      continue;
    }
    if (parseDate(t, 'DMY') === null) continue;
    const dm = DAY_MONTH.exec(t);
    if (dm && monthNumber(dm[2] ?? '') !== null) add('dayName', t);
    const md = MONTH_DAY.exec(t);
    if (md && monthNumber(md[1] ?? '') !== null) add('nameDay', t);
  }
  return ev;
}

/**
 * How many consecutive dates don't go backwards (allowing one year wrap, December to January).
 * Statements list transactions in date order, so the right reading of ambiguous dates scores higher.
 */
export function chronologyScore(dates: (PartialDate | null)[]): number {
  let score = 0;
  let wraps = 0;
  let prev: PartialDate | null = null;
  for (const d of dates) {
    if (!d) {
      score -= 1;
      continue;
    }
    if (prev) {
      const key = (x: PartialDate) => (x.y ?? 0) * 400 + x.m * 32 + x.d;
      if (key(d) >= key(prev)) score++;
      else if (prev.y === null && d.y === null && prev.m === 12 && d.m === 1 && wraps === 0) {
        wraps++;
        score++;
      }
    }
    prev = d;
  }
  return score;
}

const FULL_PATTERNS: {
  re: RegExp;
  read: (r: RegExpExecArray, order: DateOrder) => PartialDate | null;
}[] = [
  { re: /\b(\d{4})-(\d{1,2})-(\d{1,2})\b/g, read: (r) => parseDate(r[0], 'MDY') },
  { re: /\b\d{1,2}[./-]\d{1,2}[./-]\d{4}\b/g, read: (r, order) => parseDate(r[0], order) },
  {
    re: /\b\d{1,2}(?:st|nd|rd|th)?[ -][A-Za-zÀ-ÿ]{3,9}\.?,?[ -]\d{4}\b/g,
    read: (r, order) => parseDate(r[0].replace(',', ''), order),
  },
  {
    re: /\b[A-Za-zÀ-ÿ]{3,9}\.? \d{1,2}(?:st|nd|rd|th)?,? \d{4}\b/g,
    read: (r, order) => parseDate(r[0].replace(',', ''), order),
  },
];

/** Every date with a year found anywhere in a piece of text, e.g. a statement period line. */
export function findFullDates(text: string, order: DateOrder): FullDate[] {
  const out: FullDate[] = [];
  for (const { re, read } of FULL_PATTERNS) {
    for (const r of text.matchAll(re)) {
      const d = read(r as RegExpExecArray, order);
      if (d && d.y !== null && d.y >= 1990 && d.y <= 2100) out.push({ y: d.y, m: d.m, d: d.d });
    }
  }
  return out;
}

/** The latest of some dates, or null. */
export function latest(dates: FullDate[]): FullDate | null {
  let best: FullDate | null = null;
  for (const d of dates) {
    if (!best || d.y * 400 + d.m * 32 + d.d > best.y * 400 + best.m * 32 + best.d) best = d;
  }
  return best;
}

/**
 * Fills a missing year from the end of the statement period: months after the end month
 * belong to the year before (a December transaction on a statement ending in January).
 */
export function inferYear(date: PartialDate, periodEnd: FullDate | null): PartialDate {
  if (date.y !== null || !periodEnd) return date;
  return { ...date, y: date.m > periodEnd.m ? periodEnd.y - 1 : periodEnd.y };
}

/** "2026-12-03", or null without a year. */
export function isoDate(date: PartialDate): string | null {
  if (date.y === null) return null;
  return `${date.y}-${String(date.m).padStart(2, '0')}-${String(date.d).padStart(2, '0')}`;
}
