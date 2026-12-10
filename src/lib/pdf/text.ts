import type { PDFPageProxy } from 'pdfjs-dist';
import type { ProgressFn } from './errors.ts';
import { closePdfJs, openPdfJs } from './pdfjs.ts';
import { resolvePages } from './ranges.ts';

/** A positioned run of text in top-down page space (y grows downward), in points. */
export interface PositionedText {
  str: string;
  x: number;
  /** Baseline y, top-down. */
  y: number;
  width: number;
  /** Font size (glyph height). */
  size: number;
  /** The PDF font's name, e.g. "ABCDEF+Arial" (only when asked for, see extractTextItems). */
  font?: string;
}

export interface PageText {
  /** 1-based page number. */
  page: number;
  text: string;
  /** Non-whitespace characters on the page. */
  charCount: number;
  /** False when the page has no text layer (likely a scan; offer OCR). */
  hasText: boolean;
}

export interface TextResult {
  pages: PageText[];
  /** Pages with no text layer, for the "run OCR on these pages" prompt. */
  emptyPages: number[];
  /** All pages joined, separated by a blank line and a form feed between pages. */
  text: string;
}

/** Non-whitespace characters a page needs before we say it has a text layer. */
export const MIN_TEXT_CHARS = 1;

function multiply(m1: number[], m2: number[]): number[] {
  const [a1 = 0, b1 = 0, c1 = 0, d1 = 0, e1 = 0, f1 = 0] = m1;
  const [a2 = 0, b2 = 0, c2 = 0, d2 = 0, e2 = 0, f2 = 0] = m2;
  return [
    a1 * a2 + c1 * b2,
    b1 * a2 + d1 * b2,
    a1 * c2 + c1 * d2,
    b1 * c2 + d1 * d2,
    a1 * e2 + c1 * f2 + e1,
    b1 * e2 + d1 * f2 + f1,
  ];
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  // Lower median: with few lines, one paragraph gap must not become the "typical" spacing.
  return s[Math.floor((s.length - 1) / 2)] as number;
}

type Line = { y: number; size: number; runs: PositionedText[] };

/** Groups runs into lines by baseline, top to bottom. */
function groupLines(items: PositionedText[]): Line[] {
  const runs = [...items].sort((a, b) => a.y - b.y || a.x - b.x);
  const lines: Line[] = [];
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
  return lines;
}

const runEnd = (r: PositionedText) => r.x + r.width;

/**
 * Finds the gutter of a two-column page, as the x where a vertical line splits the text into two
 * columns. Returns null for single-column pages. Deliberately strict so tables are not split:
 * - the gutter lies in the middle 30–70% of the text width, is at least about one em wide, and at
 *   most 20% of lines cross it (titles, headers, footers, full-width figures);
 * - each column is at least 30% of the text width, has 3+ lines, and its lines are mostly prose
 *   (letters, not numbers) that fill at least 60% of the column width (a table's short cells don't);
 * - the columns sit side by side and together run at least half the text height.
 */
function findGutter(runs: PositionedText[]): number | null {
  const all = groupLines(runs);
  if (all.length < 6) return null;
  const minX = Math.min(...runs.map((r) => r.x));
  const maxX = Math.max(...runs.map(runEnd));
  const width = maxX - minX;
  const size = median(runs.map((r) => r.size || 1));
  if (width < 20 * size) return null;

  // Lines crossing each 1pt slice of the middle of the page; the gutter is the widest stretch of
  // slices that few lines cross.
  const allowed = Math.floor(0.2 * all.length);
  const from = Math.floor(minX + 0.3 * width);
  const to = Math.ceil(minX + 0.7 * width);
  let best: [number, number] | null = null;
  let start: number | null = null;
  for (let x = from; x <= to + 1; x++) {
    const crossing = x > to ? Infinity : runs.filter((r) => r.x < x + 1 && runEnd(r) > x).length;
    if (crossing <= allowed) {
      start ??= x;
    } else if (start !== null) {
      if (!best || x - start > best[1] - best[0]) best = [start, x];
      start = null;
    }
  }
  if (!best || best[1] - best[0] < 0.8 * size) return null;
  const gutter = (best[0] + best[1]) / 2;

  const left = groupLines(runs.filter((r) => runEnd(r) <= gutter));
  const right = groupLines(runs.filter((r) => r.x >= gutter));
  const isColumn = (lines: Line[], colStart: number, colEnd: number) => {
    const colWidth = colEnd - colStart;
    if (lines.length < 3 || colWidth < 0.3 * width) return false;
    const fill = median(
      lines.map(
        (l) => (Math.max(...l.runs.map(runEnd)) - Math.min(...l.runs.map((r) => r.x))) / colWidth,
      ),
    );
    const prose = lines.filter((l) => /\p{L}{3}/u.test(l.runs.map((r) => r.str).join(' '))).length;
    return fill >= 0.6 && prose >= 0.5 * lines.length;
  };
  const leftEnd = Math.max(...left.flatMap((l) => l.runs.map(runEnd)), minX);
  const rightStart = Math.min(...right.flatMap((l) => l.runs.map((r) => r.x)), maxX);
  if (!isColumn(left, minX, leftEnd) || !isColumn(right, rightStart, maxX)) return null;

  const top = (all[0] as Line).y;
  const height = (all[all.length - 1] as Line).y - top;
  const leftTop = (left[0] as Line).y;
  const leftBottom = (left[left.length - 1] as Line).y;
  const rightTop = (right[0] as Line).y;
  const rightBottom = (right[right.length - 1] as Line).y;
  if (rightTop >= leftBottom || leftTop >= rightBottom) return null;
  const band = Math.max(leftBottom, rightBottom) - Math.min(leftTop, rightTop);
  if (band < 0.5 * height) return null;
  return gutter;
}

/**
 * Lines in reading order. On a two-column page, text between full-width lines is read as the left
 * column top to bottom, then the right; full-width lines (titles, headers, footers) stay in place.
 */
function orderLines(runs: PositionedText[]): Line[] {
  const gutter = findGutter(runs);
  if (gutter === null) return groupLines(runs);
  const spanning = groupLines(runs.filter((r) => r.x < gutter && runEnd(r) > gutter));
  const side: PositionedText[] = [];
  for (const r of runs) {
    if (r.x < gutter && runEnd(r) > gutter) continue;
    // A side run on a full-width line's baseline belongs to that line.
    const on = spanning.find((l) => Math.abs(l.y - r.y) <= Math.max(1, 0.5 * (r.size || 1)));
    if (on) {
      on.runs.push(r);
      on.size = Math.max(on.size, r.size);
    } else side.push(r);
  }
  const out: Line[] = [];
  let above = -Infinity;
  for (const stop of [...spanning, null]) {
    const below = stop ? stop.y : Infinity;
    const block = side.filter((r) => r.y > above && r.y <= below);
    out.push(...groupLines(block.filter((r) => r.x < gutter)));
    out.push(...groupLines(block.filter((r) => r.x >= gutter)));
    if (stop) {
      out.push(stop);
      above = stop.y;
    }
  }
  return out;
}

/**
 * Orders runs into lines (by baseline, then x) and lines into paragraphs, reading two-column
 * pages column by column. A new paragraph starts where the gap between baselines is clearly larger
 * than the page's usual line spacing. Pure function, so it is unit-tested without pdf.js.
 */
export function layoutText(items: PositionedText[]): string {
  const runs = items.filter((i) => i.str.length > 0);
  if (runs.length === 0) return '';
  const lines = orderLines(runs);

  const lineTexts = lines.map((line) => {
    line.runs.sort((a, b) => a.x - b.x);
    let out = '';
    let prevEnd: number | null = null;
    for (const run of line.runs) {
      if (prevEnd !== null) {
        const gap = run.x - prevEnd;
        const needsSpace =
          gap > 0.15 * (run.size || 1) && !out.endsWith(' ') && !run.str.startsWith(' ');
        if (needsSpace) out += ' ';
      }
      out += run.str;
      prevEnd = run.x + run.width;
    }
    return out.replace(/\s+$/, '');
  });

  const gaps: number[] = [];
  for (let i = 1; i < lines.length; i++) {
    gaps.push((lines[i] as Line).y - (lines[i - 1] as Line).y);
  }
  const typical = median(gaps.filter((g) => g > 0));

  let text = lineTexts[0] ?? '';
  for (let i = 1; i < lines.length; i++) {
    const gap = gaps[i - 1] as number;
    const size = (lines[i] as Line).size || 1;
    const paragraphBreak = gap > Math.max(typical * 1.4, size * 1.9);
    text += (paragraphBreak ? '\n\n' : '\n') + lineTexts[i];
  }
  return text;
}

export function countChars(text: string): number {
  return text.replace(/\s/g, '').length;
}

/**
 * The PDF font name for a pdf.js font id (item.fontName), or undefined. Needs the document opened
 * with fontExtraProperties, and the page's operator list loaded, so the font objects are on hand.
 * Two subsets of one font, or two copies of it, have different ids and keep their own names.
 */
function pdfFontName(page: PDFPageProxy, id: string): string | undefined {
  try {
    const objs = (
      page as unknown as { commonObjs: { has(id: string): boolean; get(id: string): unknown } }
    ).commonObjs;
    const f = objs.has(id) ? (objs.get(id) as { name?: unknown } | null) : null;
    return typeof f?.name === 'string' && f.name !== '' ? f.name : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Reads a page's text runs from pdf.js in top-down, rotation-aware page space. With `fonts`, each
 * run also carries its font's name and an id for the font object (`#2`), so two copies of a font
 * with the same name stay apart: "Helvetica#1" and "Helvetica#2".
 */
export async function getPositionedText(
  page: PDFPageProxy,
  opts: { fonts?: boolean } = {},
): Promise<PositionedText[]> {
  const viewport = page.getViewport({ scale: 1 });
  if (opts.fonts) await page.getOperatorList();
  const content = await page.getTextContent();
  const out: PositionedText[] = [];
  for (const item of content.items) {
    if (!('str' in item) || item.str.length === 0) continue;
    const m = multiply(viewport.transform, item.transform as number[]);
    const size = Math.hypot(m[2] as number, m[3] as number);
    // Horizontal advance in viewport space: scale the item width by the x-axis scale.
    const scaleX =
      Math.hypot(m[0] as number, m[1] as number) /
      (Math.hypot(item.transform[0], item.transform[1]) || 1);
    out.push({
      str: item.str,
      x: m[4] as number,
      y: m[5] as number,
      width: item.width * scaleX,
      size,
      ...(opts.fonts ? { font: fontLabel(page, item.fontName) } : {}),
    });
  }
  return out;
}

/** "ABCDEF+Arial#3": the font's name, then pdf.js's number for the font object. */
function fontLabel(page: PDFPageProxy, id: string): string {
  const n = /(\d+)$/.exec(id)?.[1] ?? id;
  return `${pdfFontName(page, id) ?? '(unnamed font)'}#${n}`;
}

export async function extractText(
  bytes: Uint8Array,
  opts: { password?: string; pages?: string | number[]; onProgress?: ProgressFn } = {},
): Promise<TextResult> {
  const doc = await openPdfJs(bytes, { password: opts.password });
  try {
    const wanted = resolvePages(opts.pages, doc.numPages);
    const pages: PageText[] = [];
    for (const [i, n] of wanted.entries()) {
      opts.onProgress?.(i, wanted.length, `Reading page ${n}`);
      const page = await doc.getPage(n);
      const text = layoutText(await getPositionedText(page));
      const charCount = countChars(text);
      pages.push({ page: n, text, charCount, hasText: charCount >= MIN_TEXT_CHARS });
      page.cleanup();
    }
    opts.onProgress?.(wanted.length, wanted.length, 'Done');
    return {
      pages,
      emptyPages: pages.filter((p) => !p.hasText).map((p) => p.page),
      text: pages.map((p) => p.text).join('\n\n\f'),
    };
  } finally {
    await closePdfJs(doc);
  }
}

export interface PageItems {
  /** 1-based page number. */
  page: number;
  /** Page size in points, after rotation. */
  width: number;
  height: number;
  /** Text runs in top-down page space; whitespace-only runs are dropped. */
  items: PositionedText[];
}

/**
 * Positioned text runs for each page, for tools that rebuild tables (columns need x positions,
 * which extractText's plain text loses). Scanned pages come back with no items.
 */
export async function extractTextItems(
  bytes: Uint8Array,
  opts: {
    password?: string;
    pages?: string | number[];
    /** Also read each run's font name (slower: each page's drawing instructions are loaded). */
    fonts?: boolean;
    onProgress?: ProgressFn;
  } = {},
): Promise<{ pages: PageItems[] }> {
  const doc = await openPdfJs(bytes, {
    password: opts.password,
    ...(opts.fonts ? { extra: { fontExtraProperties: true } } : {}),
  });
  try {
    const wanted = resolvePages(opts.pages, doc.numPages);
    const pages: PageItems[] = [];
    for (const [i, n] of wanted.entries()) {
      opts.onProgress?.(i, wanted.length, `Reading page ${n}`);
      const page = await doc.getPage(n);
      const viewport = page.getViewport({ scale: 1 });
      const items = (await getPositionedText(page, { fonts: opts.fonts })).filter(
        (t) => t.str.trim() !== '',
      );
      pages.push({ page: n, width: viewport.width, height: viewport.height, items });
      page.cleanup();
    }
    opts.onProgress?.(wanted.length, wanted.length, 'Done');
    return { pages };
  } finally {
    await closePdfJs(doc);
  }
}
