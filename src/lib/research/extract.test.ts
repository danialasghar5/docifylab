import { describe, expect, it } from 'vitest';
import { extractReferences, joinLines } from './extract';
import { findDoi, parseReference } from './parse';

const APA_PAPER = [
  `Running head: SLEEP AND MEMORY
Contents
1 Introduction ........ 1
References ........ 12

1 Introduction
Sleep supports memory consolidation (Walker & Stickgold, 2004).`,
  `Discussion
These results extend prior work.

References
Diekelmann, S., & Born, J. (2010). The memory function of sleep. Nature Reviews
    Neuroscience, 11(2), 114–126. https://doi.org/10.1038/nrn2762
Rasch, B., & Born, J. (2013). About sleep's role in memory. Physiological Re-
    views, 93(2), 681–766. https://doi.org/10.1152/physrev.00032.
    2012
Walker, M. P. (2017). Why we sleep: Unlocking the power of sleep and dreams.
    Scribner.
14
Walker, M. P., & Stickgold, R. (2004). Sleep-dependent learning and memory consoli-
    dation. Neuron, 44(1), 121–133. https://doi.org/10.1016/j.neuron.2004.09.012

Appendix A
Questionnaire items, Smith, J. (2020). Not a reference.`,
];

const IEEE_PAPER = `I. INTRODUCTION
Deep residual networks [1] and attention [2] changed vision.
REFERENCES
[1] K. He, X. Zhang, S. Ren, and J. Sun, "Deep residual learning for image
recognition," in Proc. IEEE Conf. Comput. Vis. Pattern Recognit. (CVPR), 2016,
pp. 770–778, doi: 10.1109/CVPR.2016.90.
[2] A. Vaswani et al., "Attention is all you need," in Advances in Neural Infor-
mation Processing Systems, vol. 30, 2017, pp. 5998–6008.
[3] Y. LeCun, Y. Bengio, and G. Hinton, "Deep learning," Nature, vol. 521, no.
7553, pp. 436–444, May 2015.
ACKNOWLEDGMENT
The authors thank the reviewers.`;

describe('extractReferences', () => {
  it('splits an APA list with hanging indents, joins hyphenation and wrapped DOIs, stops at the appendix', () => {
    const { entries, heading, layout } = extractReferences(APA_PAPER);
    expect(heading).toBe('References');
    expect(layout).toBe('author-year');
    expect(entries).toHaveLength(4);
    expect(entries[0]?.text).toBe(
      'Diekelmann, S., & Born, J. (2010). The memory function of sleep. Nature Reviews Neuroscience, 11(2), 114–126. https://doi.org/10.1038/nrn2762',
    );
    expect(entries[1]?.text).toContain('Physiological Reviews, 93(2)');
    expect(entries[1]?.text).toContain('https://doi.org/10.1152/physrev.00032.2012');
    expect(entries[3]?.text).toContain('memory consolidation. Neuron');
    expect(entries.some((e) => e.text.includes('Questionnaire'))).toBe(false);
  });

  it('splits author-year entries without indentation using completeness and author cues', () => {
    const flat = APA_PAPER.map((p) => p.replace(/^ {4}/gm, ''));
    const { entries } = extractReferences(flat);
    expect(entries.map((e) => e.text.slice(0, 12))).toEqual([
      'Diekelmann, ',
      'Rasch, B., &',
      'Walker, M. P',
      'Walker, M. P',
    ]);
  });

  it('splits an IEEE bracket-numbered list and stops at ACKNOWLEDGMENT', () => {
    const { entries, layout } = extractReferences([IEEE_PAPER]);
    expect(layout).toBe('bracket-numbered');
    expect(entries.map((e) => e.label)).toEqual(['1', '2', '3']);
    expect(entries[0]?.text).toBe(
      'K. He, X. Zhang, S. Ren, and J. Sun, "Deep residual learning for image recognition," in Proc. IEEE Conf. Comput. Vis. Pattern Recognit. (CVPR), 2016, pp. 770–778, doi: 10.1109/CVPR.2016.90.',
    );
    expect(entries[1]?.text).toContain('Neural Information Processing');
    expect(entries[2]?.text).toContain('no. 7553');
  });

  it('splits dot-numbered Vancouver lists only on sequential numbers', () => {
    const text = `Reference list
1. Smith AB, Jones CD. Effect of exercise on blood pressure. BMJ. 2019;364:l123.
2. Lee K. A trial of
12. things that wrap. Lancet. 2020;395(10225):100-8.
3. Brown T. Third entry here. JAMA. 2018;320(1):1-2.`;
    const { entries, layout } = extractReferences(text);
    expect(layout).toBe('dot-numbered');
    expect(entries).toHaveLength(3);
    expect(entries[1]?.text).toBe(
      'Lee K. A trial of 12. things that wrap. Lancet. 2020;395(10225):100-8.',
    );
  });

  it('treats pasted text without a heading as a list unless requireHeading is set', () => {
    const pasted =
      'Smith, J. (2020). A title. Journal, 1(1), 1–2.\n\nDoe, J. (2019). Other title. Journal, 2, 3–4.';
    expect(extractReferences(pasted).entries).toHaveLength(2);
    expect(extractReferences(pasted, { requireHeading: true }).entries).toHaveLength(0);
  });

  it('recognises multilingual headings', () => {
    const { entries, heading } = extractReferences(
      'Texte\nBibliographie\nDupont, J. (2015). Un titre. Revue, 3, 1–9.',
    );
    expect(heading).toBe('Bibliographie');
    expect(entries).toHaveLength(1);
  });
});

describe('joinLines', () => {
  it('removes soft hyphens but keeps compound and DOI hyphens', () => {
    expect(joinLines(['experi-', 'ment'])).toBe('experiment');
    expect(joinLines(['Smith-', 'Jones'])).toBe('Smith-Jones');
    expect(joinLines(['https://doi.org/10.1000/abc-', 'def'])).toBe(
      'https://doi.org/10.1000/abc-def',
    );
  });

  it('keeps the hyphen after a compound prefix', () => {
    expect(joinLines(['Validity of self-', 'report measures'])).toBe(
      'Validity of self-report measures',
    );
    expect(joinLines(['A non-', 'linear model'])).toBe('A non-linear model');
    expect(joinLines(['well-', 'being in adults'])).toBe('well-being in adults');
    expect(joinLines(['a meta-', 'analysis'])).toBe('a meta-analysis');
    expect(joinLines(['state-of-the-', 'art results'])).toBe('state-of-the-art results');
  });

  it('keeps the hyphen before a common compound second half', () => {
    expect(joinLines(['shared decision-', 'making in primary care'])).toBe('shared decision-making in primary care');
    expect(joinLines(['an evidence-', 'based approach'])).toBe('an evidence-based approach');
    expect(joinLines(['long-', 'term outcomes'])).toBe('long-term outcomes');
    expect(joinLines(['a cross-', 'sectional survey'])).toBe('a cross-sectional survey');
    expect(joinLines(['patient-', 'reported outcomes'])).toBe('patient-reported outcomes');
    // A split word whose second half merely starts like a tail is still joined.
    expect(joinLines(['an experi-', 'mental design'])).toBe('an experimental design');
  });

  it('removes the hyphen of an ordinary word split, including common prefix look-alikes', () => {
    expect(joinLines(['an experi-', 'ment'])).toBe('an experiment');
    expect(joinLines(['mea-', 'surement error'])).toBe('measurement error');
    expect(joinLines(['multi-', 'ple outcomes'])).toBe('multiple outcomes');
    expect(joinLines(['a data-', 'base of trials'])).toBe('a database of trials');
    expect(joinLines(['re-', 'search methods'])).toBe('research methods');
    expect(joinLines(['for ex-', 'ample'])).toBe('for example');
  });

  it('keeps the hyphen before a capital or a digit', () => {
    expect(joinLines(['anti-', 'Semitism'])).toBe('anti-Semitism');
    expect(joinLines(['COVID-', '19 pandemic'])).toBe('COVID-19 pandemic');
  });

  it('follows how the same word is written elsewhere in the text', () => {
    const context = 'Participants completed a decision-making task and a follow-up survey.';
    expect(joinLines(['decision-', 'making under risk'], context)).toBe(
      'decision-making under risk',
    );
    expect(joinLines(['a follow-', 'up study'], context)).toBe('a follow-up study');
    // Without context nothing marks "follow-up" as a compound, so the split is joined.
    expect(joinLines(['a follow-', 'up study'])).toBe('a followup study');
  });
});

describe('extractReferences hyphenation', () => {
  it('keeps compound hyphens split across lines and uses the document as context', () => {
    const doc = `Method
We used a cross-sectional design and a decision-making task.
References
Smith, J. (2020). Self-reported sleep and non-
    linear effects of decision-
    making in a cross-
    sectional sample. Journal of Sleep, 3(1), 1–9.
Jones, K. (2019). A measure-
    ment study. Journal of Tests, 2, 3–4.`;
    const { entries } = extractReferences(doc);
    expect(entries[0]?.text).toContain(
      'non-linear effects of decision-making in a cross-sectional sample',
    );
    expect(entries[1]?.text).toContain('A measurement study');
  });
});

describe('findDoi', () => {
  it.each([
    ['https://doi.org/10.1038/nrn2762.', '10.1038/nrn2762'],
    ['http://dx.doi.org/10.1016/S0140-6736(20)30183-5).', '10.1016/s0140-6736(20)30183-5'],
    ['doi: 10.1109/CVPR.2016.90,', '10.1109/cvpr.2016.90'],
    [
      'DOI 10.1002/(SICI)1097-4571(199806)49:8<693::AID-ASI4>3.0.CO;2-0',
      '10.1002/(sici)1097-4571(199806)49:8',
    ],
    ['https://doi.org/10.1002%2Fanie.201915678', '10.1002/anie.201915678'],
    ['(https://doi.org/10.1037/0003-066X.59.1.29)', '10.1037/0003-066x.59.1.29'],
    ['doi:10.1000/xyz123];', '10.1000/xyz123'],
    ['no identifier here 10.12/abc', undefined],
  ])('%s', (input, expected) => {
    expect(findDoi(input)).toBe(expected);
  });
});

describe('parseReference', () => {
  it('parses APA journal articles', () => {
    const p = parseReference(
      'Diekelmann, S., & Born, J. (2010). The memory function of sleep. Nature Reviews Neuroscience, 11(2), 114–126. https://doi.org/10.1038/nrn2762',
    );
    expect(p).toMatchObject({
      doi: '10.1038/nrn2762',
      year: 2010,
      title: 'The memory function of sleep',
      container: 'Nature Reviews Neuroscience',
      volume: '11',
      issue: '2',
      pages: '114–126',
      kind: 'article',
    });
    expect(p.authors).toEqual([
      { family: 'Diekelmann', given: 'S.' },
      { family: 'Born', given: 'J.' },
    ]);
  });

  it('parses IEEE conference and journal entries', () => {
    const c = parseReference(
      'K. He, X. Zhang, S. Ren, and J. Sun, "Deep residual learning for image recognition," in Proc. IEEE Conf. Comput. Vis. Pattern Recognit. (CVPR), 2016, pp. 770–778.',
    );
    expect(c.title).toBe('Deep residual learning for image recognition');
    expect(c.authors[0]).toEqual({ family: 'He', given: 'K.' });
    expect(c.authors).toHaveLength(4);
    expect(c.year).toBe(2016);
    expect(c.pages).toBe('770–778');
    expect(c.kind).toBe('conference');

    const j = parseReference(
      'Y. LeCun, Y. Bengio, and G. Hinton, “Deep learning,” Nature, vol. 521, no. 7553, pp. 436–444, May 2015.',
    );
    expect(j).toMatchObject({
      title: 'Deep learning',
      container: 'Nature',
      volume: '521',
      issue: '7553',
      pages: '436–444',
      year: 2015,
    });
  });

  it('parses Vancouver entries', () => {
    const v = parseReference(
      'Smith AB, Jones CD. Effect of exercise on blood pressure. BMJ. 2019;364(2):123-9.',
    );
    expect(v.authors).toEqual([
      { family: 'Smith', given: 'AB' },
      { family: 'Jones', given: 'CD' },
    ]);
    expect(v).toMatchObject({
      title: 'Effect of exercise on blood pressure',
      container: 'BMJ',
      year: 2019,
      volume: '364',
      issue: '2',
      pages: '123–9',
    });
  });

  it('parses MLA entries and flags et al.', () => {
    const m = parseReference(
      'Smith, John, and Jane Doe. "Reading in the Margins." Modern Philology, vol. 12, no. 3, 2018, pp. 45-67.',
    );
    expect(m.authors).toEqual([
      { family: 'Smith', given: 'John' },
      { family: 'Doe', given: 'Jane' },
    ]);
    expect(m.title).toBe('Reading in the Margins.'.replace(/\.$/, ''));
    expect(parseReference('A. Vaswani et al., "Attention is all you need," 2017.').etAl).toBe(true);
  });

  it('recognises books and theses', () => {
    expect(parseReference('Walker, M. P. (2017). Why we sleep. Scribner Press.').kind).toBe('book');
    expect(
      parseReference(
        'Khan, A. (2021). Water governance in Punjab [Doctoral dissertation, University of Lahore].',
      ).kind,
    ).toBe('thesis');
  });
});
