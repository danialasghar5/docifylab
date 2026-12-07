import { describe, expect, it } from 'vitest';
import {
  compressRequestFrom,
  describePlan,
  emptyPagesNote,
  formatTarget,
  imagesPdfName,
  imagesToPdfOptionsFrom,
  imagesZipName,
  MB,
  pageSelection,
  percentSaved,
  protectOptionsFrom,
  renderOptionsFrom,
  resizeOptionsFrom,
  resizeSummary,
  rotateSpecFrom,
  splitModeFrom,
  splitPlan,
  splitZipName,
  stem,
  targetBytesFrom,
  textDocument,
} from './pdf-options';
import { ToolInputError } from './tool';

const form = (values: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(values)) f.set(k, v);
  return f;
};

describe('split', () => {
  it('maps each mode', () => {
    expect(splitModeFrom(form({ mode: 'ranges', ranges: ' 1-3, 5 ' }))).toEqual({
      kind: 'ranges',
      ranges: '1-3, 5',
    });
    expect(splitModeFrom(form({ mode: 'every', every: '2' }))).toEqual({ kind: 'every', n: 2 });
    expect(splitModeFrom(form({ mode: 'extract', extract: '2, 5-7' }))).toEqual({
      kind: 'extract',
      pages: '2, 5-7',
    });
  });

  it('rejects empty or invalid input before the engine', () => {
    expect(() => splitModeFrom(form({ mode: 'ranges', ranges: '' }))).toThrow(ToolInputError);
    expect(() => splitModeFrom(form({ mode: 'every', every: '0' }))).toThrow(ToolInputError);
    expect(() => splitModeFrom(form({ mode: 'every', every: '1.5' }))).toThrow(ToolInputError);
    expect(() => splitPlan({ kind: 'ranges', ranges: '1-12' }, 10)).toThrow(/out of range/);
    expect(() => splitPlan({ kind: 'ranges', ranges: '1-12' }, 10)).toThrow(ToolInputError);
  });

  it('plans and describes the outputs', () => {
    const plan = splitPlan({ kind: 'every', n: 3 }, 7);
    expect(plan).toEqual([[1, 2, 3], [4, 5, 6], [7]]);
    expect(describePlan(plan)).toEqual([
      'File 1: pages 1-3',
      'File 2: pages 4-6',
      'File 3: page 7',
    ]);
    expect(splitPlan({ kind: 'extract', pages: '5, 2-3' }, 6)).toEqual([[5, 2, 3]]);
    expect(describePlan(splitPlan({ kind: 'every', n: 1 }, 10), 3)).toEqual([
      'File 1: page 1',
      'File 2: page 2',
      'File 3: page 3',
      'and 7 more',
    ]);
  });

  it('names the ZIP after the file', () => {
    expect(splitZipName('Report 2024.pdf')).toBe('Report 2024_split.zip');
  });
});

describe('compress', () => {
  it('maps levels onto CompressRequest', () => {
    expect(compressRequestFrom(form({ level: 'recommended', target: 'none' })).request).toEqual({
      quality: 0.75,
      maxDpi: 150,
    });
    expect(compressRequestFrom(form({ level: 'strong', target: 'none' })).request).toEqual({
      quality: 0.5,
      maxDpi: 96,
    });
    expect(
      compressRequestFrom(form({ level: 'lossless', target: 'none', rasterize: 'on' })).request,
    ).toEqual({
      losslessOnly: true,
    });
  });

  it('adds the target and rasterise fallback', () => {
    const r = compressRequestFrom(form({ level: 'recommended', target: '1', rasterize: 'on' }));
    expect(r.targetBytes).toBe(MB);
    expect(r.request).toMatchObject({ targetBytes: 1_000_000, rasterize: true });
    expect(compressRequestFrom(form({ level: 'lossless', target: '2' })).request).toEqual({
      losslessOnly: true,
      targetBytes: 2_000_000,
    });
  });

  it('reads custom targets in MB', () => {
    expect(targetBytesFrom(form({ target: 'none', customMb: '3' }))).toBeNull();
    expect(targetBytesFrom(form({ target: 'custom', customMb: '0.5' }))).toBe(500_000);
    expect(targetBytesFrom(form({ target: 'custom', customMb: '1,5' }))).toBe(1_500_000);
    expect(() => targetBytesFrom(form({ target: 'custom', customMb: '' }))).toThrow(ToolInputError);
    expect(() => targetBytesFrom(form({ target: 'custom', customMb: '-1' }))).toThrow(
      ToolInputError,
    );
    expect(() => targetBytesFrom(form({ target: 'custom', customMb: 'abc' }))).toThrow(
      ToolInputError,
    );
  });

  it('formats savings and targets', () => {
    expect(percentSaved(1000, 250)).toBe(75);
    expect(percentSaved(1000, 1000)).toBe(0);
    expect(percentSaved(1000, 1200)).toBe(0);
    expect(formatTarget(500_000)).toBe('500 KB');
    expect(formatTarget(2_000_000)).toBe('2 MB');
  });
});

describe('render', () => {
  it('maps DPI, quality, pages and password', () => {
    expect(
      renderOptionsFrom(form({ dpi: '300', quality: 'small', pages: 'all', range: '1' }), 'jpeg'),
    ).toEqual({
      dpi: 300,
      format: 'jpeg',
      quality: 0.6,
    });
    expect(
      renderOptionsFrom(form({ dpi: '999', pages: 'some', range: '2-4', password: ' pw ' }), 'png'),
    ).toEqual({ dpi: 150, format: 'png', pages: '2-4', password: ' pw ' });
    expect(() => renderOptionsFrom(form({ pages: 'some', range: ' ' }), 'png')).toThrow(
      ToolInputError,
    );
  });

  it('names the ZIP by format', () => {
    expect(imagesZipName('slides.pdf', 'jpeg')).toBe('slides_jpg.zip');
    expect(imagesZipName('slides.pdf', 'png')).toBe('slides_png.zip');
  });
});

describe('images to PDF', () => {
  it('maps page options and margins to mm', () => {
    expect(
      imagesToPdfOptionsFrom(
        form({ pageSize: 'letter', orientation: 'landscape', margin: 'large' }),
      ),
    ).toEqual({
      pageSize: 'letter',
      orientation: 'landscape',
      marginMm: 20,
    });
    expect(imagesToPdfOptionsFrom(form({}))).toEqual({
      pageSize: 'a4',
      orientation: 'auto',
      marginMm: 0,
    });
  });

  it('names the output', () => {
    expect(imagesPdfName(['photo.jpeg'])).toBe('photo.pdf');
    expect(imagesPdfName(['a.jpg', 'b.png'])).toBe('images.pdf');
  });
});

describe('rotate', () => {
  it('maps angle and pages', () => {
    expect(rotateSpecFrom(form({ angle: '270', pages: 'all' }))).toEqual({ angle: 270 });
    expect(rotateSpecFrom(form({ angle: '180', pages: 'some', range: '1, 4-6' }))).toEqual({
      angle: 180,
      pages: '1, 4-6',
    });
    expect(() => rotateSpecFrom(form({ angle: '90', pages: 'some', range: '' }))).toThrow(
      ToolInputError,
    );
    expect(pageSelection(form({ pages: 'all', range: '1' }))).toBeUndefined();
  });
});

describe('resize', () => {
  it('maps the form with A4, fit, no margin and automatic orientation as defaults', () => {
    expect(resizeOptionsFrom(form({}))).toEqual({
      size: 'a4',
      fit: 'fit',
      marginMm: 0,
      orientation: 'auto',
    });
    expect(
      resizeOptionsFrom(
        form({ size: 'letter', fit: 'fill', margin: '10', orientation: 'landscape' }),
      ),
    ).toEqual({ size: 'letter', fit: 'fill', marginMm: 10, orientation: 'landscape' });
    expect(resizeOptionsFrom(form({ size: 'a3', margin: '7' }))).toMatchObject({
      size: 'a4',
      marginMm: 0,
    });
  });

  it('summarises what changed', () => {
    expect(resizeSummary({ resized: 3, unchanged: 1 }, 'a4')).toBe(
      '3 pages resized to A4, 1 already A4',
    );
    expect(resizeSummary({ resized: 1, unchanged: 0 }, 'letter')).toBe(
      '1 page resized to US Letter',
    );
    expect(resizeSummary({ resized: 0, unchanged: 2 }, 'a4')).toBe(
      'Every page is already A4, so nothing changed',
    );
  });
});

describe('protect', () => {
  const all = { allowPrint: 'on', allowCopy: 'on', allowEdit: 'on' };

  it('needs matching passwords', () => {
    expect(() => protectOptionsFrom(form({ ...all, password: '', confirm: '' }))).toThrow(
      ToolInputError,
    );
    expect(() => protectOptionsFrom(form({ ...all, password: 'abc', confirm: 'abd' }))).toThrow(
      /don't match/,
    );
  });

  it('keeps passwords untrimmed and out of error messages', () => {
    expect(protectOptionsFrom(form({ ...all, password: ' a b ', confirm: ' a b ' }))).toEqual({
      userPassword: ' a b ',
    });
    expect(() =>
      protectOptionsFrom(form({ ...all, password: 'secret-1', confirm: 'secret-2' })),
    ).toThrow(/^(?!.*secret).*$/);
  });

  it('maps unchecked permissions and requires an owner password for them', () => {
    expect(() =>
      protectOptionsFrom(form({ password: 'a', confirm: 'a', allowCopy: 'on', allowEdit: 'on' })),
    ).toThrow(/owner password/);
    expect(() =>
      protectOptionsFrom(
        form({ password: 'a', confirm: 'a', owner: 'a', allowCopy: 'on', allowEdit: 'on' }),
      ),
    ).toThrow(/differs/);
    expect(
      protectOptionsFrom(form({ password: 'a', confirm: 'a', owner: 'b', allowCopy: 'on' })),
    ).toEqual({
      userPassword: 'a',
      ownerPassword: 'b',
      permissions: {
        print: 'none',
        extract: true,
        modify: false,
        annotate: false,
        assemble: false,
      },
    });
    expect(protectOptionsFrom(form({ ...all, password: 'a', confirm: 'a', owner: 'b' }))).toEqual({
      userPassword: 'a',
      ownerPassword: 'b',
    });
  });
});

describe('text', () => {
  it('separates pages and marks empty ones', () => {
    const pages = [
      { page: 1, text: 'Hello\n', charCount: 5, hasText: true },
      { page: 2, text: '', charCount: 0, hasText: false },
    ];
    expect(textDocument(pages)).toBe(
      '--- Page 1 ---\nHello\n\n--- Page 2 ---\n[No text layer on this page]\n',
    );
  });

  it('explains pages without a text layer', () => {
    expect(emptyPagesNote([])).toBeNull();
    expect(emptyPagesNote([3])).toBe(
      'Page 3 has no text layer. It looks scanned; OCR for scanned pages is coming soon.',
    );
    expect(emptyPagesNote([2, 3, 4, 7])).toBe(
      'Pages 2-4, 7 have no text layer. They look scanned; OCR for scanned pages is coming soon.',
    );
  });
});

describe('stem', () => {
  it('drops only the last extension', () => {
    expect(stem('report.final.pdf')).toBe('report.final');
    expect(stem('.pdf')).toBe('document');
  });
});
