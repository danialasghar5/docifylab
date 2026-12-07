/**
 * Resolve parsed references against Crossref and OpenAlex, score candidates and give a verdict.
 * Only reference metadata (DOI, title, authors, year) is sent — never document content.
 * `fetch` is injected so this runs in a page, a worker, or tests with a mock.
 */
import { normalizeDoi } from './parse';
import { type CrossrefUpdateFields, checkRetraction } from './retractions';
import type {
  CandidateRecord,
  CheckResult,
  FieldDiff,
  MatchScores,
  ParsedReference,
  PersonName,
  SourceName,
} from './types';

export type FetchLike = (
  input: string,
  init?: { signal?: AbortSignal; headers?: Record<string, string> },
) => Promise<{
  ok: boolean;
  status: number;
  headers: { get(name: string): string | null };
  json(): Promise<unknown>;
}>;

export interface ResolveConfig {
  fetch: FetchLike;
  /** Contact address for Crossref's polite pool and OpenAlex. Use a project address, never a personal one. */
  mailto?: string;
  /** Maximum requests in flight across all entries. Default 4. */
  concurrency?: number;
  /** Per-request timeout in ms. Default 15000. */
  timeoutMs?: number;
  /** Retries on 429/5xx/network errors. Default 3. */
  retries?: number;
  /** Base backoff in ms (doubles each retry, plus jitter). Default 500. */
  backoffMs?: number;
  /** Cancels all pending and in-flight work. */
  signal?: AbortSignal;
  /** Sources to query. Default both. */
  sources?: SourceName[];
  /** Override for tests. Must reject with an AbortError-like error when signal aborts. */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  crossrefBase?: string;
  openAlexBase?: string;
}

export const DEFAULT_MAILTO = 'contact@docifylab.org';
export const NOT_FOUND_MESSAGE = 'No matching record found in Crossref or OpenAlex';

// ---------------------------------------------------------------- HTTP

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly url: string,
  ) {
    super(`HTTP ${status} from ${new URL(url).host}`);
    this.name = 'HttpError';
  }
}

export class CancelledError extends Error {
  constructor() {
    super('Cancelled');
    this.name = 'AbortError';
  }
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new CancelledError());
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(new CancelledError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/** Simple counting semaphore. */
export function createLimiter(max: number) {
  let active = 0;
  const queue: (() => void)[] = [];
  return async function run<T>(fn: () => Promise<T>): Promise<T> {
    if (active >= max) await new Promise<void>((r) => queue.push(r));
    active++;
    try {
      return await fn();
    } finally {
      active--;
      queue.shift()?.();
    }
  };
}

/** Combine a caller signal with a timeout, without relying on AbortSignal.any. */
function withTimeout(
  parent: AbortSignal | undefined,
  ms: number,
): { signal: AbortSignal; cleanup: () => void; timedOut: () => boolean } {
  const ctrl = new AbortController();
  let timed = false;
  const t = setTimeout(() => {
    timed = true;
    ctrl.abort();
  }, ms);
  const onAbort = () => ctrl.abort();
  if (parent?.aborted) ctrl.abort();
  else parent?.addEventListener('abort', onAbort, { once: true });
  return {
    signal: ctrl.signal,
    cleanup: () => {
      clearTimeout(t);
      parent?.removeEventListener('abort', onAbort);
    },
    timedOut: () => timed,
  };
}

export interface JsonClient {
  /** Returns parsed JSON, or null on 404. Throws HttpError / CancelledError / Error otherwise. */
  get(url: string): Promise<unknown | null>;
}

export function createClient(config: ResolveConfig): JsonClient {
  const limit = createLimiter(config.concurrency ?? 4);
  const retries = config.retries ?? 3;
  const backoff = config.backoffMs ?? 500;
  const timeoutMs = config.timeoutMs ?? 15000;
  const sleep = config.sleep ?? defaultSleep;

  async function attempt(url: string): Promise<unknown | null> {
    const { signal, cleanup, timedOut } = withTimeout(config.signal, timeoutMs);
    try {
      const res = await config.fetch(url, { signal, headers: { Accept: 'application/json' } });
      if (res.status === 404) return null;
      if (!res.ok) {
        const err = new HttpError(res.status, url);
        const ra = Number(res.headers.get('retry-after'));
        (err as HttpError & { retryAfterMs?: number }).retryAfterMs =
          Number.isFinite(ra) && ra > 0 ? ra * 1000 : undefined;
        throw err;
      }
      return await res.json();
    } catch (e) {
      if (config.signal?.aborted) throw new CancelledError();
      if (timedOut()) throw new Error(`Timed out after ${timeoutMs} ms`);
      throw e;
    } finally {
      cleanup();
    }
  }

  return {
    get(url: string) {
      return limit(async () => {
        for (let i = 0; ; i++) {
          if (config.signal?.aborted) throw new CancelledError();
          try {
            return await attempt(url);
          } catch (e) {
            if (e instanceof CancelledError) throw e;
            const retryable = !(e instanceof HttpError) || e.status === 429 || e.status >= 500;
            if (!retryable || i >= retries) throw e;
            const ra = (e as { retryAfterMs?: number }).retryAfterMs;
            const wait = ra ?? backoff * 2 ** i + Math.floor(Math.random() * backoff * 0.25);
            await sleep(Math.min(wait, 30000), config.signal);
          }
        }
      });
    },
  };
}

// ---------------------------------------------------------------- normalization

export function stripMarkup(s: string): string {
  return s
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

interface CrossrefWork extends CrossrefUpdateFields {
  DOI?: string;
  title?: string[];
  subtitle?: string[];
  author?: { family?: string; given?: string; name?: string }[];
  editor?: { family?: string; given?: string; name?: string }[];
  'container-title'?: string[];
  'short-container-title'?: string[];
  issued?: { 'date-parts'?: (number | null)[][] };
  'published-print'?: { 'date-parts'?: (number | null)[][] };
  'published-online'?: { 'date-parts'?: (number | null)[][] };
  published?: { 'date-parts'?: (number | null)[][] };
  volume?: string;
  issue?: string;
  page?: string;
  type?: string;
  publisher?: string;
  URL?: string;
}

function crossrefYear(w: CrossrefWork): number | undefined {
  for (const d of [w.issued, w.published, w['published-print'], w['published-online']]) {
    const y = d?.['date-parts']?.[0]?.[0];
    if (typeof y === 'number') return y;
  }
  return undefined;
}

export function fromCrossref(w: CrossrefWork): CandidateRecord {
  const title = w.title?.[0]
    ? stripMarkup(w.subtitle?.[0] ? `${w.title[0]}: ${w.subtitle[0]}` : w.title[0])
    : undefined;
  const people = (w.author?.length ? w.author : (w.editor ?? [])).map(
    (a): PersonName =>
      a.family
        ? { family: a.family, ...(a.given ? { given: a.given } : {}) }
        : { family: a.name ?? '' },
  );
  const rec: CandidateRecord = {
    source: 'crossref',
    authors: people.filter((p) => p.family),
    raw: w,
  };
  if (w.DOI) rec.doi = w.DOI.toLowerCase();
  if (title) rec.title = title;
  const year = crossrefYear(w);
  if (year) rec.year = year;
  const container = w['container-title']?.[0];
  if (container) rec.container = stripMarkup(container);
  if (w.volume) rec.volume = w.volume;
  if (w.issue) rec.issue = w.issue;
  if (w.page) rec.pages = w.page.replace(/-/g, '–');
  if (w.type) rec.type = w.type;
  return rec;
}

interface OpenAlexWork {
  id?: string;
  doi?: string | null;
  title?: string | null;
  display_name?: string | null;
  publication_year?: number | null;
  type?: string;
  is_retracted?: boolean;
  authorships?: { author?: { display_name?: string }; raw_author_name?: string }[];
  primary_location?: { source?: { display_name?: string } | null } | null;
  biblio?: {
    volume?: string | null;
    issue?: string | null;
    first_page?: string | null;
    last_page?: string | null;
  };
}

function splitDisplayName(name: string): PersonName {
  const t = name.trim();
  if (t.includes(',')) {
    const [family, given] = t.split(',', 2).map((s) => s.trim());
    return { family: family ?? t, ...(given ? { given } : {}) };
  }
  const words = t.split(/\s+/);
  if (words.length === 1) return { family: t };
  // Keep lowercase particles with the family name: "Ludwig van Beethoven" -> "van Beethoven".
  let i = words.length - 1;
  while (
    i > 1 &&
    /^(van|von|de|der|den|da|di|du|le|la|del|dos|bin|al)$/i.test(words[i - 1] as string)
  )
    i--;
  return { family: words.slice(i).join(' '), given: words.slice(0, i).join(' ') };
}

export function fromOpenAlex(w: OpenAlexWork): CandidateRecord {
  const rec: CandidateRecord = {
    source: 'openalex',
    authors: (w.authorships ?? [])
      .map((a) => a.author?.display_name ?? a.raw_author_name ?? '')
      .filter(Boolean)
      .map(splitDisplayName),
    raw: w,
  };
  const doi = w.doi ? normalizeDoi(w.doi) : undefined;
  if (doi) rec.doi = doi;
  const title = w.title ?? w.display_name;
  if (title) rec.title = stripMarkup(title);
  if (w.publication_year) rec.year = w.publication_year;
  const container = w.primary_location?.source?.display_name;
  if (container) rec.container = container;
  if (w.biblio?.volume) rec.volume = w.biblio.volume;
  if (w.biblio?.issue) rec.issue = w.biblio.issue;
  if (w.biblio?.first_page)
    rec.pages = w.biblio.last_page
      ? `${w.biblio.first_page}–${w.biblio.last_page}`
      : w.biblio.first_page;
  if (w.type) rec.type = w.type;
  return rec;
}

// ---------------------------------------------------------------- scoring

const STOPWORDS = new Set(
  'a an the of and or in on for to with by from at as is are be its into via vs der die das und von zu le la les de des et du el los las y en'.split(
    ' ',
  ),
);

export function normalizeText(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/<[^>]+>/g, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function tokens(s: string): string[] {
  return normalizeText(s)
    .split(' ')
    .filter((t) => t && !STOPWORDS.has(t));
}

/** Sørensen–Dice coefficient over token sets. */
export function dice(a: string, b: string): number {
  const A = new Set(tokens(a));
  const B = new Set(tokens(b));
  if (A.size === 0 || B.size === 0) return 0;
  let inter = 0;
  for (const t of A) if (B.has(t)) inter++;
  return (2 * inter) / (A.size + B.size);
}

/** Share of `needle` tokens present in `haystack` (used when the title couldn't be parsed). */
export function containment(needle: string, haystack: string): number {
  const N = new Set(tokens(needle));
  const H = new Set(tokens(haystack));
  if (N.size === 0) return 0;
  let hit = 0;
  for (const t of N) if (H.has(t)) hit++;
  return hit / N.size;
}

/** Container similarity that tolerates abbreviations ("J. Mol. Biol." vs "Journal of Molecular Biology"). */
export function containerSimilarity(cited: string, found: string): number {
  const d = dice(cited, found);
  const a = tokens(cited);
  const b = tokens(found);
  if (a.length === 0 || b.length === 0) return d;
  // Ordered prefix match of every cited token against found tokens.
  let j = 0;
  let matched = 0;
  for (const t of a) {
    while (j < b.length && !(b[j] as string).startsWith(t)) j++;
    if (j < b.length) {
      matched++;
      j++;
    }
  }
  const abbrev = matched === a.length ? Math.min(1, a.length / b.length + 0.5) : 0;
  return Math.max(d, abbrev);
}

export function familyKey(s: string): string {
  return normalizeText(s)
    .replace(/\b(van|von|de|der|den|da|di|du|le|la|del|dos)\b/g, '')
    .replace(/\s+/g, '');
}

function authorScore(cited: PersonName[], found: PersonName[]): number | null {
  const first = cited[0];
  if (!first || found.length === 0) return null;
  const key = familyKey(first.family);
  if (!key) return null;
  const same = (p: PersonName) => {
    const k = familyKey(p.family);
    return !!k && (k === key || (key.length >= 4 && (k.includes(key) || key.includes(k))));
  };
  if (same(found[0] as PersonName)) return 1;
  if (found.some(same)) return 0.5;
  return 0;
}

export function scoreCandidate(ref: ParsedReference, c: CandidateRecord): MatchScores {
  let title = 0;
  if (c.title) {
    title = ref.title ? dice(ref.title, c.title) : 0;
    // The parsed title may include stray text; fall back to containment in the whole raw string.
    // Skip that fallback when the record's "title" is really a journal or proceedings name
    // (Crossref returns some issue and volume records titled "The Lancet"): those words are in
    // the raw string because the reference cites the journal, not because the titles match.
    const isContainerName =
      tokens(c.title).length < 3 ||
      (ref.container ? containment(c.title, ref.container) >= 0.75 : false);
    if (!isContainerName) {
      title = Math.max(title, containment(c.title, ref.raw) * (ref.title ? 0.95 : 0.9));
    }
  }
  const year =
    ref.year && c.year
      ? ref.year === c.year
        ? 1
        : Math.abs(ref.year - c.year) === 1
          ? 0.5
          : 0
      : null;
  const firstAuthor = authorScore(ref.authors, c.authors);
  const container =
    ref.container && c.container ? containerSimilarity(ref.container, c.container) : null;

  const parts: [number | null, number][] = [
    [title, 0.55],
    [firstAuthor, 0.2],
    [year, 0.15],
    [container, 0.1],
  ];
  let sum = 0;
  let w = 0;
  for (const [v, weight] of parts) {
    if (v === null) continue;
    sum += v * weight;
    w += weight;
  }
  return { title, year, firstAuthor, container, overall: w ? sum / w : 0 };
}

/** Title score at or above which titles agree. */
export const TITLE_MATCH = 0.85;
/** Title score below which titles are clearly different. */
export const TITLE_PARTIAL = 0.6;

const fmtAuthors = (ps: PersonName[]) =>
  ps
    .slice(0, 3)
    .map((p) => p.family)
    .join(', ') + (ps.length > 3 ? ' et al.' : '');

const pageStart = (p: string) => /^[A-Za-z]?\d+/.exec(p)?.[0] ?? p;

/** Field-level differences between the cited reference and a record. */
export function diffFields(
  ref: ParsedReference,
  c: CandidateRecord,
  s: MatchScores,
  viaDoi: boolean,
): FieldDiff[] {
  const diffs: FieldDiff[] = [];
  if (ref.doi && c.doi && ref.doi !== c.doi) {
    diffs.push({
      field: 'doi',
      cited: ref.doi,
      found: c.doi,
      severity: 'major',
      note: 'The record has a different DOI.',
    });
  }
  if (c.title && s.title < TITLE_MATCH) {
    // Through a DOI, a title that still mostly agrees is a minor difference. Found by text search,
    // a partial title is a major one: it is often another paper by the same author and year.
    const major = s.title < TITLE_PARTIAL || !viaDoi;
    let note: string | undefined;
    if (viaDoi && s.title < TITLE_PARTIAL)
      note = 'The DOI belongs to a work with a different title.';
    else if (!viaDoi)
      note = 'The title only partly matches; this may be a different work by the same author.';
    diffs.push({
      field: 'title',
      cited: ref.title ?? ref.raw,
      found: c.title,
      severity: major ? 'major' : 'minor',
      ...(note ? { note } : {}),
    });
  }
  if (ref.year && c.year && ref.year !== c.year) {
    const off1 = Math.abs(ref.year - c.year) === 1;
    diffs.push({
      field: 'year',
      cited: String(ref.year),
      found: String(c.year),
      severity: off1 ? 'minor' : 'major',
      ...(off1
        ? { note: 'Off by one year. Often the online-first year versus the print year.' }
        : {}),
    });
  }
  if (s.firstAuthor !== null && s.firstAuthor < 1) {
    diffs.push({
      field: 'authors',
      cited: fmtAuthors(ref.authors),
      found: fmtAuthors(c.authors),
      severity: s.firstAuthor === 0 ? 'major' : 'minor',
      note:
        s.firstAuthor === 0
          ? 'The first author does not match.'
          : 'The first author appears, but in a different position.',
    });
  }
  if (s.container !== null && s.container < 0.5 && ref.container && c.container) {
    diffs.push({ field: 'container', cited: ref.container, found: c.container, severity: 'major' });
  }
  if (ref.volume && c.volume && normalizeText(ref.volume) !== normalizeText(c.volume)) {
    diffs.push({ field: 'volume', cited: ref.volume, found: c.volume, severity: 'minor' });
  }
  if (ref.issue && c.issue && normalizeText(ref.issue) !== normalizeText(c.issue)) {
    diffs.push({ field: 'issue', cited: ref.issue, found: c.issue, severity: 'minor' });
  }
  if (ref.pages && c.pages && pageStart(ref.pages) !== pageStart(c.pages)) {
    diffs.push({ field: 'pages', cited: ref.pages, found: c.pages, severity: 'minor' });
  }
  return diffs;
}

// ---------------------------------------------------------------- verdict

/**
 * Is the candidate the same work, possibly with wrong details? A text-search candidate with a
 * partial title (TITLE_PARTIAL to TITLE_MATCH) needs the same first author and year, and even then
 * its title difference is major (see diffFields), so it can only come back as Details differ.
 */
function isSameWork(s: MatchScores, viaDoi: boolean): boolean {
  if (viaDoi) return true; // a resolving DOI identifies a record; differences become diffs.
  if (s.title >= TITLE_MATCH) return true;
  return s.title >= TITLE_PARTIAL && s.firstAuthor === 1 && s.year === 1;
}

const BOOKISH_HINT =
  'Books, theses, reports and some regional journals are often not indexed in Crossref or OpenAlex. Check a library catalogue (such as WorldCat) or the publisher.';

function notFoundHints(ref: ParsedReference): string[] {
  const hints: string[] = [];
  if (['book', 'thesis', 'chapter', 'report', 'web'].includes(ref.kind)) hints.push(BOOKISH_HINT);
  if (!ref.title)
    hints.push('The title could not be read from this entry, so the search used the whole text.');
  hints.push(
    'Search for the exact title in Google Scholar or the journal’s website before deciding the reference is wrong.',
  );
  return hints;
}

export interface Resolver {
  resolve(ref: ParsedReference, index?: number): Promise<CheckResult>;
}

function bibliographicQuery(ref: ParsedReference): string {
  const bits = [ref.authors[0]?.family, ref.title, ref.container, ref.year]
    .filter(Boolean)
    .join(' ');
  return (bits.length > 20 ? bits : ref.raw).slice(0, 300);
}

export function createResolver(config: ResolveConfig): Resolver {
  const client = createClient(config);
  const mailto = encodeURIComponent(config.mailto ?? DEFAULT_MAILTO);
  const cr = config.crossrefBase ?? 'https://api.crossref.org';
  const oa = config.openAlexBase ?? 'https://api.openalex.org';
  const sources = new Set<SourceName>(config.sources ?? ['crossref', 'openalex']);
  const encDoi = (doi: string) => doi.split('/').map(encodeURIComponent).join('/');

  const crossrefByDoi = async (doi: string) => {
    const j = (await client.get(`${cr}/works/${encDoi(doi)}?mailto=${mailto}`)) as {
      message?: CrossrefWork;
    } | null;
    return j?.message ? fromCrossref(j.message) : null;
  };
  const crossrefSearch = async (q: string) => {
    const j = (await client.get(
      `${cr}/works?query.bibliographic=${encodeURIComponent(q)}&rows=3&mailto=${mailto}`,
    )) as {
      message?: { items?: CrossrefWork[] };
    } | null;
    return (j?.message?.items ?? []).map(fromCrossref);
  };
  const openAlexByDoi = async (doi: string) => {
    const j = (await client.get(
      `${oa}/works/doi:${encDoi(doi)}?mailto=${mailto}`,
    )) as OpenAlexWork | null;
    return j?.id ? fromOpenAlex(j) : null;
  };
  const openAlexSearch = async (q: string) => {
    const j = (await client.get(
      `${oa}/works?search=${encodeURIComponent(q)}&per-page=3&mailto=${mailto}`,
    )) as {
      results?: OpenAlexWork[];
    } | null;
    return (j?.results ?? []).map(fromOpenAlex);
  };

  async function resolve(ref: ParsedReference, index = 0): Promise<CheckResult> {
    const checked = new Set<SourceName>();
    const errors: string[] = [];
    const tryCall = async <T>(src: SourceName, fn: () => Promise<T>): Promise<T | undefined> => {
      if (!sources.has(src)) return undefined;
      try {
        const r = await fn();
        checked.add(src);
        return r;
      } catch (e) {
        if (e instanceof CancelledError || config.signal?.aborted) throw new CancelledError();
        errors.push(`${src === 'crossref' ? 'Crossref' : 'OpenAlex'}: ${(e as Error).message}`);
        return undefined;
      }
    };

    const base = { index, parsed: ref, sourcesChecked: [] as SourceName[] };
    let best: { c: CandidateRecord; s: MatchScores; viaDoi: boolean } | undefined;
    const consider = (c: CandidateRecord | null | undefined, viaDoi: boolean) => {
      if (!c) return;
      const s = scoreCandidate(ref, c);
      if (!isSameWork(s, viaDoi)) return;
      const rank = s.overall + (viaDoi ? 0.05 : 0) + (c.source === 'crossref' ? 0.001 : 0);
      const bestRank = best
        ? best.s.overall + (best.viaDoi ? 0.05 : 0) + (best.c.source === 'crossref' ? 0.001 : 0)
        : -1;
      if (rank > bestRank) best = { c, s, viaDoi };
    };

    // 1. DOI lookup.
    let doiResolved = false;
    if (ref.doi) {
      const c = await tryCall('crossref', () => crossrefByDoi(ref.doi as string));
      if (c) {
        doiResolved = true;
        consider(c, true);
      } else {
        const o = await tryCall('openalex', () => openAlexByDoi(ref.doi as string));
        if (o) {
          doiResolved = true;
          consider(o, true);
        }
      }
      // A DOI that resolves to a clearly different work: also search by text for the intended record.
      if (best && best.s.title < TITLE_PARTIAL && ref.title) {
        const viaDoiBest = best;
        best = undefined;
        await searchByText();
        if (!best || (best as { s: MatchScores }).s.title < TITLE_MATCH) best = viaDoiBest;
      }
    }

    async function searchByText() {
      const q = bibliographicQuery(ref);
      const crs = await tryCall('crossref', () => crossrefSearch(q));
      for (const c of crs ?? []) consider(c, false);
      const good = best && best.s.title >= TITLE_MATCH && best.s.overall >= 0.8;
      if (!good) {
        const oas = await tryCall('openalex', () => openAlexSearch(ref.title ?? q));
        for (const c of oas ?? []) consider(c, false);
      }
    }

    // 2. Bibliographic search when there is no DOI or it didn't resolve.
    if (!best) await searchByText();

    // 3. Prefer Crossref metadata: enrich an OpenAlex match that has a DOI.
    let crossrefRaw: CrossrefWork | undefined;
    const current = best as { c: CandidateRecord; s: MatchScores; viaDoi: boolean } | undefined;
    if (current && current.c.source === 'openalex' && current.c.doi && sources.has('crossref')) {
      const c = await tryCall('crossref', () => crossrefByDoi(current.c.doi as string));
      if (c) {
        const s = scoreCandidate(ref, c);
        best = { c, s, viaDoi: current.viaDoi };
      }
    }
    const final = best as { c: CandidateRecord; s: MatchScores; viaDoi: boolean } | undefined;
    if (final?.c.source === 'crossref') crossrefRaw = final.c.raw as CrossrefWork;

    const sourcesChecked = [...checked];
    if (!final) {
      if (errors.length > 0) {
        return {
          ...base,
          sourcesChecked,
          verdict: 'unchecked',
          diffs: [],
          message: 'Could not finish the check. Try again in a minute.',
          hints: [],
          error: errors.join('; '),
        };
      }
      const hints = notFoundHints(ref);
      if (ref.doi && !doiResolved) {
        hints.unshift(
          `The DOI ${ref.doi} is not registered with Crossref and was not found in OpenAlex. Check it for typos.`,
        );
      }
      return {
        ...base,
        sourcesChecked,
        verdict: 'not-found',
        diffs: [],
        message: NOT_FOUND_MESSAGE,
        hints,
      };
    }

    const diffs = diffFields(ref, final.c, final.s, final.viaDoi);
    const major = diffs.some((d) => d.severity === 'major');
    const retraction = checkRetraction(
      crossrefRaw,
      (final.c.raw as OpenAlexWork)?.is_retracted === true,
    );
    const confidence =
      Math.round(Math.min(1, final.s.overall + (final.viaDoi && !major ? 0.1 : 0)) * 100) / 100;
    const sourceLabel = final.c.source === 'crossref' ? 'a Crossref' : 'an OpenAlex';
    const SourceLabel = final.c.source === 'crossref' ? 'A Crossref' : 'An OpenAlex';
    const result: CheckResult = {
      ...base,
      sourcesChecked,
      verdict: major ? 'mismatch' : 'matched',
      confidence,
      scores: final.s,
      record: final.c,
      diffs,
      message: major
        ? `${SourceLabel} record was found, but some details differ from the reference.`
        : `Matched ${sourceLabel} record${final.c.doi ? ` (DOI ${final.c.doi})` : ''}.`,
      hints: [],
    };
    if (retraction.status !== 'none') result.retraction = retraction;
    return result;
  }

  return { resolve };
}
