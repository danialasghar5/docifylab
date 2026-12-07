/**
 * Sample size calculators.
 *
 * Rounding rule: every recommended sample size (`n`) is rounded UP to the next
 * whole person, because rounding down would give slightly less precision or
 * power than requested. The unrounded value is always returned as `nExact` and
 * shown in the steps.
 *
 * Published tables (Krejcie & Morgan 1970; Yamane-based tables in Israel 1992)
 * round to the NEAREST whole number instead, so a few of their rows are one
 * lower than the rounded-up value (e.g. N = 1,200 → 291.15 → table 291, rounded
 * up 292). Where a table exists we also return `nNearest` so the UI can show
 * both and explain the difference.
 */

import { noncentralTCdf, normalCdf, normalQuantile, tQuantile } from './distributions';
import {
  assertFinite,
  assertRange,
  type CalcOutput,
  fmt,
  fmtInt,
  MethodsInputError,
  type Step,
} from './types';

export interface SampleSizeResult {
  /** Recommended sample size (rounded up). For two-group designs, the total. */
  n: number;
  /** Unrounded value before the rounding-up step. */
  nExact: number;
  /** Sample size after inflating for expected nonresponse (rounded up); equals n when no rate is given. */
  nAdjusted: number;
}

export interface TableSampleSizeResult extends SampleSizeResult {
  /** Unrounded value rounded to the nearest whole number, the convention used in published tables. */
  nNearest: number;
}

export interface TwoGroupSampleSizeResult extends SampleSizeResult {
  /** Group 1 size (rounded up). */
  n1: number;
  /** Group 2 size (rounded up). */
  n2: number;
  /** Group sizes after nonresponse inflation. */
  n1Adjusted: number;
  n2Adjusted: number;
  /** Power actually achieved with n1 and n2 (before nonresponse inflation). */
  achievedPower: number;
}

export interface CorrelationSampleSizeResult extends SampleSizeResult {
  /** Fisher z of the expected correlation. */
  fisherZ: number;
}

const CITE = {
  cochran:
    'Cochran, W. G. (1977). Sampling techniques (3rd ed.). Wiley. (Ch. 4: sample size for proportions and the finite population correction.)',
  israel:
    'Israel, G. D. (1992). Determining sample size (Fact Sheet PEOD-6). University of Florida, IFAS.',
  yamane: 'Yamane, T. (1967). Statistics: An introductory analysis (2nd ed.). Harper and Row.',
  krejcie:
    'Krejcie, R. V., & Morgan, D. W. (1970). Determining sample size for research activities. Educational and Psychological Measurement, 30(3), 607–610. https://doi.org/10.1177/001316447003000308',
  cohen:
    'Cohen, J. (1988). Statistical power analysis for the behavioral sciences (2nd ed.). Lawrence Erlbaum.',
  faul: 'Faul, F., Erdfelder, E., Lang, A.-G., & Buchner, A. (2007). G*Power 3: A flexible statistical power analysis program for the social, behavioral, and biomedical sciences. Behavior Research Methods, 39(2), 175–191. https://doi.org/10.3758/BF03193146',
  fleiss:
    'Fleiss, J. L., Levin, B., & Paik, M. C. (2003). Statistical methods for rates and proportions (3rd ed.). Wiley. (Ch. 4.)',
  hulley:
    'Hulley, S. B., Cummings, S. R., Browner, W. S., Grady, D. G., & Newman, T. B. (2013). Designing clinical research (4th ed.). Lippincott Williams & Wilkins. (Appendix 6C.)',
  lenth:
    'Lenth, R. V. (1989). Algorithm AS 243: Cumulative distribution function of the non-central t distribution. Applied Statistics, 38(1), 185–189. https://doi.org/10.2307/2347693',
} as const;

// -------------------------------------------------------------- helpers

/** z for a two-sided confidence level, e.g. 0.95 → 1.959964. */
export function zForConfidence(confidence: number): number {
  assertRange('confidence', confidence, 0, 1);
  return normalQuantile(1 - (1 - confidence) / 2);
}

function pct(x: number): string {
  return `${fmt(x * 100, 2)}%`;
}

function ceilStep(label: string, nExact: number, what = 'n'): Step {
  return {
    label,
    formula: `${what} = ⌈${what}_exact⌉`,
    substituted: `${what} = ⌈${fmt(nExact, 4)}⌉`,
    result: fmtInt(Math.ceil(nExact - 1e-9)),
    latex: `${what} = \\lceil ${fmt(nExact, 4)} \\rceil = ${Math.ceil(nExact - 1e-9)}`,
    note: 'Sample sizes are always rounded up so the requested precision or power is met.',
  };
}

/** Ceiling that ignores floating-point noise just above an integer (e.g. 64.0000000001). */
function ceilN(x: number): number {
  return Math.ceil(x - 1e-9);
}

/**
 * Inflate a sample size for expected nonresponse or attrition:
 * n_adj = ⌈n / (1 − rate)⌉.
 */
function nonresponse(
  n: number,
  rate: number | undefined,
  steps: Step[],
  warnings: string[],
): number {
  if (rate === undefined || rate === 0) return n;
  assertRange('nonresponseRate', rate, 0, 1, { minInclusive: true });
  if (rate >= 0.5) warnings.push('A nonresponse rate of 50% or more is unusual; check the value.');
  const exact = n / (1 - rate);
  const adj = ceilN(exact);
  steps.push({
    label: 'Adjust for expected nonresponse',
    formula: 'n_adj = ⌈n / (1 − nonresponse rate)⌉',
    substituted: `n_adj = ⌈${n} / (1 − ${fmt(rate, 4)})⌉ = ⌈${fmt(exact, 4)}⌉`,
    result: fmtInt(adj),
    latex: `n_{adj} = \\left\\lceil \\frac{${n}}{1 - ${fmt(rate, 4)}} \\right\\rceil = \\lceil ${fmt(exact, 4)} \\rceil = ${adj}`,
    note: 'Invite this many people so that, after the expected nonresponse, about n remain.',
  });
  return adj;
}

function nonresponseSentence(n: number, adj: number, rate?: number): string {
  if (rate === undefined || rate === 0 || adj === n) return '';
  return ` Allowing for an expected nonresponse rate of ${pct(rate)}, ${fmtInt(adj)} participants will be invited.`;
}

function zStep(label: string, symbol: string, prob: number, z: number, desc: string): Step {
  return {
    label,
    formula: `${symbol} = Φ⁻¹(${desc})`,
    substituted: `${symbol} = Φ⁻¹(${fmt(prob, 6)})`,
    result: fmt(z, 6),
    latex: `${symbol === 'z_α' ? 'z_{\\alpha}' : 'z_{\\beta}'} = \\Phi^{-1}(${fmt(prob, 6)}) = ${fmt(z, 6)}`,
  };
}

// ------------------------------------------------- Cochran (proportion)

export interface CochranInput {
  /** Confidence level, e.g. 0.95. Ignored when `z` is given. */
  confidence?: number;
  /** z value to use instead of the exact quantile (e.g. 1.96 to match textbook arithmetic). */
  z?: number;
  /** Expected proportion p (0–1). Use 0.5 when unknown: it gives the largest sample. */
  p: number;
  /** Margin of error e as a proportion, e.g. 0.05 for ±5 percentage points. */
  e: number;
  /** Population size N. When given, the finite population correction is applied. */
  N?: number;
  /** Expected nonresponse rate (0–1), e.g. 0.2. */
  nonresponseRate?: number;
}

export interface CochranResult extends SampleSizeResult {
  z: number;
  /** Infinite-population sample size before rounding. */
  n0: number;
  /** Whether the finite population correction was applied. */
  fpcApplied: boolean;
}

/**
 * Cochran's sample size for estimating a proportion:
 * n0 = z² p (1 − p) / e², then, if N is given, the finite population correction
 * n = n0 / (1 + (n0 − 1) / N) (Cochran 1977, ch. 4).
 *
 * With z² = 3.841 this is algebraically identical to the Krejcie & Morgan formula.
 * Example: N = 1,200, 95%, ±5%, p = .5 → n0 = 384.15, n = 291.17 → 292 (rounded up). Krejcie &
 * Morgan's χ² = 3.841 gives 291.15 → 292; their table lists 291 because it rounds to nearest.
 */
export function cochranSampleSize(input: CochranInput): CalcOutput<CochranResult> {
  const { p, e, N, nonresponseRate } = input;
  assertRange('p', p, 0, 1);
  assertRange('e', e, 0, 1);
  const warnings: string[] = [];
  const steps: Step[] = [];
  let z: number;
  if (input.z !== undefined) {
    assertRange('z', input.z, 0, 10);
    z = input.z;
  } else {
    const confidence = input.confidence ?? 0.95;
    z = zForConfidence(confidence);
    steps.push({
      label: 'Critical value for the confidence level',
      formula: 'z = Φ⁻¹(1 − (1 − confidence) / 2)',
      substituted: `z = Φ⁻¹(1 − (1 − ${fmt(confidence, 4)}) / 2)`,
      result: fmt(z, 6),
      latex: `z = \\Phi^{-1}\\left(1 - \\frac{1 - ${fmt(confidence, 4)}}{2}\\right) = ${fmt(z, 6)}`,
    });
  }
  if (e > 0.2)
    warnings.push('A margin of error above ±20 percentage points gives very imprecise estimates.');
  if (p !== 0.5) {
    warnings.push(
      'p differs from 0.5. If you are not confident about the expected proportion, p = 0.5 gives the safest (largest) sample.',
    );
  }

  const n0 = (z * z * p * (1 - p)) / (e * e);
  steps.push({
    label: 'Sample size for a very large population',
    formula: 'n0 = z² × p × (1 − p) / e²',
    substituted: `n0 = ${fmt(z, 6)}² × ${fmt(p, 4)} × ${fmt(1 - p, 4)} / ${fmt(e, 4)}²`,
    result: fmt(n0, 4),
    latex: `n_0 = \\frac{${fmt(z, 6)}^2 \\times ${fmt(p, 4)} \\times ${fmt(1 - p, 4)}}{${fmt(e, 4)}^2} = ${fmt(n0, 4)}`,
  });

  let nExact = n0;
  let fpcApplied = false;
  if (N !== undefined) {
    assertFinite('N', N);
    if (N < 1 || !Number.isInteger(N)) throw new MethodsInputError('N must be a whole number ≥ 1.');
    fpcApplied = true;
    nExact = n0 / (1 + (n0 - 1) / N);
    steps.push({
      label: 'Finite population correction',
      formula: 'n = n0 / (1 + (n0 − 1) / N)',
      substituted: `n = ${fmt(n0, 4)} / (1 + (${fmt(n0, 4)} − 1) / ${N})`,
      result: fmt(nExact, 4),
      latex: `n = \\frac{${fmt(n0, 4)}}{1 + \\frac{${fmt(n0, 4)} - 1}{${N}}} = ${fmt(nExact, 4)}`,
      note:
        n0 / N < 0.05
          ? 'The sample is under 5% of the population, so the correction changes little.'
          : 'The correction reduces the sample because it is a sizeable share of the population.',
    });
  }
  const n = ceilN(nExact);
  steps.push(ceilStep('Round up to a whole number', nExact));
  if (N !== undefined && n > N)
    warnings.push('The required sample exceeds the population; survey everyone.');
  const nAdjusted = nonresponse(n, nonresponseRate, steps, warnings);

  const confText =
    input.z !== undefined
      ? `z = ${fmt(z, 3)}`
      : `a ${pct(input.confidence ?? 0.95)} confidence level`;
  const methodsSentence =
    `The sample size was calculated using Cochran's (1977) formula for estimating a proportion` +
    `${fpcApplied ? ' with the finite population correction' : ''}, assuming ${confText}, ` +
    `a margin of error of ±${pct(e)} and an expected proportion of ${fmt(p, 2)}` +
    `${fpcApplied ? ` for a population of ${fmtInt(N as number)}` : ''}. ` +
    `This gave a minimum sample of ${fmtInt(n)}.` +
    nonresponseSentence(n, nAdjusted, nonresponseRate);

  return {
    result: { n, nExact, nAdjusted, z, n0, fpcApplied },
    steps,
    methodsSentence,
    citations: [CITE.cochran, CITE.israel],
    warnings,
  };
}

// -------------------------------------------------------------- Yamane

export interface YamaneInput {
  N: number;
  /** Margin of error as a proportion, e.g. 0.05. */
  e: number;
  nonresponseRate?: number;
}

/**
 * Yamane's (1967) simplified formula n = N / (1 + N e²). It assumes 95% confidence
 * and p = 0.5 implicitly; it cannot be adjusted for other confidence levels.
 */
export function yamaneSampleSize(input: YamaneInput): CalcOutput<TableSampleSizeResult> {
  const { N, e, nonresponseRate } = input;
  assertFinite('N', N);
  if (N < 1 || !Number.isInteger(N)) throw new MethodsInputError('N must be a whole number ≥ 1.');
  assertRange('e', e, 0, 1);
  const warnings: string[] = [
    "Yamane's formula has no confidence-level input; it corresponds roughly to 95% confidence with p = 0.5. Use Cochran's formula if you need a different confidence level or expected proportion.",
  ];
  const steps: Step[] = [];
  const nExact = N / (1 + N * e * e);
  steps.push({
    label: "Yamane's formula",
    formula: 'n = N / (1 + N × e²)',
    substituted: `n = ${N} / (1 + ${N} × ${fmt(e, 4)}²)`,
    result: fmt(nExact, 4),
    latex: `n = \\frac{${N}}{1 + ${N} \\times ${fmt(e, 4)}^2} = ${fmt(nExact, 4)}`,
  });
  const n = ceilN(nExact);
  steps.push(ceilStep('Round up to a whole number', nExact));
  const nNearest = Math.round(nExact);
  if (nNearest !== n) {
    steps[steps.length - 1].note +=
      ` Published Yamane tables round to the nearest whole number and list ${nNearest}.`;
  }
  const nAdjusted = nonresponse(n, nonresponseRate, steps, warnings);
  return {
    result: { n, nExact, nNearest, nAdjusted },
    steps,
    methodsSentence:
      `The sample size was calculated using Yamane's (1967) formula for a population of ${fmtInt(N)} ` +
      `with a margin of error of ±${pct(e)}, giving a minimum sample of ${fmtInt(n)}.` +
      nonresponseSentence(n, nAdjusted, nonresponseRate),
    citations: [CITE.yamane, CITE.israel],
    warnings,
  };
}

// ---------------------------------------------------- Krejcie & Morgan

export interface KrejcieMorganInput {
  N: number;
  /** Chi-square for 1 df at the desired confidence; 3.841 for 95% (the published value). */
  chiSquare?: number;
  /** Population proportion; 0.5 in the published table. */
  P?: number;
  /** Degree of accuracy as a proportion; 0.05 in the published table. */
  d?: number;
  nonresponseRate?: number;
}

/**
 * Krejcie & Morgan (1970): s = χ² N P (1 − P) / (d² (N − 1) + χ² P (1 − P)).
 * Defaults (χ² = 3.841, P = .5, d = .05) reproduce the published table via `nNearest`.
 */
export function krejcieMorganSampleSize(
  input: KrejcieMorganInput,
): CalcOutput<TableSampleSizeResult> {
  const { N, nonresponseRate } = input;
  const chi = input.chiSquare ?? 3.841;
  const P = input.P ?? 0.5;
  const d = input.d ?? 0.05;
  assertFinite('N', N);
  if (N < 1 || !Number.isInteger(N)) throw new MethodsInputError('N must be a whole number ≥ 1.');
  assertRange('chiSquare', chi, 0, 100);
  assertRange('P', P, 0, 1);
  assertRange('d', d, 0, 1);
  const warnings: string[] = [];
  const steps: Step[] = [];
  const num = chi * N * P * (1 - P);
  const den = d * d * (N - 1) + chi * P * (1 - P);
  const nExact = num / den;
  steps.push({
    label: 'Krejcie and Morgan formula',
    formula: 's = χ² × N × P × (1 − P) / (d² × (N − 1) + χ² × P × (1 − P))',
    substituted: `s = ${fmt(chi, 4)} × ${N} × ${fmt(P, 4)} × ${fmt(1 - P, 4)} / (${fmt(d, 4)}² × ${N - 1} + ${fmt(chi, 4)} × ${fmt(P, 4)} × ${fmt(1 - P, 4)})`,
    result: `${fmt(num, 4)} / ${fmt(den, 6)} = ${fmt(nExact, 4)}`,
    latex: `s = \\frac{${fmt(chi, 4)} \\times ${N} \\times ${fmt(P, 4)} \\times ${fmt(1 - P, 4)}}{${fmt(d, 4)}^2 (${N} - 1) + ${fmt(chi, 4)} \\times ${fmt(P, 4)} \\times ${fmt(1 - P, 4)}} = ${fmt(nExact, 4)}`,
    note: 'χ² = 3.841 is the chi-square value for 1 degree of freedom at 95% confidence (1.96²).',
  });
  const n = ceilN(nExact);
  const nNearest = Math.round(nExact);
  const rs = ceilStep('Round up to a whole number', nExact, 's');
  if (nNearest !== n) {
    rs.note += ` The published Krejcie and Morgan table rounds to the nearest whole number and lists ${nNearest}; ${n} guarantees the stated accuracy.`;
  }
  steps.push(rs);
  const nAdjusted = nonresponse(n, nonresponseRate, steps, warnings);
  return {
    result: { n, nExact, nNearest, nAdjusted },
    steps,
    methodsSentence:
      `The sample size was determined using the Krejcie and Morgan (1970) formula for a population of ${fmtInt(N)} ` +
      `(χ² = ${fmt(chi, 3)}, P = ${fmt(P, 2)}, d = ${fmt(d, 3)}), giving a minimum sample of ${fmtInt(n)}` +
      `${nNearest !== n ? ` (the published table lists ${fmtInt(nNearest)})` : ''}.` +
      nonresponseSentence(n, nAdjusted, nonresponseRate),
    citations: [CITE.krejcie],
    warnings,
  };
}

// ------------------------------------------------------- mean estimation

export interface MeanSampleSizeInput {
  confidence?: number;
  z?: number;
  /** Expected population standard deviation σ (from a pilot or prior study). */
  sigma: number;
  /** Margin of error in the outcome's units. */
  e: number;
  N?: number;
  nonresponseRate?: number;
}

/** Sample size to estimate a mean: n0 = (z σ / e)², with optional finite population correction. */
export function meanSampleSize(input: MeanSampleSizeInput): CalcOutput<CochranResult> {
  const { sigma, e, N, nonresponseRate } = input;
  assertRange('sigma', sigma, 0, Number.POSITIVE_INFINITY);
  assertRange('e', e, 0, Number.POSITIVE_INFINITY);
  const steps: Step[] = [];
  const warnings: string[] = [];
  let z: number;
  if (input.z !== undefined) {
    z = input.z;
  } else {
    const confidence = input.confidence ?? 0.95;
    z = zForConfidence(confidence);
    steps.push({
      label: 'Critical value for the confidence level',
      formula: 'z = Φ⁻¹(1 − (1 − confidence) / 2)',
      substituted: `z = Φ⁻¹(1 − (1 − ${fmt(confidence, 4)}) / 2)`,
      result: fmt(z, 6),
      latex: `z = \\Phi^{-1}\\left(1 - \\frac{1 - ${fmt(confidence, 4)}}{2}\\right) = ${fmt(z, 6)}`,
    });
  }
  const n0 = ((z * sigma) / e) ** 2;
  steps.push({
    label: 'Sample size for a very large population',
    formula: 'n0 = (z × σ / e)²',
    substituted: `n0 = (${fmt(z, 6)} × ${fmt(sigma, 4)} / ${fmt(e, 4)})²`,
    result: fmt(n0, 4),
    latex: `n_0 = \\left(\\frac{${fmt(z, 6)} \\times ${fmt(sigma, 4)}}{${fmt(e, 4)}}\\right)^2 = ${fmt(n0, 4)}`,
  });
  let nExact = n0;
  let fpcApplied = false;
  if (N !== undefined) {
    if (N < 1 || !Number.isInteger(N)) throw new MethodsInputError('N must be a whole number ≥ 1.');
    fpcApplied = true;
    nExact = n0 / (1 + (n0 - 1) / N);
    steps.push({
      label: 'Finite population correction',
      formula: 'n = n0 / (1 + (n0 − 1) / N)',
      substituted: `n = ${fmt(n0, 4)} / (1 + (${fmt(n0, 4)} − 1) / ${N})`,
      result: fmt(nExact, 4),
      latex: `n = \\frac{${fmt(n0, 4)}}{1 + \\frac{${fmt(n0, 4)} - 1}{${N}}} = ${fmt(nExact, 4)}`,
    });
  }
  const n = ceilN(nExact);
  steps.push(ceilStep('Round up to a whole number', nExact));
  if (n < 30) {
    warnings.push(
      'With fewer than about 30 people the z-based formula understates the sample; a t-based iteration would add a few participants.',
    );
  }
  const nAdjusted = nonresponse(n, nonresponseRate, steps, warnings);
  return {
    result: { n, nExact, nAdjusted, z, n0, fpcApplied },
    steps,
    methodsSentence:
      `The sample size needed to estimate the mean within ±${fmt(e, 3)} units ` +
      `(${input.z !== undefined ? `z = ${fmt(z, 3)}` : `${pct(input.confidence ?? 0.95)} confidence`}, assumed SD = ${fmt(sigma, 3)}` +
      `${fpcApplied ? `, population ${fmtInt(N as number)}` : ''}) was ${fmtInt(n)} (Cochran, 1977).` +
      nonresponseSentence(n, nAdjusted, nonresponseRate),
    citations: [CITE.cochran],
    warnings,
  };
}

// ---------------------------------------------- power: two-sample t-test

export interface TTestPowerInput {
  /** Cohen's d (standardized mean difference), > 0. */
  d: number;
  alpha?: number;
  power?: number;
  tails?: 1 | 2;
  /** Allocation ratio n2 / n1 (default 1). */
  ratio?: number;
  nonresponseRate?: number;
}

/** Exact power of the two-sample t-test via the noncentral t distribution. */
export function twoSampleTTestPower(
  d: number,
  n1: number,
  n2: number,
  alpha = 0.05,
  tails: 1 | 2 = 2,
): number {
  const df = n1 + n2 - 2;
  const ncp = d * Math.sqrt((n1 * n2) / (n1 + n2));
  const tc = tQuantile(1 - alpha / tails, df);
  if (tails === 1) return 1 - noncentralTCdf(tc, df, ncp);
  return 1 - noncentralTCdf(tc, df, ncp) + noncentralTCdf(-tc, df, ncp);
}

/**
 * Sample size for an independent-samples t-test. Starts from the normal
 * approximation n1 = (1 + 1/k)(z_α + z_β)² / d², then searches upward over
 * whole n1 (n2 = ⌈k n1⌉) until the exact noncentral-t power reaches the target,
 * which is how G*Power computes it (Faul et al., 2007).
 * Reference: d = 0.5, α = .05 two-tailed, power = .80 → 64 per group (G*Power).
 */
export function tTestSampleSize(input: TTestPowerInput): CalcOutput<TwoGroupSampleSizeResult> {
  const d = Math.abs(input.d);
  const alpha = input.alpha ?? 0.05;
  const power = input.power ?? 0.8;
  const tails = input.tails ?? 2;
  const k = input.ratio ?? 1;
  assertRange('d', d, 0, 10);
  assertRange('alpha', alpha, 0, 0.5);
  assertRange('power', power, 0, 1);
  assertRange('ratio', k, 0, 100);
  if (tails !== 1 && tails !== 2) throw new MethodsInputError('tails must be 1 or 2.');
  const warnings: string[] = [];
  const steps: Step[] = [];
  const za = normalQuantile(1 - alpha / tails);
  const zb = normalQuantile(power);
  steps.push(
    zStep('Critical value for α', 'z_α', 1 - alpha / tails, za, tails === 2 ? '1 − α/2' : '1 − α'),
  );
  steps.push(zStep('Value for the target power', 'z_β', power, zb, 'power'));
  const nApprox = ((1 + 1 / k) * (za + zb) ** 2) / (d * d);
  steps.push({
    label: 'Normal approximation (starting point)',
    formula: 'n1 ≈ (1 + 1/k) × (z_α + z_β)² / d²',
    substituted: `n1 ≈ (1 + 1/${fmt(k, 4)}) × (${fmt(za, 6)} + ${fmt(zb, 6)})² / ${fmt(d, 4)}²`,
    result: fmt(nApprox, 4),
    latex: `n_1 \\approx \\left(1 + \\frac{1}{${fmt(k, 4)}}\\right) \\frac{(${fmt(za, 6)} + ${fmt(zb, 6)})^2}{${fmt(d, 4)}^2} = ${fmt(nApprox, 4)}`,
    note: 'The normal approximation ignores that the t distribution has heavier tails, so it slightly understates n. The exact search below corrects this.',
  });
  // Exact search. Start a little below the approximation and step up.
  let n1 = Math.max(2, Math.floor(nApprox) - 2);
  let n2 = Math.max(2, ceilN(k * n1));
  let achieved = twoSampleTTestPower(d, n1, n2, alpha, tails);
  // Step down while still adequate (in case the approximation overshoots).
  while (n1 > 2) {
    const m1 = n1 - 1;
    const m2 = Math.max(2, ceilN(k * m1));
    const pw = twoSampleTTestPower(d, m1, m2, alpha, tails);
    if (pw < power) break;
    n1 = m1;
    n2 = m2;
    achieved = pw;
  }
  let guard = 0;
  while (achieved < power && guard++ < 1_000_000) {
    n1 += 1;
    n2 = Math.max(2, ceilN(k * n1));
    achieved = twoSampleTTestPower(d, n1, n2, alpha, tails);
  }
  const df = n1 + n2 - 2;
  const ncp = d * Math.sqrt((n1 * n2) / (n1 + n2));
  const tc = tQuantile(1 - alpha / tails, df);
  steps.push({
    label: 'Exact power at the chosen sizes (noncentral t)',
    formula:
      tails === 2
        ? 'power = 1 − T(t_crit; df, δ) + T(−t_crit; df, δ), δ = d × √(n1 n2 / (n1 + n2)), df = n1 + n2 − 2'
        : 'power = 1 − T(t_crit; df, δ), δ = d × √(n1 n2 / (n1 + n2)), df = n1 + n2 − 2',
    substituted: `n1 = ${n1}, n2 = ${n2}, df = ${df}, δ = ${fmt(d, 4)} × √(${n1} × ${n2} / ${n1 + n2}) = ${fmt(ncp, 6)}, t_crit = ${fmt(tc, 6)}`,
    result: `power = ${fmt(achieved, 6)}`,
    latex: `\\delta = ${fmt(d, 4)}\\sqrt{\\frac{${n1} \\times ${n2}}{${n1 + n2}}} = ${fmt(ncp, 6)},\\; t_{crit} = ${fmt(tc, 6)},\\; 1-\\beta = ${fmt(achieved, 6)}`,
    note: `This is the smallest n1 (with n2 = ⌈k × n1⌉) whose exact power reaches ${fmt(power, 4)}. T is the noncentral t CDF (Lenth, 1989).`,
  });
  const total = n1 + n2;
  if (d > 2)
    warnings.push('d above 2 is a very large effect; check that it is realistic for your field.');
  if (d < 0.1) warnings.push('d below 0.1 needs very large samples; check the expected effect.');
  const r1 = input.nonresponseRate;
  const n1Adj = nonresponse(n1, r1, steps, warnings);
  const n2Adj = r1 ? ceilN(n2 / (1 - r1)) : n2;
  const nAdjusted = n1Adj + n2Adj;
  const tailWord = tails === 2 ? 'two-tailed' : 'one-tailed';
  const methodsSentence =
    `An a priori power analysis for an independent-samples t-test (${tailWord}, α = ${fmt(alpha, 3)}, power = ${fmt(power, 2)}, d = ${fmt(d, 2)}` +
    `${k !== 1 ? `, allocation ratio ${fmt(k, 2)}` : ''}) indicated ${n1 === n2 ? `${fmtInt(n1)} participants per group` : `${fmtInt(n1)} and ${fmtInt(n2)} participants in the two groups`} ` +
    `(N = ${fmtInt(total)}; achieved power = ${fmt(achieved, 3)}).` +
    (nAdjusted !== total
      ? ` Allowing for ${pct(r1 as number)} attrition, ${fmtInt(nAdjusted)} participants will be recruited.`
      : '');
  return {
    result: {
      n: total,
      nExact: nApprox * (1 + k),
      nAdjusted,
      n1,
      n2,
      n1Adjusted: n1Adj,
      n2Adjusted: n2Adj,
      achievedPower: achieved,
    },
    steps,
    methodsSentence,
    citations: [CITE.cohen, CITE.faul, CITE.lenth],
    warnings,
  };
}

// ------------------------------------------- power: two proportions

export interface TwoProportionsInput {
  p1: number;
  p2: number;
  alpha?: number;
  power?: number;
  tails?: 1 | 2;
  /** Allocation ratio n2 / n1. */
  ratio?: number;
  /** Apply the Fleiss continuity correction (default true). */
  continuityCorrection?: boolean;
  nonresponseRate?: number;
}

/**
 * Sample size to compare two independent proportions (normal approximation,
 * Fleiss, Levin & Paik 2003, ch. 4, unequal-groups form), with optional
 * continuity correction (Fleiss et al. 2003, ch. 4, generalised to unequal groups: n' = n/4 × (1 + √(1 + 2(k + 1)/(n k |Δ|)))²).
 */
export function twoProportionsSampleSize(
  input: TwoProportionsInput,
): CalcOutput<TwoGroupSampleSizeResult> {
  const { p1, p2 } = input;
  const alpha = input.alpha ?? 0.05;
  const power = input.power ?? 0.8;
  const tails = input.tails ?? 2;
  const k = input.ratio ?? 1;
  const cc = input.continuityCorrection ?? true;
  assertRange('p1', p1, 0, 1);
  assertRange('p2', p2, 0, 1);
  if (p1 === p2) throw new MethodsInputError('p1 and p2 must differ.');
  assertRange('alpha', alpha, 0, 0.5);
  assertRange('power', power, 0, 1);
  assertRange('ratio', k, 0, 100);
  const warnings: string[] = [];
  const steps: Step[] = [];
  const za = normalQuantile(1 - alpha / tails);
  const zb = normalQuantile(power);
  steps.push(
    zStep('Critical value for α', 'z_α', 1 - alpha / tails, za, tails === 2 ? '1 − α/2' : '1 − α'),
  );
  steps.push(zStep('Value for the target power', 'z_β', power, zb, 'power'));
  const pbar = (p1 + k * p2) / (1 + k);
  const qbar = 1 - pbar;
  const delta = Math.abs(p1 - p2);
  steps.push({
    label: 'Pooled proportion',
    formula: 'p̄ = (p1 + k × p2) / (1 + k)',
    substituted: `p̄ = (${fmt(p1, 4)} + ${fmt(k, 4)} × ${fmt(p2, 4)}) / (1 + ${fmt(k, 4)})`,
    result: fmt(pbar, 6),
    latex: `\\bar{p} = \\frac{${fmt(p1, 4)} + ${fmt(k, 4)} \\times ${fmt(p2, 4)}}{1 + ${fmt(k, 4)}} = ${fmt(pbar, 6)}`,
  });
  const a = za * Math.sqrt(pbar * qbar * (1 + 1 / k));
  const b = zb * Math.sqrt(p1 * (1 - p1) + (p2 * (1 - p2)) / k);
  const nRaw = (a + b) ** 2 / (delta * delta);
  steps.push({
    label: 'Group 1 size without continuity correction',
    formula: 'n1 = [z_α √(p̄ q̄ (1 + 1/k)) + z_β √(p1 q1 + p2 q2 / k)]² / (p1 − p2)²',
    substituted: `n1 = [${fmt(za, 6)} × √(${fmt(pbar, 6)} × ${fmt(qbar, 6)} × ${fmt(1 + 1 / k, 4)}) + ${fmt(zb, 6)} × √(${fmt(p1 * (1 - p1), 6)} + ${fmt(p2 * (1 - p2), 6)} / ${fmt(k, 4)})]² / ${fmt(delta, 4)}²`,
    result: fmt(nRaw, 4),
    latex: `n_1 = \\frac{\\left[${fmt(za, 6)}\\sqrt{${fmt(pbar, 6)} \\cdot ${fmt(qbar, 6)} \\cdot ${fmt(1 + 1 / k, 4)}} + ${fmt(zb, 6)}\\sqrt{${fmt(p1 * (1 - p1), 6)} + ${fmt(p2 * (1 - p2), 6)}/${fmt(k, 4)}}\\right]^2}{${fmt(delta, 4)}^2} = ${fmt(nRaw, 4)}`,
  });
  let n1Exact = nRaw;
  if (cc) {
    n1Exact = (nRaw / 4) * (1 + Math.sqrt(1 + (2 * (k + 1)) / (nRaw * k * delta))) ** 2;
    steps.push({
      label: 'Continuity correction',
      formula: "n1' = n1 / 4 × (1 + √(1 + 2(k + 1) / (n1 × k × |p1 − p2|)))²",
      substituted: `n1' = ${fmt(nRaw, 4)} / 4 × (1 + √(1 + 2 × ${fmt(k + 1, 4)} / (${fmt(nRaw, 4)} × ${fmt(k, 4)} × ${fmt(delta, 4)})))²`,
      result: fmt(n1Exact, 4),
      latex: `n_1' = \\frac{${fmt(nRaw, 4)}}{4}\\left(1 + \\sqrt{1 + \\frac{2(${fmt(k + 1, 4)})}{${fmt(nRaw, 4)} \\cdot ${fmt(k, 4)} \\cdot ${fmt(delta, 4)}}}\\right)^2 = ${fmt(n1Exact, 4)}`,
      note: 'The continuity correction makes the normal approximation agree better with the exact (Fisher) test, which needs slightly more participants.',
    });
  }
  const n1 = ceilN(n1Exact);
  const n2 = ceilN(k * n1Exact);
  steps.push(ceilStep('Round group 1 up', n1Exact, 'n1'));
  if (k !== 1) steps.push(ceilStep('Group 2 = k × n1, rounded up', k * n1Exact, 'n2'));
  // Achieved power (uncorrected normal approximation) at the rounded sizes.
  const se0 = Math.sqrt(pbar * qbar * (1 / n1 + 1 / n2));
  const se1 = Math.sqrt((p1 * (1 - p1)) / n1 + (p2 * (1 - p2)) / n2);
  const achieved = normalCdf((delta - za * se0) / se1);
  if (Math.min(p1, p2, 1 - p1, 1 - p2) * Math.min(n1, n2) < 5) {
    warnings.push(
      'Expected counts are small; the normal approximation may be poor. Consider an exact test.',
    );
  }
  const r = input.nonresponseRate;
  const n1Adj = nonresponse(n1, r, steps, warnings);
  const n2Adj = r ? ceilN(n2 / (1 - r)) : n2;
  const total = n1 + n2;
  return {
    result: {
      n: total,
      nExact: n1Exact * (1 + k),
      nAdjusted: n1Adj + n2Adj,
      n1,
      n2,
      n1Adjusted: n1Adj,
      n2Adjusted: n2Adj,
      achievedPower: achieved,
    },
    steps,
    methodsSentence:
      `To detect a difference between proportions of ${fmt(p1, 2)} and ${fmt(p2, 2)} ` +
      `(${tails === 2 ? 'two-sided' : 'one-sided'} α = ${fmt(alpha, 3)}, power = ${fmt(power, 2)}${cc ? ', with continuity correction' : ''}), ` +
      `${n1 === n2 ? `${fmtInt(n1)} participants per group` : `${fmtInt(n1)} and ${fmtInt(n2)} participants`} are required (N = ${fmtInt(total)}; Fleiss et al., 2003).` +
      (n1Adj + n2Adj !== total
        ? ` Allowing for ${pct(r as number)} nonresponse, ${fmtInt(n1Adj + n2Adj)} will be recruited.`
        : ''),
    citations: [CITE.fleiss],
    warnings,
  };
}

// --------------------------------------------- power: correlation

export interface CorrelationSampleSizeInput {
  /** Expected correlation r (non-zero, |r| < 1). */
  r: number;
  alpha?: number;
  power?: number;
  tails?: 1 | 2;
  nonresponseRate?: number;
}

/**
 * Sample size to detect a correlation r using Fisher's z:
 * n = ((z_α + z_β) / C)² + 3, C = ½ ln((1 + r) / (1 − r)) (Hulley et al., 2013, App. 6C).
 * Reference: r = .30, α = .05 two-tailed, power = .80 → 85.
 */
export function correlationSampleSize(
  input: CorrelationSampleSizeInput,
): CalcOutput<CorrelationSampleSizeResult> {
  const r = Math.abs(input.r);
  const alpha = input.alpha ?? 0.05;
  const power = input.power ?? 0.8;
  const tails = input.tails ?? 2;
  assertRange('r', r, 0, 1);
  assertRange('alpha', alpha, 0, 0.5);
  assertRange('power', power, 0, 1);
  const steps: Step[] = [];
  const warnings: string[] = [];
  const za = normalQuantile(1 - alpha / tails);
  const zb = normalQuantile(power);
  steps.push(
    zStep('Critical value for α', 'z_α', 1 - alpha / tails, za, tails === 2 ? '1 − α/2' : '1 − α'),
  );
  steps.push(zStep('Value for the target power', 'z_β', power, zb, 'power'));
  const C = 0.5 * Math.log((1 + r) / (1 - r));
  steps.push({
    label: "Fisher's z transformation of r",
    formula: 'C = ½ × ln((1 + r) / (1 − r))',
    substituted: `C = ½ × ln((1 + ${fmt(r, 4)}) / (1 − ${fmt(r, 4)}))`,
    result: fmt(C, 6),
    latex: `C = \\frac{1}{2}\\ln\\frac{1 + ${fmt(r, 4)}}{1 - ${fmt(r, 4)}} = ${fmt(C, 6)}`,
  });
  const nExact = ((za + zb) / C) ** 2 + 3;
  steps.push({
    label: 'Required sample size',
    formula: 'n = ((z_α + z_β) / C)² + 3',
    substituted: `n = ((${fmt(za, 6)} + ${fmt(zb, 6)}) / ${fmt(C, 6)})² + 3`,
    result: fmt(nExact, 4),
    latex: `n = \\left(\\frac{${fmt(za, 6)} + ${fmt(zb, 6)}}{${fmt(C, 6)}}\\right)^2 + 3 = ${fmt(nExact, 4)}`,
  });
  const n = ceilN(nExact);
  steps.push(ceilStep('Round up to a whole number', nExact));
  const nAdjusted = nonresponse(n, input.nonresponseRate, steps, warnings);
  return {
    result: { n, nExact, nAdjusted, fisherZ: C },
    steps,
    methodsSentence:
      `To detect a correlation of r = ${fmt(r, 2).replace(/^0/, '')} (${tails === 2 ? 'two-tailed' : 'one-tailed'} α = ${fmt(alpha, 3)}, power = ${fmt(power, 2)}), ` +
      `a sample of ${fmtInt(n)} is required, based on Fisher's z approximation (Hulley et al., 2013).` +
      nonresponseSentence(n, nAdjusted, input.nonresponseRate),
    citations: [CITE.hulley, CITE.cohen],
    warnings,
  };
}
