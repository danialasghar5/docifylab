import { PdfEngineError } from './errors.ts';

/** 1-based, inclusive. `start > end` never occurs in parser output. */
export interface PageRange {
  start: number;
  end: number;
}

function rangeError(message: string): PdfEngineError {
  return new PdfEngineError('INVALID_RANGE', message);
}

function pagesWord(n: number): string {
  return n === 1 ? '1 page' : `${n} pages`;
}

function parsePageNumber(raw: string, token: string, pageCount: number): number {
  const s = raw.trim().toLowerCase();
  if (s === 'last' || s === 'end') return pageCount;
  if (!/^\d+$/.test(s)) {
    throw rangeError(`"${token}" is not a page number or range. Use numbers like 1-3, 5, 8-.`);
  }
  const n = Number(s);
  if (n === 0) throw rangeError('Page numbers start at 1, so "0" is not a page.');
  if (n > pageCount) {
    throw rangeError(`Page ${n} is out of range. This PDF has ${pagesWord(pageCount)}.`);
  }
  return n;
}

/**
 * Detects the "every N" form (also "every N pages"). Returns N, or null if the input is not that form.
 */
export function parseEvery(input: string): number | null {
  const m = /^\s*every\s+(\S+)(?:\s+pages?)?\s*$/i.exec(input);
  if (!m) return null;
  const raw = m[1] ?? '';
  if (!/^\d+$/.test(raw) || Number(raw) < 1) {
    throw rangeError(
      `"every ${raw}" needs a whole number of pages of 1 or more, such as "every 2".`,
    );
  }
  return Number(raw);
}

/**
 * Parses a list such as `1-3, 5, 8-` or `-4, last` into ranges, in the order written.
 * Accepts commas or semicolons as separators, en/em dashes as range dashes, `last`/`end` as the
 * final page, open starts (`-4` = 1-4) and open ends (`8-` = 8 to last).
 * Also accepts `every N`, which expands to consecutive chunks of N pages.
 */
export function parsePageRanges(input: string, pageCount: number): PageRange[] {
  if (!Number.isInteger(pageCount) || pageCount < 1) {
    throw rangeError('This PDF has no pages.');
  }
  const every = parseEvery(input);
  if (every !== null) {
    const out: PageRange[] = [];
    for (let s = 1; s <= pageCount; s += every) {
      out.push({ start: s, end: Math.min(pageCount, s + every - 1) });
    }
    return out;
  }
  const normalised = input.replace(/[–—−]/g, '-');
  if (normalised.trim() === '') throw rangeError('Enter at least one page or range, such as 1-3.');
  const tokens = normalised.split(/[,;]/);
  const out: PageRange[] = [];
  for (const rawToken of tokens) {
    const token = rawToken.trim();
    if (token === '') {
      throw rangeError('There is an empty item in the list. Remove the extra comma.');
    }
    if (/^every\b/i.test(token)) {
      throw rangeError('"every N" must be used on its own, without other ranges.');
    }
    const dash = token.indexOf('-');
    if (dash === -1) {
      const n = parsePageNumber(token, token, pageCount);
      out.push({ start: n, end: n });
      continue;
    }
    if (token.indexOf('-', dash + 1) !== -1) {
      throw rangeError(
        `"${token}" has more than one dash. Write a range as start-end, such as 2-6.`,
      );
    }
    const left = token.slice(0, dash).trim();
    const right = token.slice(dash + 1).trim();
    if (left === '' && right === '') {
      throw rangeError('"-" on its own is not a range. Write a range as start-end, such as 2-6.');
    }
    const start = left === '' ? 1 : parsePageNumber(left, token, pageCount);
    const end = right === '' ? pageCount : parsePageNumber(right, token, pageCount);
    if (start > end) {
      throw rangeError(`The range ${start}-${end} runs backwards. Write it as ${end}-${start}.`);
    }
    out.push({ start, end });
  }
  return out;
}

export function expandRanges(ranges: PageRange[]): number[] {
  const out: number[] = [];
  for (const r of ranges) for (let p = r.start; p <= r.end; p++) out.push(p);
  return out;
}

/**
 * Parses a selection into a flat list of 1-based page numbers, in the order written.
 * Duplicates are an error unless `allowDuplicates` is set.
 */
export function parsePageSelection(
  input: string,
  pageCount: number,
  opts: { allowDuplicates?: boolean } = {},
): number[] {
  const pages = expandRanges(parsePageRanges(input, pageCount));
  if (!opts.allowDuplicates) {
    const seen = new Set<number>();
    for (const p of pages) {
      if (seen.has(p)) throw rangeError(`Page ${p} is listed more than once.`);
      seen.add(p);
    }
  }
  return pages;
}

/** Accepts either a range string or an explicit list of 1-based page numbers and validates it. */
export function resolvePages(
  sel: string | number[] | undefined,
  pageCount: number,
  opts: { allowDuplicates?: boolean } = {},
): number[] {
  if (sel === undefined) return Array.from({ length: pageCount }, (_, i) => i + 1);
  if (typeof sel === 'string') return parsePageSelection(sel, pageCount, opts);
  if (sel.length === 0) throw rangeError('Select at least one page.');
  const seen = new Set<number>();
  for (const p of sel) {
    if (!Number.isInteger(p) || p < 1) throw rangeError(`${p} is not a valid page number.`);
    if (p > pageCount) {
      throw rangeError(`Page ${p} is out of range. This PDF has ${pagesWord(pageCount)}.`);
    }
    if (!opts.allowDuplicates && seen.has(p)) {
      throw rangeError(`Page ${p} is listed more than once.`);
    }
    seen.add(p);
  }
  return [...sel];
}

/** Formats page numbers compactly, e.g. [1,2,3,5,8,9] -> "1-3, 5, 8-9". */
export function formatPageList(pages: number[]): string {
  const parts: string[] = [];
  let i = 0;
  while (i < pages.length) {
    const start = pages[i] as number;
    let end = start;
    while (i + 1 < pages.length && pages[i + 1] === end + 1) {
      end++;
      i++;
    }
    parts.push(start === end ? `${start}` : `${start}-${end}`);
    i++;
  }
  return parts.join(', ');
}
