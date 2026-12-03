import { unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { createPdfEngine } from './index.ts';
import { markerPdf } from './test-fixtures.ts';
import { uniqueNames, zipFiles } from './zip.ts';

describe('zip', () => {
  it('de-duplicates and sanitises names', () => {
    expect(uniqueNames(['a.pdf', 'A.pdf', 'a.pdf', 'x/y.jpg', '..hidden', ''])).toEqual([
      'a.pdf',
      'A (2).pdf',
      'a (3).pdf',
      'x_y.jpg',
      'hidden',
      'file',
    ]);
  });

  it('round-trips files', () => {
    const files = [
      { name: 'one.txt', bytes: new TextEncoder().encode('hello hello hello') },
      { name: 'one.txt', bytes: new Uint8Array([1, 2, 3]) },
    ];
    const out = unzipSync(zipFiles(files));
    expect(Object.keys(out)).toEqual(['one.txt', 'one (2).txt']);
    expect(new TextDecoder().decode(out['one.txt'])).toBe('hello hello hello');
    expect([...(out['one (2).txt'] ?? [])]).toEqual([1, 2, 3]);
  });
});

describe('engine', () => {
  it('wires split + zip end to end with structured-cloneable results', async () => {
    const engine = createPdfEngine({
      pdfjs: { load: () => import('pdfjs-dist/legacy/build/pdf.mjs') },
    });
    const parts = await engine.split(await markerPdf(4), { kind: 'every', n: 2 }, 'doc.pdf');
    const zipped = await engine.zip(parts.map((p) => ({ name: p.name, bytes: p.bytes })));
    expect(Object.keys(unzipSync(zipped))).toEqual(['doc_pages-1-2.pdf', 'doc_pages-3-4.pdf']);
    expect(structuredClone(parts)).toEqual(parts);
    await expect(engine.parseRanges('9', 4)).rejects.toMatchObject({ code: 'INVALID_RANGE' });
  });

  it('reports missing configuration clearly', async () => {
    const engine = createPdfEngine();
    await expect(engine.ocr(await markerPdf(1), [1])).rejects.toMatchObject({
      code: 'NOT_CONFIGURED',
    });
  });
});
