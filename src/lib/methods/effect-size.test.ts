import { describe, expect, it } from 'vitest';
import {
  cohensDFromStats,
  cohensDFromT,
  cramersV,
  dToR,
  etaSquaredFromF,
  glassDelta,
  interpretEffect,
  oddsRatio,
  omegaSquaredFromF,
  partialEtaSquaredFromF,
  rFromT,
  rToD,
} from './effect-size';

describe("Cohen's d and Hedges' g", () => {
  // Borenstein, Hedges, Higgins & Rothstein (2009), Introduction to Meta-Analysis, ch. 4 worked example:
  // M1 = 103, M2 = 100, SD1 = 5.5, SD2 = 4.5, n1 = n2 = 50 →
  // SD_within = 5.0249, d = 0.5970, V_d = 0.0418, SE_d = 0.2044, J = 0.9923, g = 0.5924, V_g = 0.0411, SE_g = 0.2028.
  const out = cohensDFromStats({ m1: 103, sd1: 5.5, n1: 50, m2: 100, sd2: 4.5, n2: 50 });
  it('matches Borenstein et al. (2009)', () => {
    const r = out.result;
    expect(r.sdPooled).toBeCloseTo(5.0249, 4);
    expect(r.d).toBeCloseTo(0.597, 4);
    expect(r.seD ** 2).toBeCloseTo(0.0418, 4);
    expect(r.seD).toBeCloseTo(0.2044, 4);
    expect(r.J).toBeCloseTo(0.9923, 4);
    expect(r.g).toBeCloseTo(0.5924, 4);
    expect(r.seG ** 2).toBeCloseTo(0.0411, 4);
    expect(r.seG).toBeCloseTo(0.2028, 4);
  });
  it('gives a 95% CI of d ± 1.96 SE', () => {
    // 0.5970 ± 1.959964 × 0.2044 = [0.1964, 0.9977] (hand computation from the values above).
    expect(out.result.ciD.lower).toBeCloseTo(0.1964, 3);
    expect(out.result.ciD.upper).toBeCloseTo(0.9977, 3);
    expect(out.methodsSentence).toContain('g = 0.59, 95% CI [');
    expect(out.result.interpretation).toBe('medium');
  });
  it('from t reproduces d from the summary statistics', () => {
    // Student t for the same data: t = (103 − 100) / (5.0249 × √(2/50)) = 2.9851; d = t × √(1/50 + 1/50).
    const t = 3 / (5.0249378 * Math.sqrt(2 / 50));
    expect(cohensDFromT({ t, n1: 50, n2: 50 }).result.d).toBeCloseTo(0.597, 4);
  });
});

describe("Glass's Δ", () => {
  it('uses the control SD', () => {
    // Glass et al. (1981): Δ = (M_T − M_C) / SD_C; (103 − 100) / 4.5 = 0.6667.
    expect(glassDelta({ mTreatment: 103, mControl: 100, sdControl: 4.5 }).result.delta).toBeCloseTo(
      0.6667,
      4,
    );
  });
});

describe('r family and conversions', () => {
  it('r from t: t = 2.5, df = 30 → r = √(6.25 / 36.25) = .4152', () => {
    // Lakens (2013) / Rosenthal (1991) formula r = √(t² / (t² + df)); hand computation.
    expect(rFromT({ t: 2.5, df: 30 }).result.r).toBeCloseTo(0.41523, 5);
    expect(rFromT({ t: -2.5, df: 30 }).result.r).toBeCloseTo(-0.41523, 5);
  });
  it('d ↔ r', () => {
    // Borenstein et al. (2009) ch. 7: r = d / √(d² + a), a = 4 for equal groups; d = 2r / √(1 − r²).
    expect(dToR({ d: 0.5 }).result.r).toBeCloseTo(0.24254, 5);
    expect(dToR({ d: 1 }).result.r).toBeCloseTo(0.44721, 5);
    expect(rToD({ r: 0.3 }).result.d).toBeCloseTo(0.62897, 5);
    // Round trip.
    expect(rToD({ r: dToR({ d: 0.8 }).result.r }).result.d).toBeCloseTo(0.8, 10);
  });
});

describe('ANOVA effect sizes', () => {
  it('η² and partial η² from F(2, 27) = 4.5 → 9 / 36 = .25', () => {
    // Lakens (2013) eq. η²p = F × df_effect / (F × df_effect + df_error); hand computation.
    expect(etaSquaredFromF({ f: 4.5, df1: 2, df2: 27 }).result.value).toBeCloseTo(0.25, 10);
    const p = partialEtaSquaredFromF({ f: 4.5, df1: 2, df2: 27 });
    expect(p.result.value).toBeCloseTo(0.25, 10);
    expect(p.methodsSentence).toContain('ηp² = .25');
  });
  it('ω² from F(2, 27) = 5, N = 30 → 2 × 4 / (2 × 4 + 30) = .2105', () => {
    // Olejnik & Algina (2003) / Lakens (2013): ω² = df1(F − 1) / (df1(F − 1) + N); hand computation.
    expect(omegaSquaredFromF({ f: 5, df1: 2, n: 30 }).result.value).toBeCloseTo(0.210526, 6);
    // F < 1 → reported as 0.
    expect(omegaSquaredFromF({ f: 0.5, df1: 2, n: 30 }).result.value).toBe(0);
  });
});

describe("Cramér's V", () => {
  it('equals |φ| for a 2 × 2 table', () => {
    // φ = (ad − bc) / √(r1 r2 c1 c2) (Cramér, 1946); for [[10, 20], [30, 40]]:
    // (400 − 600) / √(30 × 70 × 40 × 60) = −0.08909.
    const out = cramersV({
      table: [
        [10, 20],
        [30, 40],
      ],
    });
    expect(out.result.v).toBeCloseTo(0.0890871, 6);
    expect(out.result.df).toBe(1);
  });
  it('from χ², N and dimensions; p for χ²(1) = 3.841 is .05', () => {
    const out = cramersV({ chiSquare: 3.841459, n: 100, rows: 2, cols: 2 });
    expect(out.result.v).toBeCloseTo(Math.sqrt(0.03841459), 8);
    expect(out.result.p).toBeCloseTo(0.05, 6);
  });
});

describe('odds ratio', () => {
  it('Bland & Altman (2000) hay fever and eczema example: OR = 4.89', () => {
    // Bland & Altman (2000) BMJ 320:1468 report OR = 4.89 for a = 141, b = 420, c = 928, d = 13 525.
    // Woolf 95% CI recomputed: exp(ln 4.8928 ± 1.96 × 0.10308) = [3.998, 5.988].
    const out = oddsRatio({ a: 141, b: 420, c: 928, d: 13525 });
    expect(out.result.oddsRatio).toBeCloseTo(4.8928, 4);
    expect(out.result.seLogOR).toBeCloseTo(0.103076, 6);
    expect(out.result.ci.lower).toBeCloseTo(3.9978, 4);
    expect(out.result.ci.upper).toBeCloseTo(5.9882, 4);
    expect(out.result.corrected).toBe(false);
  });
  it('applies the Haldane–Anscombe correction when a cell is zero', () => {
    // (5.5 × 10.5) / (0.5 × 3.5) = 33.
    const out = oddsRatio({ a: 5, b: 0, c: 3, d: 10 });
    expect(out.result.corrected).toBe(true);
    expect(out.result.oddsRatio).toBeCloseTo(33, 10);
  });
});

describe('benchmarks (Cohen, 1988)', () => {
  it('labels d and r', () => {
    expect(interpretEffect('d', 0.19)).toBe('negligible');
    expect(interpretEffect('d', 0.2)).toBe('small');
    expect(interpretEffect('d', -0.5)).toBe('medium');
    expect(interpretEffect('r', 0.5)).toBe('large');
  });
});
