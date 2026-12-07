/**
 * CSL-JSON conversion and bibliography output via citation-js.
 * citation-js only ever receives CSL-JSON objects here, so it never fetches anything
 * (no plugin-doi, no URL/DOI string input).
 */

import type { CSL } from '@citation-js/core';
import { Cite, plugins } from '@citation-js/core';
import '@citation-js/plugin-csl';
import '@citation-js/plugin-bibtex';
import { stripMarkup } from './resolve';
import chicagoAuthorDateXml from './styles/chicago-author-date.csl?raw';
import ieeeXml from './styles/ieee.csl?raw';
import mlaXml from './styles/modern-language-association.csl?raw';
import type {
  CandidateRecord,
  CheckResult,
  ParsedReference,
  PersonName,
  ReferenceKind,
} from './types';

export type CslItem = CSL;

// ---------------------------------------------------------------- styles

export type StyleId = 'apa' | 'ieee' | 'mla' | 'harvard' | 'chicago-author-date' | 'vancouver';

export interface StyleInfo {
  id: StyleId;
  label: string;
  /** File name in the official citation-style-language/styles repository. */
  cslRepoName: string;
}

export const STYLES: readonly StyleInfo[] = [
  { id: 'apa', label: 'APA 7th edition', cslRepoName: 'apa' },
  { id: 'ieee', label: 'IEEE', cslRepoName: 'ieee' },
  { id: 'mla', label: 'MLA 9th edition', cslRepoName: 'modern-language-association' },
  { id: 'harvard', label: 'Harvard (Cite Them Right)', cslRepoName: 'harvard-cite-them-right' },
  { id: 'chicago-author-date', label: 'Chicago author-date', cslRepoName: 'chicago-author-date' },
  { id: 'vancouver', label: 'Vancouver', cslRepoName: 'vancouver' },
];

/**
 * Styles shipped inside @citation-js/plugin-csl 0.9 (CSL XML bundled in the package):
 * "apa" = APA 7th, "vancouver" = NLM/Vancouver, "harvard1" = Cite Them Right 12th (Harvard).
 * IEEE, MLA and Chicago are registered below from ./styles/*.csl (imported with ?raw).
 */
const BUILT_IN: Partial<Record<StyleId, string>> = {
  apa: 'apa',
  vancouver: 'vancouver',
  harvard: 'harvard1',
};

interface CslConfig {
  styles: { has(k: string): boolean; add(k: string, v: string): void };
}
const cslConfig = () => plugins.config.get('@csl') as CslConfig;
const registered = new Set<StyleId>();
const templateName = (id: StyleId) =>
  registered.has(id) ? `docifylab-${id}` : (BUILT_IN[id] ?? `docifylab-${id}`);

export class StyleUnavailableError extends Error {
  constructor(readonly style: StyleId) {
    const info = STYLES.find((s) => s.id === style);
    super(
      `The ${info?.label ?? style} style is not bundled. Register its CSL XML with registerStyle('${style}', xml).`,
    );
    this.name = 'StyleUnavailableError';
  }
}

/**
 * Register CSL XML for a style (e.g. imported with `?raw` from src/lib/research/styles/*.csl).
 * Register before first use: citation-js caches a style once it has formatted with it.
 */
export function registerStyle(id: StyleId, xml: string): void {
  if (!/<style[\s>]/.test(xml)) throw new Error('Not a CSL style: missing <style> element.');
  if (/<link[^>]+rel="independent-parent"/.test(xml)) {
    throw new Error(
      'Dependent CSL styles are not supported. Register the independent parent style instead.',
    );
  }
  // Stored under its own name, so a registered XML also overrides a built-in style.
  cslConfig().styles.add(`docifylab-${id}`, xml);
  registered.add(id);
}

export function isStyleAvailable(id: StyleId): boolean {
  return cslConfig().styles.has(templateName(id));
}

export function availableStyles(): StyleInfo[] {
  return STYLES.filter((s) => isStyleAvailable(s.id));
}

/** Official CSL files bundled in ./styles (CC BY-SA 3.0, see ./styles/README.md). */
export const BUNDLED_XML: Partial<Record<StyleId, string>> = {
  ieee: ieeeXml,
  mla: mlaXml,
  'chicago-author-date': chicagoAuthorDateXml,
};
for (const [id, xml] of Object.entries(BUNDLED_XML)) registerStyle(id as StyleId, xml);

// ---------------------------------------------------------------- CSL conversion

const CROSSREF_TO_CSL: Record<string, CSL['type']> = {
  'journal-article': 'article-journal',
  'proceedings-article': 'paper-conference',
  'book-chapter': 'chapter',
  'book-section': 'chapter',
  'book-part': 'chapter',
  book: 'book',
  monograph: 'book',
  'edited-book': 'book',
  'reference-book': 'book',
  'book-set': 'book',
  'reference-entry': 'entry',
  dissertation: 'thesis',
  'posted-content': 'article',
  report: 'report',
  'report-component': 'report',
  standard: 'standard' as CSL['type'],
  dataset: 'dataset',
  'peer-review': 'review',
  other: 'document',
};

const OPENALEX_TO_CSL: Record<string, CSL['type']> = {
  article: 'article-journal',
  'book-chapter': 'chapter',
  book: 'book',
  dissertation: 'thesis',
  preprint: 'article',
  report: 'report',
  dataset: 'dataset',
  review: 'article-journal',
  letter: 'article-journal',
  editorial: 'article-journal',
  erratum: 'article-journal',
  retraction: 'article-journal',
};

const KIND_TO_CSL: Record<ReferenceKind, CSL['type']> = {
  article: 'article-journal',
  book: 'book',
  chapter: 'chapter',
  thesis: 'thesis',
  conference: 'paper-conference',
  report: 'report',
  web: 'webpage',
  unknown: 'document',
};

const names = (ps: PersonName[]) =>
  ps.map((p) => (p.given ? { family: p.family, given: p.given } : { literal: p.family }));

let idCounter = 0;
const nextId = (prefix: string) => `${prefix}${++idCounter}`;

interface CrossrefDateField {
  'date-parts'?: (number | null)[][];
}
interface CrossrefWorkLike {
  DOI?: string;
  URL?: string;
  title?: string[];
  subtitle?: string[];
  author?: { family?: string; given?: string; name?: string; suffix?: string }[];
  editor?: { family?: string; given?: string; name?: string }[];
  'container-title'?: string[];
  'short-container-title'?: string[];
  issued?: CrossrefDateField;
  volume?: string;
  issue?: string;
  page?: string;
  'article-number'?: string;
  publisher?: string;
  'publisher-location'?: string;
  ISSN?: string[];
  ISBN?: string[];
  type?: string;
  edition?: string | number;
}

function crossrefNames(list: CrossrefWorkLike['author']) {
  return (list ?? []).map((a) =>
    a.family
      ? {
          family: a.family,
          ...(a.given ? { given: a.given } : {}),
          ...(a.suffix ? { suffix: a.suffix } : {}),
        }
      : { literal: a.name ?? '' },
  );
}

/** Convert a Crossref work (REST API `message`) to CSL-JSON. */
export function crossrefToCsl(w: CrossrefWorkLike, id = nextId('ref')): CslItem {
  const item: CslItem = { id, type: CROSSREF_TO_CSL[w.type ?? ''] ?? 'article-journal' };
  if (w.title?.[0])
    item.title = stripMarkup(w.subtitle?.[0] ? `${w.title[0]}: ${w.subtitle[0]}` : w.title[0]);
  if (w.author?.length) item.author = crossrefNames(w.author);
  if (w.editor?.length) item.editor = crossrefNames(w.editor);
  if (w['container-title']?.[0]) item['container-title'] = stripMarkup(w['container-title'][0]);
  if (w['short-container-title']?.[0])
    item['container-title-short'] = stripMarkup(w['short-container-title'][0]);
  const dp = w.issued?.['date-parts']?.[0]?.filter((n): n is number => typeof n === 'number');
  if (dp?.length) item.issued = { 'date-parts': [dp as [number]] };
  if (w.volume) item.volume = w.volume;
  if (w.issue) item.issue = w.issue;
  if (w.page) item.page = w.page;
  else if (w['article-number']) item.number = w['article-number'];
  if (w.publisher) item.publisher = w.publisher;
  if (w['publisher-location']) item['publisher-place'] = w['publisher-location'];
  if (w.ISSN?.[0]) item.ISSN = w.ISSN[0];
  if (w.ISBN?.[0]) item.ISBN = w.ISBN[0];
  if (w.edition) item.edition = w.edition;
  if (w.DOI) item.DOI = w.DOI;
  return item;
}

/** Convert a normalized candidate record to CSL-JSON (Crossref raw metadata preferred). */
export function recordToCsl(c: CandidateRecord, id = nextId('ref')): CslItem {
  if (c.source === 'crossref' && c.raw && typeof c.raw === 'object')
    return crossrefToCsl(c.raw as CrossrefWorkLike, id);
  const item: CslItem = { id, type: OPENALEX_TO_CSL[c.type ?? ''] ?? 'article-journal' };
  if (c.title) item.title = c.title;
  if (c.authors.length) item.author = names(c.authors);
  if (c.container) item['container-title'] = c.container;
  if (c.year) item.issued = { 'date-parts': [[c.year]] };
  if (c.volume) item.volume = c.volume;
  if (c.issue) item.issue = c.issue;
  if (c.pages) item.page = c.pages;
  if (c.doi) item.DOI = c.doi;
  return item;
}

/** Convert a parsed (unresolved) reference to CSL-JSON, using only what was read from the text. */
export function parsedToCsl(p: ParsedReference, id = nextId('ref')): CslItem {
  const item: CslItem = { id, type: KIND_TO_CSL[p.kind] };
  if (p.title) item.title = p.title;
  if (p.authors.length) item.author = names(p.authors);
  if (p.container) item['container-title'] = p.container;
  if (p.publisher) item.publisher = p.publisher;
  if (p.year) item.issued = { 'date-parts': [[p.year]] };
  if (p.volume) item.volume = p.volume;
  if (p.issue) item.issue = p.issue;
  if (p.pages) item.page = p.pages;
  if (p.doi) item.DOI = p.doi;
  if (p.url) item.URL = p.url;
  if (!item.title) item.title = p.raw;
  return item;
}

/** CSL-JSON for a check result: the matched record when there is one, else the parsed fields. */
/**
 * Whether a check result's record describes the cited work well enough to export it in place of
 * the parsed text. A "details differ" match with a major title difference must not replace the
 * reference: a title that barely agrees (score < 0.6) usually means a wrong DOI, and a partial
 * title found by text search may be another paper by the same author and year.
 */
export function trustsRecord(r: CheckResult): boolean {
  if (!r.record) return false;
  if (r.verdict === 'matched') return true;
  return (
    r.verdict === 'mismatch' &&
    (r.scores?.title ?? 1) >= 0.6 &&
    !r.diffs.some((d) => d.field === 'title' && d.severity === 'major')
  );
}

export function resultToCsl(r: CheckResult, id = `ref${r.index + 1}`): CslItem {
  return trustsRecord(r) ? recordToCsl(r.record!, id) : parsedToCsl(r.parsed, id);
}

// ---------------------------------------------------------------- output

export interface FormatOptions {
  style?: StyleId;
  /** text (default) or html. */
  format?: 'text' | 'html';
  /** CSL locale; bundled: en-US, nl-NL, fr-FR, de-DE, es-ES. Default en-US. */
  lang?: string;
}

/** Render a bibliography. Returns one string per entry, in the style's sort order. */
export function formatReferences(items: CslItem[], opts: FormatOptions = {}): string[] {
  const style = opts.style ?? 'apa';
  if (!isStyleAvailable(style)) throw new StyleUnavailableError(style);
  if (items.length === 0) return [];
  const cite = new Cite(items);
  const entries = cite.format('bibliography', {
    template: templateName(style),
    format: opts.format ?? 'text',
    lang: opts.lang ?? 'en-US',
    asEntryArray: true,
  }) as unknown as [string, string][];
  return entries.map(([, text]) => text.trim());
}

/** BibTeX export via citation-js. */
export function toBibtex(items: CslItem[]): string {
  if (items.length === 0) return '';
  // citation-js writes a day into `month` ("jan 4"), which BibTeX tools reject; keep year and month only.
  const trimmed = items.map((it) => {
    const dp = it.issued?.['date-parts']?.[0];
    return dp && dp.length > 2
      ? { ...it, issued: { 'date-parts': [[dp[0], dp[1]]] as [[number, number]] } }
      : it;
  });
  return String(new Cite(trimmed).format('bibtex', { format: 'text' })).trim();
}

const RIS_TYPE: Partial<Record<string, string>> = {
  'article-journal': 'JOUR',
  article: 'JOUR',
  book: 'BOOK',
  chapter: 'CHAP',
  thesis: 'THES',
  'paper-conference': 'CPAPER',
  report: 'RPRT',
  dataset: 'DATA',
  webpage: 'ELEC',
};

const risName = (n: { family?: string; given?: string; literal?: string }) =>
  n.literal ?? [n.family, n.given].filter(Boolean).join(', ');

/** RIS export (small writer; @citation-js/plugin-ris is not a dependency). */
export function toRis(items: CslItem[]): string {
  const out: string[] = [];
  for (const it of items) {
    const lines: string[] = [`TY  - ${RIS_TYPE[it.type] ?? 'GEN'}`];
    const add = (tag: string, v: unknown) => {
      if (v === undefined || v === null || v === '') return;
      lines.push(`${tag}  - ${String(v).replace(/\s+/g, ' ').trim()}`);
    };
    for (const a of it.author ?? []) add('AU', risName(a));
    for (const e of it.editor ?? []) add('ED', risName(e));
    add('TI', it.title);
    add(
      it.type === 'chapter' || it.type === 'paper-conference' ? 'T2' : 'JO',
      it['container-title'],
    );
    const y = it.issued?.['date-parts']?.[0];
    if (y?.length) {
      add('PY', y[0]);
      add('DA', y.map((p, i) => (i === 0 ? String(p) : String(p).padStart(2, '0'))).join('/'));
    }
    add('VL', it.volume);
    add('IS', it.issue);
    const page = it.page ? String(it.page) : undefined;
    if (page) {
      const [sp, ep] = page.split(/[-–—]/);
      add('SP', sp);
      add('EP', ep);
    }
    add('PB', it.publisher);
    add('CY', it['publisher-place']);
    add('SN', it.ISSN ?? it.ISBN);
    add('DO', it.DOI);
    add('UR', it.URL ?? (it.DOI ? `https://doi.org/${it.DOI}` : undefined));
    lines.push('ER  - ');
    out.push(lines.join('\n'));
  }
  return out.join('\n\n');
}
