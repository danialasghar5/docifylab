/**
 * Maps the effect size calculator's form values to the calculators in
 * src/lib/methods and gathers the results into one display model.
 */
import {
  BENCHMARK_CAUTION,
  type CalcOutput,
  cohensDFromStats,
  cohensDFromT,
  cramersV,
  dToR,
  etaSquaredFromF,
  type Formatted,
  formatEffectSize,
  glassDelta,
  oddsRatio,
  omegaSquaredFromF,
  partialEtaSquaredFromF,
  rFromT,
  rToD,
  type Step,
} from '../methods';
import { attempt, failed, type Mapped, type NumSpec, type Raw, readFields } from './calc-input';

export const EFFECT_KINDS = [
  'means',
  'tN',
  'tDf',
  'f',
  'table',
  'chi',
  'glass',
  'dToR',
  'rToD',
] as const;
export type EffectKind = (typeof EFFECT_KINDS)[number];

export function isEffectKind(x: string): x is EffectKind {
  return (EFFECT_KINDS as readonly string[]).includes(x);
}

export interface EffectValue {
  /** e.g. "Hedges' g". */
  name: string;
  /** APA-formatted value with CI when available. */
  apa: Formatted;
  /** e.g. "medium", by the conventions named in `basis`. */
  interpretation?: string;
  basis?: string;
  note?: string;
}

export interface EffectRun {
  primary: EffectValue;
  others: EffectValue[];
  conversions: EffectValue[];
  /** Cautions about the benchmark labels (shown with the interpretation). */
  cautions: string[];
  steps: Step[];
  methodsSentence: string;
  citations: string[];
  warnings: string[];
}

const level: NumSpec = {
  label: 'Confidence level',
  min: 50,
  max: 100,
  maxExclusive: true,
  unit: '%',
};
const groupN = (label: string): NumSpec => ({ label, min: 2, integer: true });
const sd = (label: string): NumSpec => ({ label, min: 0, minExclusive: true });
const any = (label: string): NumSpec => ({ label });
const count = (label: string): NumSpec => ({ label, min: 0, integer: true });

export const EFFECT_FIELDS: Record<EffectKind, Record<string, NumSpec>> = {
  means: {
    m1: any('Mean of group 1'),
    sd1: sd('SD of group 1'),
    n1: groupN('Size of group 1'),
    m2: any('Mean of group 2'),
    sd2: sd('SD of group 2'),
    n2: groupN('Size of group 2'),
    confidence: level,
  },
  tN: {
    t: any('t'),
    n1: groupN('Size of group 1'),
    n2: groupN('Size of group 2'),
    confidence: level,
  },
  tDf: { t: any('t'), df: { label: 'Degrees of freedom', min: 0, minExclusive: true } },
  f: {
    f: { label: 'F', min: 0 },
    df1: { label: 'Effect degrees of freedom', min: 1, integer: true },
    df2: { label: 'Error degrees of freedom', min: 1, integer: true },
    total: { label: 'Total sample size', min: 3, integer: true, optional: true },
  },
  table: {
    a: count('Exposed, with outcome'),
    b: count('Exposed, without outcome'),
    c: count('Not exposed, with outcome'),
    d: count('Not exposed, without outcome'),
    confidence: level,
  },
  chi: {
    chi: { label: 'Chi-square', min: 0 },
    total: { label: 'Total sample size', min: 1, integer: true },
    rows: { label: 'Number of rows', min: 2, integer: true },
    cols: { label: 'Number of columns', min: 2, integer: true },
  },
  glass: {
    mT: any('Treatment mean'),
    mC: any('Control mean'),
    sdC: sd('Control SD'),
    nT: { label: 'Treatment group size', min: 2, integer: true, optional: true },
    nC: { label: 'Control group size', min: 2, integer: true, optional: true },
    confidence: level,
  },
  dToR: {
    d: any("Cohen's d"),
    n1: { label: 'Size of group 1', min: 1, integer: true, optional: true },
    n2: { label: 'Size of group 2', min: 1, integer: true, optional: true },
  },
  rToD: { r: { label: 'Correlation r', min: -1, max: 1, minExclusive: true, maxExclusive: true } },
};

const COHEN = "Cohen's (1988) conventions";
const isCaution = (w: string) => w === BENCHMARK_CAUTION || w.startsWith('OR size labels');

function unique<T>(xs: T[]): T[] {
  return [...new Set(xs)];
}

/** Combine one or more calculator outputs into the display model. */
function assemble(
  outputs: CalcOutput<unknown>[],
  parts: Pick<EffectRun, 'primary' | 'others' | 'conversions'>,
  methodsSentence = outputs[0].methodsSentence,
): EffectRun {
  const allWarnings = unique(outputs.flatMap((o) => o.warnings));
  const cautions = allWarnings.filter(isCaution);
  return {
    ...parts,
    cautions: cautions.length > 0 ? cautions : [BENCHMARK_CAUTION],
    warnings: allWarnings.filter((w) => !isCaution(w)),
    steps: outputs.flatMap((o) => o.steps),
    methodsSentence,
    citations: unique(outputs.flatMap((o) => o.citations)),
  };
}

/** Validate the form values for one input type and compute the effect sizes. */
export function runEffectSize(kind: EffectKind, raw: Raw): Mapped<EffectRun> {
  const read = readFields(raw, EFFECT_FIELDS[kind]);
  const bad = failed(read);
  if (bad) return bad;
  const v = read.values as Record<string, number>;
  const conf = v.confidence !== undefined ? v.confidence / 100 : 0.95;

  switch (kind) {
    case 'means':
    case 'tN':
      return attempt(() => {
        const out =
          kind === 'means'
            ? cohensDFromStats({
                m1: v.m1,
                sd1: v.sd1,
                n1: v.n1,
                m2: v.m2,
                sd2: v.sd2,
                n2: v.n2,
                confidence: conf,
              })
            : cohensDFromT({ t: v.t, n1: v.n1, n2: v.n2, confidence: conf });
        const r = out.result;
        return assemble([out], {
          primary: {
            name: "Hedges' g",
            apa: formatEffectSize({ type: 'g', value: r.g, ci: r.ciG }),
            interpretation: r.interpretation,
            basis: COHEN,
            note: 'Bias-corrected d; report this for small samples.',
          },
          others: [
            { name: "Cohen's d", apa: formatEffectSize({ type: 'd', value: r.d, ci: r.ciD }) },
          ],
          conversions: [
            {
              name: 'Point-biserial r',
              apa: formatEffectSize({ type: 'r', value: r.r }),
              note: 'd converted to r using the group sizes.',
            },
          ],
        });
      });
    case 'tDf':
      return attempt(() => {
        const out = rFromT({ t: v.t, df: v.df });
        const conv = rToD({ r: out.result.r });
        return assemble([out], {
          primary: {
            name: 'Correlation r',
            apa: formatEffectSize({ type: 'r', value: out.result.r }),
            interpretation: out.result.interpretation,
            basis: COHEN,
          },
          others: [],
          conversions: [
            {
              name: "Cohen's d",
              apa: formatEffectSize({ type: 'd', value: conv.result.d }),
              note: 'r converted to d, assuming roughly equal groups: d = 2r / √(1 − r²).',
            },
          ],
        });
      });
    case 'f':
      return attempt(() => {
        const partial = partialEtaSquaredFromF({ f: v.f, df1: v.df1, df2: v.df2 });
        const eta = etaSquaredFromF({ f: v.f, df1: v.df1, df2: v.df2 });
        const omega =
          v.total !== undefined ? omegaSquaredFromF({ f: v.f, df1: v.df1, n: v.total }) : undefined;
        const others: EffectValue[] = [
          {
            name: 'Eta squared',
            apa: formatEffectSize({ type: 'etaSquared', value: eta.result.value }),
            note: 'Equals partial η² in a one-way ANOVA; in factorial designs report partial η².',
          },
        ];
        if (omega) {
          others.push({
            name: 'Omega squared',
            apa: formatEffectSize({ type: 'omegaSquared', value: omega.result.value }),
            interpretation: omega.result.interpretation,
            basis: COHEN,
            note: 'Less biased than η². Valid for a one-way between-subjects ANOVA.',
          });
        }
        return assemble(
          omega ? [partial, eta, omega] : [partial, eta],
          {
            primary: {
              name: 'Partial eta squared',
              apa: formatEffectSize({ type: 'partialEtaSquared', value: partial.result.value }),
              interpretation: partial.result.interpretation,
              basis: COHEN,
            },
            others,
            conversions: [],
          },
          omega
            ? `${partial.methodsSentence} ${omega.methodsSentence.replace(/^The effect size was/, 'The less biased estimate was')}`
            : partial.methodsSentence,
        );
      });
    case 'table':
      return attempt(() => {
        const out = oddsRatio({ a: v.a, b: v.b, c: v.c, d: v.d, confidence: conf });
        const r = out.result;
        const outputs: CalcOutput<unknown>[] = [out];
        const others: EffectValue[] = [];
        const margins = [v.a + v.b, v.c + v.d, v.a + v.c, v.b + v.d];
        if (margins.every((m) => m > 0)) {
          const cv = cramersV({
            table: [
              [v.a, v.b],
              [v.c, v.d],
            ],
          });
          outputs.push(cv);
          others.push({
            name: "Cramér's V (φ for a 2 × 2 table)",
            apa: formatEffectSize({ type: 'cramersV', value: cv.result.v }),
            interpretation: cv.result.interpretation,
            basis: COHEN,
          });
        }
        return assemble(
          outputs,
          {
            primary: {
              name: 'Odds ratio',
              apa: formatEffectSize({ type: 'oddsRatio', value: r.oddsRatio, ci: r.ci }),
              interpretation: r.interpretation,
              basis: 'Chen, Cohen and Chen (2010)',
            },
            others,
            conversions: [],
          },
          out.methodsSentence,
        );
      });
    case 'chi':
      return attempt(() => {
        const out = cramersV({ chiSquare: v.chi, n: v.total, rows: v.rows, cols: v.cols });
        return assemble([out], {
          primary: {
            name: "Cramér's V",
            apa: formatEffectSize({ type: 'cramersV', value: out.result.v }),
            interpretation: out.result.interpretation,
            basis: `${COHEN}, adjusted for the table size`,
          },
          others: [],
          conversions: [],
        });
      });
    case 'glass':
      return attempt(() => {
        const out = glassDelta({
          mTreatment: v.mT,
          mControl: v.mC,
          sdControl: v.sdC,
          nTreatment: v.nT,
          nControl: v.nC,
          confidence: conf,
        });
        const r = out.result;
        const warn =
          (v.nT === undefined) !== (v.nC === undefined)
            ? ['Enter both group sizes to get a confidence interval.']
            : [];
        const run = assemble([out], {
          primary: {
            name: "Glass's Δ",
            apa: formatEffectSize({ type: 'glassDelta', value: r.delta, ci: r.ci }),
            interpretation: r.interpretation,
            basis: COHEN,
          },
          others: [],
          conversions: [],
        });
        run.warnings.unshift(...warn);
        return run;
      });
    case 'dToR':
      return attempt(() => {
        const out = dToR({ d: v.d, n1: v.n1, n2: v.n2 });
        return assemble([out], {
          primary: {
            name: 'Correlation r',
            apa: formatEffectSize({ type: 'r', value: out.result.r }),
            interpretation: out.result.interpretation,
            basis: COHEN,
            note:
              v.n1 && v.n2
                ? 'Uses the group sizes you entered.'
                : 'Assumes equal group sizes (a = 4).',
          },
          others: [],
          conversions: [],
        });
      });
    case 'rToD':
      return attempt(() => {
        const out = rToD({ r: v.r });
        return assemble([out], {
          primary: {
            name: "Cohen's d",
            apa: formatEffectSize({ type: 'd', value: out.result.d }),
            interpretation: out.result.interpretation,
            basis: COHEN,
            note: 'Assumes roughly equal group sizes.',
          },
          others: [],
          conversions: [],
        });
      });
  }
}
