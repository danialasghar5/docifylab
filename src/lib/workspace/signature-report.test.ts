import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import type { RevisionChange } from '../signature/changes';
import { formFill, pageEdit, rsaSigned } from '../signature/test-fixtures';
import { type SignatureReport, verifyPdfSignatures } from '../signature/verify';
import {
  changeLine,
  docMdpLine,
  formatTime,
  headline,
  reportText,
  TRUST_HOW,
  TRUST_NOTE,
} from './signature-report';

const WHEN = new Date('2026-12-07T10:00:00Z');

/** The lines the page's worked example quotes, in order. */
const WORKED_EXAMPLE = [
  'Signature intact: the signed bytes match the signature',
  'Signing time: 30 Nov 2026, 14:05:09 UTC (from the signed attributes).',
  'Covers revision 1 of 3: the file was changed after signing.',
  'Revision 2: 1 form field changed. No page content changed.',
  'Revision 3: page content changed (Page 1: content stream replaced).',
  'Certificate chain: Jane Example → Example Test CA (self-signed).',
  '  Byte range (ok): Signed bytes 0–548 and 12551–13121; the gap is exactly the /Contents value (12,002 bytes).',
];

const BROKEN_LINE = 'Signature broken: the signed bytes have changed';

describe('worked example (quoted on the page)', () => {
  it('uses the warning tone when page content changed after an intact signature', async () => {
    const h = headline(await verifyPdfSignatures(pageEdit(formFill(rsaSigned()))));
    expect(h.text).toBe('1 signature found: 1 intact.');
    expect(h.tone).toBe('unverified');
    expect(headline(await verifyPdfSignatures(formFill(rsaSigned()))).tone).toBe('intact');
  });

  it('produces the quoted lines for the offer letter: signed, form filled, then page edited', async () => {
    const r = await verifyPdfSignatures(pageEdit(formFill(rsaSigned())));
    const lines = reportText(r, 'offer-letter.pdf', WHEN).split('\n');
    let at = -1;
    for (const l of WORKED_EXAMPLE) {
      const i = lines.indexOf(l, at + 1);
      expect(i, l).toBeGreaterThan(at);
      at = i;
    }
    expect(headline(r).text).toBe('1 signature found: 1 intact.');
  });

  it('produces the broken line when a byte of the signed text changes', async () => {
    const pdf = rsaSigned();
    pdf[new TextDecoder('latin1').decode(pdf).indexOf('Offer of employment')] = 0x58;
    const r = await verifyPdfSignatures(pdf);
    expect(reportText(r, 'x.pdf', WHEN).split('\n')).toContain(BROKEN_LINE);
    expect(headline(r)).toMatchObject({ tone: 'broken', text: '1 signature found: 1 broken.' });
  });

  it('is quoted word for word in the page content', () => {
    const page = parse(
      readFileSync(
        new URL('../../content/tools/verify-pdf-signature.yaml', import.meta.url),
        'utf8',
      ),
    );
    const all = JSON.stringify(page);
    for (const l of [...WORKED_EXAMPLE, BROKEN_LINE, TRUST_NOTE])
      expect(all, l).toContain(JSON.stringify(l.trim()).slice(1, -1));
  });
});

describe('wording', () => {
  const base: RevisionChange = {
    revision: 2,
    objects: 3,
    signatures: 0,
    timestamps: 0,
    dss: false,
    formFields: 0,
    annotations: 0,
    pagesAdded: 0,
    pageContent: [],
    metadata: false,
    other: 0,
    unread: 0,
  };

  it('describes later revisions', () => {
    expect(changeLine({ ...base, signatures: 1, formFields: 1 })).toBe(
      'Revision 2: 1 new signature, 1 form field changed. No page content changed.',
    );
    expect(changeLine({ ...base, dss: true, timestamps: 1 })).toBe(
      'Revision 2: 1 document timestamp, validation data (DSS) added. No page content changed.',
    );
    expect(changeLine({ ...base, annotations: 2, pageContent: ['Page 2: image replaced'] })).toBe(
      'Revision 2: page content changed (Page 2: image replaced); also 2 comments or annotations added or changed.',
    );
    expect(changeLine(base)).toBe(
      'Revision 2: no changes this tool recognises. No page content changed.',
    );
  });

  it('describes certification levels', () => {
    const s = {
      docMdp: { p: 1 as const, later: 'beyond' as const, beyond: ['form field values'] },
    };
    expect(docMdpLine(s as never)).toBe(
      'Certification level P=1: allows no changes after certifying. Later changes go beyond them: form field values.',
    );
  });

  it('formats times in UTC', () => {
    expect(formatTime('2026-03-04T05:06:07.000Z')).toBe('4 Mar 2026, 05:06:07 UTC');
  });

  it('explains when there are no signatures, without calling the document anything', () => {
    const r: SignatureReport = {
      fileBytes: 10,
      revisions: 1,
      encrypted: false,
      signatures: [],
      emptyFields: ['Sign here'],
    };
    const h = headline(r);
    expect(h.tone).toBe('none');
    expect(h.text).toBe('No digital signatures found in this PDF.');
    expect(h.details[0]).toBe('1 signature field has not been signed: Sign here.');
  });

  it('never claims trust or validity', async () => {
    const r = await verifyPdfSignatures(pageEdit(formFill(rsaSigned())));
    const full = reportText(r, 'x.pdf', WHEN);
    expect(full).toContain(TRUST_NOTE);
    // The trust notes name trust lists; everything else must not use trust or validity words.
    const t = full.replace(TRUST_NOTE, '').replace(TRUST_HOW, '');
    expect(t).not.toMatch(/\b(trusted|valid signature|genuine|authentic|safe)\b/i);
  });
});
