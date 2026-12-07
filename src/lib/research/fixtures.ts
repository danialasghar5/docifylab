/**
 * Small recorded-shape fixtures for tests (trimmed Crossref / OpenAlex responses).
 * Values are illustrative; field names and nesting follow the live APIs.
 */
import type { FetchLike } from './resolve';

export const crossrefDiekelmann = {
  DOI: '10.1038/nrn2762',
  type: 'journal-article',
  title: ['The memory function of sleep'],
  author: [
    { given: 'Susanne', family: 'Diekelmann', sequence: 'first', affiliation: [] },
    { given: 'Jan', family: 'Born', sequence: 'additional', affiliation: [] },
  ],
  'container-title': ['Nature Reviews Neuroscience'],
  'short-container-title': ['Nat Rev Neurosci'],
  issued: { 'date-parts': [[2010, 1, 4]] },
  published: { 'date-parts': [[2010, 1, 4]] },
  volume: '11',
  issue: '2',
  page: '114-126',
  publisher: 'Springer Science and Business Media LLC',
  ISSN: ['1471-003X', '1471-0048'],
  URL: 'https://doi.org/10.1038/nrn2762',
};

export const crossrefLeCun = {
  DOI: '10.1038/nature14539',
  type: 'journal-article',
  title: ['Deep learning'],
  author: [
    { given: 'Yann', family: 'LeCun', sequence: 'first' },
    { given: 'Yoshua', family: 'Bengio', sequence: 'additional' },
    { given: 'Geoffrey', family: 'Hinton', sequence: 'additional' },
  ],
  'container-title': ['Nature'],
  issued: { 'date-parts': [[2015, 5, 27]] },
  volume: '521',
  issue: '7553',
  page: '436-444',
  publisher: 'Springer Science and Business Media LLC',
};

/** A retracted article (Crossref adds Retraction Watch data to `updated-by`). */
export const crossrefRetracted = {
  DOI: '10.1016/s0140-6736(97)11096-0',
  type: 'journal-article',
  title: [
    'RETRACTED: Ileal-lymphoid-nodular hyperplasia, non-specific colitis, and pervasive developmental disorder in children',
  ],
  author: [{ given: 'AJ', family: 'Wakefield', sequence: 'first' }],
  'container-title': ['The Lancet'],
  issued: { 'date-parts': [[1998, 2]] },
  volume: '351',
  issue: '9103',
  page: '637-641',
  'updated-by': [
    {
      updated: {
        'date-parts': [[2010, 2, 6]],
        'date-time': '2010-02-06T00:00:00Z',
        timestamp: 1265414400000,
      },
      DOI: '10.1016/s0140-6736(10)60175-4',
      type: 'retraction',
      source: 'retraction-watch',
      label: 'Retraction',
      'record-id': '12345',
    },
    {
      updated: { 'date-parts': [[2010, 2, 6]] },
      DOI: '10.1016/s0140-6736(10)60175-4',
      type: 'retraction',
      source: 'publisher',
      label: 'Retraction',
    },
  ],
};

/** The retraction notice itself (has `update-to`). */
export const crossrefNotice = {
  DOI: '10.1016/s0140-6736(10)60175-4',
  type: 'journal-article',
  title: [
    'Retraction—Ileal-lymphoid-nodular hyperplasia, non-specific colitis, and pervasive developmental disorder in children',
  ],
  author: [{ name: 'The Editors of The Lancet' }],
  'container-title': ['The Lancet'],
  issued: { 'date-parts': [[2010, 2]] },
  'update-to': [
    {
      updated: { 'date-parts': [[2010, 2, 6]] },
      DOI: '10.1016/s0140-6736(97)11096-0',
      type: 'retraction',
      source: 'publisher',
      label: 'Retraction',
    },
  ],
};

export const openAlexWalker = {
  id: 'https://openalex.org/W0000000001',
  doi: null,
  title: 'Why we sleep: Unlocking the power of sleep and dreams',
  display_name: 'Why we sleep: Unlocking the power of sleep and dreams',
  publication_year: 2017,
  type: 'book',
  is_retracted: false,
  authorships: [
    { author: { display_name: 'Matthew P. Walker' }, raw_author_name: 'Matthew Walker' },
  ],
  primary_location: { source: null },
  biblio: { volume: null, issue: null, first_page: null, last_page: null },
};

/**
 * Two invented papers by the same first author in the same year with overlapping titles: a text
 * search for the first can return the second.
 */
export const crossrefSameAuthorYearA = {
  DOI: '10.5555/sleep.older.2016',
  type: 'journal-article',
  title: ['Sleep and memory consolidation in older adults'],
  author: [
    { given: 'Rita', family: 'Okafor', sequence: 'first' },
    { given: 'Lena', family: 'Brandt', sequence: 'additional' },
  ],
  'container-title': ['Journal of Sleep Research'],
  issued: { 'date-parts': [[2016, 3, 1]] },
  volume: '25',
  issue: '2',
  page: '140-151',
};

export const crossrefSameAuthorYearB = {
  ...crossrefSameAuthorYearA,
  DOI: '10.5555/sleep.adolescents.2016',
  title: ['Sleep and memory consolidation in adolescents'],
  author: [
    { given: 'Rita', family: 'Okafor', sequence: 'first' },
    { given: 'Tom', family: 'Weiss', sequence: 'additional' },
  ],
  volume: '25',
  issue: '5',
  page: '512-520',
};

export interface MockResponse {
  status?: number;
  body?: unknown;
  headers?: Record<string, string>;
  /** Throw a network error instead of responding. */
  networkError?: boolean;
}

/**
 * A fetch mock routed by URL substring. Each route may give a list of responses consumed in order
 * (the last one repeats). Unrouted URLs return the default (404 unless given).
 */
export function mockFetch(
  routes: [match: string | RegExp, res: MockResponse | MockResponse[]][],
  fallback: MockResponse = { status: 404 },
) {
  const calls: string[] = [];
  const counters = new Map<number, number>();
  const fetch: FetchLike = async (url, init) => {
    calls.push(url);
    if (init?.signal?.aborted) throw Object.assign(new Error('Aborted'), { name: 'AbortError' });
    const idx = routes.findIndex(([m]) => (typeof m === 'string' ? url.includes(m) : m.test(url)));
    let res: MockResponse = fallback;
    if (idx >= 0) {
      const r = (routes[idx] as [string | RegExp, MockResponse | MockResponse[]])[1];
      const list = Array.isArray(r) ? r : [r];
      const n = counters.get(idx) ?? 0;
      counters.set(idx, n + 1);
      res = list[Math.min(n, list.length - 1)] as MockResponse;
    }
    if (res.networkError) throw new TypeError('Failed to fetch');
    const status = res.status ?? 200;
    const headers = res.headers ?? {};
    return {
      ok: status >= 200 && status < 300,
      status,
      headers: { get: (k: string) => headers[k.toLowerCase()] ?? null },
      json: async () => res.body,
    };
  };
  return { fetch, calls };
}

export const crossrefOk = (message: unknown): MockResponse => ({
  body: { status: 'ok', 'message-type': 'work', message },
});
export const crossrefList = (items: unknown[]): MockResponse => ({
  body: {
    status: 'ok',
    'message-type': 'work-list',
    message: { 'total-results': items.length, items },
  },
});
export const openAlexList = (results: unknown[]): MockResponse => ({
  body: { meta: { count: results.length }, results },
});
