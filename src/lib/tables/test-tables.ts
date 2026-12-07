/**
 * Builds made-up PDFs with tables for tests (pdf-lib, standard fonts). Not imported by
 * production code. Every name and number in the tests is invented.
 */
import { PDFDocument, StandardFonts } from 'pdf-lib';
import type { Col } from '../statements/test-statements.ts';

export type { Col };

/** A piece of text; y is measured down from the top of the page. */
export interface Draw {
  text: string;
  x: number;
  y: number;
  align?: 'left' | 'right';
  bold?: boolean;
  size?: number;
}

export interface TableSpec {
  /** Baseline of the header (or first) row, from the top of the page. */
  top: number;
  columns: Col[];
  /** Draw the header row (default true). */
  header?: boolean;
  /** A cell may hold several lines (a wrapped cell). */
  rows: (string | string[] | null)[][];
  /** Baseline distance between rows; wrapped lines use `line`. */
  pitch?: number;
  line?: number;
  size?: number;
}

/** Lays out a table; returns the draws and the baseline below the last row. */
export function tableDraws(spec: TableSpec): { draws: Draw[]; bottom: number } {
  const size = spec.size ?? 9;
  const pitch = spec.pitch ?? 16;
  const line = spec.line ?? 11;
  const draws: Draw[] = [];
  let y = spec.top;
  const put = (text: string, col: Col, bold = false) =>
    draws.push({ text, x: col.x, y, align: col.align, bold, size });
  if (spec.header !== false) {
    for (const col of spec.columns) put(col.label, col, true);
    y += pitch;
  }
  for (const row of spec.rows) {
    let lines = 1;
    row.forEach((cell, i) => {
      const col = spec.columns[i];
      if (!cell || !col) return;
      const parts = Array.isArray(cell) ? cell : [cell];
      parts.forEach((p, k) => {
        draws.push({ text: p, x: col.x, y: y + k * line, align: col.align, size });
      });
      lines = Math.max(lines, parts.length);
    });
    y += (lines - 1) * line + pitch;
  }
  return { draws, bottom: y - pitch };
}

/** Lines of prose, one draw per line. */
export function prose(lines: string[], top: number, x = 50, size = 10, leading = 14): Draw[] {
  return lines.map((text, i) => ({ text, x, y: top + i * leading, size }));
}

export async function layoutPdf(
  pages: Draw[][],
  size: [number, number] = [612, 792],
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  for (const draws of pages) {
    const page = doc.addPage(size);
    for (const d of draws) {
      const f = d.bold ? bold : font;
      const s = d.size ?? 9;
      const x = d.align === 'right' ? d.x - f.widthOfTextAtSize(d.text, s) : d.x;
      page.drawText(d.text, { x, y: size[1] - d.y, font: f, size: s });
    }
  }
  return doc.save();
}
