import { describe, expect, it } from 'vitest';
import {
  betaInc,
  chiSquareCdf,
  chiSquareQuantile,
  fCdf,
  fQuantile,
  gammaP,
  lnGamma,
  noncentralTCdf,
  normalCdf,
  normalQuantile,
  tCdf,
  tQuantile,
} from './distributions';

// Tolerance: all checks are to at least 4 decimals (|diff| < 5e-5), most to 6.
const close = (actual: number, expected: number, digits = 6) =>
  expect(actual).toBeCloseTo(expected, digits);

describe('special functions', () => {
  it('lnGamma matches factorials and Γ(1/2) = √π', () => {
    // Γ(n) = (n − 1)!; Γ(½) = √π (Abramowitz & Stegun, 1964, 6.1.8).
    close(Math.exp(lnGamma(5)), 24, 10);
    close(Math.exp(lnGamma(10)), 362880, 6);
    close(Math.exp(lnGamma(0.5)), Math.sqrt(Math.PI), 12);
  });

  it('incomplete gamma and beta match closed forms', () => {
    // P(1, x) = 1 − e^−x (exponential CDF).
    close(gammaP(1, 2), 1 - Math.exp(-2), 12);
    // I_x(1, 1) = x (uniform); I_x(a, 1) = x^a.
    close(betaInc(0.3, 1, 1), 0.3, 12);
    close(betaInc(0.5, 3, 1), 0.125, 12);
  });
});

describe('standard normal', () => {
  // Values from Abramowitz & Stegun (1964), Table 26.1 and 26.5 (normal probability function and percentage points).
  it('CDF', () => {
    close(normalCdf(0), 0.5, 12);
    close(normalCdf(1), 0.8413447461, 9);
    close(normalCdf(1.96), 0.9750021049, 9);
    close(normalCdf(-2.326348), 0.01, 7);
    close(normalCdf(3), 0.998650102, 9);
  });

  it('quantile (AS 241)', () => {
    close(normalQuantile(0.975), 1.959963985, 8);
    close(normalQuantile(0.995), 2.575829304, 8);
    close(normalQuantile(0.95), 1.644853627, 8);
    close(normalQuantile(0.8), 0.8416212336, 8);
    close(normalQuantile(0.025), -1.959963985, 8);
    // Tail: Wichura (1988) reports Φ⁻¹(1e−10) = −6.361340902404.
    close(normalQuantile(1e-10), -6.361340902404, 8);
  });
});

describe('Student t', () => {
  // Critical values from standard t tables (e.g. Field, 2018, Appendix A.2; NIST/SEMATECH e-Handbook Table 1.3.6.7.2).
  it('quantiles', () => {
    close(tQuantile(0.975, 1), 12.7062, 4);
    close(tQuantile(0.975, 10), 2.228139, 5);
    close(tQuantile(0.975, 30), 2.042272, 5);
    close(tQuantile(0.95, 5), 2.015048, 5);
    close(tQuantile(0.995, 20), 2.84534, 5);
    close(tQuantile(0.025, 10), -2.228139, 5);
  });

  it('CDF inverts the quantile', () => {
    close(tCdf(2.228139, 10), 0.975, 6);
    close(tCdf(-2.042272, 30), 0.025, 6);
    close(tCdf(0, 7), 0.5, 12);
  });
});

describe('chi-square', () => {
  // NIST/SEMATECH e-Handbook Table 1.3.6.7.4 (upper critical values of the chi-square distribution).
  it('quantiles', () => {
    close(chiSquareQuantile(0.95, 1), 3.841459, 5);
    close(chiSquareQuantile(0.95, 2), 5.991465, 5);
    close(chiSquareQuantile(0.95, 10), 18.307038, 5);
    close(chiSquareQuantile(0.99, 5), 15.086272, 5);
  });

  it('CDF', () => {
    close(chiSquareCdf(3.841459, 1), 0.95, 6);
    // χ²(2) is exponential with mean 2: P(X ≤ x) = 1 − e^(−x/2).
    close(chiSquareCdf(4, 2), 1 - Math.exp(-2), 12);
  });
});

describe('F', () => {
  // NIST/SEMATECH e-Handbook Table 1.3.6.7.3 (upper critical values of the F distribution).
  it('quantiles', () => {
    close(fQuantile(0.95, 1, 10), 4.964603, 5);
    close(fQuantile(0.95, 3, 20), 3.098391, 5);
    close(fQuantile(0.95, 5, 10), 3.325835, 5);
    close(fQuantile(0.99, 2, 30), 5.390346, 5);
  });

  it('CDF; F(1, df) equals t² with df', () => {
    close(fCdf(4.964603, 1, 10), 0.95, 6);
    const t = 2.228139;
    close(fCdf(t * t, 1, 10), 0.95, 6);
  });
});

describe('noncentral t (AS 243)', () => {
  it('reduces to the central t when δ = 0', () => {
    close(noncentralTCdf(2, 5, 0), tCdf(2, 5), 12);
  });

  it('reproduces G*Power power for d = 0.5, n = 64 per group', () => {
    // G*Power 3.1 (Faul et al., 2007), t tests – means: difference between two independent means,
    // d = 0.5, α = .05 two-tailed, n1 = n2 = 64: noncentrality δ = 2.8284271, critical t = 1.9789706,
    // actual power = 0.8014596.
    const df = 126;
    const ncp = 0.5 * Math.sqrt(32);
    const tc = tQuantile(0.975, df);
    close(tc, 1.9789706, 6);
    const power = 1 - noncentralTCdf(tc, df, ncp) + noncentralTCdf(-tc, df, ncp);
    close(power, 0.8014596, 6);
  });

  it('handles negative t and negative δ symmetrically', () => {
    close(noncentralTCdf(-1.5, 12, -0.8), 1 - noncentralTCdf(1.5, 12, 0.8), 10);
  });
});
