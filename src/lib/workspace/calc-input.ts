/**
 * Pure helpers for reading calculator form values: number parsing and
 * per-field validation with plain-language messages. No DOM access, so the
 * mapping from form values to calculators can be unit tested.
 */

/** Field name → message shown next to that field. `_form` is for messages about the whole form. */
export type FieldErrors = Record<string, string>;

export type Raw = Record<string, string | undefined>;

/** Marker for a value the browser could not parse (input.validity.badInput). */
export const BAD_INPUT = '\u0000bad';

/**
 * Parse a number typed by a person. Accepts a decimal point or a single decimal
 * comma ("0,5"), a leading sign or the Unicode minus, and surrounding spaces.
 * Returns null for an empty value and NaN for anything that is not a number.
 */
export function parseDecimal(input: string | undefined | null): number | null {
  if (input === undefined || input === null) return null;
  const s = input.trim().replace(/−/g, '-');
  if (s === '') return null;
  if (s === BAD_INPUT) return Number.NaN;
  let t = s;
  if (/^[+-]?\d*,\d+$/.test(t) || /^[+-]?\d+,$/.test(t)) t = t.replace(',', '.');
  if (!/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(t)) return Number.NaN;
  return Number(t);
}

export interface NumSpec {
  /** Field label used in messages, in sentence case (e.g. "Margin of error"). */
  label: string;
  min?: number;
  max?: number;
  /** Exclude the bound itself (default: bounds are inclusive). */
  minExclusive?: boolean;
  maxExclusive?: boolean;
  integer?: boolean;
  /** May be left empty. */
  optional?: boolean;
  /** Text after the number in messages, e.g. "%". */
  unit?: string;
}

export interface ReadResult {
  values: Record<string, number | undefined>;
  errors: FieldErrors;
  /** Required fields that are empty (reported separately so live updates can stay quiet about them). */
  missing: string[];
}

function bound(x: number, unit = ''): string {
  return `${x.toLocaleString('en-US', { maximumFractionDigits: 6 })}${unit}`;
}

/** Message for one value against its spec, or null when it is valid. */
export function checkNumber(x: number, spec: NumSpec): string | null {
  if (Number.isNaN(x)) return 'Enter a number, for example 0.5.';
  if (!Number.isFinite(x)) return 'Enter a finite number.';
  if (spec.integer && !Number.isInteger(x)) return 'Enter a whole number.';
  const { min, max, unit } = spec;
  const lowOk = min === undefined || (spec.minExclusive ? x > min : x >= min);
  const highOk = max === undefined || (spec.maxExclusive ? x < max : x <= max);
  if (lowOk && highOk) return null;
  if (min !== undefined && max !== undefined && !spec.minExclusive && !spec.maxExclusive) {
    return `Enter a value from ${bound(min, unit)} to ${bound(max, unit)}.`;
  }
  if (min !== undefined && max !== undefined) {
    const lo = spec.minExclusive ? 'more than' : 'at least';
    const hi = spec.maxExclusive ? 'less than' : 'at most';
    return `Enter a value ${lo} ${bound(min, unit)} and ${hi} ${bound(max, unit)}.`;
  }
  if (min !== undefined)
    return `Enter a value ${spec.minExclusive ? 'more than' : 'of at least'} ${bound(min, unit)}.`;
  return `Enter a value ${spec.maxExclusive ? 'less than' : 'of at most'} ${bound(max as number, unit)}.`;
}

/** Read and validate the named fields. Fields not in `raw` are treated as empty. */
export function readFields(raw: Raw, specs: Record<string, NumSpec>): ReadResult {
  const values: Record<string, number | undefined> = {};
  const errors: FieldErrors = {};
  const missing: string[] = [];
  for (const [name, spec] of Object.entries(specs)) {
    const x = parseDecimal(raw[name]);
    if (x === null) {
      values[name] = undefined;
      if (!spec.optional) {
        missing.push(name);
        errors[name] = 'Enter a value.';
      }
      continue;
    }
    const msg = checkNumber(x, spec);
    if (msg) errors[name] = msg;
    else values[name] = x;
  }
  return { values, errors, missing };
}

/** Result of mapping a form to a calculator: either the output or field errors. */
export type Mapped<T> =
  | { ok: true; value: T }
  | { ok: false; errors: FieldErrors; missing: string[] };

/** Run a calculator, turning its input errors into a form-level message. */
export function attempt<T>(fn: () => T): Mapped<T> {
  try {
    return { ok: true, value: fn() };
  } catch (err) {
    const message =
      err instanceof Error && err.name === 'MethodsInputError'
        ? err.message
        : 'These values could not be calculated. Check them and try again.';
    return { ok: false, errors: { _form: message }, missing: [] };
  }
}

/** Short helper: the read failed if any field has an error. */
export function failed(r: ReadResult): Mapped<never> | null {
  return Object.keys(r.errors).length > 0
    ? { ok: false, errors: r.errors, missing: r.missing }
    : null;
}
