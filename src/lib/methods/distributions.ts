/**
 * Probability distributions used by the Research Methods calculators.
 *
 * Implemented from published algorithms, no dependencies:
 * - log-gamma: Lanczos approximation (g = 7, n = 9).
 * - regularized incomplete gamma P(a, x): series / Lentz continued fraction
 *   (Press et al., Numerical Recipes, 3rd ed., §6.2).
 * - regularized incomplete beta I_x(a, b): Lentz continued fraction
 *   (Numerical Recipes, 3rd ed., §6.4).
 * - standard normal quantile: Wichura (1988), Algorithm AS 241 (PPND16),
 *   followed by one Halley refinement step.
 * - noncentral t CDF: Lenth (1989), Algorithm AS 243.
 * - t, chi-square and F quantiles: bracketed bisection on the CDF to ~1e-12.
 */
// biome-ignore-all lint/correctness/noPrecisionLoss: AS 241 coefficients are kept exactly as published.

const LN_SQRT_2PI = 0.5 * Math.log(2 * Math.PI);
const EPS = 1e-15;
const FPMIN = 1e-300;

const LANCZOS = [
  0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313,
  -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6,
  1.5056327351493116e-7,
];

/** Natural log of the gamma function, for x > 0. */
export function lnGamma(x: number): number {
  if (x < 0.5) {
    // Reflection: Γ(x)Γ(1−x) = π / sin(πx)
    return Math.log(Math.PI / Math.abs(Math.sin(Math.PI * x))) - lnGamma(1 - x);
  }
  const z = x - 1;
  let a = LANCZOS[0];
  const t = z + 7.5;
  for (let i = 1; i < 9; i++) a += LANCZOS[i] / (z + i);
  return LN_SQRT_2PI + (z + 0.5) * Math.log(t) - t + Math.log(a);
}

/** Regularized lower incomplete gamma P(a, x). */
export function gammaP(a: number, x: number): number {
  if (x <= 0) return 0;
  if (!Number.isFinite(x)) return 1;
  const lnPre = -x + a * Math.log(x) - lnGamma(a);
  if (x < a + 1) {
    let ap = a;
    let del = 1 / a;
    let sum = del;
    for (let n = 0; n < 10000; n++) {
      ap += 1;
      del *= x / ap;
      sum += del;
      if (Math.abs(del) < Math.abs(sum) * EPS) break;
    }
    return Math.min(1, sum * Math.exp(lnPre));
  }
  return 1 - gammaQcf(a, x, lnPre);
}

/** Regularized upper incomplete gamma Q(a, x) = 1 − P(a, x). */
export function gammaQ(a: number, x: number): number {
  if (x <= 0) return 1;
  if (!Number.isFinite(x)) return 0;
  if (x < a + 1) return 1 - gammaP(a, x);
  return gammaQcf(a, x, -x + a * Math.log(x) - lnGamma(a));
}

function gammaQcf(a: number, x: number, lnPre: number): number {
  let b = x + 1 - a;
  let c = 1 / FPMIN;
  let d = 1 / b;
  let h = d;
  for (let i = 1; i < 10000; i++) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = b + an / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < EPS) break;
  }
  return Math.exp(lnPre) * h;
}

function betaCf(a: number, b: number, x: number): number {
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < FPMIN) d = FPMIN;
  d = 1 / d;
  let h = d;
  for (let m = 1; m < 10000; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < EPS) break;
  }
  return h;
}

/** Regularized incomplete beta function I_x(a, b). */
export function betaInc(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const lnBt = lnGamma(a + b) - lnGamma(a) - lnGamma(b) + a * Math.log(x) + b * Math.log1p(-x);
  const bt = Math.exp(lnBt);
  if (x < (a + 1) / (a + b + 2)) return (bt * betaCf(a, b, x)) / a;
  return 1 - (bt * betaCf(b, a, 1 - x)) / b;
}

// ---------------------------------------------------------------- normal

/** Standard normal density. */
export function normalPdf(z: number): number {
  return Math.exp(-0.5 * z * z - LN_SQRT_2PI);
}

/** Complementary error function, via erfc(x) = Q(1/2, x²) for x ≥ 0. */
export function erfc(x: number): number {
  if (x >= 0) return gammaQ(0.5, x * x);
  return 2 - gammaQ(0.5, x * x);
}

/** Standard normal CDF Φ(z). */
export function normalCdf(z: number): number {
  if (z === Number.POSITIVE_INFINITY) return 1;
  if (z === Number.NEGATIVE_INFINITY) return 0;
  return 0.5 * erfc(-z / Math.SQRT2);
}

/**
 * Standard normal quantile Φ⁻¹(p), Wichura (1988) AS 241 PPND16
 * (relative accuracy about 1e-16), plus one Halley refinement step.
 */
export function normalQuantile(p: number): number {
  if (!(p >= 0 && p <= 1)) throw new RangeError(`p must be in [0, 1]; got ${p}`);
  if (p === 0) return Number.NEGATIVE_INFINITY;
  if (p === 1) return Number.POSITIVE_INFINITY;
  const q = p - 0.5;
  let x: number;
  if (Math.abs(q) <= 0.425) {
    const r = 0.180625 - q * q;
    x =
      (q *
        (((((((2.5090809287301226727e3 * r + 3.3430575583588128105e4) * r +
          6.7265770927008700853e4) *
          r +
          4.5921953931549871457e4) *
          r +
          1.3731693765509461125e4) *
          r +
          1.9715909503065514427e3) *
          r +
          1.3314166789178437745e2) *
          r +
          3.387132872796366608)) /
      (((((((5.226495278852854561e3 * r + 2.8729085735721942674e4) * r + 3.930789580009271061e4) *
        r +
        2.1213794301586595867e4) *
        r +
        5.3941960214247511077e3) *
        r +
        6.871870074920579083e2) *
        r +
        4.2313330701600911252e1) *
        r +
        1);
  } else {
    let r = q < 0 ? p : 1 - p;
    r = Math.sqrt(-Math.log(r));
    if (r <= 5) {
      r -= 1.6;
      x =
        (((((((7.7454501427834140764e-4 * r + 2.27238449892691845833e-2) * r +
          2.4178072517745061177e-1) *
          r +
          1.27045825245236838258) *
          r +
          3.64784832476320460504) *
          r +
          5.7694972214606914055) *
          r +
          4.6303378461565452959) *
          r +
          1.42343711074968357734) /
        (((((((1.05075007164441684324e-9 * r + 5.475938084995344946e-4) * r +
          1.51986665636164571966e-2) *
          r +
          1.4810397642748007459e-1) *
          r +
          6.8976733498510000455e-1) *
          r +
          1.6763848301838038494) *
          r +
          2.05319162663775882187) *
          r +
          1);
    } else {
      r -= 5;
      x =
        (((((((2.01033439929228813265e-7 * r + 2.71155556874348757815e-5) * r +
          1.2426609473880784386e-3) *
          r +
          2.6532189526576123093e-2) *
          r +
          2.9656057182850489123e-1) *
          r +
          1.7848265399172913358) *
          r +
          5.4637849111641143699) *
          r +
          6.6579046435011037772) /
        (((((((2.04426310338993978564e-15 * r + 1.4215117583164458887e-7) * r +
          1.8463183175100546818e-5) *
          r +
          7.868691311456132591e-4) *
          r +
          1.4875361290850614852e-2) *
          r +
          1.3692988092273580531e-1) *
          r +
          5.9983220655588793769e-1) *
          r +
          1);
    }
    if (q < 0) x = -x;
  }
  // One Halley step against the high-precision CDF.
  if (Number.isFinite(x) && Math.abs(x) < 37) {
    const e = normalCdf(x) - p;
    const u = e / normalPdf(x);
    x = x - u / (1 + (x * u) / 2);
  }
  return x;
}

// ------------------------------------------------------------------ helpers

/** Solve cdf(x) = p for x on [lo, ∞) by bracketing then bisection. */
function invertIncreasing(
  cdf: (x: number) => number,
  p: number,
  lo: number,
  start: number,
): number {
  let a = lo;
  let b = Math.max(start, lo + 1);
  let guard = 0;
  while (cdf(b) < p && guard++ < 2000) {
    a = b;
    b *= 2;
  }
  for (let i = 0; i < 300; i++) {
    const m = 0.5 * (a + b);
    if (cdf(m) < p) a = m;
    else b = m;
    if (b - a <= 1e-14 * Math.max(1, Math.abs(m))) break;
  }
  return 0.5 * (a + b);
}

function assertDf(name: string, df: number): void {
  if (!(df > 0) || !Number.isFinite(df)) throw new RangeError(`${name} must be > 0; got ${df}`);
}

function assertP(p: number): void {
  if (!(p > 0 && p < 1)) throw new RangeError(`p must be in (0, 1); got ${p}`);
}

// ------------------------------------------------------------------ Student t

/** Student t CDF with df degrees of freedom. */
export function tCdf(t: number, df: number): number {
  assertDf('df', df);
  if (t === Number.POSITIVE_INFINITY) return 1;
  if (t === Number.NEGATIVE_INFINITY) return 0;
  const x = df / (df + t * t);
  const tail = 0.5 * betaInc(x, df / 2, 0.5);
  return t > 0 ? 1 - tail : tail;
}

/** Student t quantile: the t with P(T ≤ t) = p. */
export function tQuantile(p: number, df: number): number {
  assertDf('df', df);
  assertP(p);
  if (p === 0.5) return 0;
  if (p < 0.5) return -tQuantile(1 - p, df);
  const start = Math.max(1, normalQuantile(p) * 2);
  return invertIncreasing((x) => tCdf(x, df), p, 0, start);
}

// ------------------------------------------------------------ chi-square

/** Chi-square CDF with df degrees of freedom. */
export function chiSquareCdf(x: number, df: number): number {
  assertDf('df', df);
  if (x <= 0) return 0;
  return gammaP(df / 2, x / 2);
}

/** Chi-square quantile. */
export function chiSquareQuantile(p: number, df: number): number {
  assertDf('df', df);
  assertP(p);
  return invertIncreasing((x) => chiSquareCdf(x, df), p, 0, df + 1);
}

// ------------------------------------------------------------------------ F

/** F CDF with (df1, df2) degrees of freedom. */
export function fCdf(f: number, df1: number, df2: number): number {
  assertDf('df1', df1);
  assertDf('df2', df2);
  if (f <= 0) return 0;
  if (f === Number.POSITIVE_INFINITY) return 1;
  return betaInc((df1 * f) / (df1 * f + df2), df1 / 2, df2 / 2);
}

/** F quantile. */
export function fQuantile(p: number, df1: number, df2: number): number {
  assertDf('df1', df1);
  assertDf('df2', df2);
  assertP(p);
  return invertIncreasing((x) => fCdf(x, df1, df2), p, 0, 2);
}

// -------------------------------------------------------- noncentral t

/**
 * Noncentral t CDF P(T ≤ t; df, δ). Lenth (1989), Applied Statistics 38(1),
 * 185–189, Algorithm AS 243, with error bound 1e-12.
 */
export function noncentralTCdf(t: number, df: number, delta: number): number {
  assertDf('df', df);
  if (delta === 0) return tCdf(t, df);
  let tt = t;
  let del = delta;
  let negdel = false;
  if (t < 0) {
    negdel = true;
    tt = -tt;
    del = -del;
  }
  const x = (tt * tt) / (tt * tt + df);
  let tnc = 0;
  if (x > 0) {
    const lambda = del * del;
    let p = 0.5 * Math.exp(-0.5 * lambda);
    let q = Math.sqrt(2 / Math.PI) * p * del;
    let s = 0.5 - p;
    if (s < 1e-7) s = -0.5 * Math.expm1(-0.5 * lambda);
    let a = 0.5;
    const b = 0.5 * df;
    const rxb = (1 - x) ** b;
    const albeta = 0.5 * Math.log(Math.PI) + lnGamma(b) - lnGamma(0.5 + b);
    let xodd = betaInc(x, a, b);
    let godd = 2 * rxb * Math.exp(a * Math.log(x) - albeta);
    const bx = b * x;
    let xeven = bx < 1e-10 ? bx : 1 - rxb;
    let geven = bx * rxb;
    tnc = p * xodd + q * xeven;
    for (let en = 1; en <= 2000; en++) {
      a += 1;
      xodd -= godd;
      xeven -= geven;
      godd *= (x * (a + b - 1)) / a;
      geven *= (x * (a + b - 0.5)) / (a + 0.5);
      p *= lambda / (2 * en);
      q *= lambda / (2 * en + 1);
      s -= p;
      tnc += p * xodd + q * xeven;
      const errbd = 2 * s * (xodd - godd);
      if (Math.abs(errbd) <= 1e-12) break;
    }
  }
  tnc += normalCdf(-del);
  if (negdel) tnc = 1 - tnc;
  return Math.min(1, Math.max(0, tnc));
}
