import { afterEach, describe, expect, it, vi } from 'vitest';
import { crossrefDiekelmann, crossrefLeCun, openAlexWalker } from './fixtures';
import {
  availableStyles,
  crossrefToCsl,
  formatReferences,
  isStyleAvailable,
  parsedToCsl,
  recordToCsl,
  registerStyle,
  STYLES,
  toBibtex,
  toRis,
} from './format';
import { parseReference } from './parse';
import { fromOpenAlex } from './resolve';

const items = () => [
  crossrefToCsl(crossrefDiekelmann, 'diekelmann'),
  crossrefToCsl(crossrefLeCun, 'lecun'),
];

afterEach(() => vi.restoreAllMocks());

describe('formatReferences', () => {
  it('renders APA 7', () => {
    expect(formatReferences(items(), { style: 'apa' })).toEqual([
      'Diekelmann, S., & Born, J. (2010). The memory function of sleep. Nature Reviews Neuroscience, 11(2), 114–126. https://doi.org/10.1038/nrn2762',
      'LeCun, Y., Bengio, Y., & Hinton, G. (2015). Deep learning. Nature, 521(7553), 436–444. https://doi.org/10.1038/nature14539',
    ]);
  });

  it('renders APA as HTML with italics', () => {
    const [first] = formatReferences(items(), { style: 'apa', format: 'html' });
    expect(first).toContain('<i>Nature Reviews Neuroscience</i>, <i>11</i>(2)');
  });

  it('renders Vancouver and Harvard (Cite Them Right)', () => {
    expect(formatReferences(items(), { style: 'vancouver' })[1]).toBe(
      '2. LeCun Y, Bengio Y, Hinton G. Deep learning. Nature. 2015 May 27;521(7553):436–44. doi:10.1038/nature14539',
    );
    expect(formatReferences(items(), { style: 'harvard' })[0]).toMatch(
      /^Diekelmann, S\. and Born, J\. \(2010\) .The memory function of sleep,. Nature Reviews Neuroscience, 11\(2\), pp\. 114–126\./,
    );
  });

  it('renders IEEE from the bundled official CSL', () => {
    expect(formatReferences(items(), { style: 'ieee' })).toEqual([
      '[1] S. Diekelmann and J. Born, “The memory function of sleep,” Nat Rev Neurosci, vol. 11, no. 2, pp. 114–126, Jan. 2010, doi: 10.1038/nrn2762.',
      '[2] Y. LeCun, Y. Bengio, and G. Hinton, “Deep learning,” Nature, vol. 521, no. 7553, pp. 436–444, May 2015, doi: 10.1038/nature14539.',
    ]);
    expect(formatReferences(items(), { style: 'ieee', format: 'html' })[1]).toContain('<i>Nature</i>');
  });

  it('renders MLA 9 from the bundled official CSL (et al. for three or more authors)', () => {
    expect(formatReferences(items(), { style: 'mla' })).toEqual([
      'Diekelmann, Susanne, and Jan Born. “The Memory Function of Sleep.” Nature Reviews Neuroscience, vol. 11, no. 2, Jan. 2010, pp. 114–26, https://doi.org/10.1038/nrn2762.',
      'LeCun, Yann, et al. “Deep Learning.” Nature, vol. 521, no. 7553, May 2015, pp. 436–44, https://doi.org/10.1038/nature14539.',
    ]);
  });

  it('renders Chicago 18th author-date from the bundled official CSL', () => {
    expect(formatReferences(items(), { style: 'chicago-author-date' })).toEqual([
      'Diekelmann, Susanne, and Jan Born. 2010. “The Memory Function of Sleep.” Nature Reviews Neuroscience 11 (2): 114–26. https://doi.org/10.1038/nrn2762.',
      'LeCun, Yann, Yoshua Bengio, and Geoffrey Hinton. 2015. “Deep Learning.” Nature 521 (7553): 436–44. https://doi.org/10.1038/nature14539.',
    ]);
  });

  it('has every listed style available', () => {
    expect(availableStyles().map((s) => s.id)).toEqual(STYLES.map((s) => s.id));
    for (const s of STYLES) expect(isStyleAvailable(s.id)).toBe(true);
  });

  it('rejects dependent styles', () => {
    expect(() =>
      registerStyle('mla', '<style><info><link href="x" rel="independent-parent"/></info></style>'),
    ).toThrow(/Dependent/);
  });

  it('resolves citation-js network module to the throwing stub', async () => {
    const { default: syncFetch } = await import('sync-fetch-undici');
    expect(() => (syncFetch as () => unknown)()).toThrow(/disabled/);
  });

  it('never touches the network', () => {
    const spy = vi.spyOn(globalThis, 'fetch');
    formatReferences(items(), { style: 'apa' });
    toBibtex(items());
    expect(spy).not.toHaveBeenCalled();
  });
});

describe('CSL conversion', () => {
  it('maps OpenAlex records and parsed references', () => {
    const book = recordToCsl(fromOpenAlex(openAlexWalker), 'w');
    expect(book).toMatchObject({
      type: 'book',
      title: 'Why we sleep: Unlocking the power of sleep and dreams',
      author: [{ family: 'Walker', given: 'Matthew P.' }],
    });
    const p = parsedToCsl(
      parseReference(
        'Smith AB, Jones CD. Effect of exercise on blood pressure. BMJ. 2019;364(2):123-9.',
      ),
      'p',
    );
    expect(p).toMatchObject({
      type: 'article-journal',
      'container-title': 'BMJ',
      volume: '364',
      issue: '2',
      page: '123–9',
      issued: { 'date-parts': [[2019]] },
    });
  });

  it('strips JATS markup from Crossref titles', () => {
    const c = crossrefToCsl(
      { ...crossrefLeCun, title: ['Deep learning in <i>C. elegans</i> &amp; mice'] },
      'j',
    );
    expect(c.title).toBe('Deep learning in C. elegans & mice');
  });
});

describe('exports', () => {
  it('BibTeX', () => {
    const bib = toBibtex(items());
    expect(bib).toContain('@article{Diekelmann2010memory,');
    expect(bib).toContain('author = {Diekelmann, Susanne and Born, Jan}');
    expect(bib).toContain('pages = {114--126}');
    expect(bib).toContain('doi = {10.1038/nrn2762}');
    expect(bib).toContain('month = {1},');
    expect(bib).not.toMatch(/month = {[a-z]+ \d/);
    expect(bib).toContain('@article{LeCun2015Deep,');
  });

  it('RIS', () => {
    const ris = toRis(items());
    expect(ris.split('\n\n')).toHaveLength(2);
    expect(ris).toContain(
      [
        'TY  - JOUR',
        'AU  - Diekelmann, Susanne',
        'AU  - Born, Jan',
        'TI  - The memory function of sleep',
        'JO  - Nature Reviews Neuroscience',
        'PY  - 2010',
        'DA  - 2010/01/04',
        'VL  - 11',
        'IS  - 2',
        'SP  - 114',
        'EP  - 126',
      ].join('\n'),
    );
    expect(ris).toContain(
      'DO  - 10.1038/nature14539\nUR  - https://doi.org/10.1038/nature14539\nER  - ',
    );
  });
});
