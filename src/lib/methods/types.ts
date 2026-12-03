/**
 * Shared output shape for every Research Methods calculator.
 *
 * Each calculator returns its numeric result plus the working ("steps") so the
 * UI can show how the number was reached, a ready-to-adapt methods sentence,
 * the sources for the formulas used, and any warnings about the inputs.
 */

export interface Step {
  /** Short name of the step, e.g. "Initial sample size (infinite population)". */
  label: string;
  /** The formula in plain text, e.g. "n0 = z^2 × p × (1 − p) / e^2". */
  formula: string;
  /** The formula with the user's numbers substituted, in plain text. */
  substituted: string;
  /** The value this step produced, in plain text (unrounded unless the step is a rounding step). */
  result: string;
  /** LaTeX for rendering the formula with substituted values (KaTeX/MathJax compatible). */
  latex: string;
  /** Optional explanation (e.g. why a rounding rule applies). */
  note?: string;
}

export interface CalcOutput<T> {
  result: T;
  steps: Step[];
  methodsSentence: string;
  citations: string[];
  warnings: string[];
}

/** Format a number for display in steps: fixed decimals with trailing zeros trimmed. */
export function fmt(x: number, digits = 4): string {
  if (!Number.isFinite(x)) return String(x);
  const s = x.toFixed(digits);
  return s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s;
}

/** Format an integer with thousands separators (en-US). */
export function fmtInt(n: number): string {
  return Math.round(n).toLocaleString('en-US');
}

export class MethodsInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MethodsInputError';
  }
}

export function assertFinite(name: string, x: number): void {
  if (typeof x !== 'number' || !Number.isFinite(x)) {
    throw new MethodsInputError(`${name} must be a finite number.`);
  }
}

export function assertRange(
  name: string,
  x: number,
  min: number,
  max: number,
  { minInclusive = false, maxInclusive = false } = {},
): void {
  assertFinite(name, x);
  const okMin = minInclusive ? x >= min : x > min;
  const okMax = maxInclusive ? x <= max : x < max;
  if (!okMin || !okMax) {
    const l = minInclusive ? '[' : '(';
    const r = maxInclusive ? ']' : ')';
    throw new MethodsInputError(`${name} must be in ${l}${min}, ${max}${r}; got ${x}.`);
  }
}
