import { describe, expect, it } from 'vitest';
import {
  crossrefDiekelmann,
  crossrefLeCun,
  crossrefList,
  crossrefNotice,
  crossrefOk,
  crossrefRetracted,
  crossrefSameAuthorYearA,
  crossrefSameAuthorYearB,
  mockFetch,
  openAlexList,
  openAlexWalker,
} from './fixtures';
import { resultToCsl, trustsRecord } from './format';
import { ReferenceChecker } from './index';
import { parseReference } from './parse';
import {
  containerSimilarity,
  createLimiter,
  createResolver,
  dice,
  fromCrossref,
  NOT_FOUND_MESSAGE,
  type ResolveConfig,
  scoreCandidate,
} from './resolve';
import { checkRetraction, classifyUpdateType, detectUpdates } from './retractions';

const noSleep = async () => {};
const cfg = (fetch: ResolveConfig['fetch'], extra: Partial<ResolveConfig> = {}): ResolveConfig => ({
  fetch,
  sleep: noSleep,
  ...extra,
});

const APA_DIEKELMANN =
  'Diekelmann, S., & Born, J. (2010). The memory function of sleep. Nature Reviews Neuroscience, 11(2), 114–126. https://doi.org/10.1038/nrn2762';

describe('scoring helpers', () => {
  it('dice and container similarity', () => {
    expect(dice('The memory function of sleep', 'the memory function of sleep.')).toBe(1);
    expect(dice('Deep learning', 'Deep residual learning')).toBeCloseTo(0.8);
    expect(containerSimilarity('Nat. Rev. Neurosci.', 'Nature Reviews Neuroscience')).toBe(1);
    expect(containerSimilarity('Journal of Sleep Research', 'Nature Reviews Neuroscience')).toBe(0);
  });
});

describe('resolve verdicts', () => {
  it('matched: exact DOI match, with mailto on the request', async () => {
    const { fetch, calls } = mockFetch([
      ['api.crossref.org/works/10.1038/nrn2762', crossrefOk(crossrefDiekelmann)],
    ]);
    const r = await createResolver(cfg(fetch)).resolve(parseReference(APA_DIEKELMANN));
    expect(r.verdict).toBe('matched');
    expect(r.confidence).toBeGreaterThan(0.9);
    expect(r.diffs).toEqual([]);
    expect(r.record?.doi).toBe('10.1038/nrn2762');
    expect(r.retraction).toBeUndefined();
    expect(calls).toEqual([
      'https://api.crossref.org/works/10.1038/nrn2762?mailto=contact%40docifylab.org',
    ]);
  });

  it('matched without DOI via bibliographic search', async () => {
    const { fetch, calls } = mockFetch([
      ['query.bibliographic=', crossrefList([crossrefLeCun, crossrefDiekelmann])],
    ]);
    const ref = parseReference(
      'Y. LeCun, Y. Bengio, and G. Hinton, "Deep learning," Nature, vol. 521, no. 7553, pp. 436–444, 2015.',
    );
    const r = await createResolver(cfg(fetch, { mailto: 'lab@example.org' })).resolve(ref);
    expect(r.verdict).toBe('matched');
    expect(r.record?.doi).toBe('10.1038/nature14539');
    expect(calls[0]).toContain('rows=3');
    expect(calls[0]).toContain('mailto=lab%40example.org');
    expect(calls).toHaveLength(1); // a strong Crossref match skips OpenAlex
  });

  it('year off by one stays matched with a minor diff; wrong year is a mismatch', async () => {
    const { fetch } = mockFetch([['query.bibliographic=', crossrefList([crossrefLeCun])]]);
    const resolver = createResolver(cfg(fetch));
    const near = await resolver.resolve(
      parseReference(
        'LeCun, Y., Bengio, Y., & Hinton, G. (2014). Deep learning. Nature, 521(7553), 436–444.',
      ),
    );
    expect(near.verdict).toBe('matched');
    expect(near.diffs).toEqual([
      expect.objectContaining({ field: 'year', cited: '2014', found: '2015', severity: 'minor' }),
    ]);

    const far = await resolver.resolve(
      parseReference(
        'LeCun, Y., Bengio, Y., & Hinton, G. (2009). Deep learning. Nature, 521(7553), 436–444.',
      ),
    );
    expect(far.verdict).toBe('mismatch');
    expect(far.diffs).toContainEqual(
      expect.objectContaining({ field: 'year', cited: '2009', found: '2015', severity: 'major' }),
    );
  });

  it('mismatch: wrong authors give a field-level diff', async () => {
    const { fetch } = mockFetch([
      ['api.crossref.org/works/10.1038/nrn2762', crossrefOk(crossrefDiekelmann)],
    ]);
    const r = await createResolver(cfg(fetch)).resolve(
      parseReference(
        'Smith, A., & Taylor, R. (2010). The memory function of sleep. Nature Reviews Neuroscience, 11(2), 114–126. doi:10.1038/nrn2762',
      ),
    );
    expect(r.verdict).toBe('mismatch');
    expect(r.diffs).toEqual([
      expect.objectContaining({
        field: 'authors',
        cited: 'Smith, Taylor',
        found: 'Diekelmann, Born',
        severity: 'major',
      }),
    ]);
    expect(r.message).toMatch(/details differ/);
  });

  it('mismatch: a DOI pointing at a different work', async () => {
    const { fetch } = mockFetch([
      ['api.crossref.org/works/10.1038/nature14539', crossrefOk(crossrefLeCun)],
      ['query.bibliographic=', crossrefList([])],
      ['api.openalex.org/works?search=', openAlexList([])],
    ]);
    const r = await createResolver(cfg(fetch)).resolve(
      parseReference(
        'Diekelmann, S., & Born, J. (2010). The memory function of sleep. Nature Reviews Neuroscience, 11(2), 114–126. https://doi.org/10.1038/nature14539',
      ),
    );
    expect(r.verdict).toBe('mismatch');
    expect(r.diffs.find((d) => d.field === 'title')).toMatchObject({
      severity: 'major',
      found: 'Deep learning',
    });
    // The record is a different work: exports must keep the cited reference, not LeCun's paper.
    expect(trustsRecord(r)).toBe(false);
    expect(resultToCsl(r).title).toMatch(/memory function of sleep/i);
  });

  it('a text-search record whose title only partly matches is never Matched, nor exported', async () => {
    const { fetch } = mockFetch([
      ['query.bibliographic=', crossrefList([crossrefSameAuthorYearB])],
      ['api.openalex.org/works?search=', openAlexList([])],
    ]);
    const ref = parseReference(
      'Okafor, R., & Brandt, L. (2016). Sleep and memory consolidation in older adults. Journal of Sleep Research, 25(2), 140–151.',
    );
    const s = scoreCandidate(ref, fromCrossref(crossrefSameAuthorYearB));
    expect(s.title).toBeGreaterThanOrEqual(0.6);
    expect(s.title).toBeLessThan(0.85);
    expect(s.firstAuthor).toBe(1);
    expect(s.year).toBe(1);

    const r = await createResolver(cfg(fetch)).resolve(ref);
    expect(r.verdict).toBe('mismatch');
    expect(r.diffs.find((d) => d.field === 'title')).toMatchObject({
      severity: 'major',
      found: 'Sleep and memory consolidation in adolescents',
      note: 'The title only partly matches; this may be a different work by the same author.',
    });
    expect(trustsRecord(r)).toBe(false);
    expect(resultToCsl(r).title).toBe('Sleep and memory consolidation in older adults');
    expect(resultToCsl(r).DOI).toBeUndefined();
  });

  it('prefers the paper whose title matches over a same-author, same-year neighbour', async () => {
    const { fetch } = mockFetch([
      ['query.bibliographic=', crossrefList([crossrefSameAuthorYearB, crossrefSameAuthorYearA])],
    ]);
    const r = await createResolver(cfg(fetch)).resolve(
      parseReference(
        'Okafor, R., & Brandt, L. (2016). Sleep and memory consolidation in older adults. Journal of Sleep Research, 25(2), 140–151.',
      ),
    );
    expect(r.verdict).toBe('matched');
    expect(r.record?.doi).toBe('10.5555/sleep.older.2016');
  });

  it('a partial title needs both the first author and the year to be considered', async () => {
    const { fetch } = mockFetch([
      ['query.bibliographic=', crossrefList([crossrefSameAuthorYearB])],
      ['api.openalex.org/works?search=', openAlexList([])],
    ]);
    const r = await createResolver(cfg(fetch)).resolve(
      parseReference(
        'Okafor, R., & Brandt, L. (2014). Sleep and memory consolidation in older adults. Journal of Sleep Research, 25(2), 140–151.',
      ),
    );
    expect(r.verdict).toBe('not-found');
  });

  it('a subtitle or punctuation difference still matches by text search', async () => {
    const { fetch } = mockFetch([['query.bibliographic=', crossrefList([crossrefDiekelmann])]]);
    const r = await createResolver(cfg(fetch)).resolve(
      parseReference(
        'Diekelmann, S., & Born, J. (2010). The memory function of sleep: A review. Nature Reviews Neuroscience, 11(2), 114–126.',
      ),
    );
    expect(r.scores?.title).toBeGreaterThanOrEqual(0.85);
    expect(r.verdict).toBe('matched');
    expect(trustsRecord(r)).toBe(true);
  });

  it('not-found: fabricated title gets the neutral message, never "fake"', async () => {
    const { fetch, calls } = mockFetch([
      ['query.bibliographic=', crossrefList([crossrefDiekelmann])],
      ['api.openalex.org/works?search=', openAlexList([])],
    ]);
    const r = await createResolver(cfg(fetch)).resolve(
      parseReference(
        'Henderson, K. L., & Obi, M. (2021). Quantum neural scaffolds for adolescent sleep hygiene. Journal of Applied Cognitive Futures, 4(2), 55–71.',
      ),
    );
    expect(r.verdict).toBe('not-found');
    expect(r.message).toBe(NOT_FOUND_MESSAGE);
    expect(JSON.stringify(r)).not.toMatch(/fake|fabricat/i);
    expect(calls.some((u) => u.startsWith('https://api.openalex.org/works?search='))).toBe(true);
  });

  it('not-found book gets the indexing hint; OpenAlex can still match books', async () => {
    const none = mockFetch([], { body: { message: { items: [] }, results: [] } });
    const book = parseReference(
      'Smith, J. (2019). A history of the Punjab canal colonies (2nd ed.). Sang-e-Meel Publications.',
    );
    const r = await createResolver(cfg(none.fetch)).resolve(book);
    expect(r.verdict).toBe('not-found');
    expect(r.hints[0]).toMatch(/Books, theses.*not indexed/);

    const { fetch } = mockFetch([
      ['query.bibliographic=', crossrefList([])],
      ['api.openalex.org/works?search=', openAlexList([openAlexWalker])],
    ]);
    const w = await createResolver(cfg(fetch)).resolve(
      parseReference(
        'Walker, M. P. (2017). Why we sleep: Unlocking the power of sleep and dreams. Scribner.',
      ),
    );
    expect(w.verdict).toBe('matched');
    expect(w.record?.source).toBe('openalex');
  });

  it('unchecked: network failure after retries', async () => {
    const { fetch, calls } = mockFetch([], { networkError: true });
    const r = await createResolver(cfg(fetch, { retries: 2 })).resolve(
      parseReference(APA_DIEKELMANN),
    );
    expect(r.verdict).toBe('unchecked');
    expect(r.error).toMatch(/Crossref: Failed to fetch/);
    expect(calls.filter((u) => u.includes('crossref.org/works/10.1038'))).toHaveLength(3);
  });

  it('retries 429 and 5xx with backoff, honouring Retry-After', async () => {
    const waits: number[] = [];
    const { fetch, calls } = mockFetch([
      [
        'api.crossref.org/works/10.1038/nrn2762',
        [
          { status: 429, headers: { 'retry-after': '2' } },
          { status: 503 },
          crossrefOk(crossrefDiekelmann),
        ],
      ],
    ]);
    const r = await createResolver(
      cfg(fetch, {
        backoffMs: 100,
        sleep: async (ms) => {
          waits.push(ms);
        },
      }),
    ).resolve(parseReference(APA_DIEKELMANN));
    expect(r.verdict).toBe('matched');
    expect(calls).toHaveLength(3);
    expect(waits[0]).toBe(2000);
    expect(waits[1]).toBeGreaterThanOrEqual(200);
  });

  it('flags retractions on a matched record', async () => {
    const { fetch } = mockFetch([
      ['crossref.org/works/10.1016/s0140-6736(97)11096-0', crossrefOk(crossrefRetracted)],
    ]);
    const r = await createResolver(cfg(fetch)).resolve(
      parseReference(
        'Wakefield, A. J. (1998). Ileal-lymphoid-nodular hyperplasia, non-specific colitis, and pervasive developmental disorder in children. The Lancet, 351(9103), 637–641. https://doi.org/10.1016/S0140-6736(97)11096-0',
      ),
    );
    expect(r.verdict).toBe('matched');
    expect(r.retraction?.status).toBe('retracted');
    expect(r.retraction?.message).toMatch(/^Retracted on 2010-02-06/);
  });
});

describe('retractions', () => {
  it('classifies Crossmark and Retraction Watch update types', () => {
    expect(classifyUpdateType('partial_retraction')).toBe('retraction');
    expect(classifyUpdateType('withdrawal')).toBe('retraction');
    expect(classifyUpdateType('Expression of concern')).toBe('expression-of-concern');
    expect(classifyUpdateType('expression_of_concern')).toBe('expression-of-concern');
    expect(classifyUpdateType('erratum')).toBe('correction');
    expect(classifyUpdateType('Reinstatement')).toBe('reinstatement');
    expect(classifyUpdateType('new_version')).toBe('other');
  });

  it('merges duplicate notices from publisher and Retraction Watch', () => {
    const n = detectUpdates(crossrefRetracted);
    expect(n).toHaveLength(1);
    expect(n[0]).toMatchObject({
      direction: 'updated-by',
      kind: 'retraction',
      source: 'retraction-watch',
      recordId: '12345',
      date: '2010-02-06',
    });
  });

  it('recognises a retraction notice, corrections, concerns, relations and reinstatements', () => {
    expect(checkRetraction(crossrefNotice).status).toBe('is-notice');
    expect(checkRetraction({ 'updated-by': [{ DOI: '10.1/x', type: 'correction' }] }).status).toBe(
      'corrected',
    );
    expect(
      checkRetraction({
        'updated-by': [
          { DOI: '10.1/c', type: 'correction' },
          { DOI: '10.1/e', type: 'expression_of_concern', updated: { 'date-parts': [[2021, 3]] } },
        ],
      }),
    ).toMatchObject({
      status: 'expression-of-concern',
      message: 'Expression of concern published on 2021-03 (notice DOI 10.1/e).',
    });
    expect(
      checkRetraction({ relation: { 'is-retracted-by': [{ id: '10.1/R', 'id-type': 'doi' }] } })
        .status,
    ).toBe('retracted');
    expect(
      checkRetraction({
        'updated-by': [
          { type: 'retraction', updated: { 'date-parts': [[2019, 1, 1]] } },
          {
            type: 'Reinstatement',
            source: 'retraction-watch',
            updated: { 'date-parts': [[2020, 6, 1]] },
          },
        ],
      }).status,
    ).toBe('corrected');
    expect(checkRetraction({}, true).status).toBe('retracted');
    expect(checkRetraction(null)).toEqual({ status: 'none', notices: [], message: '' });
  });
});

describe('ReferenceChecker', () => {
  const LIST = `References
Diekelmann, S., & Born, J. (2010). The memory function of sleep. Nature Reviews Neuroscience, 11(2), 114–126. https://doi.org/10.1038/nrn2762

LeCun, Y., Bengio, Y., & Hinton, G. (2015). Deep learning. Nature, 521(7553), 436–444.

Henderson, K. L. (2021). Quantum neural scaffolds for adolescent sleep hygiene. Journal of Applied Cognitive Futures, 4(2), 55–71.`;

  it('streams results with progress and respects the request concurrency limit', async () => {
    let inFlight = 0;
    let peak = 0;
    const inner = mockFetch([
      ['works/10.1038/nrn2762', crossrefOk(crossrefDiekelmann)],
      [/query\.bibliographic=LeCun/, crossrefList([crossrefLeCun])],
      ['query.bibliographic=', crossrefList([])],
      ['openalex.org/works?search=', openAlexList([])],
    ]);
    const fetch: ResolveConfig['fetch'] = async (u, i) => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight--;
      return inner.fetch(u, i);
    };
    const progress: number[] = [];
    const checker = new ReferenceChecker(cfg(fetch, { concurrency: 2 }));
    const results = [];
    for await (const r of checker.checkReferences(LIST, {
      onProgress: (p) => progress.push(p.done),
    }))
      results.push(r);
    expect(results.map((r) => [r.index, r.verdict]).sort()).toEqual([
      [0, 'matched'],
      [1, 'matched'],
      [2, 'not-found'],
    ]);
    expect(progress).toEqual([1, 2, 3]);
    expect(peak).toBeLessThanOrEqual(2);
  });

  it('stops when cancelled', async () => {
    const ctrl = new AbortController();
    const slow: ResolveConfig['fetch'] = (_u, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () =>
          reject(Object.assign(new Error('aborted'), { name: 'AbortError' })),
        );
      });
    const checker = new ReferenceChecker(cfg(slow));
    const seen = [];
    setTimeout(() => ctrl.abort(), 10);
    for await (const r of checker.checkReferences(LIST, { signal: ctrl.signal })) seen.push(r);
    expect(seen).toEqual([]);
  });

  it('times out slow requests and reports unchecked', async () => {
    const hang: ResolveConfig['fetch'] = (_u, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () =>
          reject(Object.assign(new Error('aborted'), { name: 'AbortError' })),
        );
      });
    const results = await new ReferenceChecker(cfg(hang, { timeoutMs: 5, retries: 0 })).checkAll(
      APA_DIEKELMANN,
    );
    expect(results[0]?.verdict).toBe('unchecked');
    expect(results[0]?.error).toMatch(/Timed out after 5 ms/);
  });
});

describe('createLimiter', () => {
  it('never exceeds the limit', async () => {
    const run = createLimiter(3);
    let active = 0;
    let peak = 0;
    await Promise.all(
      Array.from({ length: 10 }, () =>
        run(async () => {
          active++;
          peak = Math.max(peak, active);
          await new Promise((r) => setTimeout(r, 1));
          active--;
        }),
      ),
    );
    expect(peak).toBe(3);
  });
});

describe('scoreCandidate: journal-name records', () => {
  const rec = (title: string, year: number) => ({
    source: 'crossref' as const,
    title,
    authors: [{ family: 'Modan', given: 'B' }],
    year,
    container: title,
  });

  it('does not treat a record titled with the cited journal as the same work', () => {
    const ref = parseReference(
      'Wakefield AJ, Murch SH, Anthony A, et al. Ileal-lymphoid-nodular hyperplasia, non-specific colitis, and pervasive developmental disorder in children. Lancet. 1998;351(9103):637-641.',
    );
    expect(scoreCandidate(ref, rec('The Lancet', 1974) as never).title).toBeLessThan(0.6);
  });

  it('does not treat a proceedings volume record as the cited paper', () => {
    const ref = parseReference(
      'Vaswani A, Shazeer N, Parmar N, et al. Attention is all you need. Advances in Neural Information Processing Systems. 2019;30.',
    );
    const s = scoreCandidate(
      ref,
      rec('Advances in Neural Information Processing Systems 35', 2022) as never,
    );
    expect(s.title).toBeLessThan(0.6);
  });
});
