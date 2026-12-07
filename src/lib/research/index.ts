/**
 * Reference pipeline public API (PROJECT_PLAN.md §4.1).
 *
 *   const checker = new ReferenceChecker({ fetch });
 *   for await (const r of checker.checkReferences(pages, { onProgress })) render(r);
 *   formatReferences(results.map(resultToCsl), { style: 'apa' });
 *
 * Only reference metadata is sent to Crossref/OpenAlex; the document itself never leaves the device.
 */
import { type ExtractOptions, extractReferences } from './extract';
import { parseReference } from './parse';
import { createResolver, type ResolveConfig, type Resolver } from './resolve';
import type { CheckResult, ExtractedReference } from './types';

export type { ExtractOptions, ExtractResult } from './extract';
export { extractReferences, joinLines, locateReferenceSection, splitEntries } from './extract';
export type { CslItem, FormatOptions, StyleId, StyleInfo } from './format';
export {
  availableStyles,
  crossrefToCsl,
  formatReferences,
  isStyleAvailable,
  parsedToCsl,
  recordToCsl,
  registerStyle,
  resultToCsl,
  STYLES,
  trustsRecord,
  StyleUnavailableError,
  toBibtex,
  toRis,
} from './format';
export { findDoi, guessKind, normalizeDoi, parseAuthors, parseReference } from './parse';
export type { FetchLike, ResolveConfig, Resolver } from './resolve';
export {
  CancelledError,
  containerSimilarity,
  createLimiter,
  createResolver,
  DEFAULT_MAILTO,
  dice,
  diffFields,
  fromCrossref,
  fromOpenAlex,
  HttpError,
  NOT_FOUND_MESSAGE,
  scoreCandidate,
} from './resolve';
export {
  checkRetraction,
  classifyUpdateType,
  detectUpdates,
  summarizeUpdates,
} from './retractions';
export * from './types';

export interface CheckProgress {
  done: number;
  total: number;
  /** The result that just finished. */
  result: CheckResult;
}

export interface CheckOptions extends ExtractOptions {
  /**
   * How input is read. "document": find the references heading first (PDF text).
   * "list": the input is already a reference list (pasted). Default: "document" for an array of pages, "list" for a string.
   */
  mode?: 'document' | 'list';
  /** Called after each entry finishes, in completion order. */
  onProgress?: (p: CheckProgress) => void;
  /** Cancels the run; pending entries are not yielded. */
  signal?: AbortSignal;
  /** Maximum entries resolved at once (HTTP concurrency is set on the checker). Default 4. */
  entryConcurrency?: number;
}

export type CheckerConfig = ResolveConfig;

/** Split input into entries using the chosen mode. */
export function getEntries(
  input: string | string[],
  opts: CheckOptions = {},
): ExtractedReference[] {
  const mode = opts.mode ?? (Array.isArray(input) ? 'document' : 'list');
  if (mode === 'document') return extractReferences(input, opts).entries;
  // Pasted list: still accept a "References" heading if present, but never require it.
  return extractReferences(input, { requireHeading: false }).entries;
}

export class ReferenceChecker {
  private readonly config: CheckerConfig;

  constructor(config: CheckerConfig) {
    this.config = config;
  }

  /**
   * Extract, parse and resolve every reference. Yields results in completion order
   * (use `result.index` to place them). Stops early when `opts.signal` or the checker's signal aborts.
   */
  async *checkReferences(
    input: string | string[],
    opts: CheckOptions = {},
  ): AsyncGenerator<CheckResult, void, undefined> {
    const entries = getEntries(input, opts);
    const signal = mergeSignals(this.config.signal, opts.signal);
    const resolver: Resolver = createResolver({ ...this.config, ...(signal ? { signal } : {}) });
    const total = entries.length;
    const width = Math.max(1, opts.entryConcurrency ?? 4);

    const queue = entries.slice();
    const ready: CheckResult[] = [];
    let wake: (() => void) | undefined;
    let running = 0;
    let done = 0;
    let failure: unknown;

    const startNext = () => {
      while (running < width && queue.length > 0 && !signal?.aborted) {
        const e = queue.shift() as ExtractedReference;
        running++;
        resolver
          .resolve(parseReference(e.text), e.index)
          .then((r) => {
            done++;
            ready.push(r);
            opts.onProgress?.({ done, total, result: r });
          })
          .catch((err) => {
            failure ??= err;
          })
          .finally(() => {
            running--;
            startNext();
            wake?.();
          });
      }
    };
    startNext();

    while (ready.length > 0 || running > 0) {
      if (ready.length === 0) {
        await new Promise<void>((r) => {
          wake = r;
        });
        wake = undefined;
      }
      if (signal?.aborted) return;
      while (ready.length > 0) yield ready.shift() as CheckResult;
      if (failure && running === 0 && ready.length === 0) break;
    }
    if (failure && !signal?.aborted) throw failure;
  }

  /** Convenience: collect all results, sorted by entry order. */
  async checkAll(input: string | string[], opts: CheckOptions = {}): Promise<CheckResult[]> {
    const out: CheckResult[] = [];
    for await (const r of this.checkReferences(input, opts)) out.push(r);
    return out.sort((a, b) => a.index - b.index);
  }
}

function mergeSignals(a?: AbortSignal, b?: AbortSignal): AbortSignal | undefined {
  if (!a) return b;
  if (!b) return a;
  const ctrl = new AbortController();
  const abort = () => ctrl.abort();
  if (a.aborted || b.aborted) ctrl.abort();
  a.addEventListener('abort', abort, { once: true });
  b.addEventListener('abort', abort, { once: true });
  return ctrl.signal;
}

/** Functional alias for the class method. */
export function checkReferences(
  input: string | string[],
  config: CheckerConfig,
  opts: CheckOptions = {},
): AsyncGenerator<CheckResult, void, undefined> {
  return new ReferenceChecker(config).checkReferences(input, opts);
}
