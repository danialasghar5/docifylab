/**
 * Heuristic field parsing for one reference string.
 * Handles APA/Harvard (author-date), IEEE, MLA and Vancouver layouts well enough to
 * build a search query and score candidates. It does not need to be perfect:
 * resolution compares against the raw string as a fallback.
 */
import type { ParsedReference, PersonName, ReferenceKind } from './types';

// ---------------------------------------------------------------- DOI

const DOI_PREFIX_RE = /(?:https?:\/\/)?(?:dx\.)?doi\.org\/|\bdoi\s*:\s*|\bdoi\s+(?=10\.)/gi;
const DOI_RE = /\b(10\.\d{4,9}\/[^\s"<>]+)/i;

/** Remove trailing punctuation and unbalanced closing brackets from a DOI or URL. */
function trimTrailing(s: string): string {
  let out = s;
  for (;;) {
    const before = out;
    out = out.replace(/[.,;:'"’”>]+$/, '');
    for (const [open, close] of [
      ['(', ')'],
      ['[', ']'],
      ['{', '}'],
    ] as const) {
      if (out.endsWith(close)) {
        const opens = out.split(open).length - 1;
        const closes = out.split(close).length - 1;
        if (closes > opens) out = out.slice(0, -1);
      }
    }
    if (out === before) return out;
  }
}

/**
 * Find a DOI in text. Accepts bare DOIs, "doi:" prefixes and doi.org URLs (http/https, dx.).
 * Returns the DOI lower-cased (DOIs are case-insensitive) without trailing punctuation.
 */
export function findDoi(text: string): string | undefined {
  // Undo URL-encoding in doi.org links, e.g. 10.1002%2Fabc.
  let t = text.replace(/(doi\.org\/10\.\d{4,9})%2F/gi, '$1/');
  t = t.replace(DOI_PREFIX_RE, ' ');
  const m = DOI_RE.exec(t);
  if (!m?.[1]) return undefined;
  let doi = m[1];
  if (/%[0-9a-f]{2}/i.test(doi)) {
    try {
      doi = decodeURIComponent(doi);
    } catch {
      /* keep as is */
    }
  }
  doi = trimTrailing(doi);
  return doi.length > 8 ? doi.toLowerCase() : undefined;
}

/** Normalize a DOI from any form (URL, "doi:", mixed case). */
export function normalizeDoi(doi: string): string | undefined {
  return findDoi(doi);
}

// ---------------------------------------------------------------- helpers

const YEAR = '(1[5-9]\\d{2}|20\\d{2})';

function stripDoiAndUrls(s: string): string {
  return s
    .replace(/(?:https?:\/\/|www\.)\S+/gi, ' ')
    .replace(/\bdoi\s*:\s*\S+/gi, ' ')
    .replace(/\b10\.\d{4,9}\/\S+/g, ' ');
}

function clean(s: string | undefined): string | undefined {
  if (!s) return undefined;
  const t = s
    .replace(/\s+/g, ' ')
    .replace(/^[\s,.;:“”"'‘’]+|[\s,.;:“”"'‘’]+$/g, '')
    .trim();
  return t || undefined;
}

// ---------------------------------------------------------------- names

const INITIALS_RE = /^(?:\p{Lu}\p{Ll}?\.?[\s-]*){1,4}$/u;

function isInitials(s: string): boolean {
  return INITIALS_RE.test(s.trim()) && s.trim().length <= 12;
}

function cleanName(s: string): string {
  return s.replace(/[*†‡]/g, '').replace(/\s+/g, ' ').trim();
}

/**
 * Parse an author list in the common formats:
 * "Smith, J. A., Jones, B., & Lee, C." (APA), "J. A. Smith, B. Jones, and C. Lee" (IEEE),
 * "Smith JA, Jones B, Lee C" (Vancouver), "Smith, John, and Jane Doe" (MLA).
 */
export function parseAuthors(input: string): { authors: PersonName[]; etAl: boolean } {
  let s = input.trim();
  let etAl = false;
  if (/\bet\s*al\.?|\band others\b|…|\.\.\./i.test(s)) {
    etAl = true;
    s = s.replace(/,?\s*(?:et\s*al\.?|and others|…|\.\.\.).*$/i, '');
  }
  s = s.replace(/\s*(?:\(eds?\.?\)|\(ed(?:itor)?s?\.?\)|,?\s*eds?\.)\s*$/i, '');
  // Unify separators: "&", " and ", ";" become commas.
  const parts = s
    .replace(/\s*(?:&|\band\b|;)\s*/g, ', ')
    .split(/\s*,\s*/)
    .map(cleanName)
    .filter(Boolean);

  const authors: PersonName[] = [];
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i] as string;
    const next = parts[i + 1];
    // "Smith, J. A." -> family + initials
    if (
      next !== undefined &&
      !/\s/.test(part.replace(/^(?:van|von|de|der|den|da|di|du|le|la|del|dos)\s+/gi, '')) &&
      isInitials(next)
    ) {
      authors.push({ family: part, given: next });
      i++;
      continue;
    }
    // MLA first author "Smith, John" — single word followed by a single given-name word, only at the start.
    if (
      i === 0 &&
      next !== undefined &&
      /^\p{Lu}[\p{L}'’-]+$/u.test(part) &&
      /^\p{Lu}[\p{Ll}'’-]+(?: \p{Lu}\.)?$/u.test(next) &&
      parts.length <= 3
    ) {
      authors.push({ family: part, given: next });
      i++;
      continue;
    }
    // "J. A. Smith" -> initials then family
    const ieee = /^((?:\p{Lu}\p{Ll}?\.[\s-]*)+)\s*(.+)$/u.exec(part);
    if (ieee?.[1] && ieee[2]) {
      authors.push({ family: ieee[2].trim(), given: ieee[1].trim() });
      continue;
    }
    // "Smith JA" (Vancouver)
    const van = /^(.+?)\s+(\p{Lu}{1,3})\.?$/u.exec(part);
    if (van?.[1] && van[2]) {
      authors.push({ family: van[1], given: van[2] });
      continue;
    }
    // "Jane Doe" -> last word is family
    const words = part.split(' ');
    if (words.length >= 2 && words.length <= 4) {
      authors.push({
        family: words[words.length - 1] as string,
        given: words.slice(0, -1).join(' '),
      });
      continue;
    }
    if (part.length > 1) authors.push({ family: part });
  }
  return { authors, etAl };
}

// ---------------------------------------------------------------- kind

export function guessKind(raw: string): ReferenceKind {
  const s = raw.toLowerCase();
  if (
    /\b(ph\.?\s?d\.?|doctoral|master'?s|m\.?phil\.?|msc)\b.*\b(thesis|dissertation)\b|\b(thesis|dissertation)\b/.test(
      s,
    )
  )
    return 'thesis';
  if (
    /\bin\s+(?:proc\.|proceedings)|\bproceedings of\b|\bconference\b|\bsymposium\b|\bworkshop\b/.test(
      s,
    )
  )
    return 'conference';
  if (/\bin\s+[^.]{0,120}\(eds?\.?\)|\(eds?\.\)|\bin:\s|\bchapter\b/.test(s)) return 'chapter';
  if (/\btechnical report\b|\bworking paper\b|\breport no\.|\btech\. rep\./.test(s))
    return 'report';
  if (
    /\b(press|publishers?|publishing|verlag|books|edition|ed\.\)|isbn)\b|\b\d+(st|nd|rd|th) ed\b/.test(
      s,
    )
  )
    return 'book';
  if (
    /\bretrieved from\b|\baccessed\b|\bavailable (?:at|from)\b|\[online\]/.test(s) &&
    !findDoi(raw)
  )
    return 'web';
  if (/\bvol\.|\b\d+\s*\(\d+\)|;\s*\d+(\(\d+\))?:|\bjournal\b|\bpp?\.\s*\d/.test(s) || findDoi(raw))
    return 'article';
  return 'unknown';
}

// ---------------------------------------------------------------- main parse

interface Split {
  authors?: string;
  title?: string;
  rest?: string;
}

/** APA / Harvard: "Authors (2020[a]). Title. Container, 12(3), 45–67." */
function splitAuthorDate(s: string): Split | undefined {
  const m = new RegExp(`^(.*?),?\\s*\\((${YEAR}[a-z]?|n\\.d\\.)(?:,[^)]*)?\\)[.,]?\\s*(.*)$`).exec(
    s,
  );
  if (!m) return undefined;
  const after = m[4] ?? '';
  // Title ends at the first sentence break followed by a capital, digit or "In".
  const t = /^(.+?[.?!])\s+(?=[\p{Lu}\d[(]|In\s)/u.exec(after);
  return {
    authors: m[1],
    title: t ? t[1] : after,
    rest: t ? after.slice(t[0].length) : '',
  };
}

/** IEEE / MLA / Chicago: title in quotation marks. */
function splitQuoted(s: string): Split | undefined {
  const m = /^(.*?)[,.]?\s*[“"]([^”"]{3,})[”"]\s*,?\s*(.*)$/u.exec(s);
  if (!m) return undefined;
  return { authors: m[1], title: m[2], rest: m[3] };
}

/** Vancouver and other dot-separated layouts: "Authors. Title. Container. 2020;12(3):45-67." */
function splitDotted(s: string): Split {
  // Sentence split that avoids breaking on initials ("J." or "JA.") and abbreviations like "vol.".
  const segs: string[] = [];
  let buf = '';
  const tokens = s.split(/(?<=\.)\s+/);
  for (const tok of tokens) {
    buf = buf ? `${buf} ${tok}` : tok;
    const lastWord = buf.slice(buf.lastIndexOf(' ') + 1);
    const isAbbrev = /^(?:\p{Lu}{1,3}|\p{Lu}\p{Ll}?|vol|no|pp|ed|eds|al|Jr|St|Dr)\.$/u.test(
      lastWord,
    );
    // "et al." closes a Vancouver author list, so it ends the segment.
    if (!isAbbrev || /\bet al\.$/.test(buf)) {
      segs.push(buf);
      buf = '';
    }
  }
  if (buf) segs.push(buf);
  // Vancouver authors segment ends with initials, so the abbreviation rule may glue author+title; split on "AB. Title".
  if (segs.length > 0) {
    const first = segs[0] as string;
    const glued = /^(.*?\b\p{Lu}{1,3})\.\s+(\p{Lu}.*)$/u.exec(first);
    if (glued?.[1] && glued[2] && /,/.test(glued[1])) segs.splice(0, 1, `${glued[1]}.`, glued[2]);
  }
  return { authors: segs[0], title: segs[1], rest: segs.slice(2).join(' ') };
}

function parseLocators(rest: string, out: ParsedReference) {
  const r = stripDoiAndUrls(rest);
  const vol = /\bvol(?:ume)?\.?\s*(\d+[A-Za-z]?)/i.exec(r);
  const no = /\b(?:no|issue|iss)\.?\s*(\d+[A-Za-z-]*)/i.exec(r);
  const pp = /\bpp?\.?\s*([A-Za-z]?\d+(?:\s*[-–—]\s*[A-Za-z]?\d+)?)/i.exec(r);
  if (vol?.[1]) out.volume = vol[1];
  if (no?.[1]) out.issue = no[1];
  if (pp?.[1]) out.pages = pp[1].replace(/\s*[-–—]\s*/, '–');
  // Vancouver: ";12(3):45-67"
  const van = /;\s*(\d+)\s*(?:\(([^)]+)\))?\s*:\s*([A-Za-z]?\d+(?:\s*[-–—]\s*[A-Za-z]?\d+)?)/.exec(
    r,
  );
  if (van) {
    out.volume ??= van[1];
    if (van[2]) out.issue ??= van[2];
    if (van[3]) out.pages ??= van[3].replace(/\s*[-–—]\s*/, '–');
  }
  // APA: "Container, 12(3), 45–67" or "12, 45–67"
  const apa =
    /,\s*(\d+)\s*(?:\(([^)]+)\))?\s*,\s*([A-Za-z]?\d+(?:\s*[-–—]\s*[A-Za-z]?\d+)?)\b/.exec(r);
  if (apa) {
    out.volume ??= apa[1];
    if (apa[2]) out.issue ??= apa[2];
    if (apa[3]) out.pages ??= apa[3].replace(/\s*[-–—]\s*/, '–');
  }
}

function parseContainer(rest: string): string | undefined {
  let r = stripDoiAndUrls(rest).trim();
  r = r.replace(/^in:?\s+/i, '');
  // Up to the first locator.
  const cut = r.search(
    new RegExp(
      `,\\s*(?:vol|no|pp?)\\.|,\\s*\\d+\\s*(?:\\(|,)|\\.\\s*${YEAR}\\s*[;:]|[.,]\\s*${YEAR}\\b|;\\s*\\d|,\\s*\\d+\\s*$|\\.\\s*$`,
      'i',
    ),
  );
  const c = clean(cut >= 0 ? r.slice(0, cut) : r);
  if (!c || c.length < 2 || /^\d/.test(c)) return undefined;
  return c.length > 200 ? undefined : c;
}

function findYear(s: string): number | undefined {
  const t = stripDoiAndUrls(s);
  const paren = new RegExp(`\\(${YEAR}[a-z]?(?:,[^)]*)?\\)`).exec(t);
  if (paren?.[1]) return Number(paren[1]);
  // Prefer years not inside a page range or volume, e.g. "2020;" or ", 2020." or "2020 Mar".
  const all = [...t.matchAll(new RegExp(`(?<![\\d–-])${YEAR}[a-z]?(?![\\d–-])`, 'g'))];
  const m = all[0];
  return m?.[1] ? Number(m[1]) : undefined;
}

/** Parse one reference string into fields. */
export function parseReference(raw: string): ParsedReference {
  const text = raw
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\s*(?:\[\d+\]|\d{1,4}[.)])\s+/, '');
  const out: ParsedReference = { raw: text, authors: [], kind: guessKind(text) };

  const doi = findDoi(text);
  if (doi) out.doi = doi;
  const url = /(?:https?:\/\/|www\.)\S+/i.exec(
    text.replace(/https?:\/\/(?:dx\.)?doi\.org\/\S+/gi, ' '),
  );
  if (url) out.url = trimTrailing(url[0]);
  const year = findYear(text);
  if (year) out.year = year;

  const noLinks = stripDoiAndUrls(text)
    .replace(/\s*(?:Retrieved from|Available (?:at|from)|Accessed)\b.*$/i, '')
    .trim();
  const split = splitQuoted(noLinks) ?? splitAuthorDate(noLinks) ?? splitDotted(noLinks);

  if (split.authors) {
    const { authors, etAl } = parseAuthors(split.authors);
    out.authors = authors;
    if (etAl) out.etAl = true;
  }
  const title = clean(split.title?.replace(/\s*\[[^\]]*\]\s*$/, ''));
  if (title && title.length > 3) out.title = title;
  if (split.rest) {
    const container = parseContainer(split.rest);
    if (container && out.kind !== 'book' && out.kind !== 'thesis') out.container = container;
    if (container && (out.kind === 'book' || out.kind === 'thesis')) out.publisher = container;
    parseLocators(split.rest, out);
  }
  return out;
}
