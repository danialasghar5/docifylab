/**
 * Maps the sample size calculator's form values to the calculators in
 * src/lib/methods. Percent fields (confidence, margin of error, nonresponse)
 * are entered as percentages and passed on as proportions.
 */
import {
  type CalcOutput,
  cochranSampleSize,
  correlationSampleSize,
  krejcieMorganSampleSize,
  meanSampleSize,
  type SampleSizeResult,
  tTestSampleSize,
  twoProportionsSampleSize,
  yamaneSampleSize,
} from '../methods';
import { attempt, failed, type Mapped, type NumSpec, type Raw, readFields } from './calc-input';

export const SAMPLE_METHODS = [
  'cochran',
  'krejcie',
  'yamane',
  'mean',
  'ttest',
  'proportions',
  'correlation',
] as const;
export type SampleMethod = (typeof SAMPLE_METHODS)[number];

export function isSampleMethod(x: string): x is SampleMethod {
  return (SAMPLE_METHODS as readonly string[]).includes(x);
}

/** What the result means, for the headline. */
export interface SampleHeadline {
  /** The big number. */
  n: number;
  /** e.g. "respondents", "per group". */
  units: string;
  /** Secondary lines, e.g. "Total N = 128". */
  details: string[];
  /** Explanation when published tables list a different number. */
  roundingNote?: string;
}

export interface SampleSizeRun {
  output: CalcOutput<SampleSizeResult>;
  headline: SampleHeadline;
}

const conf: NumSpec = {
  label: 'Confidence level',
  min: 50,
  max: 100,
  maxExclusive: true,
  unit: '%',
};
const margin: NumSpec = {
  label: 'Margin of error',
  min: 0,
  max: 50,
  minExclusive: true,
  unit: '%',
};
const p: NumSpec = {
  label: 'Expected proportion',
  min: 0,
  max: 1,
  minExclusive: true,
  maxExclusive: true,
};
const nonresponse: NumSpec = {
  label: 'Expected nonresponse',
  min: 0,
  max: 100,
  maxExclusive: true,
  optional: true,
  unit: '%',
};
const alpha: NumSpec = {
  label: 'Significance level α',
  min: 0,
  max: 0.5,
  minExclusive: true,
  maxExclusive: true,
};
const power: NumSpec = { label: 'Power', min: 0.5, max: 1, maxExclusive: true };
const ratio: NumSpec = { label: 'Allocation ratio', min: 0.01, max: 100 };

/** Field specs per method. Field names match the form's input names. */
export const SAMPLE_FIELDS: Record<SampleMethod, Record<string, NumSpec>> = {
  cochran: {
    confidence: conf,
    margin,
    p,
    population: { label: 'Population size', min: 1, integer: true, optional: true },
    nonresponse,
  },
  krejcie: {
    populationRequired: { label: 'Population size', min: 1, integer: true },
    chiSquare: { label: 'Chi-square value', min: 0, max: 100, minExclusive: true },
    margin,
    p,
    nonresponse,
  },
  yamane: {
    populationRequired: { label: 'Population size', min: 1, integer: true },
    margin,
    nonresponse,
  },
  mean: {
    confidence: conf,
    sigma: { label: 'Expected standard deviation', min: 0, minExclusive: true },
    marginUnits: { label: 'Margin of error', min: 0, minExclusive: true },
    population: { label: 'Population size', min: 1, integer: true, optional: true },
    nonresponse,
  },
  ttest: {
    d: { label: "Cohen's d", min: 0, max: 10, minExclusive: true },
    alpha,
    power,
    ratio,
    nonresponse,
  },
  proportions: {
    p1: { label: 'Proportion in group 1', min: 0, max: 1, minExclusive: true, maxExclusive: true },
    p2: { label: 'Proportion in group 2', min: 0, max: 1, minExclusive: true, maxExclusive: true },
    alpha,
    power,
    ratio,
    nonresponse,
  },
  correlation: {
    r: { label: 'Expected correlation', min: -1, max: 1, minExclusive: true, maxExclusive: true },
    alpha,
    power,
    nonresponse,
  },
};

function fmtN(n: number): string {
  return n.toLocaleString('en-US');
}

function tails(raw: Raw): 1 | 2 {
  return raw.tails === '1' ? 1 : 2;
}

function nonresponseDetail(n: number, adjusted: number, what = 'people'): string[] {
  return adjusted !== n ? [`Invite ${fmtN(adjusted)} ${what} to allow for nonresponse`] : [];
}

/** Validate the form values for one method and run its calculator. */
export function runSampleSize(method: SampleMethod, raw: Raw): Mapped<SampleSizeRun> {
  const read = readFields(raw, SAMPLE_FIELDS[method]);
  const bad = failed(read);
  if (bad) return bad;
  const v = read.values;
  if (method === 'proportions' && v.p1 === v.p2) {
    return { ok: false, errors: { p2: 'Enter a proportion different from group 1.' }, missing: [] };
  }
  if (method === 'correlation' && v.r === 0) {
    return { ok: false, errors: { r: 'Enter a correlation other than 0.' }, missing: [] };
  }
  const rate = v.nonresponse ? (v.nonresponse as number) / 100 : undefined;

  switch (method) {
    case 'cochran':
      return attempt(() => {
        const output = cochranSampleSize({
          confidence: (v.confidence as number) / 100,
          e: (v.margin as number) / 100,
          p: v.p as number,
          N: v.population,
          nonresponseRate: rate,
        });
        const r = output.result;
        return {
          output,
          headline: {
            n: r.n,
            units: 'respondents',
            details: [
              ...(r.fpcApplied
                ? [`Before the finite population correction: ${fmtN(Math.ceil(r.n0 - 1e-9))}`]
                : []),
              ...nonresponseDetail(r.n, r.nAdjusted),
            ],
          },
        };
      });
    case 'krejcie':
    case 'yamane':
      return attempt(() => {
        const output =
          method === 'krejcie'
            ? krejcieMorganSampleSize({
                N: v.populationRequired as number,
                chiSquare: v.chiSquare,
                P: v.p,
                d: (v.margin as number) / 100,
                nonresponseRate: rate,
              })
            : yamaneSampleSize({
                N: v.populationRequired as number,
                e: (v.margin as number) / 100,
                nonresponseRate: rate,
              });
        const r = output.result;
        const source =
          method === 'krejcie'
            ? 'The published Krejcie & Morgan table lists'
            : 'Published Yamane tables list';
        return {
          output,
          headline: {
            n: r.n,
            units: 'respondents',
            details: nonresponseDetail(r.n, r.nAdjusted),
            roundingNote:
              r.nNearest !== r.n
                ? `${source} ${fmtN(r.nNearest)}; we recommend ${fmtN(r.n)} because sample sizes round up.`
                : undefined,
          },
        };
      });
    case 'mean':
      return attempt(() => {
        const output = meanSampleSize({
          confidence: (v.confidence as number) / 100,
          sigma: v.sigma as number,
          e: v.marginUnits as number,
          N: v.population,
          nonresponseRate: rate,
        });
        const r = output.result;
        return {
          output,
          headline: { n: r.n, units: 'respondents', details: nonresponseDetail(r.n, r.nAdjusted) },
        };
      });
    case 'ttest':
    case 'proportions':
      return attempt(() => {
        const common = {
          alpha: v.alpha as number,
          power: v.power as number,
          tails: tails(raw),
          ratio: v.ratio as number,
          nonresponseRate: rate,
        };
        const output =
          method === 'ttest'
            ? tTestSampleSize({ d: v.d as number, ...common })
            : twoProportionsSampleSize({
                p1: v.p1 as number,
                p2: v.p2 as number,
                continuityCorrection: raw.continuity !== undefined,
                ...common,
              });
        const r = output.result;
        const equal = r.n1 === r.n2;
        const details = [
          equal
            ? `Total N = ${fmtN(r.n)}`
            : `Group 1: ${fmtN(r.n1)}, group 2: ${fmtN(r.n2)} (total)`,
          `Achieved power: ${r.achievedPower.toFixed(3)}`,
        ];
        if (r.nAdjusted !== r.n) {
          details.push(
            equal
              ? `Recruit ${fmtN(r.n1Adjusted)} per group (${fmtN(r.nAdjusted)} in total) to allow for nonresponse`
              : `Recruit ${fmtN(r.n1Adjusted)} and ${fmtN(r.n2Adjusted)} (${fmtN(r.nAdjusted)} in total) to allow for nonresponse`,
          );
        }
        return {
          output,
          headline: equal
            ? { n: r.n1, units: 'per group', details }
            : { n: r.n, units: 'participants in total', details },
        };
      });
    case 'correlation':
      return attempt(() => {
        const output = correlationSampleSize({
          r: v.r as number,
          alpha: v.alpha as number,
          power: v.power as number,
          tails: tails(raw),
          nonresponseRate: rate,
        });
        const r = output.result;
        return {
          output,
          headline: { n: r.n, units: 'participants', details: nonresponseDetail(r.n, r.nAdjusted) },
        };
      });
  }
}
