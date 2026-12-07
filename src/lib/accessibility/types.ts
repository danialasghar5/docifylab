/**
 * Shared shapes for the accessibility checker. Everything here is plain data, so a report can
 * cross the worker boundary by structured clone.
 */

/**
 * failed: a machine check found the problem. passed: a machine check found no problem of that
 * kind. review: a person has to look (the software can't decide, or found something that may be a
 * problem). na: the check doesn't apply to this file (for example, no tables).
 */
export type Outcome = 'failed' | 'passed' | 'review' | 'na';

export interface CheckResult {
  result: Outcome;
  /** One or two plain sentences: what was found. */
  detail: string;
  /** 1-based pages the finding applies to (empty when document-wide). */
  pages: number[];
  /** How many things failed or need review (0 when passed). */
  count: number;
  /** Individual items, e.g. "Page 3: Figure with no alternate text". Capped by the checks. */
  items: string[];
}

export interface CheckMeta {
  id: string;
  title: string;
  area: 'document' | 'structure' | 'annotations' | 'content';
  /** Matterhorn Protocol 1.1 failure conditions, e.g. "13-004". Empty when none applies. */
  matterhorn: string[];
  /** WCAG 2.1 success criteria, e.g. "1.1.1". */
  wcag: string[];
  /** How to fix it in Acrobat, Word or the source app. */
  fix: string;
}

export type Finding = CheckMeta & CheckResult;

export interface ReadingOrderEntry {
  /** Position in structure order, from 1. */
  n: number;
  /** Structure type as written, with its standard role when role-mapped, e.g. "Heading1 (H1)". */
  type: string;
  page: number | null;
  /** First characters of the element's text, its alternate text, or ''. */
  text: string;
}

export interface AccessibilityReport {
  pageCount: number;
  tagged: boolean;
  findings: Finding[];
  /** Structure order evidence for the reading-order review. */
  readingOrder: ReadingOrderEntry[];
  counts: { failed: number; passed: number; review: number; na: number };
}
