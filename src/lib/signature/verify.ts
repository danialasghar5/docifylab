/**
 * Verify PDF signature: finds each signature in a PDF and checks it in this order:
 * byte range → digest of the signed bytes → messageDigest attribute → signature over the signed
 * attributes → certificate chain → timestamp. It reports findings, never trust: there is no trust
 * list here and no revocation check.
 */
import { type DocMdpLevel, docMdpExcess, laterChanges, type RevisionChange } from './changes.ts';
import {
  messageDigest,
  parseContentInfo,
  parseTstInfo,
  type SignedData,
  type SignerInfo,
  signingTime,
} from './cms.ts';
import { DerError, equalBytes, hex, raw } from './der.ts';
import { HASHES, type HashName, hashLabel, OID, sigAlgLabel } from './oids.ts';
import {
  indexPdf,
  isArr,
  isDict,
  isStr,
  Lexer,
  nameOf,
  type PdfDict,
  type PdfIndex,
  PdfState,
  type PdfString,
  pdfDate,
  serialize,
  textString,
} from './pdf-objects.ts';
import { digest, hashFor, verifySignature } from './webcrypto.ts';
import {
  type Certificate,
  displayName,
  formatName,
  isSelfIssued,
  keyLabel,
  serialHex,
  tryParseCertificate,
} from './x509.ts';

export type SignatureStatus = 'intact' | 'broken' | 'unverified';

export const STATUS_INTACT = 'Signature intact: the signed bytes match the signature';
export const STATUS_BROKEN_BYTES = 'Signature broken: the signed bytes have changed';
export const STATUS_BROKEN_SIGNATURE =
  "Signature broken: the signature doesn't match the signer's certificate";

export interface CheckStep {
  step: 'byte-range' | 'digest' | 'message-digest' | 'signature' | 'chain' | 'timestamp';
  outcome: 'pass' | 'fail' | 'skip' | 'warn';
  detail: string;
}

export interface CertSummary {
  subject: string;
  /** Display name: CN, else O. */
  name: string;
  fields: { type: string; value: string }[];
  issuer: string;
  serial: string;
  notBefore: string;
  notAfter: string;
  key: string;
  keyUsage: string[];
  selfSigned: boolean;
  sha256: string;
  /** Index of the certificate that issued this one, among this signature's certificates. */
  issuedBy?: number;
  /** How the link to its issuer checked out. */
  link: 'intact' | 'broken' | 'unsupported' | 'issuer-missing';
  linkDetail?: string;
  /** Where the signing time falls against this certificate's validity. */
  atSigningTime?: 'within' | 'before' | 'after';
}

export interface TimestampSummary {
  genTime: string;
  policy: string;
  tsa?: string;
  hash: string;
  /** Whether the token's imprint equals the hash of what it timestamps. */
  imprint: 'matches' | 'differs' | 'unsupported';
  /** The TSA's own signature on the token. */
  token: SignatureStatus;
  tokenDetail?: string;
  tsaCertificate?: string;
}

export interface Coverage {
  signedEnd: number;
  fileLength: number;
  wholeFile: boolean;
  /** 1-based revision the signature covers, and the total. */
  revision: number;
  revisions: number;
  later: RevisionChange[];
}

export interface SignatureCheck {
  /** 1-based, in signing order. */
  index: number;
  kind: 'approval' | 'certification' | 'timestamp';
  field?: string;
  filter?: string;
  subFilter?: string;
  status: SignatureStatus;
  statusLine: string;
  steps: CheckStep[];
  byteRange?: number[];
  coverage?: Coverage;
  /** Text the signer's software wrote into the signature dictionary (not verified). */
  name?: string;
  reason?: string;
  location?: string;
  contactInfo?: string;
  /** True when the dictionary's strings are encrypted and couldn't be read. */
  stringsEncrypted: boolean;
  signingTime?: {
    iso: string;
    source: 'signed attribute' | 'signature dictionary' | 'timestamp token';
  };
  digestAlgorithm?: string;
  signatureAlgorithm?: string;
  /** Index of the signer's certificate in `certificates`. */
  signer?: number;
  certificates: CertSummary[];
  /** Indices from the signer's certificate towards the root. */
  chain: number[];
  timestamp?: TimestampSummary;
  docMdp?: { p: DocMdpLevel; later: 'none' | 'fit' | 'beyond' | 'unknown'; beyond: string[] };
  /** Size of the /Contents value and how much of it the signature data uses. */
  contentsBytes?: number;
  contentsUsed?: number;
}

export interface SignatureReport {
  fileBytes: number;
  revisions: number;
  encrypted: boolean;
  /** Set when the file is encrypted and its strings couldn't be read. */
  passwordNote?: string;
  signatures: SignatureCheck[];
  /** Names of signature fields that haven't been signed. */
  emptyFields: string[];
  dss?: { certs: number; crls: number; ocsps: number; vri: number };
}

export interface VerifyOptions {
  password?: string;
  /** Decrypts an encrypted PDF (qpdf in the engine) so names and reasons can be read. */
  decrypt?: (bytes: Uint8Array, password: string) => Promise<Uint8Array>;
  onProgress?: (done: number, total: number, label: string) => void;
}

// ---------------------------------------------------------------- discovery

interface Candidate {
  dict: PdfDict;
  num?: number;
  /** True when the dictionary sits in the file as written (not in an object stream). */
  rawBytes: boolean;
}

function fieldName(state: PdfState, d: PdfDict): string | undefined {
  const parts: string[] = [];
  let cur: PdfDict | undefined = d;
  for (let k = 0; cur && k < 16; k++) {
    const t = cur.map.get('T');
    if (isStr(t)) parts.unshift(textString(t.bytes));
    cur = state.dict(cur.map.get('Parent'));
  }
  return parts.length ? parts.join('.') : undefined;
}

function isSigField(state: PdfState, d: PdfDict): boolean {
  let cur: PdfDict | undefined = d;
  for (let k = 0; cur && k < 16; k++) {
    const ft = nameOf(cur.map.get('FT'));
    if (ft) return ft === 'Sig';
    cur = state.dict(cur.map.get('Parent'));
  }
  return false;
}

function discover(index: PdfIndex) {
  const state = new PdfState(index, index.revisions.length - 1);
  const candidates: Candidate[] = [];
  const fields = new Map<string, string | undefined>(); // ByteRange key → field name
  const emptyFields: string[] = [];
  const brKey = (d: PdfDict) => serialize(d.map.get('ByteRange'));
  for (const o of state.all()) {
    if (isDict(o.value) && o.value.map.has('ByteRange'))
      candidates.push({ dict: o.value, num: o.num, rawBytes: o.inObjStm === undefined });
  }
  for (const o of state.all()) {
    const d = o.value;
    if (!isDict(d) || !isSigField(state, d) || d.map.has('Kids')) continue;
    const v = d.map.get('V');
    const name = fieldName(state, d);
    if (v === undefined || v === null) {
      emptyFields.push(name ?? '(unnamed)');
      continue;
    }
    if (isDict(v) && v.map.has('ByteRange'))
      candidates.push({ dict: v, rawBytes: o.inObjStm === undefined });
    const sd = state.dict(v);
    if (sd) fields.set(brKey(sd), name);
  }
  const catalog = state.catalog();
  const perms = state.dict(catalog?.map.get('Perms'));
  const mdp = perms?.map.get('DocMDP');
  const mdpDict = state.dict(mdp);
  const mdpKey = mdpDict ? brKey(mdpDict) : undefined;
  let dss: SignatureReport['dss'];
  const dssDict = state.dict(catalog?.map.get('DSS'));
  if (dssDict) {
    const len = (k: string) => {
      const a = state.resolve(dssDict.map.get(k));
      return isArr(a) ? a.items.length : 0;
    };
    dss = {
      certs: len('Certs'),
      crls: len('CRLs'),
      ocsps: len('OCSPs'),
      vri: state.dict(dssDict.map.get('VRI'))?.map.size ?? 0,
    };
  }
  // One entry per byte range.
  const seen = new Set<string>();
  const unique = candidates.filter((c) => {
    const k = brKey(c.dict);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  return { state, candidates: unique, fields, emptyFields, mdpKey, dss, brKey };
}

// ---------------------------------------------------------------- CMS check

interface CmsOutcome {
  status: SignatureStatus;
  statusLine: string;
  steps: CheckStep[];
  signer?: Certificate;
  certs: Certificate[];
  si?: SignerInfo;
  hash?: HashName;
}

const plural = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString('en')} ${n === 1 ? one : many}`;

function findSigner(si: SignerInfo, certs: Certificate[]): Promise<Certificate | undefined> {
  const strip = (b: Uint8Array) => {
    let s = b;
    while (s.length > 1 && s[0] === 0) s = s.subarray(1);
    return s;
  };
  return (async () => {
    const sid = si.sid;
    if (sid.kind === 'issuerSerial')
      return certs.find(
        (c) =>
          equalBytes(c.issuerDer, sid.issuerDer) && equalBytes(strip(c.serial), strip(sid.serial)),
      );
    for (const c of certs) {
      if (c.subjectKeyId && equalBytes(c.subjectKeyId, sid.keyId)) return c;
      if (equalBytes(await digest('SHA-1', [c.key.keyBits]), sid.keyId)) return c;
    }
    return undefined;
  })();
}

/**
 * Checks a SignedData against its content: `contentParts` for detached signatures, or the
 * encapsulated content. `bytesChanged` names what a messageDigest mismatch means.
 */
async function checkCms(
  sd: SignedData,
  contentParts: Uint8Array[] | undefined,
): Promise<CmsOutcome> {
  const steps: CheckStep[] = [];
  const certs = sd.certificates
    .map(tryParseCertificate)
    .filter((c): c is Certificate => c !== null);
  const si = sd.signerInfos[0];
  const fail = (line: string): CmsOutcome => ({
    status: 'unverified',
    statusLine: `Couldn't verify: ${line}`,
    steps,
    certs,
    si,
  });
  if (!si) return fail('the signature has no signer information');
  const signer = await findSigner(si, certs);
  if (!signer) return fail("the signer's certificate isn't included in the signature");
  const hash = hashFor(si.digestAlgorithm);
  if (!hash)
    return {
      ...fail(
        `the digest algorithm ${hashLabel(si.digestAlgorithm.oid)} is not supported in this browser`,
      ),
      signer,
    };
  const parts = contentParts ?? (sd.eContent ? [sd.eContent] : undefined);
  if (!parts) return { ...fail('the signature has no content to check'), signer };
  const size = parts.reduce((n, p) => n + p.length, 0);
  const computed = await digest(hash, parts);
  steps.push({
    step: 'digest',
    outcome: 'pass',
    detail: `${hash} of the signed data (${plural(size, 'byte')}): ${hex(computed)}`,
  });
  let data: Uint8Array;
  if (si.signedAttrs) {
    const md = messageDigest(si);
    if (!md) return { ...fail('the signed attributes have no messageDigest'), signer, hash };
    if (!equalBytes(md, computed)) {
      steps.push({
        step: 'message-digest',
        outcome: 'fail',
        detail: `The signature's messageDigest is ${hex(md)}, which doesn't match.`,
      });
      return { status: 'broken', statusLine: STATUS_BROKEN_BYTES, steps, signer, certs, si, hash };
    }
    steps.push({
      step: 'message-digest',
      outcome: 'pass',
      detail: "Matches the messageDigest in the signature's signed attributes.",
    });
    data = si.signedAttrsDer!;
  } else {
    data =
      parts.length === 1
        ? parts[0]!
        : new Uint8Array(await new Blob(parts as Uint8Array<ArrayBuffer>[]).arrayBuffer());
  }
  const v = await verifySignature(
    signer.key,
    signer.spki,
    si.signatureAlgorithm,
    hash,
    data,
    si.signature,
  );
  const alg = sigAlgLabel(si.signatureAlgorithm.oid);
  if (v.result === 'unsupported') {
    steps.push({ step: 'signature', outcome: 'skip', detail: `Not checked: ${v.reason}.` });
    return { ...fail(v.reason), signer, hash, steps };
  }
  if (v.result === 'broken') {
    steps.push({
      step: 'signature',
      outcome: 'fail',
      detail: `The ${alg} signature${si.signedAttrs ? ' over the signed attributes' : ''} doesn't verify with the signer's ${keyLabel(signer.key)} key.`,
    });
    return {
      status: 'broken',
      statusLine: STATUS_BROKEN_SIGNATURE,
      steps,
      signer,
      certs,
      si,
      hash,
    };
  }
  steps.push({
    step: 'signature',
    outcome: 'pass',
    detail: `The ${alg} signature${si.signedAttrs ? ' over the signed attributes' : ''} verifies with the signer's ${keyLabel(signer.key)} key.`,
  });
  return { status: 'intact', statusLine: STATUS_INTACT, steps, signer, certs, si, hash };
}

// ---------------------------------------------------------------- certificates

async function summarise(
  certs: Certificate[],
  signer: Certificate | undefined,
  when: Date | undefined,
) {
  const out: CertSummary[] = [];
  for (const c of certs) {
    const selfSigned = isSelfIssued(c);
    const s: CertSummary = {
      subject: formatName(c.subject),
      name: displayName(c.subject),
      fields: c.subject.filter((a) => ['CN', 'O', 'OU', 'C', 'emailAddress'].includes(a.type)),
      issuer: formatName(c.issuer),
      serial: serialHex(c),
      notBefore: c.notBefore.toISOString(),
      notAfter: c.notAfter.toISOString(),
      key: keyLabel(c.key),
      keyUsage: c.keyUsage ?? [],
      selfSigned,
      sha256: hex(await digest('SHA-256', [c.der]), ':').toUpperCase(),
      link: 'issuer-missing',
    };
    if (when)
      s.atSigningTime = when < c.notBefore ? 'before' : when > c.notAfter ? 'after' : 'within';
    // The issuer: a certificate whose subject is this one's issuer (preferring a key-id match).
    const candidates = selfSigned
      ? [c]
      : certs.filter((x) => x !== c && equalBytes(x.subjectDer, c.issuerDer));
    const issuer =
      candidates.find(
        (x) => c.authorityKeyId && x.subjectKeyId && equalBytes(x.subjectKeyId, c.authorityKeyId),
      ) ?? candidates[0];
    if (issuer) {
      s.issuedBy = certs.indexOf(issuer);
      const v = await verifySignature(
        issuer.key,
        issuer.spki,
        c.signatureAlgorithm,
        undefined,
        c.tbs,
        c.signature,
      );
      s.link = v.result;
      if (v.result === 'unsupported') s.linkDetail = v.reason;
    }
    out.push(s);
  }
  const chain: number[] = [];
  let at = signer ? certs.indexOf(signer) : -1;
  while (at >= 0 && !chain.includes(at)) {
    chain.push(at);
    const next = out[at]!.issuedBy;
    if (next === undefined || next === at) break;
    at = next;
  }
  return { summaries: out, chain };
}

// ---------------------------------------------------------------- timestamps

async function checkTimestampToken(
  token: Uint8Array,
  imprintOf: Uint8Array[],
): Promise<TimestampSummary> {
  const { signedData } = parseContentInfo(token);
  if (signedData.eContentType !== OID.tstInfo || !signedData.eContent)
    throw new DerError('The timestamp token holds no TSTInfo.');
  const tst = parseTstInfo(signedData.eContent);
  const h = HASHES[tst.hashAlgorithm.oid];
  let imprint: TimestampSummary['imprint'] = 'unsupported';
  if (h) imprint = equalBytes(await digest(h, imprintOf), tst.imprint) ? 'matches' : 'differs';
  const cms = await checkCms(signedData, undefined);
  return {
    genTime: tst.genTime.toISOString(),
    policy: tst.policy,
    tsa: tst.tsa,
    hash: hashLabel(tst.hashAlgorithm.oid),
    imprint,
    token: cms.status,
    tokenDetail: cms.status === 'intact' ? undefined : cms.statusLine,
    tsaCertificate: cms.signer ? formatName(cms.signer.subject) : undefined,
  };
}

// ---------------------------------------------------------------- byte range

const SUPPORTED = new Set([
  'adbe.pkcs7.detached',
  'ETSI.CAdES.detached',
  'adbe.pkcs7.sha1',
  'ETSI.RFC3161',
]);

interface RangeCheck {
  ok: boolean;
  range?: number[];
  problem?: string;
  warning?: string;
  contents?: PdfString;
}

export function checkByteRange(
  bytes: Uint8Array,
  dict: PdfDict,
  rawBytes: boolean,
  revisions: { eof: number; end: number }[],
): RangeCheck {
  const v = dict.map.get('ByteRange');
  const items = isArr(v) ? v.items : [];
  if (
    items.length !== 4 ||
    !items.every((x) => typeof x === 'number' && Number.isInteger(x) && x >= 0)
  )
    return { ok: false, problem: "the byte range isn't four whole numbers" };
  const range = items as number[];
  const [s0, l0, s1, l1] = range as [number, number, number, number];
  if (s0 !== 0)
    return {
      ok: false,
      range,
      problem: "the byte range doesn't start at the beginning of the file",
    };
  if (s1 < l0) return { ok: false, range, problem: 'the two byte ranges overlap' };
  if (s1 + l1 > bytes.length)
    return { ok: false, range, problem: 'the byte range runs past the end of the file' };
  if (bytes[l0] !== 0x3c || bytes[s1 - 1] !== 0x3e)
    return {
      ok: false,
      range,
      problem: "the gap between the byte ranges isn't exactly the /Contents value",
    };
  let contents: PdfString;
  try {
    const lx = new Lexer(bytes, l0);
    const s = lx.value();
    if (!isStr(s) || !s.hex || s.end !== s1) throw new Error('mismatch');
    contents = s;
  } catch {
    return {
      ok: false,
      range,
      problem: "the gap between the byte ranges isn't exactly the /Contents value",
    };
  }
  const own = dict.map.get('Contents');
  if (!rawBytes || !isStr(own) || own.start !== l0 || own.end !== s1)
    return {
      ok: false,
      range,
      problem: "the gap between the byte ranges isn't this signature's /Contents value",
    };
  const end = s1 + l1;
  const atEof = revisions.some((r) => end >= r.eof + 5 && end <= r.end);
  return {
    ok: true,
    range,
    contents,
    warning: atEof ? undefined : "The signed range doesn't end at the end of a revision (%%EOF).",
  };
}

// ---------------------------------------------------------------- main

/** Total length the first element's header declares (definite lengths only). */
function declaredLength(b: Uint8Array): number | undefined {
  if (b.length < 2 || (b[0]! & 0x1f) === 0x1f) return undefined;
  const first = b[1]!;
  if (first < 0x80) return 2 + first;
  const n = first & 0x7f;
  if (n === 0 || n > 4 || b.length < 2 + n) return undefined;
  let len = 0;
  for (let i = 0; i < n; i++) len = len * 256 + b[2 + i]!;
  return 2 + n + len;
}

function dictText(d: PdfDict, key: string): string | undefined {
  const v = d.map.get(key);
  return isStr(v) ? textString(v.bytes).trim() || undefined : undefined;
}

function docMdpLevel(state: PdfState, d: PdfDict): DocMdpLevel | undefined {
  const refs = state.resolve(d.map.get('Reference'));
  if (!isArr(refs)) return undefined;
  for (const r of refs.items) {
    const rd = state.dict(r);
    if (rd && nameOf(rd.map.get('TransformMethod')) === 'DocMDP') {
      const p = state.dict(rd.map.get('TransformParams'))?.map.get('P');
      return p === 1 || p === 3 ? p : 2;
    }
  }
  return undefined;
}

async function checkOne(
  index: PdfIndex,
  ctx: ReturnType<typeof discover>,
  c: Candidate,
  meta: Map<string, { dict: PdfDict; field?: string }> | undefined,
): Promise<Omit<SignatureCheck, 'index'>> {
  const { bytes } = index;
  const d = c.dict;
  const key = ctx.brKey(d);
  const subFilter = nameOf(d.map.get('SubFilter'));
  const type = nameOf(d.map.get('Type'));
  const isTimestamp = type === 'DocTimeStamp' || subFilter === 'ETSI.RFC3161';
  const mdp = docMdpLevel(ctx.state, d);
  const kind: SignatureCheck['kind'] = isTimestamp
    ? 'timestamp'
    : mdp !== undefined || key === ctx.mdpKey
      ? 'certification'
      : 'approval';
  const textFrom = meta?.get(key)?.dict ?? d;
  const stringsEncrypted = index.encrypted && !meta;
  const m = stringsEncrypted ? undefined : dictText(textFrom, 'M');
  const out: Omit<SignatureCheck, 'index'> = {
    kind,
    field: meta ? meta.get(key)?.field : index.encrypted ? undefined : ctx.fields.get(key),
    filter: nameOf(d.map.get('Filter')),
    subFilter,
    status: 'unverified',
    statusLine: '',
    steps: [],
    stringsEncrypted,
    certificates: [],
    chain: [],
  };
  if (!stringsEncrypted) {
    out.name = dictText(textFrom, 'Name');
    out.reason = dictText(textFrom, 'Reason');
    out.location = dictText(textFrom, 'Location');
    out.contactInfo = dictText(textFrom, 'ContactInfo');
  }
  const mDate = m ? pdfDate(m) : undefined;
  if (mDate) out.signingTime = { iso: mDate.toISOString(), source: 'signature dictionary' };
  const unverified = (reason: string) => {
    out.status = 'unverified';
    out.statusLine = `Couldn't verify: ${reason}`;
    return out;
  };

  // 1. Byte range
  const rc = checkByteRange(bytes, d, c.rawBytes, index.revisions);
  out.byteRange = rc.range;
  if (!rc.ok) {
    out.steps.push({
      step: 'byte-range',
      outcome: 'fail',
      detail: `${rc.problem!.charAt(0).toUpperCase()}${rc.problem!.slice(1)}.`,
    });
    return unverified(rc.problem!);
  }
  const [, l0, s1, l1] = rc.range as [number, number, number, number];
  const signedEnd = s1 + l1;
  out.steps.push({
    step: 'byte-range',
    outcome: rc.warning ? 'warn' : 'pass',
    detail: `Signed bytes 0–${l0 - 1} and ${s1}–${signedEnd - 1}; the gap is exactly the /Contents value (${plural(s1 - l0, 'byte')}).${rc.warning ? ` ${rc.warning}` : ''}`,
  });

  // Coverage
  const revs = index.revisions;
  let revIdx = revs.findIndex((r) => signedEnd >= r.eof + 5 && signedEnd <= r.end);
  if (revIdx < 0) revIdx = revs.findIndex((r) => signedEnd <= r.end);
  const last = revs[revs.length - 1];
  const wholeFile =
    signedEnd === bytes.length ||
    (revIdx === revs.length - 1 &&
      last !== undefined &&
      /^[\s\0]*$/.test(new TextDecoder('latin1').decode(bytes.subarray(signedEnd))));
  out.coverage = {
    signedEnd,
    fileLength: bytes.length,
    wholeFile,
    revision: revIdx + 1,
    revisions: revs.length,
    later: revIdx >= 0 && !wholeFile ? laterChanges(index, revIdx) : [],
  };

  // 2. Parse /Contents
  const contentsBytes = rc.contents!.bytes;
  out.contentsBytes = contentsBytes.length;
  if (subFilter === 'adbe.x509.rsa_sha1')
    return unverified('adbe.x509.rsa_sha1 is a legacy signature format this tool does not support');
  if (subFilter !== undefined && !SUPPORTED.has(subFilter))
    return unverified(`the signature format ${subFilter} is not supported`);
  let sd: SignedData;
  try {
    const parsed = parseContentInfo(contentsBytes);
    sd = parsed.signedData;
    out.contentsUsed = parsed.length;
  } catch (e) {
    if (contentsBytes.every((b) => b === 0))
      return unverified(
        'the /Contents value is empty: the signature field was prepared but never signed',
      );
    const msg = e instanceof Error ? e.message : String(e);
    // Signature data that ends early inside zero padding: the declared length reaches into the zeros.
    let used = contentsBytes.length;
    while (used > 0 && contentsBytes[used - 1] === 0) used--;
    const declared = declaredLength(contentsBytes);
    if (declared !== undefined && declared > used + 2)
      return unverified(
        `the signature data in /Contents is cut short: it declares ${plural(declared, 'byte')} but only ${plural(used, 'byte')} are present`,
      );
    return unverified(
      /Truncated/.test(msg)
        ? `the signature data in /Contents is cut short (${msg})`
        : `the signature data in /Contents can't be read (${msg})`,
    );
  }

  const ranges = [bytes.subarray(0, l0), bytes.subarray(s1, signedEnd)];
  let contentParts: Uint8Array[] | undefined = ranges;
  const si0 = sd.signerInfos[0];
  if (si0) {
    out.digestAlgorithm = hashLabel(si0.digestAlgorithm.oid);
    out.signatureAlgorithm = sigAlgLabel(si0.signatureAlgorithm.oid);
  }

  // Encapsulated-content formats: compare the embedded hash of the byte ranges first.
  const preSteps: CheckStep[] = [];
  let embeddedMismatch = false;
  let docTst: ReturnType<typeof parseTstInfo> | undefined;
  if (subFilter === 'adbe.pkcs7.sha1' || (isTimestamp && sd.eContentType === OID.tstInfo)) {
    if (!sd.eContent) return unverified('the signature has no encapsulated content');
    let h: HashName | undefined = 'SHA-1';
    let expected = sd.eContent;
    if (isTimestamp) {
      try {
        docTst = parseTstInfo(sd.eContent);
      } catch (e) {
        return unverified(
          `the timestamp token can't be read (${e instanceof Error ? e.message : String(e)})`,
        );
      }
      h = HASHES[docTst.hashAlgorithm.oid];
      expected = docTst.imprint;
      if (!h)
        return unverified(
          `the digest algorithm ${hashLabel(docTst.hashAlgorithm.oid)} is not supported in this browser`,
        );
    }
    const actual = await digest(h, ranges);
    const ok = equalBytes(actual, expected);
    embeddedMismatch = !ok;
    preSteps.push({
      step: 'digest',
      outcome: ok ? 'pass' : 'fail',
      detail: `${h} of the signed bytes is ${hex(actual)}; the ${isTimestamp ? "token's message imprint" : 'signed content'} is ${hex(expected)}.`,
    });
    contentParts = undefined; // the CMS signs its encapsulated content
  }

  const cms = await checkCms(sd, contentParts);
  out.steps.push(...preSteps, ...cms.steps);
  if (embeddedMismatch) {
    out.status = 'broken';
    out.statusLine = STATUS_BROKEN_BYTES;
  } else {
    out.status = cms.status;
    out.statusLine = cms.statusLine;
  }
  if (cms.si) {
    const st = signingTime(cms.si);
    if (st) out.signingTime = { iso: st.toISOString(), source: 'signed attribute' };
  }
  if (docTst) out.signingTime = { iso: docTst.genTime.toISOString(), source: 'timestamp token' };

  // Certificates and chain
  const when = out.signingTime ? new Date(out.signingTime.iso) : undefined;
  const { summaries, chain } = await summarise(cms.certs, cms.signer, when);
  out.certificates = summaries;
  out.chain = chain;
  if (cms.signer) out.signer = cms.certs.indexOf(cms.signer);
  if (chain.length > 0) {
    const top = summaries[chain[chain.length - 1]!]!;
    const links = chain.map((i) => summaries[i]!);
    const broken = links.some((l) => l.link === 'broken');
    out.steps.push({
      step: 'chain',
      outcome: broken ? 'warn' : 'pass',
      detail: `${plural(chain.length, 'certificate')} in the chain, ending at ${top.selfSigned ? 'a self-signed certificate' : 'a certificate whose issuer is not included'} (${top.name}).${broken ? ' At least one link does not verify.' : ''}`,
    });
  }

  // Timestamp
  if (docTst) {
    out.timestamp = {
      genTime: docTst.genTime.toISOString(),
      policy: docTst.policy,
      tsa: docTst.tsa,
      hash: hashLabel(docTst.hashAlgorithm.oid),
      imprint: embeddedMismatch ? 'differs' : 'matches',
      token: out.status,
      tsaCertificate: cms.signer ? formatName(cms.signer.subject) : undefined,
    };
  } else if (cms.si?.unsignedAttrs?.get(OID.signatureTimeStampToken)?.[0]) {
    const node = cms.si.unsignedAttrs.get(OID.signatureTimeStampToken)![0]!;
    try {
      out.timestamp = await checkTimestampToken(raw(node), [cms.si.signature]);
      const t = out.timestamp;
      out.steps.push({
        step: 'timestamp',
        outcome: t.imprint === 'matches' && t.token === 'intact' ? 'pass' : 'warn',
        detail:
          t.imprint === 'matches'
            ? `The timestamp's imprint matches the ${t.hash} of the signature value; ${t.token === 'intact' ? "the TSA's signature on it is intact" : (t.tokenDetail ?? "the TSA's signature on it wasn't verified")}.`
            : t.imprint === 'differs'
              ? "The timestamp's imprint doesn't match the signature value: it belongs to a different signature."
              : `The timestamp uses ${t.hash}, which this browser can't compute.`,
      });
    } catch (e) {
      out.steps.push({
        step: 'timestamp',
        outcome: 'warn',
        detail: `A timestamp is attached but can't be read (${e instanceof Error ? e.message : String(e)}).`,
      });
    }
  }

  // Certification permissions
  if (kind === 'certification') {
    const p = mdp ?? 2;
    const later = out.coverage.later;
    if (later.length === 0) out.docMdp = { p, later: 'none', beyond: [] };
    else {
      const { beyond, unknown } = docMdpExcess(p, later);
      out.docMdp = { p, later: beyond.length ? 'beyond' : unknown ? 'unknown' : 'fit', beyond };
    }
  }
  return out;
}

/** Finds and checks every signature and document timestamp in a PDF. */
export async function verifyPdfSignatures(
  bytes: Uint8Array,
  opts: VerifyOptions = {},
): Promise<SignatureReport> {
  const index = indexPdf(bytes);
  const ctx = discover(index);
  let meta: Map<string, { dict: PdfDict; field?: string }> | undefined;
  let passwordNote: string | undefined;
  if (index.encrypted) {
    if (opts.decrypt) {
      try {
        const plain = await opts.decrypt(bytes, opts.password ?? '');
        const p = discover(indexPdf(plain));
        meta = new Map(
          p.candidates.map((c) => [
            p.brKey(c.dict),
            { dict: c.dict, field: p.fields.get(p.brKey(c.dict)) },
          ]),
        );
      } catch (e) {
        const code = (e as { code?: string }).code;
        if (code === 'WRONG_PASSWORD') throw e;
        passwordNote =
          code === 'PASSWORD_REQUIRED'
            ? "This PDF is password-protected. Its signatures were checked without the password, because the signature data isn't encrypted; enter the password to also see the names and reasons written in the signature fields."
            : "This PDF is encrypted and couldn't be decrypted here, so the names and reasons written in the signature fields can't be shown. The signatures were still checked, because the signature data isn't encrypted.";
      }
    } else {
      passwordNote =
        "This PDF is encrypted, so the names and reasons written in the signature fields can't be shown. The signatures were still checked, because the signature data isn't encrypted.";
    }
  }
  const ordered = ctx.candidates
    .map((c) => {
      const br = c.dict.map.get('ByteRange');
      const end =
        isArr(br) && br.items.length === 4
          ? Number(br.items[2]) + Number(br.items[3])
          : Number.POSITIVE_INFINITY;
      return { c, end: Number.isFinite(end) ? end : Number.POSITIVE_INFINITY };
    })
    .sort((a, b) => a.end - b.end);
  const signatures: SignatureCheck[] = [];
  for (const [i, { c }] of ordered.entries()) {
    opts.onProgress?.(i, ordered.length, `Signature ${i + 1} of ${ordered.length}`);
    signatures.push({ index: i + 1, ...(await checkOne(index, ctx, c, meta)) });
  }
  opts.onProgress?.(ordered.length, ordered.length, 'Done');
  return {
    fileBytes: bytes.length,
    revisions: index.revisions.length,
    encrypted: index.encrypted,
    passwordNote,
    signatures,
    emptyFields: ctx.emptyFields,
    dss: ctx.dss,
  };
}
