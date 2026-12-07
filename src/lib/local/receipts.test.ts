import { beforeAll, describe, expect, it } from 'vitest';
import type { AccessibilityReport } from '../accessibility/types';
import type { MetadataSummary } from '../image/exif';
import type { EditReport } from '../pdf/edit-check';
import type { RedactionReport } from '../pdf/redaction';
import { pageTexts, useLegacyPdfJs } from '../pdf/test-fixtures';
import type { PositionedText } from '../pdf/text';
import { DETECTOR_IDS } from '../pii/detectors';
import { scanPages } from '../pii/scan';
import type { SignatureReport } from '../signature/verify';
import { receiptPdf } from './receipt-pdf';
import {
  accessibilityReceipt,
  editCheckReceipt,
  personalDataReceipt,
  redactImageReceipt,
  redactionReceipt,
  signatureReceipt,
} from './receipt-summaries';
import {
  buildReceipt,
  RECEIPT_FOOTER,
  receiptFileName,
  resultLines,
  sha256Hex,
  utcLabel,
  withFileName,
} from './receipts';
import { checkReceipt } from './validate';

beforeAll(useLegacyPdfJs);

const ABC_SHA256 = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
const abc = new TextEncoder().encode('abc');

/** Every string anywhere in a value, for "nothing from the file got in" checks. */
const strings = (v: unknown): string[] =>
  typeof v === 'string'
    ? [v]
    : Array.isArray(v)
      ? v.flatMap(strings)
      : v && typeof v === 'object'
        ? Object.entries(v).flatMap(([k, x]) => [k, ...strings(x)])
        : [];

describe('building a receipt', () => {
  it('hashes the bytes with SHA-256', async () => {
    expect(await sha256Hex(abc)).toBe(ABC_SHA256);
    expect(await sha256Hex(new Uint8Array())).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
  });

  it('matches the shared schema, with no file name unless asked', async () => {
    const r = await buildReceipt({
      tool: 'check-pdf-redaction',
      bytes: abc,
      fileName: 'Patient letter – J Smith.pdf',
      result: { pages_checked: 2 },
      now: new Date('2026-12-07T09:30:15Z'),
      toolVersion: 'abc1234',
    });
    expect(Object.keys(r).sort()).toEqual(
      [
        'created_at',
        'file_name',
        'file_sha256',
        'file_size',
        'id',
        'result',
        'schema',
        'tool',
        'tool_version',
      ].sort(),
    );
    expect(r).toMatchObject({
      schema: 1,
      tool: 'check-pdf-redaction',
      tool_version: 'abc1234',
      created_at: '2026-12-07T09:30:15.000Z',
      file_sha256: ABC_SHA256,
      file_size: 3,
      file_name: null,
      result: { pages_checked: 2 },
    });
    expect(r.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(checkReceipt(r).ok).toBe(true);
    expect(JSON.stringify(r)).not.toContain('Smith');
    expect(withFileName(r, 'Patient letter – J Smith.pdf').file_name).toBe(
      'Patient letter – J Smith.pdf',
    );
    const named = await buildReceipt({
      tool: 't',
      bytes: abc,
      fileName: 'a.pdf',
      includeName: true,
      result: {},
    });
    expect(named.file_name).toBe('a.pdf');
  });

  it('reads as plain lines', () => {
    expect(
      resultLines({
        pages_checked: 1200,
        tagged: false,
        failed_checks: ['doc-title', 'lang'],
        items_by_type: { 'Email address': 2 },
        empty: [],
      }),
    ).toEqual([
      'Pages checked: 1,200',
      'Tagged: no',
      'Failed checks: doc-title, lang',
      'Items by type: Email address 2',
      'Empty: none',
    ]);
    expect(utcLabel('2026-12-07T09:05:03.000Z')).toBe('7 Dec 2026, 09:05:03 UTC');
  });

  it('names its files by tool, date and hash', async () => {
    const r = await buildReceipt({
      tool: 'redact-image',
      bytes: abc,
      fileName: 'x.png',
      result: {},
      now: new Date('2026-12-07T00:00:00Z'),
    });
    expect(receiptFileName(r, 'pdf')).toBe('redact-image-receipt-2026-12-07-ba7816bf.pdf');
  });
});

describe('receipt PDF', () => {
  it('is one A4 page with the hash, the result lines and the footer', async () => {
    const r = await buildReceipt({
      tool: 'check-pdf-redaction',
      bytes: abc,
      fileName: 'Brief – draft №2.pdf',
      includeName: true,
      result: { pages_checked: 3, boxes_and_marks: 14, characters_recoverable: 0 },
      now: new Date('2026-12-07T09:30:00Z'),
      toolVersion: 'abc1234',
    });
    const bytes = await receiptPdf(r);
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-');
    const { PDFDocument } = await import('pdf-lib');
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(1);
    expect(doc.getPage(0).getSize()).toEqual({ width: 595.28, height: 841.89 });
    const text = (await pageTexts(bytes)).join('\n').replace(/\s+/g, ' ');
    expect(text).toContain(ABC_SHA256);
    expect(text).toContain('Check PDF redaction');
    expect(text).toContain('7 Dec 2026, 09:30:00 UTC');
    expect(text).toContain('Boxes and marks: 14');
    expect(text).toContain('abc1234');
    expect(text).toContain('Brief – draft ?2.pdf');
    expect(text).toContain('it is not a legal record.');
    expect(RECEIPT_FOOTER).toBe(
      'Made on your device by DocifyLab. This receipt records what the tool reported; it is not a legal record.',
    );
  });

  it('leaves the file name out when not included', async () => {
    const r = await buildReceipt({
      tool: 'redact-image',
      bytes: abc,
      fileName: 'secret-name.jpg',
      result: { regions: 2 },
    });
    const text = (await pageTexts(await receiptPdf(r))).join(' ');
    expect(text).not.toContain('secret-name');
    expect(text).not.toContain('File name');
  });
});

// ---------------------------------------------------------------- per-tool summaries

describe('check-pdf-redaction summary', () => {
  const finding = (text: string, page = 1) => ({
    page,
    reason: 'under-box' as const,
    rect: { x: 1, y: 1, width: 10, height: 10 },
    colour: '#000000',
    text,
    invisibleText: false,
  });
  const page = (
    n: number,
    findings: ReturnType<typeof finding>[],
    extra: Partial<RedactionReport['pages'][number]> = {},
  ) => ({
    page: n,
    width: 612,
    height: 792,
    charCount: 100,
    imageCount: 0,
    imageOnly: false,
    boxes: findings.length,
    findings,
    invisibleChars: 0,
    invisibleSample: '',
    offPageChars: 0,
    offPageSample: '',
    ...extra,
  });
  const report: RedactionReport = {
    pageCount: 3,
    pages: [
      page(1, [finding('John Q Secret'), finding('')]),
      page(2, [], { invisibleChars: 7, invisibleSample: 'hidden ocr' }),
      page(3, []),
    ],
    boxes: 14,
    recoverable: 1,
    backgroundText: 0,
    unappliedRedactions: 0,
    pagesWithFindings: [1],
    pagesWithoutText: [3],
    noTextLayer: false,
    other: [{ label: 'Bookmarks', detail: 'Chapter about John Q Secret' }],
  };

  it('counts pages, boxes and recoverable characters, never the text', () => {
    const s = redactionReceipt(report);
    expect(s).toEqual({
      pages_checked: 3,
      pages_without_text: 1,
      boxes_and_marks: 14,
      boxes_with_recoverable_text: 1,
      characters_recoverable: 11,
      pages_with_recoverable_text: 1,
      background_colour_text: 0,
      unapplied_redaction_marks: 0,
      invisible_characters: 7,
      off_page_characters: 0,
      other_places_listed: 1,
    });
    const json = JSON.stringify(s);
    expect(json).not.toContain('Secret');
    expect(json).not.toContain('hidden ocr');
  });
});

describe('find-personal-data-in-pdf summary', () => {
  const run = (str: string, y: number): PositionedText => ({
    str,
    x: 50,
    y,
    width: str.length * 5,
    size: 10,
  });
  const page = (n: number, lines: string[]) => ({
    page: n,
    width: 612,
    height: 792,
    items: lines.map((l, i) => run(l, 100 + i * 14)),
  });

  it('has counts per detector type and the preset, and no detected value', () => {
    const values = ['4111 1111 1111 1111', 'alex@example.com', 'GB82 WEST 1234 5698 7654 32'];
    const r = scanPages(
      [
        page(1, [`Card ${values[0]}`, `Mail ${values[1]}`]),
        page(2, [`IBAN ${values[2]}`]),
        page(3, []),
      ],
      DETECTOR_IDS,
    );
    expect(r.total).toBeGreaterThanOrEqual(3);
    const s = personalDataReceipt(r, 'uk-gdpr', true);
    expect(s).toMatchObject({
      preset: 'UK GDPR subject access request',
      partial_addresses_included: true,
      pages_checked: 2,
      pages_without_text: 1,
      items_found: r.total,
    });
    const byType = s.items_by_type as Record<string, number>;
    expect(Object.values(byType).reduce((a, b) => a + b, 0)).toBe(r.total);
    for (const t of r.byLabel) expect(byType[t.label]).toBe(t.count);
    const json = JSON.stringify(s);
    for (const v of values) {
      expect(json).not.toContain(v);
      expect(json).not.toContain(v.replace(/\s/g, ''));
      expect(json).not.toContain(v.slice(-4));
    }
    expect(json).not.toContain('example');
  });
});

describe('redact-image summary', () => {
  const original: MetadataSummary = {
    format: 'jpeg',
    exif: {
      make: 'Canon',
      model: 'EOS R5',
      date: '2026-01-02 03:04:05',
      gps: 'location',
      people: ['Artist: Jane Doe'],
      description: true,
      thumbnail: true,
    },
    xmp: true,
    iptc: false,
    comment: false,
    iccProfile: true,
    textKeys: ['Author'],
    modifiedTime: false,
    animated: false,
    extraImages: false,
  };

  it('records regions, the self-check and the kinds of metadata removed, not their values', () => {
    const s = redactImageReceipt({
      regions: 3,
      checks: [
        { status: 'ok', checked: 100, mismatched: 0, maxDiff: 2 },
        { status: 'ok', checked: 100, mismatched: 0, maxDiff: 0 },
        { status: 'too-small', checked: 0, mismatched: 0, maxDiff: 0 },
      ],
      summary: { tone: 'partial' },
      savedMetadata: [],
      original,
      format: 'jpeg',
      hashed: 'redacted copy',
    });
    expect(s).toEqual({
      file_hashed: 'redacted copy',
      regions: 3,
      regions_checked: 2,
      regions_failed: 0,
      self_check: 'passed, some regions too thin to check',
      metadata_removed: [
        'EXIF',
        'GPS location',
        'thumbnail',
        'XMP',
        'text entries',
        'colour profile',
      ],
      metadata_in_saved_copy: 'none found',
      saved_as: 'JPG',
    });
    const json = JSON.stringify(s);
    for (const v of ['Canon', 'EOS', 'Jane', '2026-01-02', 'Author']) expect(json).not.toContain(v);
  });

  it('says when the check failed', () => {
    const s = redactImageReceipt({
      regions: 1,
      checks: [{ status: 'mismatch', checked: 100, mismatched: 5, maxDiff: 90 }],
      summary: { tone: 'fail' },
      savedMetadata: ['EXIF'],
      original: { ...original, exif: undefined, xmp: false, iccProfile: false, textKeys: [] },
      format: 'png',
      hashed: 'original',
    });
    expect(s).toMatchObject({
      self_check: 'failed',
      regions_failed: 1,
      metadata_removed: [],
      metadata_in_saved_copy: ['EXIF'],
      file_hashed: 'original',
      saved_as: 'PNG',
    });
  });
});

describe('check-if-pdf-was-edited summary', () => {
  it('counts saves and signals by strength', () => {
    const signal = (strength: string, title: string) => ({
      kind: 'later-save',
      strength,
      title,
      detail: 'd',
      where: 'w',
    });
    const r = {
      fileSize: 1000,
      pageCount: 2,
      linearized: false,
      encrypted: false,
      revisions: [{}, {}, {}],
      signatures: [{}],
      metadata: {
        info: { producer: 'Secret Producer 9', creator: null, created: null, modified: null },
        xmp: null,
        id: null,
      },
      signals: [
        signal('strong', 'Save 2 changed page 1'),
        signal('check', 'Fonts'),
        signal('check', 'x'),
        signal('common', 'Producer Secret Producer 9'),
      ],
      retype: [],
      annotationsOverText: [],
      noTextLayer: false,
      notes: [],
    } as unknown as EditReport;
    const s = editCheckReceipt(r);
    expect(s).toEqual({
      pages: 2,
      saves: 3,
      signals: 4,
      signals_strong: 1,
      signals_worth_checking: 2,
      signals_common: 1,
      signatures: 1,
      text_layer: true,
      unreadable_parts: 0,
    });
    expect(JSON.stringify(s)).not.toContain('Secret');
  });
});

describe('verify-pdf-signature summary', () => {
  it('counts signatures by status and says whether the file changed after signing', () => {
    const sig = (status: string, wholeFile: boolean, pageContent: string[] = []) => ({
      status,
      name: 'Dr Alice Signer',
      reason: 'Approval',
      certificates: [{ name: 'Alice Signer CA' }],
      coverage: { wholeFile, later: wholeFile ? [] : [{ pageContent, pagesAdded: 0 }] },
    });
    const r = {
      fileBytes: 1,
      revisions: 3,
      encrypted: false,
      signatures: [
        sig('intact', false, ['Page 1: content stream replaced']),
        sig('broken', true),
        sig('unverified', true),
      ],
      emptyFields: ['Signature2'],
    } as unknown as SignatureReport;
    const s = signatureReceipt(r);
    expect(s).toEqual({
      signatures: 3,
      intact: 1,
      broken: 1,
      could_not_verify: 1,
      changed_after_signing: true,
      page_content_changed_after_signing: true,
      unsigned_signature_fields: 1,
      revisions: 3,
    });
    expect(JSON.stringify(s)).not.toContain('Alice');
    const none = signatureReceipt({
      fileBytes: 1,
      revisions: 1,
      encrypted: false,
      signatures: [],
      emptyFields: [],
    });
    expect(none).toMatchObject({ signatures: 0, changed_after_signing: false });
  });
});

describe('pdf-accessibility-checker summary', () => {
  it('has the counts and the ids of failed checks', () => {
    const f = (id: string, result: string) => ({
      id,
      result,
      title: `T ${id}`,
      detail: 'Page 3: Figure “Quarterly salaries of Bob”',
      items: ['Bob'],
      pages: [3],
      count: 1,
    });
    const r = {
      pageCount: 4,
      tagged: true,
      findings: [
        f('doc-title', 'failed'),
        f('figure-alt', 'failed'),
        f('lang', 'passed'),
        f('reading-order', 'review'),
        f('tables', 'na'),
      ],
      readingOrder: [{ n: 1, type: 'P', page: 1, text: 'Bob earns' }],
      counts: { failed: 2, passed: 1, review: 1, na: 1 },
    } as unknown as AccessibilityReport;
    const s = accessibilityReceipt(r);
    expect(s).toEqual({
      pages: 4,
      tagged: true,
      failed: 2,
      to_review: 1,
      passed: 1,
      not_applicable: 1,
      failed_checks: ['doc-title', 'figure-alt'],
    });
    expect(JSON.stringify(s)).not.toContain('Bob');
  });
});

describe('every summary is a valid receipt result', () => {
  it('passes the import check', async () => {
    const results = [
      {
        pages: 1,
        failed_checks: ['a'],
        items_by_type: { Email: 1 },
        metadata_in_saved_copy: 'none found',
        tagged: false,
      },
    ];
    for (const result of results) {
      const r = await buildReceipt({
        tool: 'pdf-accessibility-checker',
        bytes: abc,
        fileName: 'a.pdf',
        result,
      });
      expect(checkReceipt(r).ok).toBe(true);
      expect(strings(r.result)).not.toContain('a.pdf');
    }
  });
});
