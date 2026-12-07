/**
 * A one-page A4 PDF of a receipt, made with pdf-lib on the device. Standard PDF fonts only, so
 * characters they can't show (for example in a file name) are written as "?".
 */
import { PDFDocument, type PDFFont, type PDFPage, rgb, StandardFonts } from 'pdf-lib';
import { formatBytes } from '../bytes';
import { RECEIPT_FOOTER, resultLines, toolName, utcLabel } from './receipts';
import type { ReceiptRecord } from './records';

const A4 = [595.28, 841.89] as const;
const MARGIN = 56;
const INK = rgb(0.1, 0.12, 0.11);
const MUTED = rgb(0.33, 0.36, 0.35);

function safeText(font: PDFFont, s: string): string {
  const ok = new Set(font.getCharacterSet());
  return [...s.replace(/[\r\n\t]+/g, ' ')]
    .map((c) => (ok.has(c.codePointAt(0)!) ? c : '?'))
    .join('');
}

function wrap(font: PDFFont, size: number, text: string, width: number): string[] {
  const words = text.split(' ');
  const lines: string[] = [];
  let line = '';
  for (const w of words) {
    const next = line ? `${line} ${w}` : w;
    if (font.widthOfTextAtSize(next, size) <= width) {
      line = next;
      continue;
    }
    if (line) lines.push(line);
    // A single word wider than the line (a long file name or hash) is broken by characters.
    let rest = w;
    while (font.widthOfTextAtSize(rest, size) > width) {
      let n = rest.length - 1;
      while (n > 1 && font.widthOfTextAtSize(rest.slice(0, n), size) > width) n--;
      lines.push(rest.slice(0, n));
      rest = rest.slice(n);
    }
    line = rest;
  }
  if (line) lines.push(line);
  return lines;
}

/** Tool display name for the slug; pages that know more names can pass one. */
export async function receiptPdf(r: ReceiptRecord, name = toolName(r.tool)): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`DocifyLab receipt: ${name}`);
  doc.setProducer('DocifyLab');
  doc.setCreator('DocifyLab');
  doc.setCreationDate(new Date(r.created_at));
  const page: PDFPage = doc.addPage([A4[0], A4[1]]);
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const mono = await doc.embedFont(StandardFonts.Courier);
  const width = A4[0] - 2 * MARGIN;
  const footerY = MARGIN;
  let y = A4[1] - MARGIN;

  const draw = (text: string, font: PDFFont, size: number, color = INK, x = MARGIN, w = width) => {
    for (const line of wrap(font, size, safeText(font, text), w)) {
      y -= size * 1.35;
      page.drawText(line, { x, y, size, font, color });
    }
  };

  draw('Verification receipt', bold, 20);
  y -= 4;
  draw(name, regular, 13, MUTED);
  y -= 18;

  const rows: [string, string, PDFFont][] = [
    ['Date and time', utcLabel(r.created_at), regular],
    [
      'File size',
      `${formatBytes(r.file_size)} (${r.file_size.toLocaleString('en')} bytes)`,
      regular,
    ],
    ['SHA-256', r.file_sha256, mono],
  ];
  if (r.file_name !== null) rows.push(['File name', r.file_name, regular]);
  rows.push(['Tool version', r.tool_version, regular], ['Receipt ID', r.id, mono]);
  const labelW = 96;
  for (const [label, value, font] of rows) {
    const top = y;
    draw(label, bold, 10, MUTED, MARGIN, labelW - 8);
    const afterLabel = y;
    y = top;
    draw(value, font, font === mono ? 9.5 : 10.5, INK, MARGIN + labelW, width - labelW);
    y = Math.min(y, afterLabel) - 6;
  }

  y -= 14;
  draw('What the tool reported', bold, 12);
  y -= 4;
  const lines = resultLines(r.result);
  const floor = footerY + 40;
  for (let i = 0; i < lines.length; i++) {
    if (y - 30 < floor) {
      draw(`${lines.length - i} more lines are in the JSON receipt.`, regular, 10, MUTED);
      break;
    }
    draw(lines[i]!, regular, 10.5);
    y -= 3;
  }

  page.drawLine({
    start: { x: MARGIN, y: footerY + 22 },
    end: { x: A4[0] - MARGIN, y: footerY + 22 },
    thickness: 0.5,
    color: MUTED,
  });
  y = footerY + 18;
  draw(RECEIPT_FOOTER, regular, 9, MUTED);
  return doc.save();
}
