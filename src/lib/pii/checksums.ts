/**
 * Check-digit algorithms used by the personal data finder. Pure; each has a "steps" variant that
 * returns the intermediate numbers so the page's worked examples come from the same code.
 */

const digitsOf = (s: string) => [...s].map(Number);

export interface LuhnSteps {
  /** Digits after doubling every second digit from the right (minus 9 when over 9). */
  transformed: number[];
  sum: number;
  valid: boolean;
}

/** Luhn (mod 10): payment card numbers. */
export function luhnSteps(number: string): LuhnSteps {
  const d = digitsOf(number);
  const transformed = d.map((v, i) => {
    if ((d.length - 1 - i) % 2 === 0) return v;
    const twice = v * 2;
    return twice > 9 ? twice - 9 : twice;
  });
  const sum = transformed.reduce((a, b) => a + b, 0);
  return { transformed, sum, valid: d.length > 1 && sum % 10 === 0 };
}

export const luhnValid = (number: string): boolean =>
  /^\d+$/.test(number) && luhnSteps(number).valid;

export interface NhsSteps {
  products: number[];
  sum: number;
  remainder: number;
  /** 11 − remainder, with 11 → 0; null when it would be 10 (no valid number). */
  check: number | null;
}

/** NHS number: weights 10..2 on the first nine digits, check = 11 − (sum mod 11). */
export function nhsSteps(number: string): NhsSteps {
  const d = digitsOf(number.slice(0, 9));
  const products = d.map((v, i) => v * (10 - i));
  const sum = products.reduce((a, b) => a + b, 0);
  const remainder = sum % 11;
  const raw = 11 - remainder;
  return { products, sum, remainder, check: raw === 11 ? 0 : raw === 10 ? null : raw };
}

/** The check digit for nine digits, or null when no check digit makes a valid number. */
export const nhsCheckDigit = (nine: string): number | null => nhsSteps(nine).check;

export function nhsValid(number: string): boolean {
  if (!/^\d{10}$/.test(number)) return false;
  const check = nhsCheckDigit(number);
  return check !== null && check === Number(number[9]);
}

/**
 * IBAN lengths by country (ISO 13616 registry): every EU/EEA country, the UK, Switzerland and
 * the European microstates, plus other countries commonly seen in European paperwork.
 */
export const IBAN_LENGTHS: Readonly<Record<string, number>> = {
  AD: 24,
  AT: 20,
  BE: 16,
  BG: 22,
  CH: 21,
  CY: 28,
  CZ: 24,
  DE: 22,
  DK: 18,
  EE: 20,
  ES: 24,
  FI: 18,
  FO: 18,
  FR: 27,
  GB: 22,
  GI: 23,
  GL: 18,
  GR: 27,
  HR: 21,
  HU: 28,
  IE: 22,
  IS: 26,
  IT: 27,
  LI: 21,
  LT: 20,
  LU: 20,
  LV: 21,
  MC: 27,
  MT: 31,
  NL: 18,
  NO: 15,
  PL: 28,
  PT: 25,
  RO: 24,
  SE: 24,
  SI: 19,
  SK: 24,
  SM: 27,
  VA: 22,
  AE: 23,
  AL: 28,
  BA: 20,
  BH: 22,
  BR: 29,
  EG: 29,
  GE: 22,
  IL: 23,
  JO: 30,
  KW: 30,
  KZ: 20,
  LB: 28,
  MD: 24,
  ME: 22,
  MK: 19,
  MU: 30,
  PK: 24,
  QA: 29,
  RS: 22,
  SA: 24,
  TR: 26,
  UA: 29,
  XK: 20,
};

export interface IbanSteps {
  /** First four characters moved to the end. */
  rearranged: string;
  /** Letters replaced by numbers (A = 10 … Z = 35). */
  numeric: string;
  remainder: number;
}

/** ISO 7064 mod 97-10 on an IBAN without spaces. */
export function ibanSteps(iban: string): IbanSteps {
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  const numeric = [...rearranged]
    .map((c) => (/[A-Z]/.test(c) ? String(c.charCodeAt(0) - 55) : c))
    .join('');
  let remainder = 0;
  for (const c of numeric) remainder = (remainder * 10 + Number(c)) % 97;
  return { rearranged, numeric, remainder };
}

/** Country known, length right for the country, and mod 97 = 1. */
export function ibanValid(iban: string): boolean {
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]+$/.test(iban)) return false;
  const len = IBAN_LENGTHS[iban.slice(0, 2)];
  return len === iban.length && ibanSteps(iban).remainder === 1;
}

/** ABA routing number prefixes in use: 00–12, 21–32, 61–72, 80. */
export function abaPrefixValid(number: string): boolean {
  const p = Number(number.slice(0, 2));
  return p <= 12 || (p >= 21 && p <= 32) || (p >= 61 && p <= 72) || p === 80;
}

/** 3·(d1+d4+d7) + 7·(d2+d5+d8) + (d3+d6+d9). */
export function abaSum(number: string): number {
  const d = digitsOf(number);
  let sum = 0;
  for (let i = 0; i < 9; i++) sum += (d[i] as number) * ([3, 7, 1][i % 3] as number);
  return sum;
}

export function abaValid(number: string): boolean {
  return /^\d{9}$/.test(number) && abaPrefixValid(number) && abaSum(number) % 10 === 0;
}
