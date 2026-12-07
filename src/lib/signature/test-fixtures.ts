/**
 * Builds signed PDFs for the tests, in memory: keys from node:crypto, certificates and CMS
 * SignedData from a small DER encoder, and PDFs written as text with an exact byte range.
 * Not imported by production code. Keys are random per run; names, serials and dates are fixed,
 * so every line of the report the tests quote is stable.
 */
import {
  constants,
  createHash,
  createPublicKey,
  generateKeyPairSync,
  type KeyObject,
  sign as nodeSign,
} from 'node:crypto';
import { concat, tlv } from './der.ts';

// ---------------------------------------------------------------- DER encoder

const ascii = (s: string) => new TextEncoder().encode(s);
export const der = {
  seq: (...xs: Uint8Array[]) => tlv(0x30, concat(xs)),
  set: (...xs: Uint8Array[]) => tlv(0x31, concat(xs)),
  int(n: number | bigint): Uint8Array {
    let v = BigInt(n);
    const out: number[] = [];
    do {
      out.unshift(Number(v & 0xffn));
      v >>= 8n;
    } while (v > 0n);
    if (out[0]! & 0x80) out.unshift(0);
    return tlv(0x02, Uint8Array.from(out));
  },
  oid(s: string): Uint8Array {
    const p = s.split('.').map(Number);
    const out: number[] = [p[0]! * 40 + p[1]!];
    for (const n of p.slice(2)) {
      const b: number[] = [n & 0x7f];
      for (let v = Math.floor(n / 128); v > 0; v = Math.floor(v / 128))
        b.unshift((v & 0x7f) | 0x80);
      out.push(...b);
    }
    return tlv(0x06, Uint8Array.from(out));
  },
  null: () => Uint8Array.of(0x05, 0x00),
  bool: (b: boolean) => Uint8Array.of(0x01, 0x01, b ? 0xff : 0),
  octet: (b: Uint8Array) => tlv(0x04, b),
  bits: (b: Uint8Array, unused = 0) => tlv(0x03, concat([Uint8Array.of(unused), b])),
  utf8: (s: string) => tlv(0x0c, new TextEncoder().encode(s)),
  printable: (s: string) => tlv(0x13, ascii(s)),
  ia5: (s: string) => tlv(0x16, ascii(s)),
  utc(d: Date): Uint8Array {
    return tlv(0x17, ascii(`${d.toISOString().slice(2, 19).replace(/[-T:]/g, '')}Z`));
  },
  gen(d: Date): Uint8Array {
    return tlv(0x18, ascii(`${d.toISOString().slice(0, 19).replace(/[-T:]/g, '')}Z`));
  },
  ctx: (n: number, body: Uint8Array, constructed = true) =>
    tlv((constructed ? 0xa0 : 0x80) | n, body),
  /** BER indefinite length: id 0x80 contents 00 00. */
  indef: (id: number, ...xs: Uint8Array[]) =>
    concat([Uint8Array.of(id, 0x80), ...xs, Uint8Array.of(0, 0)]),
};

export const OIDS = {
  sha1: '1.3.14.3.2.26',
  sha256: '2.16.840.1.101.3.4.2.1',
  sha384: '2.16.840.1.101.3.4.2.2',
  sha256Rsa: '1.2.840.113549.1.1.11',
  rsaPss: '1.2.840.113549.1.1.10',
  mgf1: '1.2.840.113549.1.1.8',
  ecdsaSha256: '1.2.840.10045.4.3.2',
  ecdsaSha384: '1.2.840.10045.4.3.3',
  signedData: '1.2.840.113549.1.7.2',
  data: '1.2.840.113549.1.7.1',
  tstInfo: '1.2.840.113549.1.9.16.1.4',
  contentType: '1.2.840.113549.1.9.3',
  messageDigest: '1.2.840.113549.1.9.4',
  signingTime: '1.2.840.113549.1.9.5',
  tsToken: '1.2.840.113549.1.9.16.2.14',
};

const NAME_OIDS: Record<string, string> = {
  CN: '2.5.4.3',
  O: '2.5.4.10',
  OU: '2.5.4.11',
  C: '2.5.4.6',
  emailAddress: '1.2.840.113549.1.9.1',
};

export function name(attrs: [string, string][]): Uint8Array {
  return der.seq(
    ...attrs.map(([k, v]) =>
      der.set(
        der.seq(
          der.oid(NAME_OIDS[k]!),
          k === 'C' ? der.printable(v) : k === 'emailAddress' ? der.ia5(v) : der.utf8(v),
        ),
      ),
    ),
  );
}

// ---------------------------------------------------------------- keys

export type KeyKind = 'rsa' | 'pss' | 'ec256' | 'ec384' | 'ed25519';

export interface TestKey {
  kind: KeyKind;
  privateKey: KeyObject;
  spki: Uint8Array;
  /** Signature AlgorithmIdentifier this key signs with. */
  alg: Uint8Array;
  hash: 'sha256' | 'sha384';
  sign(data: Uint8Array): Uint8Array;
}

const pssParams = (hashOid: string, salt: number) =>
  der.seq(
    der.ctx(0, der.seq(der.oid(hashOid), der.null())),
    der.ctx(1, der.seq(der.oid(OIDS.mgf1), der.seq(der.oid(hashOid), der.null()))),
    der.ctx(2, der.int(salt)),
  );

const rsaPool: KeyObject[] = [];
/** RSA keys are slow to make; a small pool is reused across fixtures in one run. */
function rsaPrivate(i: number): KeyObject {
  while (rsaPool.length <= i)
    rsaPool.push(generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey);
  return rsaPool[i]!;
}

export function makeKey(kind: KeyKind, slot = 0): TestKey {
  if (kind === 'rsa' || kind === 'pss') {
    const privateKey = rsaPrivate(slot);
    const spki = createPublic(privateKey);
    if (kind === 'rsa')
      return {
        kind,
        privateKey,
        spki,
        hash: 'sha256',
        alg: der.seq(der.oid(OIDS.sha256Rsa), der.null()),
        sign: (d) => new Uint8Array(nodeSign('sha256', d, privateKey)),
      };
    return {
      kind,
      privateKey,
      spki,
      hash: 'sha256',
      alg: der.seq(der.oid(OIDS.rsaPss), pssParams(OIDS.sha256, 32)),
      sign: (d) =>
        new Uint8Array(
          nodeSign('sha256', d, {
            key: privateKey,
            padding: constants.RSA_PKCS1_PSS_PADDING,
            saltLength: 32,
          }),
        ),
    };
  }
  if (kind === 'ed25519') {
    const { privateKey } = generateKeyPairSync('ed25519');
    return {
      kind,
      privateKey,
      spki: createPublic(privateKey),
      hash: 'sha256',
      alg: der.seq(der.oid('1.3.101.112')),
      sign: (d) => new Uint8Array(nodeSign(null, d, privateKey)),
    };
  }
  const curve = kind === 'ec256' ? 'P-256' : 'P-384';
  const hash = kind === 'ec256' ? 'sha256' : 'sha384';
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: curve });
  return {
    kind,
    privateKey,
    spki: createPublic(privateKey),
    hash,
    alg: der.seq(der.oid(kind === 'ec256' ? OIDS.ecdsaSha256 : OIDS.ecdsaSha384)),
    sign: (d) => new Uint8Array(nodeSign(hash, d, { key: privateKey, dsaEncoding: 'der' })),
  };
}

function createPublic(k: KeyObject): Uint8Array {
  return new Uint8Array(createPublicKey(k).export({ type: 'spki', format: 'der' }));
}

// ---------------------------------------------------------------- certificates

export interface TestCert {
  der: Uint8Array;
  name: Uint8Array;
  serial: number;
  key: TestKey;
}

export interface CertOptions {
  subject: [string, string][];
  key: TestKey;
  /** Issuer certificate; omit for self-signed. */
  issuer?: TestCert;
  serial: number;
  notBefore: Date;
  notAfter: Date;
  ca?: boolean;
}

export function makeCert(o: CertOptions): TestCert {
  const subjectName = name(o.subject);
  const signerKey = o.issuer?.key ?? o.key;
  const issuerName = o.issuer?.name ?? subjectName;
  const ski = createHash('sha1').update(o.key.spki).digest();
  const keyUsage = o.ca ? Uint8Array.of(0x01, 0x06) : Uint8Array.of(0x06, 0xc0); // certSign+cRLSign | digitalSignature+nonRepudiation
  const exts = der.seq(
    der.seq(
      der.oid('2.5.29.19'),
      der.bool(true),
      der.octet(der.seq(...(o.ca ? [der.bool(true)] : []))),
    ),
    der.seq(
      der.oid('2.5.29.15'),
      der.bool(true),
      der.octet(der.bits(keyUsage.subarray(1), keyUsage[0])),
    ),
    der.seq(der.oid('2.5.29.14'), der.octet(der.octet(new Uint8Array(ski)))),
  );
  const tbs = der.seq(
    der.ctx(0, der.int(2)),
    der.int(o.serial),
    signerKey.alg,
    issuerName,
    der.seq(der.utc(o.notBefore), der.utc(o.notAfter)),
    subjectName,
    o.key.spki,
    der.ctx(3, exts),
  );
  return {
    der: der.seq(tbs, signerKey.alg, der.bits(signerKey.sign(tbs))),
    name: subjectName,
    serial: o.serial,
    key: o.key,
  };
}

// ---------------------------------------------------------------- CMS

export interface CmsOptions {
  signer: TestCert;
  /** Extra certificates to carry (issuers). */
  chain?: TestCert[];
  /** Detached: hash these bytes. */
  detached?: Uint8Array[];
  /** Encapsulated content and its type. */
  eContent?: Uint8Array;
  eContentType?: string;
  signingTime?: Date;
  /** Omit signed attributes and sign the content directly. */
  noSignedAttrs?: boolean;
  /** Unsigned attributes, each a full Attribute SEQUENCE. */
  unsigned?: (signature: Uint8Array) => Uint8Array[];
  /** Identify the signer by subject key identifier instead of issuer and serial. */
  bySki?: boolean;
  /** Write ContentInfo and SignedData with BER indefinite lengths. */
  indefinite?: boolean;
  /** Overrides the digest used for messageDigest (for broken fixtures). */
  digestOverride?: Uint8Array;
  /** Digest algorithm; default follows the key (SHA-256, or SHA-384 for P-384). */
  hash?: 'sha1' | 'sha256' | 'sha384';
}

const HASH_OID = { sha1: OIDS.sha1, sha256: OIDS.sha256, sha384: OIDS.sha384 } as const;

export function makeCms(o: CmsOptions): Uint8Array {
  const hash = o.hash ?? o.signer.key.hash;
  const digestAlg = der.seq(der.oid(HASH_OID[hash]), der.null());
  const eContentType = o.eContentType ?? OIDS.data;
  const content = o.detached ?? (o.eContent ? [o.eContent] : []);
  const h = createHash(hash);
  for (const p of content) h.update(p);
  const md = o.digestOverride ?? new Uint8Array(h.digest());
  const attrs = [
    der.seq(der.oid(OIDS.contentType), der.set(der.oid(eContentType))),
    ...(o.signingTime ? [der.seq(der.oid(OIDS.signingTime), der.set(der.utc(o.signingTime)))] : []),
    der.seq(der.oid(OIDS.messageDigest), der.set(der.octet(md))),
  ];
  const signedAttrs = concat(attrs);
  const key = o.signer.key;
  // The signature algorithm in the SignerInfo: for RSA, rsaEncryption is common in PDFs.
  const sigAlg =
    key.kind === 'rsa' ? der.seq(der.oid('1.2.840.113549.1.1.1'), der.null()) : key.alg;
  const toSign = o.noSignedAttrs ? concat(content) : der.set(...attrs);
  const signature = signWith(key, hash, toSign);
  const unsigned = o.unsigned?.(signature) ?? [];
  const ski = createHash('sha1').update(o.signer.key.spki).digest();
  const sid = o.bySki
    ? der.ctx(0, new Uint8Array(ski), false)
    : der.seq(issuerOf(o.signer), der.int(o.signer.serial));
  const signerInfo = der.seq(
    der.int(o.bySki ? 3 : 1),
    sid,
    digestAlg,
    ...(o.noSignedAttrs ? [] : [der.ctx(0, signedAttrs)]),
    sigAlg,
    der.octet(signature),
    ...(unsigned.length ? [der.ctx(1, concat(unsigned))] : []),
  );
  const encap = der.seq(
    der.oid(eContentType),
    ...(o.eContent ? [der.ctx(0, der.octet(o.eContent))] : []),
  );
  const certs = der.ctx(0, concat([o.signer.der, ...(o.chain ?? []).map((c) => c.der)]));
  const sdBody = [der.int(1), der.set(digestAlg), encap, certs, der.set(signerInfo)];
  if (o.indefinite) {
    return der.indef(0x30, der.oid(OIDS.signedData), der.indef(0xa0, der.indef(0x30, ...sdBody)));
  }
  return der.seq(der.oid(OIDS.signedData), der.ctx(0, der.seq(...sdBody)));
}

function signWith(key: TestKey, hash: 'sha1' | 'sha256' | 'sha384', data: Uint8Array): Uint8Array {
  if (key.kind === 'rsa') return new Uint8Array(nodeSign(hash, data, key.privateKey));
  return key.sign(data);
}

/** The issuer name recorded in a test certificate (self-signed: its own subject). */
const issuers = new WeakMap<TestCert, Uint8Array>();
function issuerOf(c: TestCert): Uint8Array {
  return issuers.get(c) ?? c.name;
}
export function setIssuer(c: TestCert, issuer: TestCert): TestCert {
  issuers.set(c, issuer.name);
  return c;
}

export function makeTimestampToken(o: {
  tsa: TestCert;
  chain?: TestCert[];
  imprintOf: Uint8Array[];
  hash?: 'sha256' | 'sha384';
  genTime: Date;
  policy?: string;
}): Uint8Array {
  const hash = o.hash ?? 'sha256';
  const h = createHash(hash);
  for (const p of o.imprintOf) h.update(p);
  const tst = der.seq(
    der.int(1),
    der.oid(o.policy ?? '1.2.3.4.1'),
    der.seq(der.seq(der.oid(HASH_OID[hash]), der.null()), der.octet(new Uint8Array(h.digest()))),
    der.int(4242),
    der.gen(o.genTime),
    der.ctx(0, der.ctx(4, o.tsa.name)),
  );
  return makeCms({ signer: o.tsa, chain: o.chain, eContent: tst, eContentType: OIDS.tstInfo });
}

export function timestampAttribute(token: Uint8Array): Uint8Array {
  return der.seq(der.oid(OIDS.tsToken), der.set(token));
}

// ---------------------------------------------------------------- PDFs

const latin1 = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 0xff);
const text = (b: Uint8Array) => new TextDecoder('latin1').decode(b);

const BR_PLACEHOLDER = '/ByteRange [0 0000000000 0000000000 0000000000]';

export interface SigDictOptions {
  subFilter?: string;
  type?: 'Sig' | 'DocTimeStamp';
  /** Hex digits reserved for /Contents. */
  space?: number;
  name?: string;
  reason?: string;
  location?: string;
  m?: string;
  docMdp?: 1 | 2 | 3;
}

export function sigDict(o: SigDictOptions = {}): string {
  const parts = [
    `/Type /${o.type ?? 'Sig'}`,
    '/Filter /Adobe.PPKLite',
    `/SubFilter /${o.subFilter ?? 'adbe.pkcs7.detached'}`,
    BR_PLACEHOLDER,
    `/Contents <${'0'.repeat(o.space ?? 12000)}>`,
  ];
  if (o.m) parts.push(`/M (${o.m})`);
  if (o.name) parts.push(`/Name (${o.name})`);
  if (o.reason) parts.push(`/Reason (${o.reason})`);
  if (o.location) parts.push(`/Location (${o.location})`);
  if (o.docMdp)
    parts.push(
      `/Reference [<< /Type /SigRef /TransformMethod /DocMDP /TransformParams << /Type /TransformParams /P ${o.docMdp} /V /1.2 >> >>]`,
    );
  return `<< ${parts.join(' ')} >>`;
}

interface Obj {
  num: number;
  body: string;
}

function writeObjects(start: number, objs: Obj[]): { body: string; offsets: Map<number, number> } {
  let body = '';
  const offsets = new Map<number, number>();
  for (const o of objs) {
    offsets.set(o.num, start + body.length);
    body += `${o.num} 0 obj\n${o.body}\nendobj\n`;
  }
  return { body, offsets };
}

function xref(offsets: Map<number, number>, withFree: boolean): string {
  const nums = [...offsets.keys()].sort((a, b) => a - b);
  let s = 'xref\n';
  if (withFree) s += '0 1\n0000000000 65535 f \n';
  for (const n of nums) s += `${n} 1\n${String(offsets.get(n)).padStart(10, '0')} 00000 n \n`;
  return s;
}

const PAGE_TEXT = 'BT /F1 24 Tf 72 700 Td (Offer of employment) Tj ET';

/**
 * One page with a signature field (object 4) whose signature dictionary is object 5, plus a
 * text field (object 7). The placeholders are filled by fillSignature.
 */
export function basePdf(sig: SigDictOptions = {}, extra: { encrypt?: boolean } = {}): Uint8Array {
  const perms = sig.docMdp ? ' /Perms << /DocMDP 5 0 R >>' : '';
  const objs: Obj[] = [
    {
      num: 1,
      body: `<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [4 0 R 7 0 R] /SigFlags 3 >>${perms} >>`,
    },
    { num: 2, body: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>' },
    {
      num: 3,
      body: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 6 0 R /Resources << >> /Annots [4 0 R 7 0 R] >>',
    },
    {
      num: 4,
      body: '<< /Type /Annot /Subtype /Widget /FT /Sig /T (Signature1) /V 5 0 R /Rect [0 0 0 0] /P 3 0 R /F 132 >>',
    },
    { num: 5, body: sigDict(sig) },
    { num: 6, body: `<< /Length ${PAGE_TEXT.length} >>\nstream\n${PAGE_TEXT}\nendstream` },
    {
      num: 7,
      body: '<< /Type /Annot /Subtype /Widget /FT /Tx /T (Salary) /V (50000) /Rect [72 600 300 620] /P 3 0 R >>',
    },
  ];
  const header = '%PDF-1.7\n%\xe2\xe3\xcf\xd3\n';
  const { body, offsets } = writeObjects(header.length, objs);
  const xrefAt = header.length + body.length;
  const encrypt = extra.encrypt
    ? ' /Encrypt << /Filter /Standard /V 4 /R 4 /O <00> /U <00> /P -4 >>'
    : '';
  const trailer = `trailer\n<< /Size 8 /Root 1 0 R${encrypt} >>\nstartxref\n${xrefAt}\n%%EOF\n`;
  return latin1(header + body + xref(offsets, true) + trailer);
}

/** Appends an incremental update with these objects. */
export function appendUpdate(pdf: Uint8Array, objs: Obj[]): Uint8Array {
  const s = text(pdf);
  const prev = Number([...s.matchAll(/startxref\s+(\d+)/g)].pop()![1]);
  const size = Math.max(8, ...objs.map((o) => o.num + 1));
  const { body, offsets } = writeObjects(s.length, objs);
  const xrefAt = s.length + body.length;
  return latin1(
    `${s}${body}${xref(offsets, false)}trailer\n<< /Size ${size} /Root 1 0 R /Prev ${prev} >>\nstartxref\n${xrefAt}\n%%EOF\n`,
  );
}

/**
 * Fills the last byte-range placeholder and its /Contents with `sign(ranges)`, hex-encoded and
 * zero-padded. `sign` receives the two byte ranges.
 */
export function fillSignature(
  pdf: Uint8Array,
  sign: (ranges: Uint8Array[]) => Uint8Array,
): Uint8Array {
  const s = text(pdf);
  const brAt = s.lastIndexOf(BR_PLACEHOLDER);
  if (brAt < 0) throw new Error('No placeholder');
  const lt = s.indexOf('/Contents <', brAt) + '/Contents '.length;
  const gt = s.indexOf('>', lt) + 1;
  const range = `/ByteRange [0 ${lt} ${gt} ${s.length - gt}]`;
  const filled =
    s.slice(0, brAt) +
    range.padEnd(BR_PLACEHOLDER.length, ' ') +
    s.slice(brAt + BR_PLACEHOLDER.length);
  const bytes = latin1(filled);
  const cms = sign([bytes.subarray(0, lt), bytes.subarray(gt)]);
  const hexed = Array.from(cms, (b) => b.toString(16).padStart(2, '0')).join('');
  const room = gt - lt - 2;
  if (hexed.length > room) throw new Error(`Signature too large: ${hexed.length} > ${room}`);
  return latin1(`${filled.slice(0, lt + 1)}${hexed.padEnd(room, '0')}${filled.slice(gt - 1)}`);
}

// ---------------------------------------------------------------- ready-made people

export const T0 = new Date('2026-01-01T00:00:00Z');
export const T1 = new Date('2028-01-01T00:00:00Z');
export const SIGNED_AT = new Date('2026-11-30T14:05:09Z');

export function rsaChain() {
  const caKey = makeKey('rsa', 0);
  const ca = makeCert({
    subject: [
      ['CN', 'Example Test CA'],
      ['O', 'Example Trust Services'],
      ['C', 'GB'],
    ],
    key: caKey,
    serial: 1,
    notBefore: T0,
    notAfter: T1,
    ca: true,
  });
  const signerKey = makeKey('rsa', 1);
  const signer = setIssuer(
    makeCert({
      subject: [
        ['CN', 'Jane Example'],
        ['O', 'Example Ltd'],
        ['OU', 'People Team'],
        ['C', 'GB'],
        ['emailAddress', 'jane@example.com'],
      ],
      key: signerKey,
      issuer: ca,
      serial: 0x1a2b3c,
      notBefore: T0,
      notAfter: T1,
    }),
    ca,
  );
  return { ca, signer };
}

export function selfSigned(kind: KeyKind, cn: string, slot = 2): TestCert {
  return makeCert({
    subject: [
      ['CN', cn],
      ['C', 'US'],
    ],
    key: makeKey(kind, slot),
    serial: 7,
    notBefore: T0,
    notAfter: T1,
  });
}

// ---------------------------------------------------------------- the offer letter

export const M = 'D:20261130140509Z';

export function rsaSigned(
  opts: Parameters<typeof basePdf>[0] = {},
  cms: Partial<Parameters<typeof makeCms>[0]> = {},
) {
  const { ca, signer } = rsaChain();
  return fillSignature(
    basePdf({
      m: M,
      name: 'Jane Example',
      reason: 'I accept this offer',
      location: 'London',
      ...opts,
    }),
    (ranges) => makeCms({ signer, chain: [ca], detached: ranges, signingTime: SIGNED_AT, ...cms }),
  );
}

/** A form-fill update: the Salary field gets a new value. */
export const formFill = (pdf: Uint8Array) =>
  appendUpdate(pdf, [
    {
      num: 7,
      body: '<< /Type /Annot /Subtype /Widget /FT /Tx /T (Salary) /V (95000) /Rect [72 600 300 620] /P 3 0 R >>',
    },
  ]);

/** A page-content update: the page's content stream is replaced. */
export const pageEdit = (pdf: Uint8Array) => {
  const t = 'BT /F1 24 Tf 72 700 Td (Offer withdrawn) Tj ET';
  return appendUpdate(pdf, [
    { num: 6, body: `<< /Length ${t.length} >>\nstream\n${t}\nendstream` },
  ]);
};
