import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { PdfEngineError } from '../pdf/errors.ts';
import {
  appendUpdate,
  basePdf,
  fillSignature,
  formFill,
  M,
  makeCert,
  makeCms,
  makeKey,
  makeTimestampToken,
  pageEdit,
  rsaChain,
  rsaSigned,
  SIGNED_AT,
  selfSigned,
  setIssuer,
  sigDict,
  T0,
  T1,
  timestampAttribute,
} from './test-fixtures.ts';
import {
  STATUS_BROKEN_BYTES,
  STATUS_BROKEN_SIGNATURE,
  STATUS_INTACT,
  verifyPdfSignatures,
} from './verify.ts';

const latin1 = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 0xff);
const text = (b: Uint8Array) => new TextDecoder('latin1').decode(b);

function selfSignedPdf(kind: 'ec256' | 'ec384' | 'pss' | 'ed25519', cn: string) {
  const cert = selfSigned(kind, cn);
  return fillSignature(basePdf({ m: M }), (ranges) =>
    makeCms({ signer: cert, detached: ranges, signingTime: SIGNED_AT }),
  );
}

describe('verifyPdfSignatures: intact signatures', () => {
  it('reports an intact RSA PKCS #1 v1.5 SHA-256 signature with its chain', async () => {
    const r = await verifyPdfSignatures(rsaSigned());
    expect(r.signatures).toHaveLength(1);
    const s = r.signatures[0]!;
    expect(s.status).toBe('intact');
    expect(s.statusLine).toBe(STATUS_INTACT);
    expect(s.kind).toBe('approval');
    expect(s.field).toBe('Signature1');
    expect(s.subFilter).toBe('adbe.pkcs7.detached');
    expect([s.name, s.reason, s.location]).toEqual([
      'Jane Example',
      'I accept this offer',
      'London',
    ]);
    expect(s.signingTime).toEqual({ iso: '2026-11-30T14:05:09.000Z', source: 'signed attribute' });
    expect(s.digestAlgorithm).toBe('SHA-256');
    expect(s.signatureAlgorithm).toBe('RSA (PKCS #1 v1.5)');
    expect(s.coverage).toMatchObject({ wholeFile: true, revision: 1, revisions: 1, later: [] });
    expect(s.steps.map((x) => [x.step, x.outcome])).toEqual([
      ['byte-range', 'pass'],
      ['digest', 'pass'],
      ['message-digest', 'pass'],
      ['signature', 'pass'],
      ['chain', 'pass'],
    ]);
    const signer = s.certificates[s.signer!]!;
    expect(signer).toMatchObject({
      name: 'Jane Example',
      subject:
        'CN=Jane Example, O=Example Ltd, OU=People Team, C=GB, emailAddress=jane@example.com',
      issuer: 'CN=Example Test CA, O=Example Trust Services, C=GB',
      serial: '1A:2B:3C',
      key: 'RSA 2048-bit',
      keyUsage: ['digital signature', 'non-repudiation'],
      selfSigned: false,
      link: 'intact',
      atSigningTime: 'within',
    });
    const ca = s.certificates[s.chain[1]!]!;
    expect(ca).toMatchObject({
      name: 'Example Test CA',
      selfSigned: true,
      link: 'intact',
      keyUsage: ['certificate signing', 'CRL signing'],
    });
    expect(s.chain).toHaveLength(2);
    expect(signer.sha256).toMatch(/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
    expect(s.contentsUsed! < s.contentsBytes!).toBe(true);
  });

  it('verifies ECDSA P-256 and P-384 signatures', async () => {
    for (const [kind, key] of [
      ['ec256', 'EC P-256'],
      ['ec384', 'EC P-384'],
    ] as const) {
      const s = (await verifyPdfSignatures(selfSignedPdf(kind, 'EC Signer'))).signatures[0]!;
      expect(s.statusLine).toBe(STATUS_INTACT);
      expect(s.certificates[0]).toMatchObject({ key, selfSigned: true, link: 'intact' });
    }
  });

  it('verifies an RSA-PSS signature, reading hash and salt length from the parameters', async () => {
    const s = (await verifyPdfSignatures(selfSignedPdf('pss', 'PSS Signer'))).signatures[0]!;
    expect(s.signatureAlgorithm).toBe('RSA-PSS');
    expect(s.statusLine).toBe(STATUS_INTACT);
  });

  it('verifies Ed25519 where the runtime supports it, and says so where it does not', async () => {
    const s = (await verifyPdfSignatures(selfSignedPdf('ed25519', 'Ed Signer'))).signatures[0]!;
    expect([
      STATUS_INTACT,
      "Couldn't verify: the algorithm Ed25519 is not supported in this browser",
    ]).toContain(s.statusLine);
  });

  it('reads BER indefinite-length SignedData and a signer identified by key id', async () => {
    const s = (await verifyPdfSignatures(rsaSigned({}, { indefinite: true, bySki: true })))
      .signatures[0]!;
    expect(s.statusLine).toBe(STATUS_INTACT);
  });

  it('verifies a signature with no signed attributes (signature over the bytes)', async () => {
    const s = (await verifyPdfSignatures(rsaSigned({}, { noSignedAttrs: true }))).signatures[0]!;
    expect(s.statusLine).toBe(STATUS_INTACT);
    expect(s.signingTime?.source).toBe('signature dictionary');
    expect(s.steps.some((x) => x.step === 'message-digest')).toBe(false);
  });

  it('verifies adbe.pkcs7.sha1: the content is the SHA-1 of the byte ranges', async () => {
    const { ca, signer } = rsaChain();
    const pdf = fillSignature(basePdf({ subFilter: 'adbe.pkcs7.sha1' }), (ranges) => {
      const h = createHash('sha1');
      for (const r of ranges) h.update(r);
      return makeCms({ signer, chain: [ca], eContent: new Uint8Array(h.digest()), hash: 'sha1' });
    });
    const s = (await verifyPdfSignatures(pdf)).signatures[0]!;
    expect(s.statusLine).toBe(STATUS_INTACT);
    expect(s.digestAlgorithm).toBe('SHA-1');
  });
});

describe('verifyPdfSignatures: broken and unverifiable', () => {
  it('reports a broken signature when one byte inside the signed range changes', async () => {
    const pdf = rsaSigned();
    const at = text(pdf).indexOf('Offer of employment');
    pdf[at] = 'X'.charCodeAt(0);
    const s = (await verifyPdfSignatures(pdf)).signatures[0]!;
    expect(s.status).toBe('broken');
    expect(s.statusLine).toBe(STATUS_BROKEN_BYTES);
    expect(s.steps.find((x) => x.step === 'message-digest')?.outcome).toBe('fail');
  });

  it('reports a broken signature value when the signed attributes were signed by another key', async () => {
    const { ca, signer } = rsaChain();
    const other = makeCert({
      subject: [['CN', 'Jane Example']],
      key: makeKey('rsa', 3),
      serial: 9,
      notBefore: T0,
      notAfter: T1,
    });
    // Signed by `other`, but carrying (and naming) Jane's certificate.
    const forged = setIssuer({ ...signer, key: other.key }, ca);
    const pdf = fillSignature(basePdf(), (ranges) =>
      makeCms({ signer: forged, chain: [ca], detached: ranges, signingTime: SIGNED_AT }),
    );
    const s = (await verifyPdfSignatures(pdf)).signatures[0]!;
    expect(s.statusLine).toBe(STATUS_BROKEN_SIGNATURE);
  });

  it('flags a malformed byte range', async () => {
    const pdf = rsaSigned();
    const s0 = text(pdf);
    const m = s0.match(/\/ByteRange \[0 (\d+) (\d+) (\d+)\]/)!;
    const wrong = `/ByteRange [0 ${Number(m[1]) + 2} ${m[2]} ${m[3]}]`.padEnd(m[0].length, ' ');
    const bad = latin1(s0.replace(m[0], wrong.slice(0, m[0].length)));
    const s = (await verifyPdfSignatures(bad)).signatures[0]!;
    expect(s.status).toBe('unverified');
    expect(s.statusLine).toBe(
      "Couldn't verify: the gap between the byte ranges isn't exactly the /Contents value",
    );

    const notZero = latin1(s0.replace('/ByteRange [0 ', '/ByteRange [1 '));
    expect((await verifyPdfSignatures(notZero)).signatures[0]!.statusLine).toBe(
      "Couldn't verify: the byte range doesn't start at the beginning of the file",
    );
  });

  it('reports truncated /Contents as cut short', async () => {
    const { ca, signer } = rsaChain();
    const pdf = fillSignature(basePdf(), (ranges) =>
      makeCms({ signer, chain: [ca], detached: ranges }).subarray(0, 900),
    );
    const s = (await verifyPdfSignatures(pdf)).signatures[0]!;
    expect(s.status).toBe('unverified');
    expect(s.statusLine).toMatch(/^Couldn't verify: the signature data in \/Contents is cut short/);
  });

  it('reports an empty, never-signed /Contents', async () => {
    const pdf = fillSignature(basePdf(), () => new Uint8Array(0));
    expect((await verifyPdfSignatures(pdf)).signatures[0]!.statusLine).toBe(
      "Couldn't verify: the /Contents value is empty: the signature field was prepared but never signed",
    );
  });

  it('reports the legacy adbe.x509.rsa_sha1 format and unknown formats as unsupported', async () => {
    const legacy = rsaSigned({ subFilter: 'adbe.x509.rsa_sha1' });
    expect((await verifyPdfSignatures(legacy)).signatures[0]!.statusLine).toBe(
      "Couldn't verify: adbe.x509.rsa_sha1 is a legacy signature format this tool does not support",
    );
    const other = rsaSigned({ subFilter: 'x.example.custom' });
    expect((await verifyPdfSignatures(other)).signatures[0]!.statusLine).toBe(
      "Couldn't verify: the signature format x.example.custom is not supported",
    );
  });

  it('names the signing time outside the certificate validity', async () => {
    const { ca, signer } = rsaChain();
    const pdf = fillSignature(basePdf(), (ranges) =>
      makeCms({
        signer,
        chain: [ca],
        detached: ranges,
        signingTime: new Date('2029-03-01T00:00:00Z'),
      }),
    );
    const s = (await verifyPdfSignatures(pdf)).signatures[0]!;
    expect(s.certificates[s.signer!]!.atSigningTime).toBe('after');
  });

  it('says when the signer certificate is missing', async () => {
    const { ca, signer } = rsaChain();
    // Names Jane as the signer but carries only the CA's certificate.
    const onlyCa = setIssuer({ ...signer, der: ca.der }, ca);
    const pdf = fillSignature(basePdf(), (ranges) => makeCms({ signer: onlyCa, detached: ranges }));
    expect((await verifyPdfSignatures(pdf)).signatures[0]!.statusLine).toBe(
      "Couldn't verify: the signer's certificate isn't included in the signature",
    );
  });
});

describe('verifyPdfSignatures: coverage and later revisions', () => {
  it('lists a later form-fill revision without flagging page content', async () => {
    const s = (await verifyPdfSignatures(formFill(rsaSigned()))).signatures[0]!;
    expect(s.statusLine).toBe(STATUS_INTACT);
    expect(s.coverage).toMatchObject({ wholeFile: false, revision: 1, revisions: 2 });
    expect(s.coverage!.later).toEqual([
      expect.objectContaining({
        revision: 2,
        formFields: 1,
        pageContent: [],
        annotations: 0,
        signatures: 0,
      }),
    ]);
  });

  it('flags a later revision that replaces page content', async () => {
    const s = (await verifyPdfSignatures(pageEdit(rsaSigned()))).signatures[0]!;
    expect(s.statusLine).toBe(STATUS_INTACT);
    expect(s.coverage!.later[0]!.pageContent).toEqual(['Page 1: content stream replaced']);
  });

  it('classifies annotations, new pages and page dictionary changes', async () => {
    const pdf = appendUpdate(rsaSigned(), [
      {
        num: 8,
        body: '<< /Type /Annot /Subtype /Text /Rect [0 0 10 10] /Contents (Looks fine) >>',
      },
      {
        num: 3,
        body: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 6 0 R /Resources << >> /Annots [4 0 R 7 0 R 8 0 R] >>',
      },
    ]);
    const later = (await verifyPdfSignatures(pdf)).signatures[0]!.coverage!.later[0]!;
    expect(later).toMatchObject({ annotations: 1, pageContent: [], other: 0 });

    const rotated = appendUpdate(rsaSigned(), [
      {
        num: 3,
        body: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Rotate 90 /Contents 6 0 R /Resources << >> /Annots [4 0 R 7 0 R] >>',
      },
    ]);
    expect(
      (await verifyPdfSignatures(rotated)).signatures[0]!.coverage!.later[0]!.pageContent,
    ).toEqual(['Page 1: page settings or resources changed']);

    const added = appendUpdate(rsaSigned(), [
      { num: 2, body: '<< /Type /Pages /Kids [3 0 R 9 0 R] /Count 2 >>' },
      { num: 9, body: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 6 0 R >>' },
    ]);
    const a = (await verifyPdfSignatures(added)).signatures[0]!.coverage!.later[0]!;
    expect(a.pagesAdded).toBe(1);
    expect(a.pageContent).toEqual(['Pages added, removed or reordered']);
  });

  it('checks two signatures, each covering its own revision', async () => {
    const first = rsaSigned();
    const second = appendUpdate(first, [
      {
        num: 1,
        body: '<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [4 0 R 7 0 R 8 0 R] /SigFlags 3 >> >>',
      },
      {
        num: 3,
        body: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 6 0 R /Resources << >> /Annots [4 0 R 7 0 R 8 0 R] >>',
      },
      {
        num: 8,
        body: '<< /Type /Annot /Subtype /Widget /FT /Sig /T (Signature2) /V 9 0 R /Rect [0 0 0 0] /P 3 0 R >>',
      },
      {
        num: 9,
        body: sigDict({
          m: 'D:20261201090000Z',
          name: 'Sam Manager',
          subFilter: 'ETSI.CAdES.detached',
        }),
      },
    ]);
    const cert = selfSigned('ec256', 'Sam Manager');
    const pdf = fillSignature(second, (ranges) => makeCms({ signer: cert, detached: ranges }));
    const r = await verifyPdfSignatures(pdf);
    expect(
      r.signatures.map((s) => [
        s.index,
        s.field,
        s.statusLine,
        s.coverage!.revision,
        s.coverage!.wholeFile,
      ]),
    ).toEqual([
      [1, 'Signature1', STATUS_INTACT, 1, false],
      [2, 'Signature2', STATUS_INTACT, 2, true],
    ]);
    expect(r.signatures[0]!.coverage!.later[0]).toMatchObject({
      signatures: 1,
      formFields: 1,
      pageContent: [],
      other: 0,
    });
  });
});

describe('verifyPdfSignatures: timestamps', () => {
  const tsa = () =>
    makeCert({
      subject: [
        ['CN', 'Example TSA'],
        ['O', 'Example Time Ltd'],
      ],
      key: makeKey('ec256'),
      serial: 77,
      notBefore: T0,
      notAfter: T1,
    });

  it('checks a signature timestamp: imprint of the signature value and the TSA signature', async () => {
    const authority = tsa();
    const pdf = rsaSigned(
      {},
      {
        unsigned: (sig) => [
          timestampAttribute(
            makeTimestampToken({
              tsa: authority,
              imprintOf: [sig],
              genTime: new Date('2026-11-30T14:05:12Z'),
            }),
          ),
        ],
      },
    );
    const s = (await verifyPdfSignatures(pdf)).signatures[0]!;
    expect(s.statusLine).toBe(STATUS_INTACT);
    expect(s.timestamp).toMatchObject({
      genTime: '2026-11-30T14:05:12.000Z',
      policy: '1.2.3.4.1',
      tsa: 'CN=Example TSA, O=Example Time Ltd',
      hash: 'SHA-256',
      imprint: 'matches',
      token: 'intact',
    });
    expect(s.steps.at(-1)).toMatchObject({ step: 'timestamp', outcome: 'pass' });
  });

  it('notices a timestamp that belongs to a different signature', async () => {
    const authority = tsa();
    const pdf = rsaSigned(
      {},
      {
        unsigned: () => [
          timestampAttribute(
            makeTimestampToken({
              tsa: authority,
              imprintOf: [new Uint8Array([1, 2, 3])],
              genTime: T0,
            }),
          ),
        ],
      },
    );
    const s = (await verifyPdfSignatures(pdf)).signatures[0]!;
    expect(s.timestamp?.imprint).toBe('differs');
  });

  it('checks a document timestamp (ETSI.RFC3161) against the byte ranges', async () => {
    const authority = tsa();
    const signed = rsaSigned();
    const withTs = appendUpdate(signed, [
      {
        num: 1,
        body: '<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [4 0 R 7 0 R 8 0 R] /SigFlags 3 >> >>',
      },
      {
        num: 8,
        body: '<< /Type /Annot /Subtype /Widget /FT /Sig /T (Timestamp1) /V 9 0 R /Rect [0 0 0 0] /P 3 0 R >>',
      },
      { num: 9, body: sigDict({ type: 'DocTimeStamp', subFilter: 'ETSI.RFC3161' }) },
    ]);
    const pdf = fillSignature(withTs, (ranges) =>
      makeTimestampToken({
        tsa: authority,
        imprintOf: ranges,
        genTime: new Date('2026-12-01T10:00:00Z'),
      }),
    );
    const r = await verifyPdfSignatures(pdf);
    const ts = r.signatures[1]!;
    expect(ts.kind).toBe('timestamp');
    expect(ts.statusLine).toBe(STATUS_INTACT);
    expect(ts.signingTime).toEqual({ iso: '2026-12-01T10:00:00.000Z', source: 'timestamp token' });
    expect(ts.timestamp).toMatchObject({ imprint: 'matches', token: 'intact' });
    expect(r.signatures[0]!.coverage!.later[0]).toMatchObject({ timestamps: 1, pageContent: [] });

    // A changed byte breaks the imprint.
    const tampered = pdf.slice();
    tampered[text(tampered).indexOf('Offer of employment')] = 0x58;
    const t2 = (await verifyPdfSignatures(tampered)).signatures[1]!;
    expect(t2.statusLine).toBe(STATUS_BROKEN_BYTES);
    expect(t2.steps.find((x) => x.step === 'digest')?.outcome).toBe('fail');
  });
});

describe('verifyPdfSignatures: certification (DocMDP)', () => {
  it('reports P=1 and flags a later form fill as beyond what it allows', async () => {
    const r = await verifyPdfSignatures(formFill(rsaSigned({ docMdp: 1 })));
    const s = r.signatures[0]!;
    expect(s.kind).toBe('certification');
    expect(s.docMdp).toEqual({ p: 1, later: 'beyond', beyond: ['form field values'] });
  });

  it('accepts a form fill under P=2 and flags page content under any level', async () => {
    expect(
      (await verifyPdfSignatures(formFill(rsaSigned({ docMdp: 2 })))).signatures[0]!.docMdp,
    ).toEqual({ p: 2, later: 'fit', beyond: [] });
    expect(
      (await verifyPdfSignatures(pageEdit(rsaSigned({ docMdp: 3 })))).signatures[0]!.docMdp,
    ).toEqual({
      p: 3,
      later: 'beyond',
      beyond: ['page content'],
    });
    expect((await verifyPdfSignatures(rsaSigned({ docMdp: 1 }))).signatures[0]!.docMdp).toEqual({
      p: 1,
      later: 'none',
      beyond: [],
    });
  });
});

describe('verifyPdfSignatures: file-level findings', () => {
  it('lists empty signature fields and DSS counts', async () => {
    const pdf = appendUpdate(rsaSigned(), [
      {
        num: 1,
        body: '<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [4 0 R 7 0 R 8 0 R] /SigFlags 3 >> /DSS 10 0 R >>',
      },
      {
        num: 8,
        body: '<< /Type /Annot /Subtype /Widget /FT /Sig /T (Witness) /Rect [0 0 0 0] /P 3 0 R >>',
      },
      { num: 10, body: '<< /Type /DSS /Certs [11 0 R 12 0 R] /OCSPs [13 0 R] /CRLs [] >>' },
    ]);
    const r = await verifyPdfSignatures(pdf);
    expect(r.emptyFields).toEqual(['Witness']);
    expect(r.dss).toEqual({ certs: 2, crls: 0, ocsps: 1, vri: 0 });
    expect(r.signatures[0]!.coverage!.later[0]).toMatchObject({
      dss: true,
      formFields: 1,
      other: 0,
    });
  });

  it('checks signatures in an encrypted file without the password, and hides the encrypted strings', async () => {
    const { ca, signer } = rsaChain();
    const pdf = fillSignature(basePdf({ m: M, reason: 'x' }, { encrypt: true }), (ranges) =>
      makeCms({ signer, chain: [ca], detached: ranges, signingTime: SIGNED_AT }),
    );
    const r = await verifyPdfSignatures(pdf, {
      decrypt: async () => {
        throw new PdfEngineError('PASSWORD_REQUIRED', 'needs a password');
      },
    });
    expect(r.encrypted).toBe(true);
    expect(r.passwordNote).toMatch(/checked without the password/);
    const s = r.signatures[0]!;
    expect(s.statusLine).toBe(STATUS_INTACT);
    expect(s.stringsEncrypted).toBe(true);
    expect(s.reason).toBeUndefined();

    await expect(
      verifyPdfSignatures(pdf, {
        password: 'nope',
        decrypt: async () => {
          throw new PdfEngineError('WRONG_PASSWORD', 'wrong');
        },
      }),
    ).rejects.toThrow('wrong');
  });

  it('returns no signatures for an unsigned PDF', async () => {
    const r = await verifyPdfSignatures(
      latin1(
        '%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n',
      ),
    );
    expect(r.signatures).toEqual([]);
    expect(r.revisions).toBe(1);
  });
});

describe('engine bridge', () => {
  it('exposes verifySignatures on the PDF engine, with progress', async () => {
    const { createPdfEngine } = await import('../pdf/index.ts');
    const progress: string[] = [];
    const r = await createPdfEngine().verifySignatures(rsaSigned(), {}, (_d, _t, label) => progress.push(label));
    expect(r.signatures[0]!.statusLine).toBe(STATUS_INTACT);
    expect(progress).toEqual(['Signature 1 of 1', 'Done']);
  });
});
