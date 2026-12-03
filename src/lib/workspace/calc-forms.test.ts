import { describe, expect, it } from 'vitest';
import { resolveTest } from '../methods';
import { APA_EXAMPLES, formatExample, parseMarkedTemplate, runApaFormat } from './apa-form';
import { BAD_INPUT, checkNumber, parseDecimal, readFields } from './calc-input';
import { itemFlags, itemTableHtml, itemTableTsv, runCronbach } from './cronbach-form';
import { runEffectSize } from './effect-size-form';
import { runSampleSize } from './sample-size-form';
import { answer, answersFromHash, answersToHash, back } from './selector-state';

describe('parseDecimal', () => {
  it('reads points, commas, signs and the Unicode minus', () => {
    expect(parseDecimal('0.5')).toBe(0.5);
    expect(parseDecimal(' 0,5 ')).toBe(0.5);
    expect(parseDecimal('.25')).toBe(0.25);
    expect(parseDecimal('−1.5')).toBe(-1.5);
    expect(parseDecimal('+3')).toBe(3);
    expect(parseDecimal('1e-4')).toBe(0.0001);
  });
  it('returns null for empty and NaN for junk', () => {
    expect(parseDecimal('')).toBeNull();
    expect(parseDecimal(undefined)).toBeNull();
    expect(parseDecimal('abc')).toBeNaN();
    expect(parseDecimal('1,000,000')).toBeNaN();
    expect(parseDecimal(BAD_INPUT)).toBeNaN();
  });
});

describe('readFields', () => {
  it('validates ranges, integers and required fields', () => {
    const r = readFields(
      { a: '5', b: '1.5', c: '', d: '200' },
      {
        a: { label: 'A', min: 0, max: 10 },
        b: { label: 'B', integer: true },
        c: { label: 'C value' },
        d: { label: 'D', max: 100, unit: '%' },
        e: { label: 'E', optional: true },
      },
    );
    expect(r.values.a).toBe(5);
    expect(r.errors.b).toBe('Enter a whole number.');
    expect(r.errors.c).toBe('Enter a value.');
    expect(r.missing).toEqual(['c']);
    expect(r.errors.d).toContain('100%');
    expect(r.errors.e).toBeUndefined();
  });
  it('words exclusive bounds', () => {
    expect(
      checkNumber(0, { label: 'p', min: 0, max: 1, minExclusive: true, maxExclusive: true }),
    ).toBe('Enter a value more than 0 and less than 1.');
  });
});

describe('runSampleSize', () => {
  const survey = { confidence: '95', margin: '5', p: '0.5' };

  it('Cochran: 385 for a large population, 292 for N = 1,200', () => {
    const big = runSampleSize('cochran', survey);
    expect(big.ok && big.value.headline.n).toBe(385);
    const small = runSampleSize('cochran', { ...survey, population: '1200' });
    expect(small.ok && small.value.headline.n).toBe(292);
    expect(small.ok && small.value.headline.units).toBe('respondents');
  });

  it('converts percentages and inflates for nonresponse', () => {
    const r = runSampleSize('cochran', { ...survey, nonresponse: '20' });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.output.result.nAdjusted).toBe(482); // ⌈385 / 0.8⌉
    expect(r.value.headline.details.some((d) => d.includes('482'))).toBe(true);
  });

  it('Krejcie & Morgan: explains the table/rounding difference', () => {
    const r = runSampleSize('krejcie', {
      populationRequired: '1200',
      chiSquare: '3.841',
      margin: '5',
      p: '0.5',
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.headline.n).toBe(292);
    expect(r.value.headline.roundingNote).toBe(
      'The published Krejcie & Morgan table lists 291; we recommend 292 because sample sizes round up.',
    );
  });

  it('Yamane: no note when the rounded values agree', () => {
    const r = runSampleSize('yamane', { populationRequired: '1000', margin: '5' });
    expect(r.ok && r.value.headline.n).toBe(286);
    expect(r.ok && r.value.headline.roundingNote).toBeUndefined();
  });

  it('t-test power: 64 per group for d = 0.5', () => {
    const r = runSampleSize('ttest', {
      d: '0.5',
      alpha: '0.05',
      power: '0.8',
      ratio: '1',
      tails: '2',
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.headline).toMatchObject({ n: 64, units: 'per group' });
    expect(r.value.headline.details[0]).toBe('Total N = 128');
  });

  it('two proportions honours the continuity checkbox (absent = off)', () => {
    const base = { p1: '0.4', p2: '0.25', alpha: '0.05', power: '0.8', ratio: '1', tails: '2' };
    const on = runSampleSize('proportions', { ...base, continuity: 'on' });
    const off = runSampleSize('proportions', base);
    expect(on.ok && off.ok).toBe(true);
    if (!on.ok || !off.ok) return;
    expect(on.value.headline.n).toBeGreaterThan(off.value.headline.n);
  });

  it('correlation: 85 for r = .30', () => {
    const r = runSampleSize('correlation', { r: '0.3', alpha: '0.05', power: '0.8', tails: '2' });
    expect(r.ok && r.value.headline.n).toBe(85);
  });

  it('mean estimation passes the margin in units', () => {
    const r = runSampleSize('mean', { confidence: '95', sigma: '15', marginUnits: '3' });
    expect(r.ok && r.value.headline.n).toBe(97); // (1.96 × 15 / 3)² = 96.04
  });

  it('reports field errors instead of throwing', () => {
    const r = runSampleSize('cochran', { confidence: '95', margin: '0', p: '1.2' });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(Object.keys(r.errors).sort()).toEqual(['margin', 'p']);
    const same = runSampleSize('proportions', {
      p1: '0.3',
      p2: '0.3',
      alpha: '0.05',
      power: '0.8',
      ratio: '1',
    });
    expect(!same.ok && same.errors.p2).toBeTruthy();
    const zero = runSampleSize('correlation', { r: '0', alpha: '0.05', power: '0.8' });
    expect(!zero.ok && zero.errors.r).toBeTruthy();
  });

  it('marks empty required fields as missing', () => {
    const r = runSampleSize('krejcie', { chiSquare: '3.841', margin: '5', p: '0.5' });
    expect(!r.ok && r.missing).toEqual(['populationRequired']);
  });
});

describe('runEffectSize', () => {
  it('means and SDs give g as the primary value with d and r', () => {
    const r = runEffectSize('means', {
      m1: '24.5',
      sd1: '5.2',
      n1: '30',
      m2: '21.3',
      sd2: '4.8',
      n2: '30',
      confidence: '95',
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.primary.name).toBe("Hedges' g");
    expect(r.value.others[0].apa.text).toMatch(/^d = 0\.64, 95% CI/);
    expect(r.value.conversions[0].apa.text).toMatch(/^r = \.30/);
    expect(r.value.cautions.length).toBeGreaterThan(0);
    expect(r.value.warnings.some((w) => r.value.cautions.includes(w))).toBe(false);
  });

  it('t and df give r with a d conversion', () => {
    const r = runEffectSize('tDf', { t: '2.45', df: '58' });
    expect(r.ok && r.value.primary.apa.text).toBe('r = .31');
    expect(r.ok && r.value.conversions[0].name).toBe("Cohen's d");
  });

  it('F gives partial η², η² and ω² only when N is given', () => {
    const without = runEffectSize('f', { f: '5.12', df1: '2', df2: '57' });
    expect(without.ok && without.value.others.length).toBe(1);
    const withN = runEffectSize('f', { f: '5.12', df1: '2', df2: '57', total: '60' });
    expect(withN.ok && withN.value.others.map((o) => o.name)).toEqual([
      'Eta squared',
      'Omega squared',
    ]);
  });

  it('2 × 2 table gives an odds ratio with CI and φ', () => {
    const r = runEffectSize('table', { a: '20', b: '30', c: '10', d: '40', confidence: '95' });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.primary.apa.text).toMatch(/^OR = 2\.67, 95% CI/);
    expect(r.value.others[0].name).toContain('Cramér');
  });

  it('chi-square gives Cramér’s V', () => {
    const r = runEffectSize('chi', { chi: '7.84', total: '120', rows: '2', cols: '2' });
    expect(r.ok && r.value.primary.apa.text).toBe('V = .26');
  });

  it('rejects bad counts with field errors', () => {
    const r = runEffectSize('table', { a: '-1', b: '30', c: '10', d: '40', confidence: '95' });
    expect(!r.ok && r.errors.a).toBeTruthy();
  });
});

describe('runApaFormat', () => {
  it('formats t with exact p', () => {
    const r = runApaFormat('t', { t: '2.45', df: '28', p: '0.021', decimals: '2' });
    expect(r.ok && r.value.text).toBe('t(28) = 2.45, p = .021');
    expect(r.ok && r.value.segments[0]).toEqual({ text: 't', italic: true });
  });
  it('formats p below .001', () => {
    const r = runApaFormat('p', { p: '0.0004', decimals: '2' });
    expect(r.ok && r.value.text).toBe('p < .001');
  });
  it('checks CI limits and effect size bounds', () => {
    expect(runApaFormat('ci', { lower: '2', upper: '1', level: '95' }).ok).toBe(false);
    const r = runApaFormat('es', { esType: 'r', value: '1.3', level: '95' });
    expect(!r.ok && r.errors.value).toBeTruthy();
    const half = runApaFormat('es', { esType: 'd', value: '0.4', lower: '0.1', level: '95' });
    expect(!half.ok && half.errors.upper).toBeTruthy();
  });
  it('every example formats', () => {
    for (const ex of APA_EXAMPLES) expect(formatExample(ex)).not.toBeNull();
  });
});

describe('parseMarkedTemplate', () => {
  it('turns *x* into italics and <sub> into subscripts, leaving other text literal', () => {
    const f = parseMarkedTemplate('*t*({df}) = {t}, η<sub>p</sub>² < 1');
    expect(f.segments).toEqual([
      { text: 't', italic: true },
      { text: '({df}) = {t}, η' },
      { text: 'p', sub: true },
      { text: '² < 1' },
    ]);
    expect(f.text).toBe('t({df}) = {t}, ηp² < 1');
  });
});

describe('runCronbach', () => {
  const text = 'Q1\tQ2\tQ3\n4\t5\t2\n3\t4\t3\n5\t5\t1\n2\t2\t4\n4\t4\t2\n3\t3\t3';

  it('parses the matrix and flags an unreversed negative item', () => {
    const r = runCronbach(text, {}, []);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const q3 = r.value.output.result.items[2];
    expect(itemFlags(q3, r.value.output.result.alpha)).toContain(
      'Negative item–total r: check reverse coding',
    );
    expect(r.value.warnings).not.toContain(r.value.caution);
  });

  it('reverses items with the scale limits', () => {
    const plain = runCronbach(text, {}, []);
    const rev = runCronbach(text, { scaleMin: '1', scaleMax: '5' }, [2]);
    expect(plain.ok && rev.ok).toBe(true);
    if (!plain.ok || !rev.ok) return;
    expect(rev.value.output.result.alpha).toBeGreaterThan(plain.value.output.result.alpha);
    expect(rev.value.output.result.items[2].reversed).toBe(true);
  });

  it('reports listwise exclusions and invalid cells', () => {
    const r = runCronbach(`${text}\n1\t\t3\n2\tx\t3`, {}, []);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.output.result.nExcluded).toBe(2);
    expect(r.value.warnings[0]).toContain('row 8, column 2');
  });

  it('asks for data and for at least two items', () => {
    const empty = runCronbach('', {}, []);
    expect(!empty.ok && empty.missing).toEqual(['data']);
    const one = runCronbach('1\n2\n3', {}, []);
    expect(!one.ok && one.errors.data).toContain('two items');
  });

  it('rejects inverted scale limits', () => {
    const r = runCronbach(text, { scaleMin: '5', scaleMax: '1' }, [2]);
    expect(!r.ok && r.errors.scaleMax).toBeTruthy();
  });

  it('exports the item table as TSV and escaped HTML', () => {
    const r = runCronbach('A<b\tQ2\n1\t2\n2\t3\n3\t3', {}, []);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const items = r.value.output.result.items;
    expect(itemTableTsv(items).split('\n')[0]).toBe(
      'Item\tMean\tSD\tCorrected item–total r\tAlpha if item deleted',
    );
    expect(itemTableHtml(items)).toContain('A&lt;b');
  });
});

describe('selector state', () => {
  it('answers, goes back and round-trips through the hash', () => {
    let res = resolveTest({});
    let a = answer(res.path, 'goal', 'compare');
    res = resolveTest(a);
    a = answer(res.path, 'outcome', 'continuous');
    res = resolveTest(a);
    expect(res.status).toBe('incomplete');
    const hash = answersToHash(res.path);
    expect(hash).toBe('#goal=compare&outcome=continuous');
    expect(answersFromHash(hash)).toEqual({ goal: 'compare', outcome: 'continuous' });
    expect(back(res.path)).toEqual({ goal: 'compare' });
  });

  it('drops invalid or off-path answers from the hash', () => {
    expect(answersFromHash('#goal=compare&outcome=nonsense&groups=two')).toEqual({
      goal: 'compare',
    });
    expect(answersFromHash('#outcome=continuous')).toEqual({});
  });

  it('changing an earlier answer drops the later ones', () => {
    const res = resolveTest({ goal: 'compare', outcome: 'continuous', groups: 'two' });
    expect(answer(res.path.slice(0, 1), 'outcome', 'ordinal')).toEqual({
      goal: 'compare',
      outcome: 'ordinal',
    });
  });
});
