/**
 * APA 7 formatting for statistics (American Psychological Association, 2020,
 * Publication Manual §6.36–6.46).
 *
 * Rules applied:
 * - Statistical symbols in Latin letters are italic (t, F, p, r, M, SD, N, n, d, g);
 *   Greek letters (χ², η², ω², α) are not italic.
 * - No leading zero for values that cannot exceed 1 (p, r, η², ω², α, V, R²).
 * - Exact p values to three decimals; p < .001 below that (never "p = .000").
 * - Integer degrees of freedom print without decimals; fractional df (e.g. Welch) to two decimals.
 * - Negative numbers use the true minus sign (U+2212).
 *
 * Every formatter returns structured segments (each with an `italic` flag, and
 * `sub`/`sup` for sub/superscripts) plus a plain-text fallback.
 */

export interface Segment {
  text: string;
  italic?: boolean;
  /** Render as subscript (e.g. the "p" in partial eta squared). */
  sub?: boolean;
}

export interface Formatted {
  segments: Segment[];
  /** Plain-text fallback, with italics dropped. */
  text: string;
}

export const MINUS = '−';

const CITE_APA =
  'American Psychological Association. (2020). Publication manual of the American Psychological Association (7th ed.). https://doi.org/10.1037/0000165-000';
export const APA_CITATION = CITE_APA;

function seg(text: string, italic = false): Segment {
  return italic ? { text, italic: true } : { text };
}

function build(segments: Segment[]): Formatted {
  // Merge adjacent segments with identical styling.
  const merged: Segment[] = [];
  for (const s of segments) {
    if (s.text === '') continue;
    const last = merged[merged.length - 1];
    if (last && !!last.italic === !!s.italic && !!last.sub === !!s.sub) last.text += s.text;
    else merged.push({ ...s });
  }
  return { segments: merged, text: merged.map((s) => s.text).join('') };
}

/** Concatenate formatted pieces with a separator (default ", "). */
export function join(parts: Formatted[], separator = ', '): Formatted {
  const segs: Segment[] = [];
  parts.forEach((p, i) => {
    if (i > 0) segs.push(seg(separator));
    segs.push(...p.segments);
  });
  return build(segs);
}

/** Round half away from zero without binary floating-point surprises (1.005 → 1.01). */
export function roundTo(x: number, decimals: number): number {
  if (!Number.isFinite(x)) return x;
  const sign = x < 0 ? -1 : 1;
  const r = Number(`${Math.round(Number(`${Math.abs(x)}e${decimals}`))}e-${decimals}`);
  return sign * r;
}

export interface NumberOptions {
  decimals?: number;
  /** Keep the zero before the decimal point (default true). Set false for values bounded by ±1. */
  leadingZero?: boolean;
}

/** Format a number with fixed decimals, APA minus sign and optional leading zero. */
export function formatNumber(
  x: number,
  { decimals = 2, leadingZero = true }: NumberOptions = {},
): string {
  if (!Number.isFinite(x)) return String(x);
  const r = roundTo(x, decimals);
  let s = Math.abs(r).toFixed(decimals);
  if (!leadingZero) s = s.replace(/^0\./, '.');
  return r < 0 && Number(s.replace(/^\./, '0.')) !== 0 ? `${MINUS}${s}` : s;
}

/** Degrees of freedom: integers as-is, fractional (Welch) to two decimals. */
export function formatDf(df: number): string {
  if (Number.isInteger(df)) return String(df);
  return formatNumber(df, { decimals: 2 });
}

export interface POptions {
  /** 2 or 3 (default 3). With 2, values below .01 are shown to 3 decimals so they never print as ".00". */
  decimals?: 2 | 3;
}

/** p value: "p = .032", "p < .001", "p > .999". */
export function formatP(p: number, { decimals = 3 }: POptions = {}): Formatted {
  if (!(p >= 0 && p <= 1)) throw new RangeError(`p must be in [0, 1]; got ${p}`);
  if (p < 0.001) return build([seg('p', true), seg(' < .001')]);
  const dec = decimals === 2 && p < 0.01 ? 3 : decimals;
  const max = 1 - 10 ** -dec;
  if (roundTo(p, dec) > max)
    return build([
      seg('p', true),
      seg(` > ${formatNumber(max, { decimals: dec, leadingZero: false })}`),
    ]);
  return build([
    seg('p', true),
    seg(` = ${formatNumber(p, { decimals: dec, leadingZero: false })}`),
  ]);
}

/** t(df) = x.xx, p = .xxx */
export function formatT({
  t,
  df,
  p,
  decimals = 2,
}: {
  t: number;
  df: number;
  p?: number;
  decimals?: number;
}): Formatted {
  const segs: Segment[] = [
    seg('t', true),
    seg(`(${formatDf(df)}) = ${formatNumber(t, { decimals })}`),
  ];
  if (p !== undefined) segs.push(seg(', '), ...formatP(p).segments);
  return build(segs);
}

/** F(df1, df2) = x.xx, p = .xxx */
export function formatF({
  f,
  df1,
  df2,
  p,
  decimals = 2,
}: {
  f: number;
  df1: number;
  df2: number;
  p?: number;
  decimals?: number;
}): Formatted {
  const segs: Segment[] = [
    seg('F', true),
    seg(`(${formatDf(df1)}, ${formatDf(df2)}) = ${formatNumber(f, { decimals })}`),
  ];
  if (p !== undefined) segs.push(seg(', '), ...formatP(p).segments);
  return build(segs);
}

/** χ²(df, N = n) = x.xx, p = .xxx */
export function formatChiSquare({
  chiSquare,
  df,
  n,
  p,
  decimals = 2,
}: {
  chiSquare: number;
  df: number;
  n?: number;
  p?: number;
  decimals?: number;
}): Formatted {
  const segs: Segment[] = [seg(`χ²(${formatDf(df)}`)];
  if (n !== undefined) segs.push(seg(', '), seg('N', true), seg(` = ${n}`));
  segs.push(seg(`) = ${formatNumber(chiSquare, { decimals })}`));
  if (p !== undefined) segs.push(seg(', '), ...formatP(p).segments);
  return build(segs);
}

/** r(df) = .xx, p = .xxx */
export function formatR({
  r,
  df,
  p,
  decimals = 2,
}: {
  r: number;
  df?: number;
  p?: number;
  decimals?: number;
}): Formatted {
  const segs: Segment[] = [seg('r', true)];
  if (df !== undefined) segs.push(seg(`(${formatDf(df)})`));
  segs.push(seg(` = ${formatNumber(r, { decimals, leadingZero: false })}`));
  if (p !== undefined) segs.push(seg(', '), ...formatP(p).segments);
  return build(segs);
}

/** M = x.xx, SD = x.xx */
export function formatMeanSD({
  m,
  sd,
  decimals = 2,
}: {
  m: number;
  sd: number;
  decimals?: number;
}): Formatted {
  return build([
    seg('M', true),
    seg(` = ${formatNumber(m, { decimals })}, `),
    seg('SD', true),
    seg(` = ${formatNumber(sd, { decimals })}`),
  ]);
}

/** 95% CI [a, b] */
export function formatCI({
  lower,
  upper,
  level = 0.95,
  decimals = 2,
  leadingZero = true,
}: {
  lower: number;
  upper: number;
  level?: number;
  decimals?: number;
  leadingZero?: boolean;
}): Formatted {
  const lv = roundTo(level * 100, 1);
  return build([
    seg(
      `${Number.isInteger(lv) ? lv : lv.toFixed(1)}% CI [${formatNumber(lower, { decimals, leadingZero })}, ${formatNumber(upper, { decimals, leadingZero })}]`,
    ),
  ]);
}

export type EffectSizeType =
  | 'd'
  | 'g'
  | 'glassDelta'
  | 'r'
  | 'etaSquared'
  | 'partialEtaSquared'
  | 'omegaSquared'
  | 'cramersV'
  | 'oddsRatio'
  | 'R2';

/** Symbol segments and whether the statistic is bounded by ±1 (→ no leading zero). */
const EFFECT_SYMBOLS: Record<EffectSizeType, { segs: Segment[]; bounded: boolean }> = {
  d: { segs: [seg('d', true)], bounded: false },
  g: { segs: [seg('g', true)], bounded: false },
  glassDelta: { segs: [seg('Δ')], bounded: false },
  r: { segs: [seg('r', true)], bounded: true },
  etaSquared: { segs: [seg('η²')], bounded: true },
  partialEtaSquared: { segs: [seg('η'), { text: 'p', sub: true }, seg('²')], bounded: true },
  omegaSquared: { segs: [seg('ω²')], bounded: true },
  cramersV: { segs: [seg('V', true)], bounded: true },
  oddsRatio: { segs: [seg('OR')], bounded: false },
  R2: { segs: [seg('R', true), seg('²')], bounded: true },
};

/** Effect size, e.g. "d = 0.45, 95% CI [0.12, 0.78]" or "η² = .14". */
export function formatEffectSize({
  type,
  value,
  ci,
  decimals = 2,
}: {
  type: EffectSizeType;
  value: number;
  ci?: { lower: number; upper: number; level?: number };
  decimals?: number;
}): Formatted {
  const { segs, bounded } = EFFECT_SYMBOLS[type];
  const leadingZero = !bounded;
  const out: Segment[] = [
    ...segs.map((s) => ({ ...s })),
    seg(` = ${formatNumber(value, { decimals, leadingZero })}`),
  ];
  if (ci) out.push(seg(', '), ...formatCI({ ...ci, decimals, leadingZero }).segments);
  return build(out);
}

/** Cronbach's alpha: "α = .87" (Greek, not italic, no leading zero). */
export function formatAlpha(alpha: number, decimals = 2): Formatted {
  return build([seg(`α = ${formatNumber(alpha, { decimals, leadingZero: false })}`)]);
}

/** Render segments as minimal HTML (<i>, <sub>) with text escaped. */
export function toHtml(f: Formatted): string {
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return f.segments
    .map((s) => {
      let t = esc(s.text);
      if (s.sub) t = `<sub>${t}</sub>`;
      if (s.italic) t = `<i>${t}</i>`;
      return t;
    })
    .join('');
}
