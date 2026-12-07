import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { summaryLines } from '../workspace/edit-report.ts';
import { checkEdits } from './edit-check.ts';
import {
  coveredInOneSavePdf,
  duplicateSubsetPdf,
  editedStatementPdf,
  freeTextOverTextPdf,
  metadataMismatchPdf,
  signedThenCommentedPdf,
  signedThenContentChangedPdf,
  statementPdf,
} from './edit-fixtures.ts';
import { ruleLines } from './edit-signals.ts';
import { appendUpdate, pageTexts, runQpdf, useLegacyPdfJs } from './test-fixtures.ts';

beforeAll(useLegacyPdfJs);

interface Section {
  heading: string;
  formula?: string[];
  after?: string;
}
const page = parse(
  readFileSync(
    new URL('../../content/tools/check-if-pdf-was-edited.yaml', import.meta.url),
    'utf8',
  ),
) as { sections: Section[] };
const section = (heading: string) => {
  const s = page.sections.find((x) => x.heading === heading);
  if (!s) throw new Error(`no section ${heading}`);
  return s;
};

const kinds = (r: Awaited<ReturnType<typeof checkEdits>>) =>
  r.signals.map((s) => `${s.kind}:${s.strength}`);

describe('checkEdits', () => {
  it('finds no signals in a file saved once', async () => {
    const r = await checkEdits(await statementPdf());
    expect(r.revisions).toHaveLength(1);
    expect(r.signals).toEqual([]);
    expect(r.notes).toEqual([]);
    expect(r.noTextLayer).toBe(false);
    expect(summaryLines(r)).toEqual(['No edit signals found.']);
  });

  it('does not count a linearized file as edited', async () => {
    const lin = await runQpdf(await statementPdf(), ['--linearize']);
    const r = await checkEdits(lin);
    expect(r.linearized).toBe(true);
    expect(r.revisions).toHaveLength(1);
    expect(r.signals.filter((s) => s.kind === 'later-save')).toEqual([]);
  });

  it('prints the worked example on the page guide, line for line', async () => {
    const bytes = await editedStatementPdf();
    const r = await checkEdits(bytes);
    expect(summaryLines(r)).toEqual(section('Worked example').formula);

    // The numbers in the text after it.
    expect(r.fileSize).toBe(2125);
    expect(r.revisions.map((x) => [x.start, x.end])).toEqual([
      [0, 1222],
      [1222, 2125],
    ]);
    const [save1, save2] = r.revisions;
    expect((save2?.end ?? 0) - (save2?.start ?? 0)).toBe(903);
    const after = section('Worked example').after ?? '';
    expect(after).toContain('The file is 2,125 bytes. Save 1 is bytes 0 to 1,222');
    expect(after).toContain('903 bytes from 1,222 to 2,125');
    // Save 1, cut at its end-of-file marker, is a working PDF with the old amount.
    const [first] = await pageTexts(bytes.slice(0, save1?.end));
    expect(first).toContain('Closing balance 1,480.50');
    const [last] = await pageTexts(bytes);
    expect(last).toContain('8,480.50');
  });

  it('reads an update written with a cross-reference stream the same way', async () => {
    const r = await checkEdits(await editedStatementPdf());
    expect(r.revisions[1]?.content).toEqual([{ page: 1, how: 'appended', before: 1, after: 2 }]);
    expect(kinds(r)).toContain('later-save:strong');
    expect(kinds(r)).toContain('cover-retype:strong');
  });

  it('rates cover and retype in a single save as worth checking', async () => {
    const r = await checkEdits(await coveredInOneSavePdf());
    expect(r.revisions).toHaveLength(1);
    expect(r.retype).toEqual([
      expect.objectContaining({
        page: 1,
        colour: '#ffffff',
        hidden: '1,480.50',
        drawn: '8,480.50',
      }),
    ]);
    expect(kinds(r)).toEqual(['cover-retype:check']);
  });

  it('lists a FreeText annotation over page text', async () => {
    const r = await checkEdits(await freeTextOverTextPdf());
    expect(r.annotationsOverText).toEqual([
      expect.objectContaining({ subtype: 'FreeText', under: '1,480.50', contents: '8,480.50' }),
    ]);
    expect(kinds(r)).toEqual(['annotation-over-text:check', 'later-save:common']);
    expect(r.revisions[1]?.changes.map((c) => c.text)).toContain(
      'Annotations: FreeText added on page 1',
    );
  });

  it('rates a content change after signing as strong', async () => {
    const r = await checkEdits(await signedThenContentChangedPdf());
    expect(r.revisions).toHaveLength(3);
    expect(r.signatures).toEqual([
      expect.objectContaining({ index: 1, name: 'A. Signer', revision: 2, laterRevisions: [3] }),
    ]);
    const sig = r.signals.find((s) => s.kind === 'signed-then-changed');
    expect(sig?.strength).toBe('strong');
    expect(sig?.detail).toContain('Verify PDF signature');
  });

  it('rates only a comment after signing as common', async () => {
    const r = await checkEdits(await signedThenCommentedPdf());
    expect(r.signals.find((s) => s.kind === 'signed-then-changed')?.strength).toBe('common');
    expect(r.signals.every((s) => s.strength === 'common')).toBe(true);
  });

  it('reports a signature that covers the whole file as covering it', async () => {
    const { signPdf } = await import('./edit-fixtures.ts');
    const r = await checkEdits(await signPdf(await statementPdf()));
    expect(r.signatures[0]?.laterRevisions).toEqual([]);
    expect(r.signals.some((s) => s.kind === 'signed-then-changed')).toBe(false);
  });

  it('flags two file ID strings that differ, and not two that match', async () => {
    const base = await statementPdf();
    const differ = await appendUpdate(base, [{ num: 99, body: '<< >>' }], {
      trailer: '/ID [<00112233> <44556677>]',
    });
    expect(kinds(await checkEdits(differ))).toContain('file-id:check');
    const same = await appendUpdate(base, [{ num: 99, body: '<< >>' }], {
      trailer: '/ID [<00112233> <00112233>]',
    });
    expect(kinds(await checkEdits(same))).not.toContain('file-id:check');
  });

  it('compares the Info dictionary with XMP metadata', async () => {
    const r = await checkEdits(await metadataMismatchPdf());
    expect(r.metadata.xmp?.producer).toBe('Example PDF Editor 9.1');
    expect(r.metadata.xmp?.history).toHaveLength(2);
    expect(kinds(r)).toEqual([
      'metadata-mismatch:check',
      'metadata-mismatch:check',
      'xmp-history:check',
    ]);
  });

  it('finds duplicate subsets and mixed embedding on one page', async () => {
    const r = await checkEdits(await duplicateSubsetPdf());
    expect(kinds(r)).toEqual(['font-subsets:check', 'mixed-embedding:check']);
    expect(r.signals[0]?.title).toBe(
      'Page 1 uses LiberationSans as 2 separate subsets: ABCDEF+LiberationSans, GHIJKL+LiberationSans.',
    );
    const split = await checkEdits(await duplicateSubsetPdf({ splitPages: true }));
    expect(kinds(split)).toEqual(['font-subsets:common']);
  });

  it('survives broken cross-reference offsets and says what it could read', async () => {
    const edited = await editedStatementPdf();
    const text = new TextDecoder('latin1').decode(edited);
    const broken = Uint8Array.from(
      text.replace(/startxref\n(\d+)\n%%EOF\n$/, 'startxref\n7\n%%EOF\n'),
      (c) => c.charCodeAt(0),
    );
    const r = await checkEdits(broken);
    expect(r.revisions).toHaveLength(2);
    expect(r.notes.join(' ')).toMatch(/points to byte 7/);
    expect(kinds(r)).toContain('later-save:strong');

    // The last save's cross-reference table and trailer replaced with junk.
    const lastXref = text.lastIndexOf('\nxref\n') + 1;
    const garbage = Uint8Array.from(
      `${text.slice(0, lastXref)}xref\ngarbage\nstartxref\n424242\n%%EOF\n`,
      (c) => c.charCodeAt(0),
    );
    const g = await checkEdits(garbage);
    expect(g.revisions).toHaveLength(2);
    expect(g.revisions[1]?.fromHeaders).toBe(true);
    expect(g.notes.join(' ')).toMatch(/couldn't be read/);
  });

  it('keeps the page guide’s rule table in step with the code', () => {
    expect(section('How strong each signal is').formula).toEqual(ruleLines());
  });
});
