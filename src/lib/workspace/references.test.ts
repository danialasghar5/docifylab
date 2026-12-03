import { describe, expect, it } from 'vitest';
import type { CheckResult } from '../research';
import {
  crossrefDiekelmann,
  crossrefList,
  crossrefOk,
  crossrefRetracted,
  mockFetch,
} from '../research/fixtures';
import {
  authorLine,
  bibtexWithChecks,
  decodeEntities,
  doiUrl,
  entriesFromPages,
  entriesToText,
  formatEntries,
  itemsFor,
  listHtml,
  listText,
  lookUp,
  outputName,
  progressText,
  readEntries,
  risText,
  sanitizeCslHtml,
  summarize,
  tokenizeCslHtml,
} from './references';

const noSleep = async () => {};

const APA_DIEKELMANN =
  'Diekelmann, S., & Born, J. (2010). The memory function of sleep. Nature Reviews Neuroscience, 11(2), 114–126. https://doi.org/10.1038/nrn2762';
const UNKNOWN =
  'Nobody, A. (2021). A study that no index has heard of. Journal of Nowhere, 1(1), 1–2.';

const result = (
  verdict: CheckResult['verdict'],
  extra: Partial<CheckResult> = {},
): CheckResult => ({
  index: 0,
  parsed: { raw: 'x', authors: [], kind: 'article' },
  verdict,
  diffs: [],
  message: '',
  hints: [],
  sourcesChecked: [],
  ...extra,
});

describe('entries', () => {
  it('round-trips through the numbered text written back to the box', () => {
    const entries = readEntries(`${APA_DIEKELMANN}\n\n${UNKNOWN}`);
    expect(entries).toHaveLength(2);
    const text = entriesToText(entries);
    expect(text.startsWith('[1] Diekelmann')).toBe(true);
    expect(readEntries(text).map((e) => e.text)).toEqual(entries.map((e) => e.text));
  });

  it('returns nothing for blank input', () => {
    expect(readEntries('  \n ')).toEqual([]);
  });

  it('needs a references heading in a PDF', () => {
    expect(entriesFromPages(['Introduction\nSome body text without a list.'])).toEqual([]);
    const pages = ['Intro text here.', `References\n[1] ${APA_DIEKELMANN}\n[2] ${UNKNOWN}`];
    expect(entriesFromPages(pages)).toHaveLength(2);
  });
});

describe('summary', () => {
  it('counts verdicts and flags, skipping entries still running', () => {
    const s = summarize(
      [
        result('matched'),
        undefined,
        result('mismatch'),
        result('not-found'),
        result('unchecked'),
        result('matched', {
          retraction: { status: 'retracted', notices: [], message: 'Retracted.' },
        }),
      ],
      6,
    );
    expect(s).toEqual({
      total: 6,
      done: 5,
      matched: 2,
      mismatch: 1,
      notFound: 1,
      unchecked: 1,
      flagged: 1,
    });
    expect(progressText(s.done, s.total)).toBe('Checked 5 of 6');
  });

  it('writes author lines and DOI links', () => {
    expect(authorLine([{ family: 'Born', given: 'Jan' }])).toBe('Jan Born');
    expect(authorLine([{ family: 'A' }, { family: 'B' }, { family: 'C' }, { family: 'D' }])).toBe(
      'A, B, C et al.',
    );
    expect(doiUrl('10.1016/s0140-6736(97)11096-0')).toBe(
      'https://doi.org/10.1016/s0140-6736(97)11096-0',
    );
    expect(doiUrl('10.1000/a b')).toBe('https://doi.org/10.1000/a%20b');
  });
});

describe('lookUp', () => {
  it('places streamed results by entry and reports progress', async () => {
    const { fetch } = mockFetch([
      ['api.crossref.org/works/10.1038', crossrefOk(crossrefDiekelmann)],
      ['api.crossref.org/works?', crossrefList([])],
    ]);
    const seen: string[] = [];
    const text = `${APA_DIEKELMANN}\n\n${UNKNOWN}`;
    const out = await lookUp(text, {
      fetch,
      config: { sleep: noSleep },
      onResult: (_r, done, total) => seen.push(progressText(done, total)),
    });
    expect(out.map((r) => r?.verdict)).toEqual(['matched', 'not-found']);
    expect(seen).toEqual(['Checked 1 of 2', 'Checked 2 of 2']);
  });

  it('stops when cancelled and leaves the rest undefined', async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    const { fetch, calls } = mockFetch([]);
    const out = await lookUp(`${APA_DIEKELMANN}\n\n${UNKNOWN}`, {
      fetch,
      signal: ctrl.signal,
      config: { sleep: noSleep },
    });
    expect(out).toEqual([undefined, undefined]);
    expect(calls).toHaveLength(0);
  });

  it('keeps retraction flags from the record', async () => {
    const { fetch } = mockFetch([
      ['api.crossref.org/works/10.1016', crossrefOk(crossrefRetracted)],
    ]);
    const out = await lookUp(
      'Wakefield, A. J. (1998). Ileal-lymphoid-nodular hyperplasia, non-specific colitis, and pervasive developmental disorder in children. The Lancet, 351(9103), 637–641. https://doi.org/10.1016/s0140-6736(97)11096-0',
      { fetch, config: { sleep: noSleep } },
    );
    expect(out[0]?.retraction?.status).toBe('retracted');
    expect(summarize(out).flagged).toBe(1);
  });
});

describe('exports', () => {
  const entries = readEntries(`${APA_DIEKELMANN}\n\n${UNKNOWN}`);

  it('uses parsed fields when there is no result', () => {
    const items = itemsFor(entries);
    expect(items.map((i) => i.id)).toEqual(['ref1', 'ref2']);
    expect(items[1].title).toBe('A study that no index has heard of');
  });

  it('marks unresolved BibTeX entries and keeps keys unique', () => {
    const items = itemsFor([...entries, ...entries.slice(1)]);
    const bib = bibtexWithChecks(items, new Set([1, 2]));
    expect(bib.match(/^@/gm)).toHaveLength(3);
    expect(bib.match(/^% check: entry \d/gm)).toHaveLength(2);
    expect(bib).toContain('% check: entry 2 was not matched');
    const keys = [...bib.matchAll(/^@\w+\{([^,]+),/gm)].map((m) => m[1]);
    expect(new Set(keys).size).toBe(3);
    expect(keys[2]).toBe(`${keys[1]}b`);
  });

  it('formats a list in a style, with text and safe HTML', () => {
    const f = formatEntries(itemsFor(entries), 'ieee');
    expect(f.map((e) => e.id)).toEqual(['ref1', 'ref2']);
    expect(f[0].text.startsWith('[1] S. Diekelmann and J. Born')).toBe(true);
    expect(f[0].html).toContain('<i>');
    expect(f[0].html).not.toContain('data-csl-entry-id');
    expect(listText(f).split('\n\n')).toHaveLength(2);
    const html = listHtml(f, 'References <IEEE>');
    expect(html).toContain('<title>References &#60;IEEE&#62;</title>');
    expect(html).toContain('class="csl-entry"');
    expect(risText(itemsFor(entries))).toMatch(/^TY {2}- JOUR/);
    expect(risText([])).toBe('');
  });

  it('never lets pasted markup through', () => {
    const items = itemsFor(
      readEntries(
        'Smith, J. (2019). <img src=x onerror=alert(1)> and <script>x</script>. Journal of Stuff, 3, 1–2.',
      ),
    );
    const [e] = formatEntries(items, 'apa');
    expect(e.html).not.toMatch(/<img|<script/i);
    expect(e.text).toContain('<script>');
  });

  it('names downloads after the source file', () => {
    expect(outputName('My paper.pdf', 'bib')).toBe('My paper-references.bib');
    expect(outputName(undefined, 'txt')).toBe('references.txt');
  });
});

describe('CSL HTML tokens', () => {
  it('keeps simple formatting and drops everything else', () => {
    const t = tokenizeCslHtml(
      '<div data-csl-entry-id="ref1" class="csl-entry">A &#38; B <i>Nature</i><script>x</script><a href="javascript:x">l</a> <span style="x" onclick="y">s</span></div>',
    );
    expect(t).toEqual([
      { type: 'open', tag: 'div', className: 'csl-entry' },
      { type: 'text', text: 'A & B ' },
      { type: 'open', tag: 'i' },
      { type: 'text', text: 'Nature' },
      { type: 'close', tag: 'i' },
      { type: 'text', text: 'x' },
      { type: 'text', text: 'l' },
      { type: 'text', text: ' ' },
      { type: 'open', tag: 'span' },
      { type: 'text', text: 's' },
      { type: 'close', tag: 'span' },
      { type: 'close', tag: 'div' },
    ]);
    expect(sanitizeCslHtml('<b onmouseover="x">a &lt; b</b><!-- c -->')).toBe('<b>a &#60; b</b>');
  });

  it('decodes entities', () => {
    expect(decodeEntities('&#38; &amp; &#x201C;q&#x201D; &lt;&gt; &bogus; &#0;')).toBe(
      '& & “q” <> &bogus; &#0;',
    );
  });
});
