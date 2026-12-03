import { describe, expect, it } from 'vitest';
import {
  formatAlpha,
  formatChiSquare,
  formatCI,
  formatEffectSize,
  formatF,
  formatMeanSD,
  formatNumber,
  formatP,
  formatR,
  formatT,
  join,
  MINUS,
  roundTo,
  toHtml,
} from './apa-format';

// Expected strings follow the APA Publication Manual, 7th ed. (2020), §6.36 (decimal places and
// leading zeros), §6.43–6.46 (statistics in text) and Table 6.5 (statistical abbreviations).

describe('numbers', () => {
  it('rounds half away from zero without float artefacts', () => {
    expect(roundTo(1.005, 2)).toBe(1.01);
    expect(roundTo(-2.675, 2)).toBe(-2.68);
  });
  it('drops the leading zero only when asked and uses the minus sign', () => {
    expect(formatNumber(0.456, { leadingZero: false })).toBe('.46');
    expect(formatNumber(-0.456, { leadingZero: false })).toBe(`${MINUS}.46`);
    expect(formatNumber(-0.001)).toBe('0.00');
  });
});

describe('p values', () => {
  it.each([
    [0.0004, 'p < .001'],
    [0.001, 'p = .001'],
    [0.0321, 'p = .032'],
    [0.05, 'p = .050'],
    [0.5, 'p = .500'],
    [0.99996, 'p > .999'],
  ])('%f → %s', (p, text) => {
    const f = formatP(p);
    expect(f.text).toBe(text);
    expect(f.segments[0]).toEqual({ text: 'p', italic: true });
  });
  it('two-decimal mode keeps 3 decimals below .01', () => {
    expect(formatP(0.032, { decimals: 2 }).text).toBe('p = .03');
    expect(formatP(0.004, { decimals: 2 }).text).toBe('p = .004');
  });
});

describe('test statistics', () => {
  it('t(df) = x.xx, p', () => {
    // APA 7 §6.43 example form: t(177) = 3.51, p < .001.
    const f = formatT({ t: 3.512, df: 177, p: 0.0004 });
    expect(f.text).toBe('t(177) = 3.51, p < .001');
    expect(f.segments.filter((s) => s.italic).map((s) => s.text)).toEqual(['t', 'p']);
  });
  it('negative t and Welch df', () => {
    expect(formatT({ t: -2.1, df: 37.456 }).text).toBe(`t(37.46) = ${MINUS}2.10`);
  });
  it('F(df1, df2)', () => {
    expect(formatF({ f: 4.5, df1: 2, df2: 27, p: 0.0205 }).text).toBe('F(2, 27) = 4.50, p = .021');
  });
  it('χ²(df, N = n)', () => {
    // APA 7 §6.44 form: χ²(1, N = 90) = 0.89, p = .35 (we print p to three decimals).
    const f = formatChiSquare({ chiSquare: 0.894, df: 1, n: 90, p: 0.3446 });
    expect(f.text).toBe('χ²(1, N = 90) = 0.89, p = .345');
    expect(f.segments.find((s) => s.text === 'N')?.italic).toBe(true);
    expect(f.segments[0].italic).toBeUndefined();
  });
  it('r(df) without leading zero', () => {
    expect(formatR({ r: 0.4152, df: 30, p: 0.018 }).text).toBe('r(30) = .42, p = .018');
    expect(formatR({ r: -0.06, df: 98 }).text).toBe(`r(98) = ${MINUS}.06`);
  });
  it('M and SD', () => {
    const f = formatMeanSD({ m: 103, sd: 5.5 });
    expect(f.text).toBe('M = 103.00, SD = 5.50');
    expect(f.segments.filter((s) => s.italic).map((s) => s.text)).toEqual(['M', 'SD']);
  });
  it('confidence intervals', () => {
    expect(formatCI({ lower: 0.1964, upper: 0.9977 }).text).toBe('95% CI [0.20, 1.00]');
    expect(formatCI({ lower: -1.5, upper: 2.25, level: 0.9 }).text).toBe(
      `90% CI [${MINUS}1.50, 2.25]`,
    );
  });
});

describe('effect sizes', () => {
  it('d keeps the leading zero; bounded statistics drop it', () => {
    expect(
      formatEffectSize({ type: 'd', value: 0.597, ci: { lower: 0.196, upper: 0.998 } }).text,
    ).toBe('d = 0.60, 95% CI [0.20, 1.00]');
    expect(formatEffectSize({ type: 'etaSquared', value: 0.25 }).text).toBe('η² = .25');
    expect(formatEffectSize({ type: 'cramersV', value: 0.089 }).text).toBe('V = .09');
    expect(
      formatEffectSize({ type: 'oddsRatio', value: 4.8928, ci: { lower: 3.998, upper: 5.988 } })
        .text,
    ).toBe('OR = 4.89, 95% CI [4.00, 5.99]');
  });
  it('partial η² carries a subscript segment', () => {
    const f = formatEffectSize({ type: 'partialEtaSquared', value: 0.137 });
    expect(f.segments).toContainEqual({ text: 'p', sub: true });
    expect(toHtml(f)).toBe('η<sub>p</sub>² = .14');
  });
  it('alpha', () => {
    expect(formatAlpha(0.8667).text).toBe('α = .87');
  });
});

describe('composition', () => {
  it('joins pieces and renders HTML italics', () => {
    const f = join([
      formatT({ t: 2.99, df: 98, p: 0.0036 }),
      formatEffectSize({ type: 'd', value: 0.6 }),
    ]);
    expect(f.text).toBe('t(98) = 2.99, p = .004, d = 0.60');
    expect(toHtml(f)).toBe('<i>t</i>(98) = 2.99, <i>p</i> = .004, <i>d</i> = 0.60');
  });
});
