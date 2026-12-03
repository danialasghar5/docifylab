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
