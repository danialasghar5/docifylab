import { zlibSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import {
  indexPdf,
  isDict,
  isStr,
  Lexer,
  nameOf,
  PdfState,
  pdfDate,
  textString,
} from './pdf-objects.ts';
import { checkByteRange } from './verify.ts';

const latin1 = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 0xff);

describe('Lexer', () => {
  it('reads dictionaries, arrays, refs, names with #xx, and both string forms', () => {
    const v = new Lexer(
      latin1(
        '<< /A [1 0 R 2 -3.5 true null] /B#20C (a\\(b\\)\\101\\\nc) /D <48 65 6>  /E << >> >>',
      ),
    ).value();
    expect(isDict(v)).toBe(true);
    if (!isDict(v)) return;
    expect(v.map.get('A')).toEqual({
      t: 'arr',
      items: [{ t: 'ref', num: 1, gen: 0 }, 2, -3.5, true, null],
    });
    const bc = v.map.get('B C');
    expect(isStr(bc) && new TextDecoder().decode(bc.bytes)).toBe('a(b)Ac');
    const d = v.map.get('D');
    expect(isStr(d) && Array.from(d.bytes)).toEqual([0x48, 0x65, 0x60]);
  });

  it('records where a hex string starts and ends', () => {
    const src = '<< /Contents <0011> >>';
    const v = new Lexer(latin1(src)).value();
    const c = isDict(v) ? v.map.get('Contents') : undefined;
    expect(isStr(c) && [c.start, c.end]).toEqual([src.indexOf('<0011'), src.indexOf('<0011') + 6]);
  });

  it('skips comments', () => {
    expect(new Lexer(latin1('% note\n42')).value()).toBe(42);
  });
});

describe('text helpers', () => {
  it('decodes UTF-16BE and PDFDocEncoding text strings', () => {
    expect(textString(Uint8Array.from([0xfe, 0xff, 0x00, 0x5a, 0x00, 0xeb]))).toBe('Zë');
    expect(textString(latin1('London'))).toBe('London');
  });

  it('parses PDF dates with offsets', () => {
    expect(pdfDate("D:20261130150509+01'00'")?.toISOString()).toBe('2026-11-30T14:05:09.000Z');
    expect(pdfDate('D:20261130140509Z')?.toISOString()).toBe('2026-11-30T14:05:09.000Z');
    expect(pdfDate('nonsense')).toBeUndefined();
  });
});

describe('indexPdf', () => {
  it('finds objects in revisions and inside object streams', () => {
    const inner = '<< /Type /Annot /Subtype /Text >> << /FT /Sig >>';
    const header = '10 0 11 34 ';
    const data = zlibSync(latin1(header + inner));
    const stm = `5 0 obj\n<< /Type /ObjStm /N 2 /First ${header.length} /Filter /FlateDecode /Length ${data.length} >>\nstream\n`;
    const pre = '%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\nxref\ntrailer\n<<>>\n%%EOF\n';
    const bytes = new Uint8Array([
      ...latin1(pre + stm),
      ...data,
      ...latin1('\nendstream\nendobj\n%%EOF\n'),
    ]);
    const index = indexPdf(bytes);
    expect(index.revisions).toHaveLength(2);
    const nums = index.objects.map((o) => [o.num, o.revision, o.inObjStm]);
    expect(nums).toEqual([
      [1, 0, undefined],
      [5, 1, undefined],
      [10, 1, 5],
      [11, 1, 5],
    ]);
    const state = new PdfState(index, 1);
    expect(nameOf(state.dict({ t: 'ref', num: 10, gen: 0 })?.map.get('Subtype'))).toBe('Text');
  });

  it('ignores "obj" text inside a stream', () => {
    const s = 'stream data 9 0 obj << /Bad 1 >>';
    const pdf = `%PDF-1.4\n1 0 obj\n<< /Length ${s.length} >>\nstream\n${s}\nendstream\nendobj\n%%EOF\n`;
    expect(indexPdf(latin1(pdf)).objects.map((o) => o.num)).toEqual([1]);
  });
});

describe('checkByteRange', () => {
  const make = (range: string) => {
    const pre = '%PDF-1.7\n5 0 obj\n<< /ByteRange ';
    const body = `${pre}${range} /Contents <00AB> >>\nendobj\n%%EOF\n`;
    const bytes = latin1(body);
    const index = indexPdf(bytes);
    const d = index.objects[0]!.value;
    if (!isDict(d)) throw new Error('no dict');
    return { bytes, d, index, lt: body.indexOf('<00AB>'), len: body.length };
  };

  it('accepts a range whose gap is exactly /Contents and that ends at %%EOF', () => {
    // Positions don't depend on the numbers' widths when padded to the same length.
    const probe = make('[0 00000 00000 00000]');
    const gt = probe.lt + 6;
    const r = make(
      `[0 ${String(probe.lt).padStart(5, '0')} ${String(gt).padStart(5, '0')} ${String(probe.len - gt).padStart(5, '0')}]`,
    );
    const out = checkByteRange(r.bytes, r.d, true, r.index.revisions);
    expect(out.ok).toBe(true);
    expect(out.warning).toBeUndefined();
  });

  it('rejects overlap, out-of-file and malformed ranges', () => {
    const t = (range: string) => {
      const r = make(range);
      return checkByteRange(r.bytes, r.d, true, r.index.revisions).problem;
    };
    expect(t('[0 10 5 3]')).toBe('the two byte ranges overlap');
    expect(t('[0 10 20 99999]')).toBe('the byte range runs past the end of the file');
    expect(t('[0 10 20]')).toBe("the byte range isn't four whole numbers");
    expect(t('[0 10 20 -1]')).toBe("the byte range isn't four whole numbers");
  });

  it('warns when the signed range stops short of a %%EOF', () => {
    const probe = make('[0 00000 00000 00000]');
    const gt = probe.lt + 6;
    const r = make(
      `[0 ${String(probe.lt).padStart(5, '0')} ${String(gt).padStart(5, '0')} ${String(probe.len - gt - 8).padStart(5, '0')}]`,
    );
    const out = checkByteRange(r.bytes, r.d, true, r.index.revisions);
    expect(out.ok).toBe(true);
    expect(out.warning).toMatch(/doesn't end at the end of a revision/);
  });
});
