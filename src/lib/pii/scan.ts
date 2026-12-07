/**
 * Runs the detectors over each page's positioned text (from the engine's extractTextItems) and
 * keeps the page and an approximate position for every match. Pure: no pdf.js here.
 */
import type { PageItems, PositionedText } from '../pdf/text.ts';
import { type DetectorId, detect, type Match } from './detectors.ts';

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Finding extends Match {
  page: number;
  /** Approximate box in points from the page's top-left. */
  rect: Rect;
}

export interface PageScan {
  page: number;
  width: number;
  height: number;
  /** False when the page has no text layer (a scan or a picture of a page). */
  hasText: boolean;
  findings: Finding[];
}

export interface TypeCount {
  label: string;
  count: number;
  /** How many passed a checksum. */
  checksum: number;
}

export interface ScanReport {
  pageCount: number;
  pages: PageScan[];
  /** Pages without a text layer, which were not checked. */
  scannedPages: number[];
  total: number;
  byLabel: TypeCount[];
  detectors: DetectorId[];
}

interface Span {
  start: number;
  end: number;
  run: PositionedText;
}

/**
 * Lines top to bottom (runs on one baseline joined left to right), with a map from text offsets
 * back to runs. A space marks a word gap; a tab marks a gap wider than 1.5 em, such as a column
 * break, so numbers are never joined across columns.
 */
export function pageLines(items: PositionedText[]): { text: string; spans: Span[] } {
  const runs = items.filter((r) => r.str.length > 0).sort((a, b) => a.y - b.y || a.x - b.x);
  const lines: { y: number; size: number; runs: PositionedText[] }[] = [];
  for (const run of runs) {
    const last = lines[lines.length - 1];
    const tolerance = Math.max(1, 0.5 * Math.min(run.size || 1, last?.size || run.size || 1));
    if (last && Math.abs(run.y - last.y) <= tolerance) {
      last.runs.push(run);
      last.size = Math.max(last.size, run.size);
    } else {
      lines.push({ y: run.y, size: run.size, runs: [run] });
    }
  }
  let text = '';
  const spans: Span[] = [];
  for (const [i, line] of lines.entries()) {
    if (i > 0) text += '\n';
    line.runs.sort((a, b) => a.x - b.x);
    let prevEnd: number | null = null;
    for (const run of line.runs) {
      if (prevEnd !== null) {
        const gap = run.x - prevEnd;
        const size = run.size || 1;
        if (gap > 1.5 * size) text += '\t';
        else if (gap > 0.15 * size && !text.endsWith(' ') && !run.str.startsWith(' ')) text += ' ';
      }
      spans.push({ start: text.length, end: text.length + run.str.length, run });
      text += run.str;
      prevEnd = run.x + run.width;
    }
  }
  return { text, spans };
}

/** Approximate box of text[start, end): runs are split evenly by character. */
function rectOf(spans: Span[], start: number, end: number): Rect {
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (const s of spans) {
    if (s.end <= start || s.start >= end) continue;
    const per = s.run.width / Math.max(1, s.run.str.length);
    const a = Math.max(start, s.start) - s.start;
    const b = Math.min(end, s.end) - s.start;
    const size = s.run.size || 1;
    x0 = Math.min(x0, s.run.x + a * per);
    x1 = Math.max(x1, s.run.x + b * per);
    y0 = Math.min(y0, s.run.y - 0.8 * size);
    y1 = Math.max(y1, s.run.y + 0.2 * size);
  }
  if (x0 === Infinity) return { x: 0, y: 0, width: 0, height: 0 };
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

export function scanPage(page: PageItems, detectors: readonly DetectorId[]): PageScan {
  const { text, spans } = pageLines(page.items);
  const hasText = text.replace(/\s/g, '').length > 0;
  const findings = hasText
    ? detect(text, detectors).map((m) => ({
        ...m,
        page: page.page,
        rect: rectOf(spans, m.start, m.end),
      }))
    : [];
  return { page: page.page, width: page.width, height: page.height, hasText, findings };
}

export function scanPages(pages: PageItems[], detectors: readonly DetectorId[]): ScanReport {
  const scanned = pages.map((p) => scanPage(p, detectors));
  const counts = new Map<string, TypeCount>();
  for (const f of scanned.flatMap((p) => p.findings)) {
    const c = counts.get(f.label) ?? { label: f.label, count: 0, checksum: 0 };
    c.count++;
    if (f.validation === 'checksum') c.checksum++;
    counts.set(f.label, c);
  }
  return {
    pageCount: pages.length,
    pages: scanned,
    scannedPages: scanned.filter((p) => !p.hasText).map((p) => p.page),
    total: scanned.reduce((n, p) => n + p.findings.length, 0),
    byLabel: [...counts.values()].sort(
      (a, b) => b.count - a.count || a.label.localeCompare(b.label),
    ),
    detectors: [...detectors],
  };
}
