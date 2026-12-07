import { PDFDocument, StandardFonts } from 'pdf-lib';
import { beforeAll, describe, expect, it } from 'vitest';
import { mergePdfs } from './merge.ts';
import { scannedPdf, textPdf, useLegacyPdfJs } from './test-fixtures.ts';
import { extractText, layoutText, type PositionedText } from './text.ts';

beforeAll(useLegacyPdfJs);

const run = (str: string, x: number, y: number, size = 10): PositionedText => ({
  str,
  x,
  y,
  width: str.length * size * 0.5,
  size,
});

describe('layoutText', () => {
  it('orders runs by line, then left to right', () => {
    const text = layoutText([run('world', 40, 100), run('second', 0, 112), run('Hello', 0, 100.5)]);
    expect(text).toBe('Hello world\nsecond');
  });

  it('inserts spaces only for real gaps', () => {
    expect(layoutText([run('foo', 0, 10), run('bar', 15, 10)])).toBe('foobar'); // 'foo' ends at 15
    expect(layoutText([run('foo', 0, 10), run('bar', 20, 10)])).toBe('foo bar');
  });

  it('starts a paragraph at a large vertical gap', () => {
    const lines = [
      run('a1', 0, 10),
      run('a2', 0, 22),
      run('a3', 0, 34),
      run('b1', 0, 70),
      run('b2', 0, 82),
    ];
    expect(layoutText(lines)).toBe('a1\na2\na3\n\nb1\nb2');
  });

  it('ignores empty runs', () => {
    expect(layoutText([run('', 0, 0)])).toBe('');
  });
});

/** Draws text items at explicit positions (top-down y) on one page. */
async function placedPdf(
  items: Placed[],
  pageSize: [number, number] = [612, 792],
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage(pageSize);
  for (const it of items) {
    page.drawText(it.text, { x: it.x, y: pageSize[1] - it.y, font, size: it.size ?? 9 });
  }
  return doc.save();
}

type Placed = { text: string; x: number; y: number; size?: number };

/** Greedy word wrap to a width in points, Helvetica. */
async function wrap(text: string, width: number, size = 9): Promise<string[]> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const lines: string[] = [];
  let cur = '';
  for (const word of text.split(' ')) {
    const next = cur ? `${cur} ${word}` : word;
    if (cur && font.widthOfTextAtSize(next, size) > width) {
      lines.push(cur);
      cur = word;
    } else cur = next;
  }
  if (cur) lines.push(cur);
  return lines;
}

const REFS = Array.from(
  { length: 36 },
  (_, i) =>
    `[${i + 1}] A. Author${i + 1} and B. Writer, "A study of topic number ${i + 1} in distributed systems and networks," Journal of Things, vol. ${i + 3}, pp. ${i * 10 + 1}-${i * 10 + 9}, ${2000 + i}.`,
);

/** Two-column page: references flow down the left column, then the right; optional title/footer. */
async function twoColumnPage(opts: { title?: boolean; footer?: boolean } = {}) {
  const items: Placed[] = [];
  if (opts.title) {
    items.push({
      text: 'Proceedings of a Workshop on Very Long Titles That Span Both Columns',
      x: 60,
      y: 50,
      size: 14,
    });
  }
  let y = 90;
  let x = 50;
  for (const ref of REFS) {
    const lines = await wrap(ref, 236);
    if (x === 50 && y + lines.length * 11 > 740) {
      x = 316;
      y = 90;
    }
    for (const [j, line] of lines.entries()) {
      items.push({ text: line, x: j === 0 ? x : x + 10, y });
      y += 11;
    }
  }
  if (opts.footer) {
    items.push({
      text: 'Copyright 2024 by the authors. Licensed under a Creative Commons licence for everybody.',
      x: 60,
      y: 770,
    });
  }
  return placedPdf(items);
}

const refOrder = (text: string) => [...text.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1]));

describe('layoutText columns', () => {
  it('reads a two-column reference list left column first, then right', async () => {
    const text = (await extractText(await twoColumnPage())).pages[0]?.text ?? '';
    const sideBySide = text.split('\n').filter((l) => (l.match(/\[\d+\]/g) ?? []).length > 1);
    expect(sideBySide).toEqual([]);
    expect(refOrder(text)).toEqual(REFS.map((_, i) => i + 1));
  });

  it('keeps a full-width title first and a footer last', async () => {
    const pdf = await twoColumnPage({ title: true, footer: true });
    const text = (await extractText(pdf)).pages[0]?.text ?? '';
    expect(text.startsWith('Proceedings of a Workshop')).toBe(true);
    expect(text.endsWith('licence for everybody.')).toBe(true);
    expect(refOrder(text)).toEqual(REFS.map((_, i) => i + 1));
  });

  it('keeps table rows together on a single-column page', async () => {
    const body =
      'This report describes the quarterly results of the company in some detail and the table below lists the main figures for each region of operation.';
    const items: Placed[] = [];
    let y = 60;
    for (const line of await wrap(body, 500, 10)) {
      items.push({ text: line, x: 56, y, size: 10 });
      y += 13;
    }
    y += 10;
    const rows = [
      ['Region', 'Revenue', 'Costs', 'Margin'],
      ['North', '1,200', '800', '33%'],
      ['South', '950', '700', '26%'],
      ['East', '1,500', '1,100', '27%'],
      ['West', '700', '650', '7%'],
      ['Central', '2,100', '1,400', '33%'],
    ];
    for (const row of rows) {
      for (const [c, cell] of row.entries())
        items.push({ text: cell, x: 56 + c * 140, y, size: 10 });
      y += 13;
    }
    y += 10;
    for (const line of await wrap(body, 500, 10)) {
      items.push({ text: line, x: 56, y, size: 10 });
      y += 13;
    }
    const text = (await extractText(await placedPdf(items))).pages[0]?.text ?? '';
    expect(text).toContain('Region Revenue Costs Margin\nNorth 1,200 800 33%');
    expect(text).toContain('Central 2,100 1,400 33%');
  });

  it('keeps a page that is mostly a two-sided table in row order', async () => {
    const items: Placed[] = [];
    for (let r = 0; r < 20; r++) {
      const y = 60 + r * 14;
      items.push({ text: `Line item description number ${r + 1}`, x: 56, y, size: 10 });
      items.push({ text: `${(r + 1) * 100}.00`, x: 400, y, size: 10 });
      items.push({ text: `${(r + 1) * 7}.50`, x: 500, y, size: 10 });
    }
    const text = (await extractText(await placedPdf(items))).pages[0]?.text ?? '';
    expect(text).toContain('Line item description number 3 300.00 21.50');
  });

  it('keeps a two-column glossary (term, definition) in row order', async () => {
    const items: Placed[] = [];
    for (let r = 0; r < 15; r++) {
      const y = 60 + r * 14;
      items.push({ text: `Term ${r + 1}`, x: 56, y, size: 10 });
      items.push({ text: `The definition of term ${r + 1} in a few words`, x: 320, y, size: 10 });
    }
    const text = (await extractText(await placedPdf(items))).pages[0]?.text ?? '';
    expect(text).toContain('Term 2 The definition of term 2 in a few words');
  });
});

describe('extractText', () => {
  it('extracts per page in reading order with paragraph breaks', async () => {
    const pdf = await textPdf(['Title line\nBody line one\n\n\nNew paragraph', 'Page two']);
    const result = await extractText(pdf);
    expect(result.pages.map((p) => p.text)).toEqual([
      'Title line\nBody line one\n\nNew paragraph',
      'Page two',
    ]);
    expect(result.emptyPages).toEqual([]);
    expect(result.text).toBe('Title line\nBody line one\n\nNew paragraph\n\n\fPage two');
  });

  it('reads rotated pages', async () => {
    const pdf = await textPdf(['Sideways text'], { rotations: { 0: 90 } });
    expect((await extractText(pdf)).pages[0]?.text).toBe('Sideways text');
  });

  it('lists pages without a text layer for OCR', async () => {
    const pdf = await mergePdfs([
      { bytes: await textPdf(['Typed']) },
      { bytes: await scannedPdf(2, 2000) },
    ]);
    const result = await extractText(pdf);
    expect(result.emptyPages).toEqual([2, 3]);
    expect(result.pages[1]).toMatchObject({ hasText: false, charCount: 0 });
  });

  it('can limit to selected pages and reports progress', async () => {
    const pdf = await textPdf(['one', 'two', 'three']);
    const seen: string[] = [];
    const result = await extractText(pdf, {
      pages: '3, 1',
      onProgress: (_d, _t, l) => seen.push(l),
    });
    expect(result.pages.map((p) => p.page)).toEqual([3, 1]);
    expect(seen).toEqual(['Reading page 3', 'Reading page 1', 'Done']);
  });

  it('does not detach the caller’s buffer', async () => {
    const pdf = await textPdf(['keep']);
    await extractText(pdf);
    expect(pdf.byteLength).toBeGreaterThan(0);
  });

  it('rejects files that are not PDFs', async () => {
    await expect(extractText(new TextEncoder().encode('nope'))).rejects.toMatchObject({
      code: 'INVALID_PDF',
    });
  });
});
