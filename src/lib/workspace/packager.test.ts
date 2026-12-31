import { describe, expect, it } from 'vitest';
import {
  inputKind,
  limitBytesFrom,
  type OutputRow,
  type PackageOptions,
  packageOptionsFrom,
  planOutputs,
  safeName,
  sizeText,
  summarise,
} from './packager';
import { ToolInputError } from './tool';

const form = (o: Record<string, string>) => ({ get: (k: string) => o[k] ?? null });

describe('limitBytesFrom', () => {
  it('reads the KB choices as decimal bytes', () => {
    expect(limitBytesFrom(form({ limit: '200' }))).toBe(200_000);
    expect(limitBytesFrom(form({ limit: '2000' }))).toBe(2_000_000);
    expect(limitBytesFrom(form({ limit: 'none' }))).toBeNull();
  });

  it('defaults to 1 MB for missing or unknown values', () => {
    expect(limitBytesFrom(form({}))).toBe(1_000_000);
    expect(limitBytesFrom(form({ limit: '999999' }))).toBe(1_000_000);
  });

  it('takes a custom value in KB, with a comma or a point', () => {
    expect(limitBytesFrom(form({ limit: 'custom', customKb: '250' }))).toBe(250_000);
    expect(limitBytesFrom(form({ limit: 'custom', customKb: '1500,5' }))).toBe(1_500_500);
  });

  it('rejects empty, negative and tiny custom limits with a plain message', () => {
    expect(() => limitBytesFrom(form({ limit: 'custom' }))).toThrow(ToolInputError);
    expect(() => limitBytesFrom(form({ limit: 'custom', customKb: '-5' }))).toThrow(/in KB/);
    expect(() => limitBytesFrom(form({ limit: 'custom', customKb: '10' }))).toThrow(
      /at least 20 KB/,
    );
  });
});

describe('safeName', () => {
  it('keeps letters, digits, dots, hyphens and underscores', () => {
    expect(safeName('Passport scan (front).pdf')).toBe('Passport-scan-front');
    expect(safeName('  José_Müller CV  ')).toBe('José_Müller-CV');
    expect(safeName('a/b\\c:d*e')).toBe('a-b-c-d-e');
  });

  it('falls back when nothing usable is left', () => {
    expect(safeName('')).toBe('documents');
    expect(safeName('///', 'x')).toBe('x');
  });

  it('caps the length', () => {
    expect(safeName('a'.repeat(200))).toHaveLength(80);
  });
});

describe('packageOptionsFrom', () => {
  it('reads every option with safe defaults', () => {
    expect(packageOptionsFrom(form({}))).toEqual({
      mode: 'combined',
      pageSize: 'a4',
      limitBytes: 1_000_000,
      allowRasterize: false,
      name: 'documents',
    });
    expect(
      packageOptionsFrom(
        form({
          mode: 'separate',
          pageSize: 'keep',
          limit: '500',
          rasterize: 'on',
          name: 'Visa docs',
        }),
      ),
    ).toEqual({
      mode: 'separate',
      pageSize: 'keep',
      limitBytes: 500_000,
      allowRasterize: true,
      name: 'Visa-docs',
    });
  });
});

describe('inputKind', () => {
  const b = (...xs: number[]) => new Uint8Array([...xs, ...new Array(12).fill(0)]);
  it('recognises PDFs and images by their first bytes, whatever the name', () => {
    expect(inputKind(b(0x25, 0x50, 0x44, 0x46), 'scan.jpg')).toBe('pdf');
    expect(inputKind(b(0xff, 0xd8, 0xff), 'x.pdf')).toBe('image');
    expect(inputKind(b(0x89, 0x50, 0x4e, 0x47), 'x')).toBe('image');
    const webp = new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 ');
    expect(inputKind(webp, 'x')).toBe('image');
  });

  it('falls back to the extension for PDFs with junk before the header, else null', () => {
    expect(inputKind(b(0x0a, 0x25, 0x50), 'statement.PDF')).toBe('pdf');
    expect(inputKind(b(0x47, 0x49, 0x46), 'anim.gif')).toBeNull();
  });
});

describe('planOutputs', () => {
  const names = ['Passport.jpg', 'Transcript.pdf', 'passport.png', 'Passport.pdf'];

  it('combined: one file with every input in tray order', () => {
    expect(planOutputs(names, { mode: 'combined', name: 'application' })).toEqual([
      { name: 'application.pdf', inputs: [0, 1, 2, 3] },
    ]);
  });

  it('separate: one PDF per input, names made unique', () => {
    expect(planOutputs(names, { mode: 'separate', name: 'x' }).map((p) => p.name)).toEqual([
      'Passport.pdf',
      'Transcript.pdf',
      'passport.pdf',
      'Passport-2.pdf',
    ]);
  });
});

describe('sizeText', () => {
  it('uses decimal units and never rounds up to the limit', () => {
    expect(sizeText(999)).toBe('999 bytes');
    expect(sizeText(499_999)).toBe('499.9 KB');
    expect(sizeText(200_000)).toBe('200 KB');
    expect(sizeText(1_999_999)).toBe('1.99 MB');
    expect(sizeText(2_400_000)).toBe('2.4 MB');
  });
});

describe('summarise', () => {
  const base: PackageOptions = {
    mode: 'combined',
    pageSize: 'a4',
    limitBytes: 500_000,
    allowRasterize: false,
    name: 'd',
  };
  const row = (o: Partial<OutputRow>): OutputRow => ({
    name: 'd.pdf',
    pages: 3,
    before: 900_000,
    size: 400_000,
    met: true,
    rasterized: false,
    ...o,
  });

  it('reports success with size and limit', () => {
    const s = summarise([row({})], base);
    expect(s.tone).toBe('ok');
    expect(s.title).toBe('Packaged: 400 KB, under 500 KB');
    expect(s.detail).toBe('1 PDF · 3 pages · A4 · limit 500 KB');
    expect(s.advice).toEqual([]);
  });

  it('warns when pages were rasterised', () => {
    expect(summarise([row({ rasterized: true })], base).advice[0]).toMatch(/turned into images/);
  });

  it('names files over the limit and suggests concrete fixes', () => {
    const s = summarise([row({ met: false, size: 812_000 })], base);
    expect(s.tone).toBe('warn');
    expect(s.title).toBe('Couldn’t get under the limit');
    expect(s.advice.join(' ')).toMatch(/d\.pdf \(812 KB\)/);
    expect(summarise([row({ met: false, size: 812_345 })], base).advice[0]).toMatch(/812\.3 KB/);
    expect(s.advice.join(' ')).toMatch(/One PDF per file/);
    expect(s.advice.join(' ')).toMatch(/turned into images/);
  });

  it('separate mode: counts failures and says each', () => {
    const o = { ...base, mode: 'separate' as const, allowRasterize: true, limitBytes: 2_000_000 };
    const s = summarise(
      [row({ name: 'a.pdf' }), row({ name: 'b.pdf', met: false, size: 2_400_000, pages: 1 })],
      o,
    );
    expect(s.title).toBe('1 of 2 files are over the limit');
    expect(s.detail).toBe('2 PDFs · 4 pages · A4 · limit 2 MB each');
    expect(s.advice.join(' ')).not.toMatch(/One PDF per file|Allowing pages/);
  });

  it('no limit: plain title', () => {
    const s = summarise([row({ met: null })], { ...base, limitBytes: null, pageSize: 'keep' });
    expect(s.title).toBe('Packaged 1 PDF');
    expect(s.detail).toBe('1 PDF · 3 pages · original page sizes · no size limit');
  });
});
