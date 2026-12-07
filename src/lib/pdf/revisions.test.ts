import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { parseAt, scanRevisions, unpredictPng } from './revisions.ts';
import { appendUpdate, runQpdf, textPdf } from './test-fixtures.ts';

const enc = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));

async function firstPage(bytes: Uint8Array) {
  const doc = await PDFDocument.load(bytes);
  const page = doc.getPages()[0];
  if (!page) throw new Error('no page');
  return { doc, page, num: page.ref.objectNumber };
}

describe('parseAt', () => {
  it('reads dictionaries, refs, strings and arrays', () => {
    const v = parseAt(
      enc('<< /A 1 0 R /B (a\\(b\\)) /C <4142> /D [1 2.5 /N true null] /E#20F 3 >>'),
      0,
    );
    expect(v?.t).toBe('dict');
    if (v?.t !== 'dict') return;
    expect(v.v.get('A')).toEqual({ t: 'ref', n: 1, g: 0 });
    const b = v.v.get('B');
    expect(b?.t === 'str' && new TextDecoder().decode(b.v)).toBe('a(b)');
    const c = v.v.get('C');
    expect(c?.t === 'str' && new TextDecoder().decode(c.v)).toBe('AB');
    expect(v.v.get('D')).toEqual({
      t: 'arr',
      v: [
        { t: 'num', v: 1 },
        { t: 'num', v: 2.5 },
        { t: 'name', v: 'N' },
        { t: 'bool', v: true },
        { t: 'null' },
      ],
    });
    expect(v.v.get('E F')).toEqual({ t: 'num', v: 3 });
  });
  it('returns null on garbage instead of throwing', () => {
    expect(parseAt(enc('<< /A ['), 0)).toBeNull();
    expect(parseAt(enc(')'), 0)).toBeNull();
  });
});

describe('unpredictPng', () => {
  it('undoes the Up predictor', () => {
    // Two rows of 2 columns: [1,2] then [1+3, 2+4] stored as differences.
    expect([...unpredictPng(Uint8Array.from([2, 1, 2, 2, 3, 4]), 2)]).toEqual([1, 2, 4, 6]);
  });
});

describe('scanRevisions', () => {
  it('reads a one-save file with a classic table as one revision', async () => {
    const scan = scanRevisions(await textPdf(['Hello'], { objectStreams: false }));
    expect(scan.revisions).toHaveLength(1);
    expect(scan.revisions[0]?.xref).toBe('table');
    expect(scan.linearized).toBe(false);
    expect(scan.notes).toEqual([]);
  });

  it('reads a one-save file with a cross-reference stream as one revision', async () => {
    const scan = scanRevisions(await textPdf(['Hello'], { objectStreams: true }));
    expect(scan.revisions).toHaveLength(1);
    expect(scan.revisions[0]?.xref).toBe('stream');
    expect(scan.notes).toEqual([]);
  });

  it('does not count a linearized file’s two sections as an edit', async () => {
    const lin = await runQpdf(await textPdf(['One', 'Two', 'Three'], { objectStreams: false }), [
      '--linearize',
    ]);
    const eofs = new TextDecoder('latin1').decode(lin).split('%%EOF').length - 1;
    expect(eofs).toBe(2);
    const scan = scanRevisions(lin);
    expect(scan.linearized).toBe(true);
    expect(scan.revisions).toHaveLength(1);
    expect(scan.notes).toEqual([]);
  });

  it('counts an update appended to a linearized file', async () => {
    const lin = await runQpdf(await textPdf(['One', 'Two']), ['--linearize']);
    const { num } = await firstPage(lin);
    const updated = await appendUpdate(lin, [
      { num: 900, body: '<< >>', stream: 'BT /F1 12 Tf 20 20 Td (x) Tj ET' },
    ]);
    const scan = scanRevisions(updated);
    expect(scan.revisions).toHaveLength(2);
    expect(scan.revisions[1]?.written.map((e) => e.num)).toEqual([900]);
    expect(num).toBeGreaterThan(0);
  });

  it('lists the objects an incremental update wrote (classic table)', async () => {
    const base = await textPdf(['Hello'], { objectStreams: false });
    const { num } = await firstPage(base);
    const updated = await appendUpdate(base, [
      { num: 50, body: '<< >>', stream: '0 0 m' },
      { num, body: `<< /Type /Page /Contents 50 0 R >>` },
    ]);
    const scan = scanRevisions(updated);
    expect(scan.revisions).toHaveLength(2);
    const [r1, r2] = scan.revisions;
    // The first save ends after its %%EOF line (the update added the line break pdf-lib left off).
    expect(r1?.end).toBe(base.length + 1);
    expect(r2?.start).toBe(r1?.end);
    expect(r2?.end).toBe(updated.length);
    expect(r2?.written.map((e) => e.num)).toEqual([num, 50]);
    expect(r2?.xref).toBe('table');
    expect(scan.notes).toEqual([]);
  });

  it('lists the objects an incremental update wrote (cross-reference stream)', async () => {
    const base = await textPdf(['Hello'], { objectStreams: true });
    const updated = await appendUpdate(base, [{ num: 60, body: '<< /Producer (Editor) >>' }], {
      xrefStream: true,
      deleted: [3],
    });
    const scan = scanRevisions(updated);
    expect(scan.revisions).toHaveLength(2);
    expect(scan.revisions[1]?.xref).toBe('stream');
    // The update's own cross-reference stream is an object it wrote too.
    expect(scan.revisions[1]?.written.map((e) => e.num)).toContain(60);
    expect(scan.revisions[1]?.deleted).toEqual([3]);
  });

  it('reads a hybrid file (table plus /XRefStm)', async () => {
    const base = await textPdf(['Hello'], { objectStreams: false });
    // A cross-reference stream listing object 70, referenced from a classic trailer's /XRefStm.
    const withStream = await appendUpdate(base, [{ num: 70, body: '<< /Hybrid true >>' }], {
      xrefStream: true,
    });
    const text = new TextDecoder('latin1').decode(withStream);
    const stmAt = text.lastIndexOf('obj\n<< /Type /XRef');
    const stmStart = text.lastIndexOf('\n', stmAt - 6) + 1;
    const hybrid = await appendUpdate(withStream, [{ num: 71, body: '<< >>' }], {
      trailer: `/XRefStm ${stmStart}`,
    });
    const scan = scanRevisions(hybrid);
    expect(scan.revisions).toHaveLength(3);
    expect(scan.revisions[2]?.xref).toBe('hybrid');
  });

  it('reads /ID and the end-of-file trailer', async () => {
    const base = await textPdf(['Hello'], { objectStreams: false });
    const updated = await appendUpdate(base, [{ num: 80, body: '<< >>' }], {
      trailer: '/ID [<00112233> <44556677>]',
    });
    expect(scanRevisions(updated).id).toEqual(['00112233', '44556677']);
  });

  it('survives garbage startxref offsets and reports what it could read', async () => {
    const base = await textPdf(['Hello'], { objectStreams: false });
    const updated = await appendUpdate(base, [{ num: 90, body: '<< >>' }]);
    const text = new TextDecoder('latin1').decode(updated);
    const broken = enc(text.replace(/startxref\n(\d+)\n%%EOF\n$/, 'startxref\n12\n%%EOF\n'));
    const scan = scanRevisions(broken);
    expect(scan.revisions).toHaveLength(2);
    expect(scan.revisions[1]?.written.map((e) => e.num)).toEqual([90]);
    expect(scan.notes[0]).toMatch(/points to byte 12, where there is no cross-reference section/);

    const garbage = enc(
      text.replace(
        /xref\n90 1[\s\S]*$/,
        'xref\nnot a table\ntrailer\n<<>>\nstartxref\n999999\n%%EOF\n',
      ),
    );
    const g = scanRevisions(garbage);
    expect(g.revisions).toHaveLength(2);
    expect(g.revisions[1]?.fromHeaders).toBe(true);
    expect(g.revisions[1]?.written.map((e) => e.num)).toEqual([90]);
    expect(g.notes.join(' ')).toMatch(/couldn't be read/);

    expect(scanRevisions(enc('%PDF-1.7\nnothing here')).revisions).toEqual([]);
    expect(scanRevisions(new Uint8Array()).notes[0]).toMatch(/No end-of-file marker/);
  });

  it('finds signature byte ranges', async () => {
    const pdf = enc(
      '%PDF-1.7\n1 0 obj\n<< /Type /Sig /ByteRange [0 100 200 50] /Contents <00ff> /M (D:20250101120000Z) /Name (A. Signer) /SubFilter /adbe.pkcs7.detached >>\nendobj\n',
    );
    const [sig] = scanRevisions(pdf).signatures;
    expect(sig).toMatchObject({
      byteRange: [0, 100, 200, 50],
      end: 250,
      signedAt: 'D:20250101120000Z',
      name: 'A. Signer',
      subFilter: 'adbe.pkcs7.detached',
      timestamp: false,
    });
  });
});
