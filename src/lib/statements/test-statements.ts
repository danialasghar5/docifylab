/**
 * Builds made-up statement PDFs in memory for tests (pdf-lib, standard fonts). Not imported by
 * production code. Every name and number in the tests is invented.
 */
import { PDFDocument, StandardFonts } from 'pdf-lib';

export interface Col {
  label: string;
  /** Left edge for left-aligned columns, right edge for right-aligned ones. */
  x: number;
  align?: 'left' | 'right';
}

export interface PageSpec {
  /** Lines above the table: bank name, period, summary. */
  top?: string[];
  columns: Col[];
  /** Draw the header row on this page (default true). */
  header?: boolean;
  /** One array per line; null or '' leaves the cell empty. */
  rows: (string | null)[][];
  /** Lines below the table, after a gap. */
  footer?: string[];
}

export async function statementPdf(
  pages: PageSpec[],
  size: [number, number] = [612, 792],
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  for (const spec of pages) {
    const page = doc.addPage(size);
    let y = size[1] - 50;
    const put = (text: string, col: Col, f = font, s = 9) => {
      const x = col.align === 'right' ? col.x - f.widthOfTextAtSize(text, s) : col.x;
      page.drawText(text, { x, y, font: f, size: s });
    };
    for (const line of spec.top ?? []) {
      page.drawText(line, { x: 40, y, font, size: 10 });
      y -= 14;
    }
    y -= 10;
    if (spec.header !== false) {
      for (const col of spec.columns) put(col.label, col, bold);
      y -= 16;
    }
    for (const row of spec.rows) {
      row.forEach((cell, i) => {
        const col = spec.columns[i];
        if (cell && col) put(cell, col);
      });
      y -= 13;
    }
    y -= 30;
    for (const line of spec.footer ?? []) {
      page.drawText(line, { x: 40, y, font, size: 8 });
      y -= 11;
    }
  }
  return doc.save();
}
