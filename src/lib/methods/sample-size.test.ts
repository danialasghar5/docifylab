import { describe, expect, it } from 'vitest';
import {
  cochranSampleSize,
  correlationSampleSize,
  krejcieMorganSampleSize,
  meanSampleSize,
  tTestSampleSize,
  twoProportionsSampleSize,
  twoSampleTTestPower,
  yamaneSampleSize,
  zForConfidence,
} from './sample-size';

describe('Cochran (proportion)', () => {
  it('infinite population, 95%, ±5%, p = .5 → n0 = 384.15 → 385', () => {
    // Cochran (1977, ch. 4): n0 = 1.96² × .25 / .05² = 384.16 (with z = 1.96); widely tabulated as 384,
    // which is n0 rounded to the nearest whole number. Rounded up, the requirement is 385.
    const out = cochranSampleSize({ p: 0.5, e: 0.05 });
    expect(out.result.n0).toBeCloseTo(384.146, 3);
    expect(out.result.n).toBe(385);
    const z196 = cochranSampleSize({ p: 0.5, e: 0.05, z: 1.96 });
    expect(z196.result.n0).toBeCloseTo(384.16, 6);
  });

  it('N = 1,200, 95%, ±5%, p = .5 → 291.18 (Krejcie & Morgan table: 291; rounded up: 292)', () => {
    // FPC per Cochran (1977, ch. 4) / Israel (1992): n = n0 / (1 + (n0 − 1)/N) = 384.146 / 1.31929 = 291.18.
    // Krejcie & Morgan (1970) Table 1 lists 291 for N = 1,200 (nearest-integer rounding of the same quantity).
    // A worked example on a competitor site states 278, which is the table value for N = 1,000, not 1,200.
    const out = cochranSampleSize({ p: 0.5, e: 0.05, N: 1200 });
    expect(out.result.nExact).toBeCloseTo(291.18, 2);
    expect(Math.round(out.result.nExact)).toBe(291);
    expect(out.result.n).toBe(292);
    expect(out.result.n).not.toBe(278);
    // Steps show formula, substituted values and intermediate results.
    const fpc = out.steps.find((s) => s.label === 'Finite population correction');
    expect(fpc?.formula).toBe('n = n0 / (1 + (n0 − 1) / N)');
    expect(fpc?.substituted).toContain('/ 1200');
    expect(fpc?.result).toBe('291.1766');
    expect(fpc?.latex).toContain('\\frac');
    expect(out.methodsSentence).toContain('finite population correction');
    expect(out.methodsSentence).toContain('292');
    expect(out.citations.some((c) => c.startsWith('Cochran'))).toBe(true);
  });

  it('nonresponse inflation: 385 / (1 − .20) = 481.25 → 482', () => {
    // Hand computation: n_adj = ⌈n / (1 − rate)⌉.
    const out = cochranSampleSize({ p: 0.5, e: 0.05, nonresponseRate: 0.2 });
    expect(out.result.nAdjusted).toBe(482);
    expect(out.methodsSentence).toContain('482');
  });

  it('z for confidence levels', () => {
    // Standard normal percentage points (Abramowitz & Stegun, 1964, Table 26.5).
    expect(zForConfidence(0.9)).toBeCloseTo(1.644854, 5);
    expect(zForConfidence(0.99)).toBeCloseTo(2.575829, 5);
  });

  it('rejects invalid input', () => {
    expect(() => cochranSampleSize({ p: 0, e: 0.05 })).toThrow();
    expect(() => cochranSampleSize({ p: 0.5, e: 0.05, N: 10.5 })).toThrow();
  });
});

describe('Krejcie & Morgan (1970)', () => {
  // Published Table 1 of Krejcie & Morgan (1970), Educational and Psychological Measurement, 30, 607–610
  // (χ² = 3.841, P = .50, d = .05). The table rounds to the nearest whole number → compared with nNearest.
  const table: Array<[number, number]> = [
    [10, 10],
    [50, 44],
    [100, 80],
    [200, 132],
    [500, 217],
    [1000, 278],
    [1200, 291],
    [2000, 322],
    [5000, 357],
    [10000, 370],
    [100000, 383],
    [1000000, 384],
  ];
  for (const [N, s] of table) {
    it(`N = ${N} → ${s}`, () => {
      const out = krejcieMorganSampleSize({ N });
      expect(out.result.nNearest).toBe(s);
      expect(out.result.n).toBeGreaterThanOrEqual(s);
      expect(out.result.n - s).toBeLessThanOrEqual(1);
    });
  }

  it('flags where rounding up differs from the table (N = 500, 1,200)', () => {
    // 500: s = 217.47 → table 217, rounded up 218. 1,200: s = 291.15 → table 291, rounded up 292.
    const a = krejcieMorganSampleSize({ N: 500 });
    expect(a.result.n).toBe(218);
    expect(a.steps.at(-1)?.note).toContain('lists 217');
    const b = krejcieMorganSampleSize({ N: 1200 });
    expect(b.result.nExact).toBeCloseTo(291.15, 2);
    expect(b.result.n).toBe(292);
    expect(b.methodsSentence).toContain('the published table lists 291');
  });
});

describe('Yamane (1967)', () => {
  // Israel (1992), Table 1 (Yamane formula, ±5%): 500 → 222, 1,000 → 286, 2,000 → 333,
  // 5,000 → 370, 10,000 → 385, 100,000 → 398. Table rounds to nearest.
  const table: Array<[number, number]> = [
    [500, 222],
    [1000, 286],
    [2000, 333],
    [5000, 370],
    [10000, 385],
    [100000, 398],
  ];
  for (const [N, n] of table) {
    it(`N = ${N} → ${n}`, () => {
      const out = yamaneSampleSize({ N, e: 0.05 });
      expect(out.result.nNearest).toBe(n);
      expect(out.result.n).toBe(Math.ceil(out.result.nExact));
    });
  }

  it('N = 1,200 → exactly 300', () => {
    // Hand computation: 1200 / (1 + 1200 × .0025) = 1200 / 4 = 300.
    expect(yamaneSampleSize({ N: 1200, e: 0.05 }).result.n).toBe(300);
  });
});

describe('mean estimation', () => {
  it('σ = 15, e = 3, 95% → (1.96 × 15 / 3)² = 96.04 → 97', () => {
    // Cochran (1977, ch. 4) for a mean; hand computation with z = 1.959964.
    const out = meanSampleSize({ sigma: 15, e: 3 });
    expect(out.result.nExact).toBeCloseTo(96.036, 3);
    expect(out.result.n).toBe(97);
  });
});

describe('two-sample t-test power (exact noncentral t)', () => {
  // Reference values from G*Power 3.1 (Faul et al., 2007), "Means: difference between two independent means
  // (two groups)", a priori, allocation ratio N2/N1 = 1 unless stated.
  it('d = 0.5, α = .05 two-tailed, power = .80 → 64 per group (power .8015)', () => {
    const out = tTestSampleSize({ d: 0.5 });
    expect(out.result.n1).toBe(64);
    expect(out.result.n2).toBe(64);
    expect(out.result.n).toBe(128);
    expect(out.result.achievedPower).toBeCloseTo(0.8014596, 6);
    expect(out.methodsSentence).toContain('64 participants per group');
  });

  it('d = 0.5, one-tailed → 51 per group', () => {
    expect(tTestSampleSize({ d: 0.5, tails: 1 }).result.n1).toBe(51);
  });

  it('d = 0.8 → 26 per group; d = 0.2 → 394 per group', () => {
    expect(tTestSampleSize({ d: 0.8 }).result.n1).toBe(26);
    expect(tTestSampleSize({ d: 0.2 }).result.n1).toBe(394);
  });

  it('d = 0.5, power = .95 → 105 per group', () => {
    expect(tTestSampleSize({ d: 0.5, power: 0.95 }).result.n1).toBe(105);
  });

  it('allocation ratio 2 → n1 = 48, n2 = 96', () => {
    // G*Power 3.1 with allocation ratio N2/N1 = 2, d = 0.5, α = .05 two-tailed, power = .80.
    const out = tTestSampleSize({ d: 0.5, ratio: 2 });
    expect(out.result.n1).toBe(48);
    expect(out.result.n2).toBe(96);
    expect(out.result.achievedPower).toBeGreaterThanOrEqual(0.8);
    // One fewer in group 1 would be under-powered.
    expect(twoSampleTTestPower(0.5, 47, 94)).toBeLessThan(0.8);
  });

  it('the normal approximation understates n (63.8 vs exact 64)', () => {
    // Cohen (1988) Table 2.4.1 lists 64 for d = .50; normal approx: 2 × (1.96 + 0.8416)² / .25 = 62.79.
    const out = tTestSampleSize({ d: 0.5 });
    const approx = out.steps.find((s) => s.label.startsWith('Normal approximation'));
    expect(Number(approx?.result)).toBeCloseTo(62.79, 2);
  });

  it('nonresponse inflation applies to both groups', () => {
    const out = tTestSampleSize({ d: 0.5, nonresponseRate: 0.1 });
    // 64 / 0.9 = 71.1 → 72 per group.
    expect(out.result.n1Adjusted).toBe(72);
    expect(out.result.nAdjusted).toBe(144);
  });
});

describe('two proportions (Fleiss, Levin & Paik, 2003)', () => {
  it('p1 = .15, p2 = .30, α = .05 two-sided, power = .80', () => {
    // Fleiss et al. (2003, ch. 4) formulas without and with continuity correction; hand computation:
    // n = [1.96√(2 × .225 × .775) + 0.8416√(.1275 + .21)]² / .15² = 120.47 → 121;
    // n' = 120.47/4 × (1 + √(1 + 4/(120.47 × .15)))² = 133.5 → 134.
    const nc = twoProportionsSampleSize({ p1: 0.15, p2: 0.3, continuityCorrection: false });
    expect(nc.result.n1).toBe(121);
    const cc = twoProportionsSampleSize({ p1: 0.15, p2: 0.3 });
    expect(cc.result.n1).toBe(134);
    expect(cc.result.n2).toBe(134);
  });
});

describe('correlation (Fisher z)', () => {
  // Hulley et al. (2013) Designing Clinical Research, Appendix 6C (α = .05 two-sided, β = .20):
  // r = .30 → 85. Values for r = .10 and .50 are hand computations with the same formula.
  it('r = .30 → 85', () => {
    const out = correlationSampleSize({ r: 0.3 });
    expect(out.result.fisherZ).toBeCloseTo(0.30952, 5);
    expect(out.result.n).toBe(85);
  });
  it('r = .10 → 783; r = .50 → 30', () => {
    expect(correlationSampleSize({ r: 0.1 }).result.n).toBe(783);
    expect(correlationSampleSize({ r: 0.5 }).result.n).toBe(30);
  });
});
