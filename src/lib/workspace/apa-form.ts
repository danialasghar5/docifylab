/**
 * Maps the APA statistics formatter's form values to the APA 7 formatters in
 * src/lib/methods/apa-format, and parses the test selector's marked-up APA
 * templates (*italic*, <sub>subscript</sub>) into segments.
 */
import {
  type EffectSizeType,
  type Formatted,
  formatAlpha,
  formatChiSquare,
  formatCI,
  formatEffectSize,
  formatF,
  formatMeanSD,
  formatP,
  formatR,
  formatT,
  type Segment,
} from '../methods';
import { attempt, failed, type Mapped, type NumSpec, type Raw, readFields } from './calc-input';

export const APA_KINDS = ['t', 'f', 'chi', 'r', 'msd', 'ci', 'p', 'es', 'alpha'] as const;
export type ApaKind = (typeof APA_KINDS)[number];

export function isApaKind(x: string): x is ApaKind {
  return (APA_KINDS as readonly string[]).includes(x);
}

export const EFFECT_TYPES: { id: EffectSizeType; label: string }[] = [
  { id: 'd', label: "Cohen's d" },
  { id: 'g', label: "Hedges' g" },
  { id: 'glassDelta', label: "Glass's Δ" },
  { id: 'r', label: 'Correlation r' },
  { id: 'etaSquared', label: 'Eta squared η²' },
  { id: 'partialEtaSquared', label: 'Partial eta squared η²p' },
  { id: 'omegaSquared', label: 'Omega squared ω²' },
  { id: 'cramersV', label: "Cramér's V" },
  { id: 'oddsRatio', label: 'Odds ratio' },
  { id: 'R2', label: 'R²' },
];

const BOUNDED: EffectSizeType[] = [
  'r',
  'etaSquared',
  'partialEtaSquared',
  'omegaSquared',
  'cramersV',
  'R2',
];

const p: NumSpec = { label: 'p value', min: 0, max: 1, optional: true };
const df: NumSpec = { label: 'Degrees of freedom', min: 0, minExclusive: true };
const any = (label: string, optional = false): NumSpec => ({ label, optional });

export const APA_FIELDS: Record<ApaKind, Record<string, NumSpec>> = {
  t: { t: any('t'), df, p },
  f: {
    f: { label: 'F', min: 0 },
    df1: { label: 'Effect degrees of freedom', min: 0, minExclusive: true },
    df2: { label: 'Error degrees of freedom', min: 0, minExclusive: true },
    p,
  },
  chi: {
    chi: { label: 'Chi-square', min: 0 },
    df: { label: 'Degrees of freedom', min: 1, integer: true },
    n: { label: 'Sample size N', min: 1, integer: true, optional: true },
    p,
  },
  r: {
    r: { label: 'Correlation r', min: -1, max: 1 },
    df: { ...df, optional: true },
    p,
  },
  msd: { m: any('Mean'), sd: { label: 'Standard deviation', min: 0 } },
  ci: {
    lower: any('Lower limit'),
    upper: any('Upper limit'),
    level: { label: 'Confidence level', min: 50, max: 100, maxExclusive: true, unit: '%' },
  },
  p: { p: { label: 'p value', min: 0, max: 1 } },
  es: {
    value: any('Effect size'),
    lower: any('Lower limit', true),
    upper: any('Upper limit', true),
    level: { label: 'Confidence level', min: 50, max: 100, maxExclusive: true, unit: '%' },
  },
  alpha: { alpha: { label: 'Alpha', min: -1, max: 1 } },
};

/** Decimal places for the statistic itself: 2 by default, 3 when asked. */
function decimalsOf(raw: Raw): number {
  return raw.decimals === '3' ? 3 : 2;
}

/** Validate the form values for one statistic and format it. */
export function runApaFormat(kind: ApaKind, raw: Raw): Mapped<Formatted> {
  const read = readFields(raw, APA_FIELDS[kind]);
  const bad = failed(read);
  if (bad) return bad;
  const v = read.values as Record<string, number>;
  const decimals = decimalsOf(raw);
  switch (kind) {
    case 't':
      return attempt(() => formatT({ t: v.t, df: v.df, p: v.p, decimals }));
    case 'f':
      return attempt(() => formatF({ f: v.f, df1: v.df1, df2: v.df2, p: v.p, decimals }));
    case 'chi':
      return attempt(() =>
        formatChiSquare({ chiSquare: v.chi, df: v.df, n: v.n, p: v.p, decimals }),
      );
    case 'r':
      return attempt(() => formatR({ r: v.r, df: v.df, p: v.p, decimals }));
    case 'msd':
      return attempt(() => formatMeanSD({ m: v.m, sd: v.sd, decimals }));
    case 'ci':
      if (v.lower > v.upper)
        return {
          ok: false,
          errors: { upper: 'The upper limit must be at least the lower limit.' },
          missing: [],
        };
      return attempt(() =>
        formatCI({
          lower: v.lower,
          upper: v.upper,
          level: v.level / 100,
          decimals,
          leadingZero: raw.leadingZero !== 'no',
        }),
      );
    case 'p':
      return attempt(() => formatP(v.p, { decimals: decimals === 2 ? 2 : 3 }));
    case 'es': {
      const type = EFFECT_TYPES.find((e) => e.id === raw.esType)?.id ?? 'd';
      if (BOUNDED.includes(type) && Math.abs(v.value) > 1)
        return {
          ok: false,
          errors: { value: 'This effect size cannot be larger than 1 in absolute value.' },
          missing: [],
        };
      if (type === 'oddsRatio' && v.value <= 0)
        return { ok: false, errors: { value: 'An odds ratio must be more than 0.' }, missing: [] };
      const hasLower = v.lower !== undefined;
      const hasUpper = v.upper !== undefined;
      if (hasLower !== hasUpper) {
        const field = hasLower ? 'upper' : 'lower';
        return {
          ok: false,
          errors: { [field]: 'Enter both limits, or leave both empty.' },
          missing: [],
        };
      }
      if (hasLower && v.lower > v.upper)
        return {
          ok: false,
          errors: { upper: 'The upper limit must be at least the lower limit.' },
          missing: [],
        };
      const ci = hasLower ? { lower: v.lower, upper: v.upper, level: v.level / 100 } : undefined;
      return attempt(() => formatEffectSize({ type, value: v.value, ci, decimals }));
    }
    case 'alpha':
      return attempt(() => formatAlpha(v.alpha, decimals));
  }
}

/** Worked examples shown under the formatter, each with the values that produce it. */
export const APA_EXAMPLES: { kind: ApaKind; label: string; values: Raw }[] = [
  { kind: 't', label: 'Independent-samples t-test', values: { t: '2.45', df: '28', p: '0.021' } },
  {
    kind: 't',
    label: "Welch's t-test with fractional df",
    values: { t: '-3.1', df: '41.27', p: '0.0034' },
  },
  { kind: 'f', label: 'One-way ANOVA', values: { f: '5.12', df1: '2', df2: '57', p: '0.009' } },
  {
    kind: 'chi',
    label: 'Chi-square test of independence',
    values: { chi: '7.84', df: '1', n: '120', p: '0.005' },
  },
  { kind: 'r', label: 'Pearson correlation', values: { r: '0.34', df: '98', p: '0.0005' } },
  { kind: 'msd', label: 'Mean and SD', values: { m: '3.456', sd: '0.8' } },
  {
    kind: 'es',
    label: "Cohen's d with CI",
    values: { esType: 'd', value: '0.45', lower: '0.12', upper: '0.78', level: '95' },
  },
  { kind: 'alpha', label: "Cronbach's alpha", values: { alpha: '0.867' } },
];

/** Run an example through the formatter (used to render the examples list). */
export function formatExample(ex: (typeof APA_EXAMPLES)[number]): Formatted | null {
  const r = runApaFormat(ex.kind, { decimals: '2', level: '95', ...ex.values });
  return r.ok ? r.value : null;
}

/**
 * Parse a template where *text* is italic and <sub>text</sub> is a subscript
 * (the markup used by TESTS[...].apaTemplate). Any other text, including "<",
 * stays literal.
 */
export function parseMarkedTemplate(template: string): Formatted {
  const segments: Segment[] = [];
  const re = /\*([^*]+)\*|<sub>(.*?)<\/sub>/g;
  let last = 0;
  for (let m = re.exec(template); m !== null; m = re.exec(template)) {
    if (m.index > last) segments.push({ text: template.slice(last, m.index) });
    if (m[1] !== undefined) segments.push({ text: m[1], italic: true });
    else segments.push({ text: m[2], sub: true });
    last = re.lastIndex;
  }
  if (last < template.length) segments.push({ text: template.slice(last) });
  return { segments, text: segments.map((s) => s.text).join('') };
}
