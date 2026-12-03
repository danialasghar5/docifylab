/**
 * Effect sizes with confidence intervals and conversions.
 *
 * Formulas follow Borenstein, Hedges, Higgins & Rothstein (2009, ch. 4 and 7)
 * and Lakens (2013). Benchmarks ("small", "medium", "large") are Cohen's (1988)
 * conventions and are reported with a caution: what counts as large depends on
 * the field and the outcome.
 */

import { formatEffectSize } from './apa-format';
import { chiSquareCdf, normalQuantile } from './distributions';
import {
  assertFinite,
  assertRange,
  type CalcOutput,
  fmt,
  MethodsInputError,
  type Step,
} from './types';

const CITE = {
  cohen:
    'Cohen, J. (1988). Statistical power analysis for the behavioral sciences (2nd ed.). Lawrence Erlbaum.',
  borenstein:
    'Borenstein, M., Hedges, L. V., Higgins, J. P. T., & Rothstein, H. R. (2009). Introduction to meta-analysis. Wiley. https://doi.org/10.1002/9780470743386',
  lakens:
    'Lakens, D. (2013). Calculating and reporting effect sizes to facilitate cumulative science: A practical primer for t-tests and ANOVAs. Frontiers in Psychology, 4, 863. https://doi.org/10.3389/fpsyg.2013.00863',
  hedges:
    'Hedges, L. V., & Olkin, I. (1985). Statistical methods for meta-analysis. Academic Press.',
  glass: 'Glass, G. V., McGaw, B., & Smith, M. L. (1981). Meta-analysis in social research. Sage.',
  olejnik:
    'Olejnik, S., & Algina, J. (2003). Generalized eta and omega squared statistics: Measures of effect size for some common research designs. Psychological Methods, 8(4), 434–447. https://doi.org/10.1037/1082-989X.8.4.434',
  cramer: 'Cramér, H. (1946). Mathematical methods of statistics. Princeton University Press.',
  chen: 'Chen, H., Cohen, P., & Chen, S. (2010). How big is a big odds ratio? Interpreting the magnitudes of odds ratios in epidemiological studies. Communications in Statistics: Simulation and Computation, 39(4), 860–864. https://doi.org/10.1080/03610911003650383',
  bland:
    'Bland, J. M., & Altman, D. G. (2000). The odds ratio. BMJ, 320(7247), 1468. https://doi.org/10.1136/bmj.320.7247.1468',
} as const;

export const BENCHMARK_CAUTION =
  "Cohen's small/medium/large labels are rough conventions for when nothing better is known. Compare your effect with effects reported in your own field where possible.";

export interface Interval {
  lower: number;
  upper: number;
  level: number;
}

// ------------------------------------------------------------ benchmarks

type Family = 'd' | 'r' | 'eta' | 'V' | 'OR';

/** Cohen (1988) conventions. η² bands follow Cohen's f converted (.01/.06/.14). OR bands: Chen, Cohen & Chen (2010). */
export function interpretEffect(family: Family, value: number, df?: number): string {
  const v = Math.abs(value);
  let cuts: [number, number, number];
  switch (family) {
    case 'd':
      cuts = [0.2, 0.5, 0.8];
      break;
    case 'r':
      cuts = [0.1, 0.3, 0.5];
      break;
    case 'eta':
      cuts = [0.01, 0.06, 0.14];
      break;
    case 'V': {
      // Cohen's w thresholds divided by √(df*) where df* = min(r, c) − 1.
      const s = Math.sqrt(Math.max(1, df ?? 1));
      cuts = [0.1 / s, 0.3 / s, 0.5 / s];
      break;
    }
    case 'OR': {
      const o = value < 1 ? 1 / value : value;
      return o < 1.68 ? 'negligible' : o < 3.47 ? 'small' : o < 6.71 ? 'medium' : 'large';
    }
  }
  if (v < cuts[0]) return 'negligible';
  if (v < cuts[1]) return 'small';
  if (v < cuts[2]) return 'medium';
  return 'large';
}

function z(level: number): number {
  assertRange('confidence', level, 0, 1);
  return normalQuantile(1 - (1 - level) / 2);
}

function pctLabel(level: number): string {
  return `${fmt(level * 100, 1)}%`;
}

// ------------------------------------------------------- Cohen's d family

export interface DResult {
  d: number;
  /** Hedges' g (small-sample corrected d). */
  g: number;
  /** Correction factor J = 1 − 3 / (4 df − 1). */
  J: number;
  sdPooled?: number;
  seD: number;
  seG: number;
  ciD: Interval;
  ciG: Interval;
  /** d converted to a point-biserial r. */
  r: number;
  interpretation: string;
}

function dCommon(
  d: number,
  n1: number,
  n2: number,
  level: number,
  steps: Step[],
): Omit<DResult, 'sdPooled' | 'interpretation'> {
  const df = n1 + n2 - 2;
  const varD = (n1 + n2) / (n1 * n2) + (d * d) / (2 * (n1 + n2));
  const seD = Math.sqrt(varD);
  steps.push({
    label: 'Standard error of d',
    formula: 'V_d = (n1 + n2) / (n1 × n2) + d² / (2 × (n1 + n2)); SE_d = √V_d',
    substituted: `V_d = (${n1} + ${n2}) / (${n1} × ${n2}) + ${fmt(d, 4)}² / (2 × ${n1 + n2})`,
    result: `V_d = ${fmt(varD, 6)}; SE_d = ${fmt(seD, 4)}`,
    latex: `V_d = \\frac{${n1} + ${n2}}{${n1} \\times ${n2}} + \\frac{${fmt(d, 4)}^2}{2(${n1 + n2})} = ${fmt(varD, 6)},\\ SE_d = ${fmt(seD, 4)}`,
  });
  const zc = z(level);
  const ciD = { lower: d - zc * seD, upper: d + zc * seD, level };
  steps.push({
    label: `${pctLabel(level)} confidence interval for d`,
    formula: 'd ± z × SE_d',
    substituted: `${fmt(d, 4)} ± ${fmt(zc, 4)} × ${fmt(seD, 4)}`,
    result: `[${fmt(ciD.lower, 4)}, ${fmt(ciD.upper, 4)}]`,
    latex: `${fmt(d, 4)} \\pm ${fmt(zc, 4)} \\times ${fmt(seD, 4)} = [${fmt(ciD.lower, 4)}, ${fmt(ciD.upper, 4)}]`,
    note: 'Large-sample (normal) approximation; for small samples an interval based on the noncentral t distribution is more accurate.',
  });
  const J = 1 - 3 / (4 * df - 1);
  const g = J * d;
  const seG = J * seD;
  steps.push({
    label: "Hedges' g (small-sample correction)",
    formula: 'J = 1 − 3 / (4 × df − 1), df = n1 + n2 − 2; g = J × d; SE_g = J × SE_d',
    substituted: `J = 1 − 3 / (4 × ${df} − 1); g = ${fmt(J, 4)} × ${fmt(d, 4)}`,
    result: `J = ${fmt(J, 4)}; g = ${fmt(g, 4)}; SE_g = ${fmt(seG, 4)}`,
    latex: `J = 1 - \\frac{3}{4(${df}) - 1} = ${fmt(J, 4)},\\ g = ${fmt(J, 4)} \\times ${fmt(d, 4)} = ${fmt(g, 4)}`,
  });
  const ciG = { lower: g - zc * seG, upper: g + zc * seG, level };
  const a = (n1 + n2) ** 2 / (n1 * n2);
  const r = d / Math.sqrt(d * d + a);
  steps.push({
    label: 'd converted to r',
    formula: 'r = d / √(d² + a), a = (n1 + n2)² / (n1 × n2)',
    substituted: `r = ${fmt(d, 4)} / √(${fmt(d, 4)}² + ${fmt(a, 4)})`,
    result: fmt(r, 4),
    latex: `r = \\frac{${fmt(d, 4)}}{\\sqrt{${fmt(d, 4)}^2 + ${fmt(a, 4)}}} = ${fmt(r, 4)}`,
  });
  return { d, g, J, seD, seG, ciD, ciG, r };
}

function dOutput(
  core: Omit<DResult, 'interpretation'>,
  steps: Step[],
  warnings: string[],
  intro: string,
): CalcOutput<DResult> {
  const interpretation = interpretEffect('d', core.d);
  const apa = formatEffectSize({ type: 'g', value: core.g, ci: core.ciG });
  return {
    result: { ...core, interpretation },
    steps,
    methodsSentence: `${intro} The standardized mean difference was ${apa.text} (Hedges' g, bias-corrected; Cohen's d = ${fmt(core.d, 2)}), a ${interpretation} effect by Cohen's (1988) conventions.`,
    citations: [CITE.cohen, CITE.hedges, CITE.borenstein, CITE.lakens],
    warnings: [...warnings, BENCHMARK_CAUTION],
  };
}

export interface DFromStatsInput {
  m1: number;
  sd1: number;
  n1: number;
  m2: number;
  sd2: number;
  n2: number;
  confidence?: number;
}

/** Cohen's d from group means, SDs and sizes (pooled SD), with Hedges' g and CIs. */
export function cohensDFromStats(input: DFromStatsInput): CalcOutput<DResult> {
  const { m1, sd1, n1, m2, sd2, n2 } = input;
  const level = input.confidence ?? 0.95;
  for (const [k, v] of Object.entries({ m1, m2 })) assertFinite(k, v);
  assertRange('sd1', sd1, 0, Number.POSITIVE_INFINITY);
  assertRange('sd2', sd2, 0, Number.POSITIVE_INFINITY);
  checkN(n1, n2);
  const steps: Step[] = [];
  const warnings: string[] = [];
  const sdPooled = Math.sqrt(((n1 - 1) * sd1 ** 2 + (n2 - 1) * sd2 ** 2) / (n1 + n2 - 2));
  steps.push({
    label: 'Pooled standard deviation',
    formula: 'SD_pooled = √(((n1 − 1) × SD1² + (n2 − 1) × SD2²) / (n1 + n2 − 2))',
    substituted: `SD_pooled = √((${n1 - 1} × ${fmt(sd1, 4)}² + ${n2 - 1} × ${fmt(sd2, 4)}²) / ${n1 + n2 - 2})`,
    result: fmt(sdPooled, 4),
    latex: `SD_{pooled} = \\sqrt{\\frac{${n1 - 1} \\times ${fmt(sd1, 4)}^2 + ${n2 - 1} \\times ${fmt(sd2, 4)}^2}{${n1 + n2 - 2}}} = ${fmt(sdPooled, 4)}`,
  });
  const d = (m1 - m2) / sdPooled;
  steps.push({
    label: "Cohen's d",
    formula: 'd = (M1 − M2) / SD_pooled',
    substituted: `d = (${fmt(m1, 4)} − ${fmt(m2, 4)}) / ${fmt(sdPooled, 4)}`,
    result: fmt(d, 4),
    latex: `d = \\frac{${fmt(m1, 4)} - ${fmt(m2, 4)}}{${fmt(sdPooled, 4)}} = ${fmt(d, 4)}`,
  });
  const ratio = Math.max(sd1, sd2) / Math.min(sd1, sd2);
  if (ratio > 2) {
    warnings.push(
      "The SDs differ by more than a factor of 2; pooling may mislead. Consider Glass's Δ using the control group's SD.",
    );
  }
  const core = dCommon(d, n1, n2, level, steps);
  return dOutput(
    { ...core, sdPooled },
    steps,
    warnings,
    `Group 1 (M = ${fmt(m1, 2)}, SD = ${fmt(sd1, 2)}, n = ${n1}) was compared with group 2 (M = ${fmt(m2, 2)}, SD = ${fmt(sd2, 2)}, n = ${n2}).`,
  );
}

export interface DFromTInput {
  t: number;
  n1: number;
  n2: number;
  confidence?: number;
}

/** Cohen's d from an independent-samples t statistic: d = t × √(1/n1 + 1/n2). */
export function cohensDFromT(input: DFromTInput): CalcOutput<DResult> {
  const { t, n1, n2 } = input;
  assertFinite('t', t);
  checkN(n1, n2);
  const steps: Step[] = [];
  const d = t * Math.sqrt(1 / n1 + 1 / n2);
  steps.push({
    label: "Cohen's d from t",
    formula: 'd = t × √(1/n1 + 1/n2)',
    substituted: `d = ${fmt(t, 4)} × √(1/${n1} + 1/${n2})`,
    result: fmt(d, 4),
    latex: `d = ${fmt(t, 4)}\\sqrt{\\frac{1}{${n1}} + \\frac{1}{${n2}}} = ${fmt(d, 4)}`,
    note: 'Valid for an independent-samples (Student) t-test. For paired designs, d_z = t / √n is a different effect size.',
  });
  const core = dCommon(d, n1, n2, input.confidence ?? 0.95, steps);
  return dOutput(
    core,
    steps,
    [],
    `The effect size was computed from the t statistic (t = ${fmt(t, 2)}, n1 = ${n1}, n2 = ${n2}).`,
  );
}

function checkN(n1: number, n2: number): void {
  if (!Number.isInteger(n1) || !Number.isInteger(n2) || n1 < 2 || n2 < 2) {
    throw new MethodsInputError('Group sizes must be whole numbers of at least 2.');
  }
}

export interface GlassInput {
  mTreatment: number;
  mControl: number;
  sdControl: number;
  nTreatment?: number;
  nControl?: number;
  confidence?: number;
}

export interface GlassResult {
  delta: number;
  se?: number;
  ci?: Interval;
  interpretation: string;
}

/** Glass's Δ = (M_treatment − M_control) / SD_control. CI needs both ns (Hedges & Olkin, 1985). */
export function glassDelta(input: GlassInput): CalcOutput<GlassResult> {
  const { mTreatment, mControl, sdControl, nTreatment, nControl } = input;
  assertFinite('mTreatment', mTreatment);
  assertFinite('mControl', mControl);
  assertRange('sdControl', sdControl, 0, Number.POSITIVE_INFINITY);
  const steps: Step[] = [];
  const delta = (mTreatment - mControl) / sdControl;
  steps.push({
    label: "Glass's Δ",
    formula: 'Δ = (M_treatment − M_control) / SD_control',
    substituted: `Δ = (${fmt(mTreatment, 4)} − ${fmt(mControl, 4)}) / ${fmt(sdControl, 4)}`,
    result: fmt(delta, 4),
    latex: `\\Delta = \\frac{${fmt(mTreatment, 4)} - ${fmt(mControl, 4)}}{${fmt(sdControl, 4)}} = ${fmt(delta, 4)}`,
  });
  let se: number | undefined;
  let ci: Interval | undefined;
  if (nTreatment !== undefined && nControl !== undefined) {
    checkN(nTreatment, nControl);
    const level = input.confidence ?? 0.95;
    se = Math.sqrt(
      (nTreatment + nControl) / (nTreatment * nControl) + (delta * delta) / (2 * (nControl - 1)),
    );
    const zc = z(level);
    ci = { lower: delta - zc * se, upper: delta + zc * se, level };
    steps.push({
      label: `Standard error and ${pctLabel(level)} CI`,
      formula: 'SE = √((n_T + n_C) / (n_T × n_C) + Δ² / (2 × (n_C − 1))); Δ ± z × SE',
      substituted: `SE = √((${nTreatment} + ${nControl}) / (${nTreatment} × ${nControl}) + ${fmt(delta, 4)}² / (2 × ${nControl - 1}))`,
      result: `SE = ${fmt(se, 4)}; CI [${fmt(ci.lower, 4)}, ${fmt(ci.upper, 4)}]`,
      latex: `SE = \\sqrt{\\frac{${nTreatment} + ${nControl}}{${nTreatment} \\times ${nControl}} + \\frac{${fmt(delta, 4)}^2}{2(${nControl - 1})}} = ${fmt(se, 4)}`,
    });
  }
  const interpretation = interpretEffect('d', delta);
  return {
    result: { delta, se, ci, interpretation },
    steps,
    methodsSentence: `Using the control group's standard deviation as the standardizer, the effect was ${formatEffectSize({ type: 'glassDelta', value: delta, ci }).text} (Glass's Δ).`,
    citations: [CITE.glass, CITE.lakens],
    warnings: [BENCHMARK_CAUTION],
  };
}

// --------------------------------------------------------------- r family

export interface RResult {
  r: number;
  interpretation: string;
}

/** r from a t statistic: r = √(t² / (t² + df)), signed like t. */
export function rFromT({ t, df }: { t: number; df: number }): CalcOutput<RResult> {
  assertFinite('t', t);
  assertRange('df', df, 0, Number.POSITIVE_INFINITY);
  const r = Math.sign(t) * Math.sqrt((t * t) / (t * t + df));
  const interpretation = interpretEffect('r', r);
  return {
    result: { r, interpretation },
    steps: [
      {
        label: 'r from t',
        formula: 'r = √(t² / (t² + df))',
        substituted: `r = √(${fmt(t, 4)}² / (${fmt(t, 4)}² + ${fmt(df, 4)}))`,
        result: fmt(r, 4),
        latex: `r = \\sqrt{\\frac{${fmt(t, 4)}^2}{${fmt(t, 4)}^2 + ${fmt(df, 4)}}} = ${fmt(r, 4)}`,
        note: 'The sign is taken from t.',
      },
    ],
    methodsSentence: `The effect size was ${formatEffectSize({ type: 'r', value: r }).text}, a ${interpretation} effect by Cohen's (1988) conventions.`,
    citations: [CITE.lakens, CITE.cohen],
    warnings: [BENCHMARK_CAUTION],
  };
}

/** Convert Cohen's d to r. With n1, n2 uses a = (n1 + n2)² / (n1 n2); otherwise a = 4 (equal groups). */
export function dToR({ d, n1, n2 }: { d: number; n1?: number; n2?: number }): CalcOutput<RResult> {
  assertFinite('d', d);
  const a = n1 && n2 ? (n1 + n2) ** 2 / (n1 * n2) : 4;
  const r = d / Math.sqrt(d * d + a);
  const interpretation = interpretEffect('r', r);
  return {
    result: { r, interpretation },
    steps: [
      {
        label: 'Convert d to r',
        formula: 'r = d / √(d² + a), a = (n1 + n2)² / (n1 × n2) (a = 4 for equal groups)',
        substituted: `r = ${fmt(d, 4)} / √(${fmt(d, 4)}² + ${fmt(a, 4)})`,
        result: fmt(r, 4),
        latex: `r = \\frac{${fmt(d, 4)}}{\\sqrt{${fmt(d, 4)}^2 + ${fmt(a, 4)}}} = ${fmt(r, 4)}`,
      },
    ],
    methodsSentence: `Cohen's d = ${fmt(d, 2)} corresponds to ${formatEffectSize({ type: 'r', value: r }).text} (Borenstein et al., 2009).`,
    citations: [CITE.borenstein],
    warnings: [],
  };
}

/** Convert r to Cohen's d (equal groups): d = 2r / √(1 − r²). */
export function rToD({ r }: { r: number }): CalcOutput<{ d: number; interpretation: string }> {
  assertRange('r', r, -1, 1);
  const d = (2 * r) / Math.sqrt(1 - r * r);
  return {
    result: { d, interpretation: interpretEffect('d', d) },
    steps: [
      {
        label: 'Convert r to d',
        formula: 'd = 2r / √(1 − r²)',
        substituted: `d = 2 × ${fmt(r, 4)} / √(1 − ${fmt(r, 4)}²)`,
        result: fmt(d, 4),
        latex: `d = \\frac{2 \\times ${fmt(r, 4)}}{\\sqrt{1 - ${fmt(r, 4)}^2}} = ${fmt(d, 4)}`,
        note: 'Assumes roughly equal group sizes.',
      },
    ],
    methodsSentence: `A correlation of r = ${fmt(r, 2)} corresponds to Cohen's d = ${fmt(d, 2)} (Borenstein et al., 2009).`,
    citations: [CITE.borenstein],
    warnings: [],
  };
}

// --------------------------------------------------------- ANOVA family

export interface VarianceExplainedResult {
  value: number;
  interpretation: string;
}

function etaFromF(
  f: number,
  df1: number,
  df2: number,
  partial: boolean,
): CalcOutput<VarianceExplainedResult> {
  assertRange('F', f, 0, Number.POSITIVE_INFINITY, { minInclusive: true });
  assertRange('df1', df1, 0, Number.POSITIVE_INFINITY);
  assertRange('df2', df2, 0, Number.POSITIVE_INFINITY);
  const value = (f * df1) / (f * df1 + df2);
  const sym = partial ? 'η²p' : 'η²';
  const interpretation = interpretEffect('eta', value);
  return {
    result: { value, interpretation },
    steps: [
      {
        label: partial ? 'Partial eta squared from F' : 'Eta squared from F',
        formula: `${sym} = (F × df_effect) / (F × df_effect + df_error)`,
        substituted: `${sym} = (${fmt(f, 4)} × ${df1}) / (${fmt(f, 4)} × ${df1} + ${df2})`,
        result: fmt(value, 4),
        latex: `${partial ? '\\eta_p^2' : '\\eta^2'} = \\frac{${fmt(f, 4)} \\times ${df1}}{${fmt(f, 4)} \\times ${df1} + ${df2}} = ${fmt(value, 4)}`,
        note: partial
          ? 'Partial η² from F is exact for any effect in a fixed-effects ANOVA.'
          : 'From F this equals η² only in a one-way ANOVA (where η² = partial η²). In factorial designs it gives partial η².',
      },
    ],
    methodsSentence: `The effect size was ${formatEffectSize({ type: partial ? 'partialEtaSquared' : 'etaSquared', value }).text}, a ${interpretation} effect by Cohen's (1988) conventions.`,
    citations: [CITE.lakens, CITE.cohen],
    warnings: [
      ...(partial
        ? []
        : ['Use this as η² only for a one-way ANOVA. For factorial designs report partial η².']),
      'η² overestimates the population effect, especially in small samples; ω² is less biased.',
      BENCHMARK_CAUTION,
    ],
  };
}

/** η² from F for a one-way ANOVA: η² = F df1 / (F df1 + df2). */
export function etaSquaredFromF({ f, df1, df2 }: { f: number; df1: number; df2: number }) {
  return etaFromF(f, df1, df2, false);
}

/** Partial η² from F: η²p = F df_effect / (F df_effect + df_error). */
export function partialEtaSquaredFromF({ f, df1, df2 }: { f: number; df1: number; df2: number }) {
  return etaFromF(f, df1, df2, true);
}

/**
 * ω² for a one-way between-subjects ANOVA from F:
 * ω² = df1 (F − 1) / (df1 (F − 1) + N), where N is the total sample size
 * (Olejnik & Algina, 2003; Lakens, 2013). Negative values are reported as 0.
 */
export function omegaSquaredFromF({
  f,
  df1,
  n,
}: {
  f: number;
  df1: number;
  n: number;
}): CalcOutput<VarianceExplainedResult> {
  assertRange('F', f, 0, Number.POSITIVE_INFINITY, { minInclusive: true });
  assertRange('df1', df1, 0, Number.POSITIVE_INFINITY);
  if (!Number.isInteger(n) || n <= df1 + 1)
    throw new MethodsInputError('N must be a whole number larger than the number of groups.');
  const raw = (df1 * (f - 1)) / (df1 * (f - 1) + n);
  const value = Math.max(0, raw);
  const warnings = [BENCHMARK_CAUTION];
  if (raw < 0) warnings.unshift('ω² was negative (F < 1) and is reported as 0.');
  const interpretation = interpretEffect('eta', value);
  return {
    result: { value, interpretation },
    steps: [
      {
        label: 'Omega squared from F (one-way ANOVA)',
        formula: 'ω² = df1 × (F − 1) / (df1 × (F − 1) + N)',
        substituted: `ω² = ${df1} × (${fmt(f, 4)} − 1) / (${df1} × (${fmt(f, 4)} − 1) + ${n})`,
        result: fmt(raw, 4),
        latex: `\\omega^2 = \\frac{${df1}(${fmt(f, 4)} - 1)}{${df1}(${fmt(f, 4)} - 1) + ${n}} = ${fmt(raw, 4)}`,
      },
    ],
    methodsSentence: `The effect size was ${formatEffectSize({ type: 'omegaSquared', value }).text}, a ${interpretation} effect by Cohen's (1988) conventions.`,
    citations: [CITE.olejnik, CITE.lakens],
    warnings,
  };
}

// ------------------------------------------------------- categorical

export interface CramersVResult {
  v: number;
  chiSquare: number;
  df: number;
  p: number;
  n: number;
  interpretation: string;
}

/**
 * Cramér's V = √(χ² / (N × (min(r, c) − 1))). Give either a contingency table
 * (counts) or χ² with N and the table dimensions.
 */
export function cramersV(
  input: { table: number[][] } | { chiSquare: number; n: number; rows: number; cols: number },
): CalcOutput<CramersVResult> {
  const steps: Step[] = [];
  const warnings: string[] = [];
  let chi: number;
  let n: number;
  let rows: number;
  let cols: number;
  if ('table' in input) {
    const t = input.table;
    rows = t.length;
    cols = t[0]?.length ?? 0;
    if (rows < 2 || cols < 2 || t.some((r) => r.length !== cols))
      throw new MethodsInputError('The table needs at least 2 rows and 2 columns of equal length.');
    if (t.flat().some((x) => !(x >= 0) || !Number.isFinite(x)))
      throw new MethodsInputError('Counts must be non-negative numbers.');
    const rs = t.map((r) => r.reduce((a, b) => a + b, 0));
    const cs = t[0].map((_, j) => t.reduce((a, r) => a + r[j], 0));
    n = rs.reduce((a, b) => a + b, 0);
    chi = 0;
    let small = 0;
    for (let i = 0; i < rows; i++) {
      for (let j = 0; j < cols; j++) {
        const e = (rs[i] * cs[j]) / n;
        if (e < 5) small++;
        chi += (t[i][j] - e) ** 2 / e;
      }
    }
    steps.push({
      label: 'Chi-square from the table',
      formula: 'χ² = Σ (O − E)² / E, E = row total × column total / N',
      substituted: `N = ${n}, ${rows} × ${cols} table`,
      result: fmt(chi, 4),
      latex: `\\chi^2 = \\sum \\frac{(O - E)^2}{E} = ${fmt(chi, 4)}`,
    });
    if (small > 0) {
      const share = small / (rows * cols);
      warnings.push(
        `${small} cell${small === 1 ? ' has' : 's have'} an expected count below 5${share > 0.2 ? ' (more than 20% of cells); consider Fisher’s exact test' : ''}.`,
      );
    }
  } else {
    ({ chiSquare: chi, n, rows, cols } = input);
    assertRange('chiSquare', chi, 0, Number.POSITIVE_INFINITY, { minInclusive: true });
    if (!Number.isInteger(n) || n < 1)
      throw new MethodsInputError('N must be a positive whole number.');
    if (!Number.isInteger(rows) || !Number.isInteger(cols) || rows < 2 || cols < 2)
      throw new MethodsInputError('Rows and columns must be whole numbers ≥ 2.');
  }
  const k = Math.min(rows, cols) - 1;
  const v = Math.sqrt(chi / (n * k));
  const df = (rows - 1) * (cols - 1);
  const p = 1 - chiSquareCdf(chi, df);
  steps.push({
    label: "Cramér's V",
    formula: 'V = √(χ² / (N × (min(r, c) − 1)))',
    substituted: `V = √(${fmt(chi, 4)} / (${n} × ${k}))`,
    result: fmt(v, 4),
    latex: `V = \\sqrt{\\frac{${fmt(chi, 4)}}{${n} \\times ${k}}} = ${fmt(v, 4)}`,
  });
  const interpretation = interpretEffect('V', v, k);
  return {
    result: { v, chiSquare: chi, df, p, n, interpretation },
    steps,
    methodsSentence: `The strength of association was ${formatEffectSize({ type: 'cramersV', value: v }).text}, a ${interpretation} effect for a table with min(r, c) − 1 = ${k} (Cohen, 1988).`,
    citations: [CITE.cramer, CITE.cohen],
    warnings: [...warnings, BENCHMARK_CAUTION],
  };
}

export interface OddsRatioResult {
  oddsRatio: number;
  logOR: number;
  seLogOR: number;
  ci: Interval;
  /** True when 0.5 was added to every cell because one cell was zero. */
  corrected: boolean;
  interpretation: string;
}

/**
 * Odds ratio from a 2×2 table with Woolf's log-based CI.
 * Layout: a = exposed with outcome, b = exposed without, c = unexposed with, d = unexposed without.
 * OR = (a × d) / (b × c); SE(ln OR) = √(1/a + 1/b + 1/c + 1/d). Adds 0.5 to all cells if any is 0.
 */
export function oddsRatio(input: {
  a: number;
  b: number;
  c: number;
  d: number;
  confidence?: number;
}): CalcOutput<OddsRatioResult> {
  let { a, b, c, d } = input;
  for (const [k, v] of Object.entries({ a, b, c, d })) {
    if (!(v >= 0) || !Number.isFinite(v))
      throw new MethodsInputError(`${k} must be a non-negative count.`);
  }
  const level = input.confidence ?? 0.95;
  const steps: Step[] = [];
  const warnings: string[] = [];
  const corrected = a === 0 || b === 0 || c === 0 || d === 0;
  if (corrected) {
    a += 0.5;
    b += 0.5;
    c += 0.5;
    d += 0.5;
    warnings.push(
      'A cell was zero, so 0.5 was added to every cell (Haldane–Anscombe correction). Consider an exact method.',
    );
  }
  const or = (a * d) / (b * c);
  steps.push({
    label: 'Odds ratio',
    formula: 'OR = (a × d) / (b × c)',
    substituted: `OR = (${fmt(a, 2)} × ${fmt(d, 2)}) / (${fmt(b, 2)} × ${fmt(c, 2)})`,
    result: fmt(or, 4),
    latex: `OR = \\frac{${fmt(a, 2)} \\times ${fmt(d, 2)}}{${fmt(b, 2)} \\times ${fmt(c, 2)}} = ${fmt(or, 4)}`,
  });
  const logOR = Math.log(or);
  const se = Math.sqrt(1 / a + 1 / b + 1 / c + 1 / d);
  steps.push({
    label: 'Standard error of ln(OR)',
    formula: 'SE = √(1/a + 1/b + 1/c + 1/d)',
    substituted: `SE = √(1/${fmt(a, 2)} + 1/${fmt(b, 2)} + 1/${fmt(c, 2)} + 1/${fmt(d, 2)})`,
    result: `ln(OR) = ${fmt(logOR, 4)}; SE = ${fmt(se, 4)}`,
    latex: `SE = \\sqrt{\\tfrac{1}{${fmt(a, 2)}} + \\tfrac{1}{${fmt(b, 2)}} + \\tfrac{1}{${fmt(c, 2)}} + \\tfrac{1}{${fmt(d, 2)}}} = ${fmt(se, 4)}`,
  });
  const zc = z(level);
  const ci = { lower: Math.exp(logOR - zc * se), upper: Math.exp(logOR + zc * se), level };
  steps.push({
    label: `${pctLabel(level)} confidence interval`,
    formula: 'exp(ln(OR) ± z × SE)',
    substituted: `exp(${fmt(logOR, 4)} ± ${fmt(zc, 4)} × ${fmt(se, 4)})`,
    result: `[${fmt(ci.lower, 4)}, ${fmt(ci.upper, 4)}]`,
    latex: `\\exp(${fmt(logOR, 4)} \\pm ${fmt(zc, 4)} \\times ${fmt(se, 4)}) = [${fmt(ci.lower, 4)}, ${fmt(ci.upper, 4)}]`,
    note: 'The interval is symmetric on the log scale, so it is not symmetric around the OR.',
  });
  const interpretation = interpretEffect('OR', or);
  return {
    result: { oddsRatio: or, logOR, seLogOR: se, ci, corrected, interpretation },
    steps,
    methodsSentence: `The odds of the outcome were ${fmt(or, 2)} times as high in the exposed group, ${formatEffectSize({ type: 'oddsRatio', value: or, ci }).text}.`,
    citations: [CITE.bland, CITE.chen],
    warnings: [
      ...warnings,
      'OR size labels (Chen, Cohen & Chen, 2010) depend on the base rate; interpret them with care.',
    ],
  };
}
