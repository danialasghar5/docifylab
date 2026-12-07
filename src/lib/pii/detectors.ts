/**
 * Pattern detectors for likely personal data in plain text. Pure and unit-tested. Each detector
 * has one documented rule (see the page content for find-personal-data-in-pdf) and reports either
 * "checksum" (format and check digit both valid) or "format" (format only, no check digit exists).
 *
 * Text is a page's lines joined with "\n"; a tab marks a wide gap between runs on one line (a
 * column break), and numbers never run across a tab or a line break.
 */
import { abaValid, IBAN_LENGTHS, ibanValid, luhnValid, nhsValid } from './checksums.ts';

export const DETECTOR_IDS = [
  'email',
  'phone',
  'ssn',
  'uk-nino',
  'nhs',
  'card',
  'iban',
  'uk-bank',
  'aba',
  'dob',
  'ip',
  'passport',
  'uk-postcode',
  'us-zip4',
] as const;

export type DetectorId = (typeof DETECTOR_IDS)[number];

/** Format and check digit valid, or format only (the type has no check digit). */
export type Validation = 'checksum' | 'format';

export interface Match {
  type: DetectorId;
  /** What was found, e.g. "Phone number", "UK sort code", "IPv6 address". */
  label: string;
  /** Character offsets in the text. */
  start: number;
  end: number;
  /** The text as printed. */
  value: string;
  validation: Validation;
  /** One short sentence on why it matched. */
  reason: string;
  /** Labels of other types the same text also fits. */
  alsoFits?: string[];
}

type Found = Omit<Match, 'type' | 'alsoFits'>;
type Detector = (text: string) => Found[];

/** Characters looked back for a label such as "Sort code" or "Routing". */
const LABEL_WINDOW = 40;

const before = (text: string, start: number, n = LABEL_WINDOW) =>
  text.slice(Math.max(0, start - n), start);

function found(
  m: RegExpMatchArray | { index: number; 0: string },
  label: string,
  validation: Validation,
  reason: string,
  offset = 0,
): Found {
  const start = (m.index ?? 0) + offset;
  return { label, start, end: start + m[0].length, value: m[0], validation, reason };
}

// ------------------------------------------------------------------ email

const EMAIL =
  /(?<![\w.%+\-@])[A-Za-z0-9_%+-]+(?:\.[A-Za-z0-9_%+-]+)*@(?:[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\.)+[A-Za-z]{2,24}(?![\w@-]|\.[A-Za-z0-9])/g;

const email: Detector = (text) =>
  [...text.matchAll(EMAIL)].map((m) =>
    found(
      m,
      'Email address',
      'format',
      'name@domain, with a domain ending in a dot and 2–24 letters.',
    ),
  );

// ------------------------------------------------------------------ phone

const PHONE_LABEL =
  /\b(?:tel|telephone|phone|mobile|mob|cell|fax|call|contact|ph)\b\.?[^\n]{0,20}$/i;

/** Country calling codes: 1 and 7, the two-digit codes, and three-digit codes in the ITU zones that use them. */
const CC2 = new Set(
  '20 27 30 31 32 33 34 36 39 40 41 43 44 45 46 47 48 49 51 52 53 54 55 56 57 58 60 61 62 63 64 65 66 81 82 84 86 90 91 92 93 94 95 98'.split(
    ' ',
  ),
);
const CC3_ZONES = new Set(
  '21 22 23 24 25 26 29 35 37 38 42 50 59 67 68 69 85 87 88 96 97 99'.split(' '),
);

function countryCode(digits: string): string | null {
  if (digits.startsWith('1') || digits.startsWith('7')) return digits[0] as string;
  const two = digits.slice(0, 2);
  if (CC2.has(two)) return two;
  if (CC3_ZONES.has(two) && digits.length >= 3) return digits.slice(0, 3);
  return null;
}

/** NANP: NPA and NXX start 2–9, are not N11; the NPA's middle digit is not 9. */
function nanpValid(ten: string): boolean {
  if (!/^[2-9]\d{2}[2-9]\d{6}$/.test(ten)) return false;
  const npa = ten.slice(0, 3);
  const nxx = ten.slice(3, 6);
  return npa[1] !== '9' && npa.slice(1) !== '11' && nxx.slice(1) !== '11';
}

/** UK national number with its leading 0: 01 (10–11 digits), 02, 03, 07 (11 digits; not 070, not 076 except 07624). */
function ukKind(national: string): string | null {
  if (/^01\d{8,9}$/.test(national)) return 'UK geographic number (01)';
  if (/^02\d{9}$/.test(national)) return 'UK geographic number (02)';
  if (/^03\d{9}$/.test(national)) return 'UK non-geographic number (03)';
  if (/^07\d{9}$/.test(national)) {
    if (national[2] === '0') return null;
    if (national[2] === '6' && !national.startsWith('07624')) return null;
    return 'UK mobile number (07)';
  }
  return null;
}

interface Token {
  text: string;
  digits: string;
  paren: boolean;
  start: number;
  end: number;
}

const groupsOf = (tokens: Token[]) => tokens.map((t) => t.digits.length).join('-');

/** Why a run of digit groups is a phone number, or null when it is not one. */
function phoneReason(plus: boolean, tokens: Token[], labelled: boolean): string | null {
  const digits = tokens.map((t) => t.digits).join('');
  const grouped = tokens.length > 1;
  if (plus) {
    if (digits.length < 8 || digits.length > 15) return null;
    const cc = countryCode(digits);
    if (!cc || !tokens[0]?.digits.startsWith(cc)) return null;
    if (cc === '1') {
      const rest = tokens.slice(1).map((t) => t.digits.length);
      const ok = digits.length === 11 && nanpValid(digits.slice(1));
      const shape = rest.length === 0 || rest.join('-') === '3-3-4' || rest.join('-') === '10';
      return ok && (shape || tokens[0]?.digits.length === 11)
        ? 'US/Canada number (+1): valid area code and exchange.'
        : null;
    }
    if (cc === '44') {
      const national = `0${tokens
        .filter((t) => !(t.paren && t.digits === '0'))
        .map((t) => t.digits)
        .join('')
        .slice(2)}`;
      const kind = ukKind(national);
      return kind ? `${kind}, written with +44.` : null;
    }
    if (tokens.some((t) => t.paren && t.digits === '0')) return null;
    return `International number, country code +${cc}, ${digits.length} digits.`;
  }
  if (digits.startsWith('0')) {
    const kind = ukKind(digits);
    if (!kind || (!grouped && !labelled)) return null;
    return `${kind}, ${digits.length} digits.`;
  }
  const shape = groupsOf(tokens);
  const nanpShaped = shape === '3-3-4' || shape === '1-3-3-4' || (!grouped && labelled);
  if (!nanpShaped) return null;
  if (digits.length === 11 && digits.startsWith('1') && nanpValid(digits.slice(1)))
    return 'US/Canada (NANP) number: valid area code and exchange.';
  if (digits.length === 10 && nanpValid(digits))
    return 'US/Canada (NANP) number: valid area code and exchange.';
  return null;
}

const PHONE_CANDIDATE =
  /(?<![\w+@.,/\-£$€¥])(?:\+ ?)?\(?\d[\d ().-]{0,30}\d\)?(?![\w@%]|[.,/-]\d)/g;
const TOKEN = /\(\d+\)|\d+/g;

function phonesIn(base: number, candidate: string, plus: boolean, labelled: boolean): Found[] {
  const tokens: Token[] = [...candidate.matchAll(TOKEN)].map((m) => ({
    text: m[0],
    digits: m[0].replace(/\D/g, ''),
    paren: m[0].startsWith('('),
    start: m.index,
    end: m.index + m[0].length,
  }));
  const sepOk = (a: Token, b: Token) => {
    const sep = candidate.slice(a.end, b.start);
    if (sep === '') return a.paren || b.paren;
    return sep === ' ' || sep === '-' || sep === '.';
  };
  const search = (from: number, to: number): Found[] => {
    for (let len = to - from; len >= 1; len--) {
      for (let i = from; i + len <= to; i++) {
        const run = tokens.slice(i, i + len);
        if (!run.every((t, k) => k === 0 || sepOk(run[k - 1] as Token, t))) continue;
        const withPlus = plus && i === 0;
        const reason = phoneReason(withPlus, run, labelled);
        if (!reason) continue;
        const startAt = withPlus ? 0 : (run[0] as Token).start;
        const endAt = (run[run.length - 1] as Token).end;
        const value = candidate.slice(startAt, endAt);
        const hit: Found = {
          label: 'Phone number',
          start: base + startAt,
          end: base + endAt,
          value,
          validation: 'format',
          reason,
        };
        return [...search(from, i), hit, ...search(i + len, to)];
      }
    }
    return [];
  };
  return search(0, tokens.length);
}

const phone: Detector = (text) => {
  const out: Found[] = [];
  for (const m of text.matchAll(PHONE_CANDIDATE)) {
    const candidate = m[0];
    const labelled = PHONE_LABEL.test(before(text, m.index, 30));
    out.push(...phonesIn(m.index, candidate, candidate.startsWith('+'), labelled));
  }
  return out;
};

// ------------------------------------------------------------------ US SSN

const SSN = /(?<![\w\-.])(\d{3})([- ])(\d{2})\2(\d{4})(?![\w]|[-.]\d)/g;
const SSN_PLAIN = /(?<![\w\-.])\d{9}(?![\w]|[-.]\d)/g;
const SSN_LABEL = /\b(?:ssn|ss#|social security(?: number| no\.?| #)?)\b/i;
/** Numbers the SSA says were never valid (used in advertising). */
const SSN_VOID = new Set(['078051120', '219099999']);

function ssnIssuable(d: string): boolean {
  const area = d.slice(0, 3);
  return (
    area !== '000' &&
    area !== '666' &&
    area[0] !== '9' &&
    d.slice(3, 5) !== '00' &&
    d.slice(5) !== '0000' &&
    !SSN_VOID.has(d)
  );
}

const SSN_REASON =
  'AAA-GG-SSSS with area not 000, 666 or 900–999, group not 00 and serial not 0000 (SSA rules; there is no check digit).';

const ssn: Detector = (text) => {
  const out: Found[] = [];
  for (const m of text.matchAll(SSN)) {
    if (ssnIssuable(m[0].replace(/\D/g, '')))
      out.push(found(m, 'US Social Security number', 'format', SSN_REASON));
  }
  for (const m of text.matchAll(SSN_PLAIN)) {
    if (SSN_LABEL.test(before(text, m.index)) && ssnIssuable(m[0]))
      out.push(
        found(
          m,
          'US Social Security number',
          'format',
          `Nine digits after an SSN label. ${SSN_REASON}`,
        ),
      );
  }
  return out;
};

// ------------------------------------------------------------------ UK National Insurance number

const NINO = /(?<![A-Za-z0-9])([A-Z])([A-Z]) ?(\d{2}) ?(\d{2}) ?(\d{2}) ?([A-D])(?![A-Za-z0-9])/g;
const NINO_BAD_PREFIX = new Set(['BG', 'GB', 'KN', 'NK', 'NT', 'TN', 'ZZ']);

const ukNino: Detector = (text) =>
  [...text.matchAll(NINO)]
    .filter(
      ([, a = '', b = '']) =>
        !'DFIQUV'.includes(a) && !'DFIOQUV'.includes(b) && !NINO_BAD_PREFIX.has(a + b),
    )
    .map((m) =>
      found(
        m,
        'UK National Insurance number',
        'format',
        'Two letters, six digits, A–D; prefix allowed by HMRC rules (there is no check digit).',
      ),
    );

// ------------------------------------------------------------------ NHS number

const NHS = /(?<![\w\-.])(\d{3})([ -]?)(\d{3})\2(\d{4})(?![\w]|[-.]\d)/g;
const NHS_LABEL = /\bnhs\b|health and care (?:number|no)/i;

const nhs: Detector = (text) => {
  const out: Found[] = [];
  for (const m of text.matchAll(NHS)) {
    if (!nhsValid(m[0].replace(/\D/g, ''))) continue;
    const labelled = NHS_LABEL.test(before(text, m.index));
    if (labelled) {
      out.push(
        found(
          m,
          'NHS number',
          'checksum',
          'Ten digits after an NHS label; mod-11 check digit correct.',
        ),
      );
    } else if (m[2] === ' ') {
      out.push(
        found(
          m,
          'NHS number',
          'checksum',
          'Ten digits grouped 3 3 4, no NHS label nearby; mod-11 check digit correct.',
        ),
      );
    }
  }
  return out;
};

// ------------------------------------------------------------------ payment card

const CARD = /(?<![\w\-.])\d(?:[ -]?\d){12,18}(?![\w]|[-.]\d)/g;

function cardNetwork(d: string): string | null {
  const n = (k: number) => Number(d.slice(0, k));
  if (d.startsWith('4') && [13, 16, 19].includes(d.length)) return 'Visa';
  if (d.length === 16 && ((n(2) >= 51 && n(2) <= 55) || (n(4) >= 2221 && n(4) <= 2720)))
    return 'Mastercard';
  if (d.length === 15 && (n(2) === 34 || n(2) === 37)) return 'American Express';
  if (
    d.length >= 16 &&
    (n(4) === 6011 ||
      (n(3) >= 644 && n(3) <= 649) ||
      n(2) === 65 ||
      (n(6) >= 622126 && n(6) <= 622925))
  )
    return 'Discover';
  return null;
}

function cardGrouping(s: string): boolean {
  const seps = new Set(s.replace(/\d/g, ''));
  if (seps.size > 1) return false;
  if (seps.size === 0) return true;
  const g = s.split(/[ -]/).map((x) => x.length);
  const shape = g.join('-');
  if (shape === '4-6-5' || shape === '4-6-4') return true;
  const last = g[g.length - 1] as number;
  return g.slice(0, -1).every((x) => x === 4) && last >= 1 && last <= 4;
}

const card: Detector = (text) => {
  const out: Found[] = [];
  for (const m of text.matchAll(CARD)) {
    const d = m[0].replace(/\D/g, '');
    const network = cardNetwork(d);
    if (!network || !cardGrouping(m[0]) || !luhnValid(d)) continue;
    out.push(
      found(
        m,
        'Payment card number',
        'checksum',
        `${network} range, ${d.length} digits; Luhn check digit correct.`,
      ),
    );
  }
  return out;
};

// ------------------------------------------------------------------ IBAN

const IBAN_START = /(?<![A-Za-z0-9])([A-Z]{2})\d{2}/g;

const iban: Detector = (text) => {
  const out: Found[] = [];
  for (const m of text.matchAll(IBAN_START)) {
    const country = m[1] as string;
    const len = IBAN_LENGTHS[country];
    if (!len) continue;
    // Read groups after the country and check digits: all contiguous, or groups of 4 with single spaces.
    const rest = /^[A-Z0-9]*(?: [A-Z0-9]{1,4})*/.exec(text.slice(m.index + 4))?.[0] ?? '';
    const raw = text.slice(m.index, m.index + 4) + rest;
    const groups = raw.split(' ');
    let compact = '';
    let take = 0;
    let ok = false;
    for (const [i, g] of groups.entries()) {
      if (
        groups.length > 1 &&
        i < groups.length - 1 &&
        g.length !== 4 &&
        compact.length + g.length < len
      )
        break;
      compact += g;
      take += g.length + (i > 0 ? 1 : 0);
      if (compact.length === len) {
        ok = groups.length === 1 || g.length <= 4;
        break;
      }
      if (compact.length > len) break;
    }
    if (!ok || !ibanValid(compact)) continue;
    const value = raw.slice(0, take);
    out.push({
      label: 'IBAN',
      start: m.index,
      end: m.index + value.length,
      value,
      validation: 'checksum',
      reason: `${country} IBAN, ${len} characters (the length for ${country}); mod-97 remainder is 1.`,
    });
  }
  return out;
};

// ------------------------------------------------------------------ UK sort code and account number

const SORT_CODE = /(?<![\w\-.])(\d{2})([- ]?)(\d{2})\2(\d{2})(?![\w]|[-.]\d)/g;
const SORT_LABEL = /\bsort[ -]?code\b|\bs\/c\b/i;
const ACCOUNT = /(?<![\w\-.])\d{8}(?![\w]|[-.]\d)/g;

const ukBank: Detector = (text) => {
  const out: Found[] = [];
  const codes = [...text.matchAll(SORT_CODE)].filter((m) => SORT_LABEL.test(before(text, m.index)));
  for (const m of codes)
    out.push(
      found(
        m,
        'UK sort code',
        'format',
        'Six digits after the words "sort code" (no check digit is public).',
      ),
    );
  for (const m of text.matchAll(ACCOUNT)) {
    const near = codes.some((c) => Math.abs(c.index - m.index) <= 80);
    if (near)
      out.push(
        found(
          m,
          'UK account number',
          'format',
          'Eight digits within 80 characters of a sort code (format only).',
        ),
      );
  }
  return out;
};

// ------------------------------------------------------------------ ABA routing number

const NINE = /(?<![\w\-.])\d{9}(?![\w]|[-.]\d)/g;
const ABA_LABEL = /\b(?:routing|aba|rtn|transit)\b/i;

const aba: Detector = (text) =>
  [...text.matchAll(NINE)]
    .filter((m) => ABA_LABEL.test(before(text, m.index)) && abaValid(m[0]))
    .map((m) =>
      found(
        m,
        'US bank routing number (ABA)',
        'checksum',
        'Nine digits after a routing/ABA label; prefix in use and 3-7-1 checksum correct.',
      ),
    );

// ------------------------------------------------------------------ date of birth

const DOB_LABEL = /\b(?:date of birth|birth ?date|d\.? ?o\.? ?b\b\.?|born(?: on)?\b)/gi;
const MONTHS = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
const MONTH =
  '(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\\.?';
const DATE_FORMS: { re: RegExp; parts: (m: RegExpExecArray) => [number, number, number][] }[] = [
  {
    re: /(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)/,
    parts: (m) => [[Number(m[1]), Number(m[2]), Number(m[3])]],
  },
  {
    re: /(?<![\d./-])(\d{1,2})([/.-])(\d{1,2})\2(\d{4}|\d{2})(?![\d])/,
    parts: (m) => {
      const a = Number(m[1]);
      const b = Number(m[3]);
      const y = (m[4] ?? '').length === 2 ? 1900 + Number(m[4]) : Number(m[4]);
      return [
        [y, b, a],
        [y, a, b],
      ];
    },
  },
  {
    re: new RegExp(`(?<!\\d)(\\d{1,2})(?:st|nd|rd|th)? ${MONTH},? (\\d{4})(?!\\d)`, 'i'),
    parts: (m) => [[Number(m[3]), monthOf(m[2] ?? ''), Number(m[1])]],
  },
  {
    re: new RegExp(`\\b${MONTH} (\\d{1,2})(?:st|nd|rd|th)?,? (\\d{4})(?!\\d)`, 'i'),
    parts: (m) => [[Number(m[3]), monthOf(m[1] ?? ''), Number(m[2])]],
  },
];

function monthOf(name: string): number {
  return MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1;
}

function realDate([y, mo, d]: [number, number, number]): boolean {
  if (y < 1870 || y > 2100 || mo < 1 || mo > 12 || d < 1) return false;
  return d <= new Date(Date.UTC(y, mo, 0)).getUTCDate();
}

const dob: Detector = (text) => {
  const out: Found[] = [];
  for (const label of text.matchAll(DOB_LABEL)) {
    const from = label.index + label[0].length;
    const window = text.slice(from, from + 40);
    let best: { index: number; text: string } | null = null;
    for (const form of DATE_FORMS) {
      const m = form.re.exec(window);
      if (m && form.parts(m).some(realDate) && (!best || m.index < best.index))
        best = { index: m.index, text: m[0] };
    }
    if (!best) continue;
    out.push({
      label: 'Date of birth',
      start: from + best.index,
      end: from + best.index + best.text.length,
      value: best.text,
      validation: 'format',
      reason: `A real calendar date within 40 characters after "${label[0].trim()}".`,
    });
  }
  return out;
};

// ------------------------------------------------------------------ IP addresses

const IPV4 = /(?<![\w.])(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?![\w]|\.\d)/g;
const IPV6 = /(?<![\w:.])[0-9A-Fa-f]{0,4}(?::[0-9A-Fa-f]{0,4}){2,7}(?![\w:])/g;

function octetsOk(parts: string[]): boolean {
  return (
    parts.every((p) => Number(p) <= 255 && (p === '0' || !p.startsWith('0'))) &&
    !parts.every((p) => p.length === 1)
  );
}

export function ipv6Valid(s: string): boolean {
  const halves = s.split('::');
  if (halves.length > 2) return false;
  const groups = halves.flatMap((h) => (h === '' ? [] : h.split(':')));
  if (!groups.every((g) => /^[0-9A-Fa-f]{1,4}$/.test(g))) return false;
  if (halves.length === 2 ? groups.length > 7 : groups.length !== 8) return false;
  return groups.some((g) => g.length >= 3);
}

const ip: Detector = (text) => {
  const out: Found[] = [];
  for (const m of text.matchAll(IPV4)) {
    if (octetsOk(m.slice(1, 5) as string[]))
      out.push(
        found(
          m,
          'IPv4 address',
          'format',
          'Four numbers 0–255 without leading zeros (not all single digits).',
        ),
      );
  }
  for (const m of text.matchAll(IPV6)) {
    if (ipv6Valid(m[0]))
      out.push(
        found(
          m,
          'IPv6 address',
          'format',
          'Eight hex groups, or fewer with one "::" (RFC 4291 text form).',
        ),
      );
  }
  return out;
};

// ------------------------------------------------------------------ passport

const PASSPORT_LABEL = /\bpassport(?:\s*(?:no\.?|number|num\.?|#))?/gi;
const PASSPORT_VALUE = /(?<![A-Za-z0-9])(?=[A-Z]*\d)[A-Z0-9]{6,9}(?![A-Za-z0-9])/;

const passport: Detector = (text) => {
  const out: Found[] = [];
  for (const label of text.matchAll(PASSPORT_LABEL)) {
    const from = label.index + label[0].length;
    const m = PASSPORT_VALUE.exec(text.slice(from, from + 30));
    if (m)
      out.push(
        found(
          m,
          'Passport number',
          'format',
          '6–9 capital letters and digits (at least one digit) within 30 characters after "passport".',
          from,
        ),
      );
  }
  return out;
};

// ------------------------------------------------------------------ partial addresses

const POSTCODE = /(?<![A-Za-z0-9])([A-Z]{1,2}\d[A-Z\d]?) ?(\d[ABD-HJLNP-UW-Z]{2})(?![A-Za-z0-9])/g;

function outwardOk(o: string): boolean {
  return (
    /^[A-PR-UWYZ]\d{1,2}$/.test(o) ||
    /^[A-PR-UWYZ][A-HK-Y]\d{1,2}$/.test(o) ||
    /^[A-PR-UWYZ]\d[A-HJKPSTUW]$/.test(o) ||
    /^[A-PR-UWYZ][A-HK-Y]\d[ABEHMNPRVWXY]$/.test(o)
  );
}

const ukPostcode: Detector = (text) =>
  [...text.matchAll(POSTCODE)]
    .filter((m) => outwardOk(m[1] as string))
    .map((m) =>
      found(
        m,
        'UK postcode',
        'format',
        'UK postcode pattern (Royal Mail letter rules); format only.',
      ),
    );

const ZIP4 = /(?<![\w\-.])\d{5}-\d{4}(?![\w]|-\d)/g;

const usZip4: Detector = (text) =>
  [...text.matchAll(ZIP4)].map((m) =>
    found(m, 'US ZIP+4 code', 'format', 'Five digits, hyphen, four digits; format only.'),
  );

// ------------------------------------------------------------------ all together

const DETECTORS: Record<DetectorId, Detector> = {
  email,
  phone,
  ssn,
  'uk-nino': ukNino,
  nhs,
  card,
  iban,
  'uk-bank': ukBank,
  aba,
  dob,
  ip,
  passport,
  'uk-postcode': ukPostcode,
  'us-zip4': usZip4,
};

/** When two matches overlap, the earlier type here wins (checksum-validated and labelled types first). */
const PRIORITY: DetectorId[] = [
  'iban',
  'card',
  'nhs',
  'aba',
  'ssn',
  'uk-nino',
  'uk-bank',
  'passport',
  'dob',
  'email',
  'ip',
  'phone',
  'us-zip4',
  'uk-postcode',
];

/** Runs the chosen detectors; overlapping matches keep the higher-priority one, in text order. */
export function detect(text: string, types: readonly DetectorId[]): Match[] {
  const all: Match[] = [];
  for (const type of PRIORITY) {
    if (!types.includes(type)) continue;
    for (const f of DETECTORS[type](text)) all.push({ type, ...f });
  }
  const kept: Match[] = [];
  for (const m of all) {
    const clash = kept.find((k) => m.start < k.end && k.start < m.end);
    if (!clash) {
      kept.push(m);
    } else if (clash.label !== m.label && !clash.alsoFits?.includes(m.label)) {
      clash.alsoFits = [...(clash.alsoFits ?? []), m.label];
    }
  }
  return kept.sort((a, b) => a.start - b.start);
}
