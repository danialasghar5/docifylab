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
  StyleUnavailableError,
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

  it('reports IEEE as unavailable until its CSL is registered, then uses the registered XML', () => {
    expect(isStyleAvailable('ieee')).toBe(false);
    expect(() => formatReferences(items(), { style: 'ieee' })).toThrow(StyleUnavailableError);
    // Minimal numeric style standing in for ieee.csl, to exercise the registration path.
    registerStyle(
      'ieee',
      `<?xml version="1.0" encoding="utf-8"?>
<style xmlns="http://purl.org/net/xbiblio/csl" class="in-text" version="1.0">
  <info><title>Test numeric</title><id>test-numeric</id><updated>2026-01-01T00:00:00+00:00</updated></info>
  <citation><layout><text variable="citation-number" prefix="[" suffix="]"/></layout></citation>
  <bibliography>
    <layout>
      <text variable="citation-number" prefix="[" suffix="] "/>
      <names variable="author"><name initialize-with=". " delimiter=", " and="text"/></names>
      <text variable="title" quotes="true" prefix=", " suffix=","/>
      <text variable="container-title" font-style="italic" prefix=" "/>
      <text variable="volume" prefix=", vol. "/>
      <date variable="issued" prefix=", "><date-part name="year"/></date>
      <text value="."/>
    </layout>
  </bibliography>
</style>`,
    );
    expect(isStyleAvailable('ieee')).toBe(true);
    expect(formatReferences([crossrefToCsl(crossrefLeCun, 'x')], { style: 'ieee' })).toEqual([
      '[1] Y. LeCun, Y. Bengio, and G. Hinton, “Deep learning,” Nature, vol. 521, 2015.',
    ]);
    expect(availableStyles().map((s) => s.id)).toContain('ieee');
  });

  it('rejects dependent styles', () => {
    expect(() =>
      registerStyle('mla', '<style><info><link href="x" rel="independent-parent"/></info></style>'),
    ).toThrow(/Dependent/);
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
