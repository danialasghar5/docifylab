/**
 * Internal consistency reliability: Cronbach's alpha and item analysis.
 *
 * Input is an item-score matrix: rows are respondents, columns are items.
 * Missing values (null, undefined, NaN) are handled by listwise deletion.
 */

import { formatAlpha } from './apa-format';
import { type CalcOutput, fmt, MethodsInputError, type Step } from './types';

export type Score = number | null | undefined;

export interface CronbachInput {
  /** rows = respondents, columns = items. */
  data: Score[][];
  /** Zero-based indices of items to reverse-score before analysis. */
  reverseItems?: number[];
  /** Lowest possible response (e.g. 1 on a 1–5 scale). Needed for reverse scoring. */
  scaleMin?: number;
  /** Highest possible response (e.g. 5 on a 1–5 scale). Needed for reverse scoring. */
  scaleMax?: number;
  /** Item labels for steps and warnings; defaults to "Item 1", "Item 2", … */
  itemLabels?: string[];
}

export interface ItemStatistics {
  index: number;
  label: string;
  mean: number;
  sd: number;
  /** Correlation of the item with the sum of the OTHER items. */
  correctedItemTotal: number;
  /** Cronbach's alpha of the scale with this item removed (NaN when only 2 items remain → 1 item). */
  alphaIfDeleted: number;
  reversed: boolean;
}

export interface InterpretationBand {
  min: number;
  label: string;
}

export interface CronbachResult {
  alpha: number;
  standardizedAlpha: number;
  /** Number of items k. */
  k: number;
  /** Respondents used after listwise deletion. */
  n: number;
  /** Respondents dropped for missing values. */
  nExcluded: number;
  meanInterItemCorrelation: number;
  sumItemVariances: number;
  totalVariance: number;
  items: ItemStatistics[];
  interpretation: string;
}

/**
 * Conventional descriptive labels (George & Mallery, 2003, p. 231). They are
 * rules of thumb, not standards: see `INTERPRETATION_CAUTION`.
 */
export const ALPHA_BANDS: InterpretationBand[] = [
  { min: 0.9, label: 'excellent' },
  { min: 0.8, label: 'good' },
  { min: 0.7, label: 'acceptable' },
  { min: 0.6, label: 'questionable' },
  { min: 0.5, label: 'poor' },
  { min: Number.NEGATIVE_INFINITY, label: 'unacceptable' },
];

export const INTERPRETATION_CAUTION =
  'These labels are conventions, not rules. Alpha rises with the number of items, so a long scale can reach .80 without measuring one thing, and a short scale can be useful below .70. Alpha above about .95 can mean redundant items. Alpha is not evidence that a scale is unidimensional or valid.';

const CITE = {
  cronbach:
    'Cronbach, L. J. (1951). Coefficient alpha and the internal structure of tests. Psychometrika, 16(3), 297–334. https://doi.org/10.1007/BF02310555',
  cortina:
    'Cortina, J. M. (1993). What is coefficient alpha? An examination of theory and applications. Journal of Applied Psychology, 78(1), 98–104. https://doi.org/10.1037/0021-9010.78.1.98',
  george:
    'George, D., & Mallery, P. (2003). SPSS for Windows step by step: A simple guide and reference, 11.0 update (4th ed.). Allyn & Bacon.',
  tavakol:
    "Tavakol, M., & Dennick, R. (2011). Making sense of Cronbach's alpha. International Journal of Medical Education, 2, 53–55. https://doi.org/10.5116/ijme.4dfb.8dfd",
} as const;

export function interpretAlpha(alpha: number): string {
  for (const b of ALPHA_BANDS) if (alpha >= b.min) return b.label;
  return 'unacceptable';
}

function mean(xs: number[]): number {
  let s = 0;
  for (const x of xs) s += x;
  return s / xs.length;
}

/** Sample variance (n − 1 denominator). */
function variance(xs: number[]): number {
  const m = mean(xs);
  let s = 0;
  for (const x of xs) s += (x - m) ** 2;
  return s / (xs.length - 1);
}

function correlation(a: number[], b: number[]): number {
  const ma = mean(a);
  const mb = mean(b);
  let sab = 0;
  let saa = 0;
  let sbb = 0;
  for (let i = 0; i < a.length; i++) {
    sab += (a[i] - ma) * (b[i] - mb);
    saa += (a[i] - ma) ** 2;
    sbb += (b[i] - mb) ** 2;
  }
  return sab / Math.sqrt(saa * sbb);
}

/** Raw alpha from item columns: k/(k − 1) × (1 − Σ s²_i / s²_total). */
function rawAlpha(cols: number[][]): { alpha: number; sumVar: number; totalVar: number } {
  const k = cols.length;
  const n = cols[0].length;
  const totals = new Array<number>(n).fill(0);
  let sumVar = 0;
  for (const c of cols) {
    sumVar += variance(c);
    for (let i = 0; i < n; i++) totals[i] += c[i];
  }
  const totalVar = variance(totals);
  return { alpha: (k / (k - 1)) * (1 - sumVar / totalVar), sumVar, totalVar };
}

/** Standardized alpha from the mean inter-item correlation: k r̄ / (1 + (k − 1) r̄). */
export function standardizedAlphaFromMeanR(k: number, rbar: number): number {
  return (k * rbar) / (1 + (k - 1) * rbar);
}

/**
 * Cronbach's alpha with item analysis.
 * Uses sample variances (n − 1); the ratio is the same with n, so results match
 * SPSS RELIABILITY and R psych::alpha "raw_alpha".
 */
export function cronbachAlpha(input: CronbachInput): CalcOutput<CronbachResult> {
  const { data } = input;
  const reverse = new Set(input.reverseItems ?? []);
  const warnings: string[] = [];
  const steps: Step[] = [];
  if (!Array.isArray(data) || data.length === 0)
    throw new MethodsInputError('Provide at least one row of scores.');
  const k = Math.max(...data.map((r) => r.length));
  if (k < 2) throw new MethodsInputError('Cronbach’s alpha needs at least 2 items.');
  const labels = Array.from({ length: k }, (_, j) => input.itemLabels?.[j] ?? `Item ${j + 1}`);
  for (const j of reverse) {
    if (!Number.isInteger(j) || j < 0 || j >= k)
      throw new MethodsInputError(`Reverse item index ${j} is out of range.`);
  }

  // Listwise deletion.
  const complete: number[][] = [];
  for (const row of data) {
    const ok = row.length === k && row.every((v) => typeof v === 'number' && Number.isFinite(v));
    if (ok) complete.push(row as number[]);
  }
  const nExcluded = data.length - complete.length;
  const n = complete.length;
  if (nExcluded > 0) {
    warnings.push(
      `${nExcluded} respondent${nExcluded === 1 ? '' : 's'} with missing answers ${nExcluded === 1 ? 'was' : 'were'} excluded (listwise deletion). If many are missing, results may be biased.`,
    );
  }
  if (n < 2) throw new MethodsInputError('At least 2 complete respondents are needed.');
  if (n < 30) warnings.push(`Only ${n} complete respondents; alpha is unstable in small samples.`);

  // Reverse scoring.
  let lo = input.scaleMin;
  let hi = input.scaleMax;
  if (reverse.size > 0) {
    if (lo === undefined || hi === undefined) {
      const all = complete.flat();
      lo = lo ?? Math.min(...all);
      hi = hi ?? Math.max(...all);
      warnings.push(
        `Scale limits were not given, so reverse scoring used the observed range ${lo}–${hi}. Set the scale minimum and maximum if some answer options were never used.`,
      );
    }
    steps.push({
      label: 'Reverse-score items',
      formula: 'x_reversed = (min + max) − x',
      substituted: `x_reversed = (${lo} + ${hi}) − x for ${[...reverse].map((j) => labels[j]).join(', ')}`,
      result: `${reverse.size} item${reverse.size === 1 ? '' : 's'} reversed`,
      latex: `x' = (${lo} + ${hi}) - x`,
    });
  }
  const cols: number[][] = Array.from({ length: k }, (_, j) =>
    complete.map((r) => (reverse.has(j) ? (lo as number) + (hi as number) - r[j] : r[j])),
  );

  const zeroVar = cols.map((c, j) => (variance(c) === 0 ? labels[j] : null)).filter(Boolean);
  if (zeroVar.length > 0) {
    warnings.push(
      `${zeroVar.join(', ')} ${zeroVar.length === 1 ? 'has' : 'have'} no variance (everyone gave the same answer); correlations involving ${zeroVar.length === 1 ? 'it' : 'them'} are undefined.`,
    );
  }

  const { alpha, sumVar, totalVar } = rawAlpha(cols);
  steps.push({
    label: 'Item and total-score variances',
    formula:
      'Σ s²_i = sum of the k item variances; s²_X = variance of respondents’ total scores (n − 1 denominator)',
    substituted: `k = ${k}, n = ${n}, Σ s²_i = ${fmt(sumVar, 4)}, s²_X = ${fmt(totalVar, 4)}`,
    result: `Σ s²_i = ${fmt(sumVar, 4)}; s²_X = ${fmt(totalVar, 4)}`,
    latex: `\\sum s_i^2 = ${fmt(sumVar, 4)},\\quad s_X^2 = ${fmt(totalVar, 4)}`,
  });
  steps.push({
    label: "Cronbach's alpha",
    formula: 'α = k / (k − 1) × (1 − Σ s²_i / s²_X)',
    substituted: `α = ${k} / ${k - 1} × (1 − ${fmt(sumVar, 4)} / ${fmt(totalVar, 4)})`,
    result: fmt(alpha, 4),
    latex: `\\alpha = \\frac{${k}}{${k - 1}}\\left(1 - \\frac{${fmt(sumVar, 4)}}{${fmt(totalVar, 4)}}\\right) = ${fmt(alpha, 4)}`,
  });

  // Mean inter-item correlation and standardized alpha.
  let rSum = 0;
  let rCount = 0;
  for (let a = 0; a < k; a++) {
    for (let b = a + 1; b < k; b++) {
      rSum += correlation(cols[a], cols[b]);
      rCount++;
    }
  }
  const rbar = rSum / rCount;
  const standardizedAlpha = standardizedAlphaFromMeanR(k, rbar);
  steps.push({
    label: 'Standardized alpha (from the mean inter-item correlation)',
    formula: 'α_std = k × r̄ / (1 + (k − 1) × r̄)',
    substituted: `α_std = ${k} × ${fmt(rbar, 4)} / (1 + ${k - 1} × ${fmt(rbar, 4)})`,
    result: fmt(standardizedAlpha, 4),
    latex: `\\alpha_{std} = \\frac{${k} \\times ${fmt(rbar, 4)}}{1 + ${k - 1} \\times ${fmt(rbar, 4)}} = ${fmt(standardizedAlpha, 4)}`,
    note: 'Standardized alpha is what alpha would be if every item had the same variance. Report it when items are on different scales.',
  });

  // Item statistics.
  const totals = complete.map((_, i) => cols.reduce((s, c) => s + c[i], 0));
  const items: ItemStatistics[] = cols.map((c, j) => {
    const rest = totals.map((t, i) => t - c[i]);
    const others = cols.filter((_, m) => m !== j);
    return {
      index: j,
      label: labels[j],
      mean: mean(c),
      sd: Math.sqrt(variance(c)),
      correctedItemTotal: correlation(c, rest),
      alphaIfDeleted: others.length >= 2 ? rawAlpha(others).alpha : Number.NaN,
      reversed: reverse.has(j),
    };
  });
  steps.push({
    label: 'Corrected item–total correlation and alpha if item deleted',
    formula:
      'r_(i, X − i) = correlation of item i with the total of the other items; α_(−i) = alpha recomputed without item i',
    substituted: items
      .map(
        (it) =>
          `${it.label}: r = ${fmt(it.correctedItemTotal, 3)}, α if deleted = ${fmt(it.alphaIfDeleted, 3)}`,
      )
      .join('; '),
    result: `${items.length} items analysed`,
    latex: `r_{i,(X-i)},\\ \\alpha_{(-i)}`,
  });

  for (const it of items) {
    if (it.correctedItemTotal < 0 && !it.reversed) {
      warnings.push(
        `${it.label} correlates negatively with the rest of the scale. Check whether it should be reverse-scored.`,
      );
    } else if (it.correctedItemTotal < 0.3) {
      warnings.push(
        `${it.label} has a corrected item–total correlation below .30 (${fmt(it.correctedItemTotal, 2)}).`,
      );
    }
    if (it.alphaIfDeleted > alpha + 0.01) {
      warnings.push(
        `Alpha would rise to ${fmt(it.alphaIfDeleted, 3)} without ${it.label}. Remove items only for content reasons, not to raise alpha.`,
      );
    }
  }
  if (alpha < 0)
    warnings.push(
      'Alpha is negative: items correlate negatively on average. Check reverse-coded items.',
    );
  if (alpha > 0.95) warnings.push('Alpha above .95 may mean some items are redundant.');

  const interpretation = interpretAlpha(alpha);
  return {
    result: {
      alpha,
      standardizedAlpha,
      k,
      n,
      nExcluded,
      meanInterItemCorrelation: rbar,
      sumItemVariances: sumVar,
      totalVariance: totalVar,
      items,
      interpretation,
    },
    steps,
    methodsSentence:
      `Internal consistency of the ${k}-item scale was assessed with Cronbach's alpha (Cronbach, 1951), ` +
      `${formatAlpha(alpha).text} (n = ${n}${reverse.size > 0 ? `; ${reverse.size} item${reverse.size === 1 ? '' : 's'} reverse-scored` : ''}).`,
    citations: [CITE.cronbach, CITE.cortina, CITE.tavakol, CITE.george],
    warnings: [...warnings, INTERPRETATION_CAUTION],
  };
}
