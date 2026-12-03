import { describe, expect, it } from 'vitest';
import { cronbachAlpha, interpretAlpha, standardizedAlphaFromMeanR } from './reliability';

// Ten respondents × five items on a 1–5 scale; item 4 (index 3) is negatively worded.
const DATA = [
  [4, 5, 4, 2, 5],
  [3, 4, 3, 3, 4],
  [5, 5, 4, 1, 5],
  [2, 3, 2, 4, 2],
  [4, 4, 5, 2, 4],
  [3, 3, 3, 3, 3],
  [1, 2, 2, 5, 1],
  [4, 5, 5, 1, 4],
  [2, 2, 3, 4, 3],
  [5, 4, 4, 2, 5],
];

describe('standardized alpha from mean inter-item correlation', () => {
  // Cortina (1993), Table 2: with mean inter-item r = .30, alpha = .72 (6 items), .84 (12 items), .89 (18 items).
  it.each([
    [6, 0.72],
    [12, 0.84],
    [18, 0.89],
  ])('k = %i, r̄ = .30 → %f', (k, expected) => {
    expect(standardizedAlphaFromMeanR(k, 0.3)).toBeCloseTo(expected, 2);
  });
});

describe('cronbachAlpha', () => {
  // Expected values below were recomputed independently (pure Python, statistics.variance with n − 1)
  // from the textbook definition α = k/(k − 1) × (1 − Σs²_i / s²_X) (Cronbach, 1951).
  it('computes alpha, standardized alpha and item statistics with a reversed item', () => {
    const out = cronbachAlpha({ data: DATA, reverseItems: [3], scaleMin: 1, scaleMax: 5 });
    const r = out.result;
    expect(r.k).toBe(5);
    expect(r.n).toBe(10);
    expect(r.alpha).toBeCloseTo(0.966921, 5);
    expect(r.meanInterItemCorrelation).toBeCloseTo(0.85699, 5);
    expect(r.standardizedAlpha).toBeCloseTo(0.967703, 5);
    const ritc = [0.945652, 0.890253, 0.837154, 0.968631, 0.90399];
    const aid = [0.95248, 0.96181, 0.970241, 0.94849, 0.959782];
    r.items.forEach((it, j) => {
      expect(it.correctedItemTotal).toBeCloseTo(ritc[j], 5);
      expect(it.alphaIfDeleted).toBeCloseTo(aid[j], 5);
    });
    expect(r.items[3].reversed).toBe(true);
    expect(r.interpretation).toBe('excellent');
    expect(out.methodsSentence).toContain('α = .97');
    expect(out.methodsSentence).toContain('1 item reverse-scored');
    expect(out.steps.find((s) => s.label === "Cronbach's alpha")?.formula).toBe(
      'α = k / (k − 1) × (1 − Σ s²_i / s²_X)',
    );
    expect(out.warnings.at(-1)).toContain('conventions');
  });

  it('without reverse scoring, alpha collapses and the negative item is flagged', () => {
    // Independent recomputation: α = .356426 with item 4 left unreversed.
    const out = cronbachAlpha({ data: DATA });
    expect(out.result.alpha).toBeCloseTo(0.356426, 5);
    expect(out.warnings.some((w) => w.includes('Item 4') && w.includes('reverse-scored'))).toBe(
      true,
    );
  });

  it('listwise deletion drops rows with any missing value', () => {
    const withMissing = [
      ...DATA,
      [3, null, 4, 2, 5],
      [Number.NaN, 2, 2, 2, 2],
      [4, 4, 4, undefined, 4],
    ];
    const out = cronbachAlpha({ data: withMissing, reverseItems: [3], scaleMin: 1, scaleMax: 5 });
    expect(out.result.n).toBe(10);
    expect(out.result.nExcluded).toBe(3);
    expect(out.result.alpha).toBeCloseTo(0.966921, 5);
    expect(out.warnings[0]).toContain('3 respondents');
  });

  it('identical items give alpha = 1', () => {
    // Definition: if every item equals X/k, Σs²_i = s²_X/k so α = k/(k−1)(1 − 1/k) = 1.
    const d = [1, 2, 3, 4, 5].map((v) => [v, v, v]);
    expect(cronbachAlpha({ data: d }).result.alpha).toBeCloseTo(1, 12);
  });

  it('infers reverse-scoring limits from the data with a warning when not given', () => {
    const out = cronbachAlpha({ data: DATA, reverseItems: [3] });
    expect(out.result.alpha).toBeCloseTo(0.966921, 5);
    expect(out.warnings.some((w) => w.includes('observed range 1–5'))).toBe(true);
  });

  it('rejects unusable input', () => {
    expect(() => cronbachAlpha({ data: [[1], [2]] })).toThrow();
    expect(() => cronbachAlpha({ data: DATA, reverseItems: [9] })).toThrow();
  });
});

describe('interpretation bands (George & Mallery, 2003)', () => {
  it.each([
    [0.95, 'excellent'],
    [0.85, 'good'],
    [0.7, 'acceptable'],
    [0.65, 'questionable'],
    [0.55, 'poor'],
    [0.3, 'unacceptable'],
  ])('%f → %s', (a, label) => expect(interpretAlpha(a)).toBe(label));
});
