/**
 * Pure helpers for the Research Lab reference tools (check, extract, PDF to
 * BibTeX, convert). No DOM here, so everything is unit-tested in Node.
 * The DOM side lives in ./references-ui.ts.
 */
import {
  type CheckResult,
  type CslItem,
  type DiffField,
  type ExtractedReference,
  extractReferences,
  type FetchLike,
  formatReferences,
  getEntries,
  type PersonName,
  parsedToCsl,
  parseReference,
  ReferenceChecker,
  type ResolveConfig,
  resultToCsl,
  type StyleId,
  toBibtex,
  toRis,
  type Verdict,
} from '../research';

// ---------------------------------------------------------------- entries

/** Split pasted text (or text we wrote back into the box) into entries. */
export function readEntries(text: string): ExtractedReference[] {
  if (!text.trim()) return [];
  return getEntries(text, { mode: 'list' });
}

/**
 * Find the reference section in a PDF's page texts. Returns no entries when
 * there is no References or Bibliography heading, so a whole paper is never
 * mistaken for a list.
 */
export function entriesFromPages(pages: string[]): ExtractedReference[] {
  return extractReferences(pages, { requireHeading: true }).entries;
}

/** Write entries back as a numbered list that readEntries splits the same way. */
export function entriesToText(entries: { text: string }[]): string {
  return entries.map((e, i) => `[${i + 1}] ${e.text.replace(/\s+/g, ' ').trim()}`).join('\n');
}

// ---------------------------------------------------------------- results

export const VERDICT_LABEL: Record<Verdict, string> = {
  matched: 'Matched',
  mismatch: 'Details differ',
  'not-found': 'Not found',
  unchecked: "Couldn't check",
};

/** Colour token for each verdict; always shown together with the label. */
export const VERDICT_TONE: Record<Verdict, 'success' | 'warning' | 'danger' | 'neutral'> = {
  matched: 'success',
  mismatch: 'warning',
  'not-found': 'danger',
  unchecked: 'neutral',
};

export const FIELD_LABEL: Record<DiffField, string> = {
  doi: 'DOI',
  title: 'Title',
  year: 'Year',
  authors: 'Authors',
  container: 'Journal',
  volume: 'Volume',
  issue: 'Issue',
  pages: 'Pages',
};

export interface Summary {
  total: number;
  done: number;
  matched: number;
  mismatch: number;
  notFound: number;
  unchecked: number;
  /** Results carrying a retraction, correction or concern notice. */
  flagged: number;
}

/** Counts for the summary bar. `results` may be sparse while a run streams in. */
export function summarize(results: (CheckResult | undefined)[], total = results.length): Summary {
  const s: Summary = {
    total,
    done: 0,
    matched: 0,
    mismatch: 0,
    notFound: 0,
    unchecked: 0,
    flagged: 0,
  };
  for (const r of results) {
    if (!r) continue;
    s.done++;
    if (r.verdict === 'matched') s.matched++;
    else if (r.verdict === 'mismatch') s.mismatch++;
    else if (r.verdict === 'not-found') s.notFound++;
    else s.unchecked++;
    if (r.retraction && r.retraction.status !== 'none') s.flagged++;
  }
  return s;
}

/** "Checked 7 of 23" */
export function progressText(done: number, total: number, verb = 'Checked'): string {
  return `${verb} ${done} of ${total}`;
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** "Diekelmann S, Born J" style author line, shortened after three names. */
export function authorLine(authors: PersonName[], max = 3): string {
  const name = (a: PersonName) => [a.given, a.family].filter(Boolean).join(' ');
  const shown = authors.slice(0, max).map(name).filter(Boolean);
  if (authors.length > max) return `${shown.join(', ')} et al.`;
  return shown.join(', ');
}

export const doiUrl = (doi: string) =>
  `https://doi.org/${doi.split('/').map(encodeURIComponent).join('/')}`;

/** True when the result has a record we trust enough to export instead of the parsed text. */
export const isResolved = (r: CheckResult | undefined) =>
  !!r?.record && (r.verdict === 'matched' || r.verdict === 'mismatch');

// ---------------------------------------------------------------- running

export interface RunOptions {
  fetch: FetchLike;
  signal?: AbortSignal;
  /** Called for each finished entry, in completion order. */
  onResult?: (r: CheckResult, done: number, total: number) => void;
  /** Extra resolver settings (tests pass a no-op sleep). */
  config?: Partial<ResolveConfig>;
}

/**
 * Look up each entry of a list. Returns results by entry index; entries left
 * unchecked by a cancel are undefined.
 */
export async function lookUp(text: string, opts: RunOptions): Promise<(CheckResult | undefined)[]> {
  const total = readEntries(text).length;
  const out: (CheckResult | undefined)[] = new Array(total).fill(undefined);
  const checker = new ReferenceChecker({ ...opts.config, fetch: opts.fetch });
  let done = 0;
  for await (const r of checker.checkReferences(text, { mode: 'list', signal: opts.signal })) {
    out[r.index] = r;
    done++;
    opts.onResult?.(r, done, total);
  }
  return out;
}

/**
 * CSL items in entry order: the found record when there is one, else the
 * details read from the text (also used for entries a cancel left out).
 */
export function itemsFor(
  entries: ExtractedReference[],
  results?: (CheckResult | undefined)[],
): CslItem[] {
  return entries.map((e, i) => {
    const r = results?.[i];
    return r ? resultToCsl(r, `ref${i + 1}`) : parsedToCsl(parseReference(e.text), `ref${i + 1}`);
  });
}

// ---------------------------------------------------------------- exports

export interface FormattedEntry {
  /** CSL id, "ref<n>" where n is the 1-based entry number. */
  id: string;
  text: string;
  /** citation-js HTML, already passed through sanitizeCslHtml. */
  html: string;
}

/** Format items in a style. Order follows the style (APA sorts by author; IEEE keeps list order). */
export function formatEntries(items: CslItem[], style: StyleId): FormattedEntry[] {
  if (items.length === 0) return [];
  const text = formatReferences(items, { style, format: 'text' });
  const html = formatReferences(items, { style, format: 'html' });
  return html.map((h, i) => ({
    id: /data-csl-entry-id="([^"]*)"/.exec(h)?.[1] ?? `ref${i + 1}`,
    text: text[i] ?? '',
    html: sanitizeCslHtml(h),
  }));
}

export const listText = (entries: FormattedEntry[]) =>
  `${entries.map((e) => e.text).join('\n\n')}\n`;

/** A standalone HTML file with the formatted list. */
export function listHtml(entries: FormattedEntry[], title: string): string {
  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    `<title>${escapeHtml(title)}</title>`,
    '<style>body{font:16px/1.6 Georgia,serif;max-width:46rem;margin:2rem auto;padding:0 1rem}.csl-entry{margin:0 0 1em;padding-left:2em;text-indent:-2em}.csl-left-margin{display:inline;margin-right:.5em}.csl-right-inline{display:inline}</style>',
    '</head>',
    '<body>',
    '<div class="csl-bib-body">',
    ...entries.map((e) => e.html),
    '</div>',
    '</body>',
    '</html>',
    '',
  ].join('\n');
}

/**
 * BibTeX for each item, with unique keys. Items in `check` (by index) get a
 * `% check` comment above them so they stand out in the file.
 */
export function bibtexWithChecks(items: CslItem[], check: Set<number> = new Set()): string {
  const used = new Map<string, number>();
  const parts = items.map((item, i) => {
    let entry = toBibtex([item]);
    const key = /^@\w+\{([^,]*),/.exec(entry)?.[1];
    if (key !== undefined) {
      const n = used.get(key) ?? 0;
      used.set(key, n + 1);
      if (n > 0) entry = entry.replace(`{${key},`, `{${key}${suffix(n)},`);
    }
    return check.has(i)
      ? `% check: entry ${i + 1} was not matched in Crossref or OpenAlex. Its fields were read from the reference text.\n${entry}`
      : entry;
  });
  return parts.length ? `${parts.join('\n\n')}\n` : '';
}

/** 1 → "b", 2 → "c", … 25 → "z", 26 → "ba" */
function suffix(n: number): string {
  let s = '';
  let k = n;
  do {
    s = String.fromCharCode(97 + (k % 26)) + s;
    k = Math.floor(k / 26);
  } while (k > 0);
  return s;
}

export const risText = (items: CslItem[]) => (items.length ? `${toRis(items)}\n` : '');

// ---------------------------------------------------------------- CSL HTML

export type HtmlToken =
  | { type: 'open'; tag: string; className?: string }
  | { type: 'close'; tag: string }
  | { type: 'text'; text: string };

const ALLOWED_TAGS = new Set(['div', 'span', 'i', 'b', 'em', 'strong', 'sup', 'sub']);

/**
 * Read citation-js HTML into tokens, keeping only simple formatting tags.
 * Anything else, including any attribute except a csl-* class, is dropped;
 * text is decoded so it can be set with textContent.
 */
export function tokenizeCslHtml(html: string): HtmlToken[] {
  const tokens: HtmlToken[] = [];
  for (const part of html.split(/(<[^<>]*>)/)) {
    if (!part) continue;
    const tag = /^<(\/?)([a-z]+)\b([^>]*)>$/i.exec(part);
    if (tag) {
      const name = tag[2].toLowerCase();
      if (!ALLOWED_TAGS.has(name)) continue;
      if (tag[1]) {
        tokens.push({ type: 'close', tag: name });
      } else {
        const cls = /\bclass="(csl-[a-z-]+)"/.exec(tag[3])?.[1];
        tokens.push(
          cls ? { type: 'open', tag: name, className: cls } : { type: 'open', tag: name },
        );
      }
    } else if (!/^<[^>]*>$/.test(part)) {
      // Plain text (a stray "<" that isn't a tag stays text too).
      tokens.push({ type: 'text', text: decodeEntities(part) });
    }
  }
  return tokens;
}

/** Rebuild safe HTML from tokens: allow-listed tags only, every text escaped. */
export function sanitizeCslHtml(html: string): string {
  return tokenizeCslHtml(html)
    .map((t) =>
      t.type === 'text'
        ? escapeHtml(t.text)
        : t.type === 'close'
          ? `</${t.tag}>`
          : `<${t.tag}${t.className ? ` class="${t.className}"` : ''}>`,
    )
    .join('');
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

const NAMED: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code =
        e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
    }
    return NAMED[e.toLowerCase()] ?? m;
  });
}

// ---------------------------------------------------------------- files

/** Name for a download based on the source PDF, e.g. "paper.pdf" → "paper-references.bib". */
export function outputName(
  source: string | undefined,
  ext: string,
  fallback = 'references',
): string {
  const base = source
    ? source
        .replace(/\.[^.]+$/, '')
        .replace(/[\\/:*?"<>|]+/g, '-')
        .trim()
    : '';
  return `${base ? `${base}-references` : fallback}.${ext}`;
}
