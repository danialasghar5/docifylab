/**
 * Locate the reference section in document text and split it into entries.
 * Input is plain text per page (e.g. from pdf.js getTextContent joined by line).
 */
import type { ExtractedReference } from './types';

const SECTION_NAMES = [
  'references',
  'reference list',
  'references cited',
  'bibliography',
  'select bibliography',
  'selected bibliography',
  'works cited',
  'literature cited',
  'cited literature',
  'sources',
  // Multilingual variants
  'literatur',
  'literaturverzeichnis',
  'quellenverzeichnis',
  'bibliographie',
  'références',
  'références bibliographiques',
  'referencias',
  'referencias bibliográficas',
  'bibliografía',
  'referências',
  'referências bibliográficas',
  'bibliografia',
  'riferimenti bibliografici',
  'literatuur',
  'literatuurlijst',
  'kaynaklar',
  'kaynakça',
  'daftar pustaka',
  'список литературы',
  'литература',
  'المراجع',
  '参考文献',
];

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A heading line: optional section number, the name, optional colon. Case-insensitive. */
const HEADING_RE = new RegExp(
  `^\\s*(?:(?:\\d+|[IVXLC]+|[A-Z])\\.?\\s+)?(${SECTION_NAMES.map(escapeRe).join('|')})\\s*:?\\s*$`,
  'iu',
);

/** Headings that end the reference section. Short lines only, to avoid matching inside entries. */
const STOP_RE =
  /^\s*(?:(?:\d+|[IVXLC]+|[A-Z])\.?\s+)?(appendix|appendices|annex(?:e|es)?|acknowledg(?:e)?ments?|supplementary (?:material|materials|information|data)|supporting information|author contributions?|authors?'? contributions?|funding(?: information| statement)?|conflicts? of interest|declaration of competing interests?|competing interests?|data availability(?: statement)?|ethics statement|about the authors?|author biograph(?:y|ies)|biograph(?:y|ies)|endnotes|footnotes|notes|anhang|danksagung|annexe|remerciements|anexo|agradecimientos)\b[\s\S]{0,40}$/iu;

export interface ExtractOptions {
  /**
   * When no reference heading is found: true returns no entries;
   * false (default) treats the whole text as a reference list (pasted input).
   */
  requireHeading?: boolean;
}

export interface ExtractResult {
  entries: ExtractedReference[];
  /** The heading text that was matched, if any. */
  heading?: string;
  /** Layout detected for splitting. */
  layout: 'bracket-numbered' | 'dot-numbered' | 'author-year' | 'empty';
}

/** Lines that are page furniture rather than content. */
function isNoiseLine(line: string): boolean {
  const t = line.trim();
  return /^\d{1,4}$/.test(t) || /^page \d+( of \d+)?$/i.test(t) || /^[-–—]\s*\d+\s*[-–—]$/.test(t);
}

/** Drop page numbers and running footers, but keep a bare number that continues a wrapped DOI/URL. */
function dropNoise(lines: string[]): string[] {
  const out: string[] = [];
  for (const line of lines) {
    if (isNoiseLine(line)) {
      const prev =
        [...out]
          .reverse()
          .find((l) => l.trim())
          ?.trim() ?? '';
      const lastToken = prev.slice(prev.lastIndexOf(' ') + 1);
      const continuesLink =
        /(https?:\/\/|doi\.org|\b10\.\d{4,9}\/)/i.test(lastToken) && /[./\-_]$/.test(lastToken);
      if (!continuesLink) continue;
    }
    out.push(line);
  }
  return out;
}

/** Find the reference section lines. Returns the lines after the last matching heading, up to a stop heading. */
export function locateReferenceSection(pages: string | string[]): {
  lines: string[];
  heading?: string;
} {
  const text = (Array.isArray(pages) ? pages.join('\n') : pages)
    .replace(/\r\n?/g, '\n')
    .replace(/\f/g, '\n');
  const lines = text.split('\n');

  // Use the last heading that is followed by content: a table of contents may list "References" earlier.
  let start = -1;
  let heading: string | undefined;
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = HEADING_RE.exec(lines[i] ?? '');
    if (!m) continue;
    const hasContent = lines.slice(i + 1, i + 6).some((l) => l.trim().length > 20);
    if (hasContent) {
      start = i + 1;
      heading = lines[i]?.trim();
      break;
    }
  }
  if (start < 0) return { lines };

  let end = lines.length;
  for (let i = start; i < lines.length; i++) {
    if (STOP_RE.test(lines[i] ?? '')) {
      end = i;
      break;
    }
  }
  return { lines: lines.slice(start, end), heading };
}

const BRACKET_RE = /^\s*\[(\d{1,4})\]\s*/;
const DOT_RE = /^\s*(\d{1,4})[.)]\s+(?=\S)/;
const PAREN_RE = /^\s*\((\d{1,4})\)\s+/;

/**
 * Start of an author-year entry: "Surname, A.", "Surname, Given", "van der Berg, J.",
 * "Surname AB," (Vancouver), or an organization followed by "(2020)" / ". (2020)".
 */
const AUTHOR_START_RE =
  /^\s*(?:(?:[a-z]{1,3}\s){0,3}[\p{Lu}][\p{L}'’-]+(?:\s[\p{Lu}][\p{L}'’-]+)?,\s*(?:\p{Lu}\.|\p{Lu}[\p{Ll}]+|\p{Lu}\p{Lu}?\b)|[\p{Lu}][\p{L}'’-]+\s\p{Lu}{1,3}[,.]|[\p{Lu}][\p{L}&.,' -]{2,80}?\.?\s\((?:\d{4}|n\.d\.))/u;

/** Does the accumulated entry look complete (has a year and ends like a citation)? */
function looksComplete(entry: string): boolean {
  const t = entry.trim();
  if (!/\b(1[5-9]\d{2}|20\d{2})[a-z]?\b|n\.d\./.test(t)) return false;
  return /[.)\]]$/.test(t) || /(https?:\/\/\S+|10\.\d{4,9}\/\S+)$/.test(t);
}

/** Join wrapped lines, removing soft hyphenation but keeping hyphens inside DOIs/URLs. */
export function joinLines(lines: string[]): string {
  let out = '';
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (!out) {
      out = line;
      continue;
    }
    const lastToken = out.slice(out.lastIndexOf(' ') + 1);
    const urlish = /(https?:\/\/|www\.|doi\.org|\b10\.\d{4,9}\/)/i.test(lastToken);
    if (urlish && /[/\-._?=&#%]$/.test(lastToken) && !/^(and|in|pp?\.|vol\.)\b/i.test(line)) {
      // URL or DOI broken across lines: join without a space, keep its characters.
      out += line;
    } else if (/\p{Ll}-$/u.test(out) && /^\p{Ll}/u.test(line)) {
      // Soft hyphenation: "experi-\nment" -> "experiment".
      out = out.slice(0, -1) + line;
    } else if (/[\p{L}\d]-$/u.test(out) && /^\p{L}/u.test(line)) {
      // Hyphenated compound split after the hyphen: "Smith-\nJones" -> "Smith-Jones".
      out += line;
    } else {
      out += ` ${line}`;
    }
  }
  return out.replace(/\s+/g, ' ').trim();
}

function leadingSpaces(line: string): number {
  const m = /^[ \t]*/.exec(line);
  return m ? m[0].replace(/\t/g, '    ').length : 0;
}

type Layout = ExtractResult['layout'];

function detectLayout(lines: string[]): Layout {
  const content = lines.filter((l) => l.trim());
  if (content.length === 0) return 'empty';
  const bracket = content.filter((l) => BRACKET_RE.test(l)).length;
  if (bracket >= 2 || (bracket === 1 && content.length <= 3)) return 'bracket-numbered';
  // Sequential "1." / "1)" / "(1)" numbering counts only when numbers run in order.
  let expected = 1;
  let seq = 0;
  for (const l of content) {
    const m = DOT_RE.exec(l) ?? PAREN_RE.exec(l);
    if (m && Number(m[1]) === expected) {
      seq++;
      expected++;
    }
  }
  if (seq >= 2 || (seq === 1 && content.length <= 3)) return 'dot-numbered';
  return 'author-year';
}

function splitNumbered(lines: string[], layout: Layout): { label?: string; lines: string[] }[] {
  const groups: { label?: string; lines: string[] }[] = [];
  let expected = 1;
  for (const line of lines) {
    let m: RegExpExecArray | null = null;
    if (layout === 'bracket-numbered') {
      m = BRACKET_RE.exec(line);
    } else {
      const cand = DOT_RE.exec(line) ?? PAREN_RE.exec(line);
      // Only accept the next number in sequence, so "2. ed." or a wrapped "12." isn't a new entry.
      if (cand && Number(cand[1]) === expected) m = cand;
    }
    if (m) {
      expected = Number(m[1]) + 1;
      groups.push({ label: m[1], lines: [line.slice(m[0].length)] });
    } else if (groups.length > 0) {
      groups[groups.length - 1]?.lines.push(line);
    } else if (line.trim()) {
      groups.push({ lines: [line] });
    }
  }
  return groups;
}

function splitAuthorYear(lines: string[]): { lines: string[] }[] {
  const content = lines;
  // Hanging indent: first lines sit at the minimum indent, continuation lines are indented further.
  const indents = content.filter((l) => l.trim()).map(leadingSpaces);
  const minIndent = indents.length ? Math.min(...indents) : 0;
  const hanging = indents.some((n) => n > minIndent + 1) && indents.some((n) => n === minIndent);

  const groups: { lines: string[] }[] = [];
  let current: string[] = [];
  let sawBlank = false;
  const flush = () => {
    if (current.some((l) => l.trim())) groups.push({ lines: current });
    current = [];
  };

  for (const line of content) {
    if (!line.trim()) {
      sawBlank = true;
      continue;
    }
    if (current.length === 0) {
      current.push(line);
      sawBlank = false;
      continue;
    }
    const entry = joinLines(current);
    let startsNew: boolean;
    if (hanging) {
      startsNew = leadingSpaces(line) <= minIndent;
    } else if (sawBlank) {
      startsNew = looksComplete(entry) || AUTHOR_START_RE.test(line);
    } else {
      startsNew = looksComplete(entry) && AUTHOR_START_RE.test(line);
    }
    sawBlank = false;
    if (startsNew) flush();
    current.push(line);
  }
  flush();
  return groups;
}

/** Split reference-section lines into entries. */
export function splitEntries(rawLines: string[]): {
  entries: ExtractedReference[];
  layout: Layout;
} {
  const lines = dropNoise(rawLines);
  const layout = detectLayout(lines);
  if (layout === 'empty') return { entries: [], layout };
  const groups = layout === 'author-year' ? splitAuthorYear(lines) : splitNumbered(lines, layout);
  const entries: ExtractedReference[] = [];
  for (const g of groups) {
    const text = joinLines(g.lines);
    if (text.length < 10) continue;
    const label = 'label' in g ? (g as { label?: string }).label : undefined;
    entries.push({ index: entries.length, ...(label ? { label } : {}), text });
  }
  return { entries, layout };
}

/**
 * Locate the references section and split it into entries.
 * Accepts the full document as one string or an array of page strings.
 */
export function extractReferences(
  pages: string | string[],
  opts: ExtractOptions = {},
): ExtractResult {
  const { lines, heading } = locateReferenceSection(pages);
  if (!heading && opts.requireHeading) return { entries: [], layout: 'empty' };
  const { entries, layout } = splitEntries(lines);
  return { entries, layout, ...(heading ? { heading } : {}) };
}
