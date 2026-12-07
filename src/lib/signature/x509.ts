/** X.509 certificate fields the report shows, read from DER. */
import {
  type Asn1,
  bigint,
  bits,
  CLASS_CONTEXT,
  child,
  contents,
  DerError,
  equalBytes,
  expect,
  hex,
  is,
  octets,
  oid,
  parseDer,
  raw,
  TAG,
  text,
  time,
} from './der.ts';
import { CURVES, KEY_USAGE, NAME_ATTRS, OID, OTHER_CURVES } from './oids.ts';

export interface AlgorithmId {
  oid: string;
  params?: Asn1;
}

export interface NameAttr {
  /** Short label such as CN, O, OU, C, emailAddress, or the dotted OID. */
  type: string;
  value: string;
}

export interface PublicKeyInfo {
  type: 'RSA' | 'EC' | 'Ed25519' | 'Ed448' | 'DSA' | 'other';
  /** RSA modulus size or curve size in bits. */
  bits?: number;
  /** Curve name for EC keys (P-256, brainpoolP256r1, or the OID). */
  curve?: string;
  /** The OID of the curve for EC keys. */
  curveOid?: string;
  algorithmOid: string;
  /** Raw subjectPublicKey bits (for subject key identifiers). */
  keyBits: Uint8Array;
}

export interface Certificate {
  der: Uint8Array;
  tbs: Uint8Array;
  serial: Uint8Array;
  issuerDer: Uint8Array;
  subjectDer: Uint8Array;
  issuer: NameAttr[];
  subject: NameAttr[];
  notBefore: Date;
  notAfter: Date;
  spki: Uint8Array;
  key: PublicKeyInfo;
  signatureAlgorithm: AlgorithmId;
  signature: Uint8Array;
  keyUsage?: string[];
  subjectKeyId?: Uint8Array;
  authorityKeyId?: Uint8Array;
  isCA?: boolean;
}

export function algorithmId(n: Asn1): AlgorithmId {
  expect(n, TAG.SEQUENCE, 'an algorithm identifier');
  const params = n.children[1];
  return {
    oid: oid(child(n, 0, 'algorithm')),
    params: params && !is(params, TAG.NULL) ? params : undefined,
  };
}

export function parseName(n: Asn1): NameAttr[] {
  expect(n, TAG.SEQUENCE, 'a name');
  const out: NameAttr[] = [];
  for (const rdn of n.children) {
    for (const atv of rdn.children) {
      const type = oid(child(atv, 0, 'attribute type'));
      const v = child(atv, 1, 'attribute value');
      let value: string;
      try {
        value = text(v);
      } catch {
        value = `#${hex(contents(v))}`;
      }
      out.push({ type: NAME_ATTRS[type] ?? type, value });
    }
  }
  return out;
}

/** "CN=Jane Doe, O=Example Ltd, C=GB" */
export function formatName(name: NameAttr[]): string {
  if (name.length === 0) return '(empty name)';
  return name.map((a) => `${a.type}=${a.value}`).join(', ');
}

/** The name a person would use: CN, else O, else the whole name. */
export function displayName(name: NameAttr[]): string {
  const pick = (t: string) => name.find((a) => a.type === t)?.value;
  return pick('CN') ?? pick('O') ?? formatName(name);
}

function parseKey(spki: Asn1): PublicKeyInfo {
  const alg = algorithmId(child(spki, 0, 'key algorithm'));
  const keyBits = bits(child(spki, 1, 'public key'));
  if (alg.oid === OID.rsaEncryption || alg.oid === OID.rsaPss) {
    let size: number | undefined;
    try {
      const rsa = parseDer(keyBits);
      size = bigint(child(rsa, 0, 'modulus')).toString(2).length;
    } catch {}
    return { type: 'RSA', bits: size, algorithmOid: alg.oid, keyBits };
  }
  if (alg.oid === OID.ecPublicKey) {
    const curveOid = alg.params && is(alg.params, TAG.OID) ? oid(alg.params) : undefined;
    const known = curveOid ? CURVES[curveOid] : undefined;
    const name =
      known?.name ?? (curveOid ? (OTHER_CURVES[curveOid] ?? curveOid) : 'explicit parameters');
    const fieldBits = known
      ? known.name === 'P-521'
        ? 521
        : known.size * 8
      : keyBits.length > 1
        ? ((keyBits.length - 1) / 2) * 8
        : undefined;
    return { type: 'EC', bits: fieldBits, curve: name, curveOid, algorithmOid: alg.oid, keyBits };
  }
  if (alg.oid === OID.ed25519)
    return { type: 'Ed25519', bits: 256, algorithmOid: alg.oid, keyBits };
  if (alg.oid === OID.ed448) return { type: 'Ed448', bits: 456, algorithmOid: alg.oid, keyBits };
  if (alg.oid === OID.dsa) return { type: 'DSA', algorithmOid: alg.oid, keyBits };
  return { type: 'other', algorithmOid: alg.oid, keyBits };
}

/** "RSA 2048-bit", "EC P-256", "Ed25519". */
export function keyLabel(k: PublicKeyInfo): string {
  if (k.type === 'RSA') return k.bits ? `RSA ${k.bits}-bit` : 'RSA';
  if (k.type === 'EC') return `EC ${k.curve}`;
  if (k.type === 'other') return `Key type ${k.algorithmOid}`;
  return k.type;
}

export function parseCertificate(der: Uint8Array): Certificate {
  const cert = parseDer(der);
  expect(cert, TAG.SEQUENCE, 'a certificate');
  const tbs = expect(cert.children[0], TAG.SEQUENCE, 'the certificate body');
  const signatureAlgorithm = algorithmId(child(cert, 1, 'certificate signature algorithm'));
  const sigNode = expect(cert.children[2], TAG.BIT_STRING, 'the certificate signature');

  let i = 0;
  if (is(tbs.children[0], 0, CLASS_CONTEXT)) i++; // [0] version
  const serial = contents(expect(tbs.children[i++], TAG.INTEGER, 'a serial number'));
  i++; // inner signature algorithm
  const issuerNode = child(tbs, i++, 'issuer');
  const validity = child(tbs, i++, 'validity');
  const subjectNode = child(tbs, i++, 'subject');
  const spkiNode = expect(tbs.children[i++], TAG.SEQUENCE, 'a public key');

  const c: Certificate = {
    der: raw(cert),
    tbs: raw(tbs),
    serial,
    issuerDer: raw(issuerNode),
    subjectDer: raw(subjectNode),
    issuer: parseName(issuerNode),
    subject: parseName(subjectNode),
    notBefore: time(child(validity, 0, 'start of validity')),
    notAfter: time(child(validity, 1, 'end of validity')),
    spki: raw(spkiNode),
    key: parseKey(spkiNode),
    signatureAlgorithm,
    signature: bits(sigNode),
  };

  for (; i < tbs.children.length; i++) {
    const n = tbs.children[i]!;
    if (!is(n, 3, CLASS_CONTEXT)) continue;
    for (const ext of n.children[0]?.children ?? []) {
      try {
        const id = oid(child(ext, 0, 'extension id'));
        const valueNode = ext.children[ext.children.length - 1]!;
        const value = parseDer(octets(valueNode));
        if (id === OID.keyUsage) {
          const b = bits(value);
          c.keyUsage = KEY_USAGE.filter((_, k) => ((b[k >> 3] ?? 0) & (0x80 >> (k & 7))) !== 0);
        } else if (id === OID.basicConstraints) {
          const ca = value.children[0];
          c.isCA = is(ca, TAG.BOOLEAN) && contents(ca)[0] !== 0;
        } else if (id === OID.subjectKeyIdentifier) {
          c.subjectKeyId = contents(value);
        } else if (id === OID.authorityKeyIdentifier) {
          const k = value.children.find((x) => is(x, 0, CLASS_CONTEXT));
          if (k) c.authorityKeyId = contents(k);
        }
      } catch {
        // An unreadable extension is skipped; the rest of the certificate still shows.
      }
    }
  }
  return c;
}

/** Issuer and subject names are byte-identical. */
export function isSelfIssued(c: Certificate): boolean {
  return equalBytes(c.issuerDer, c.subjectDer);
}

export function serialHex(c: Certificate): string {
  let s = c.serial;
  while (s.length > 1 && s[0] === 0) s = s.subarray(1);
  return hex(s, ':').toUpperCase();
}

export function tryParseCertificate(der: Uint8Array): Certificate | null {
  try {
    return parseCertificate(der);
  } catch (e) {
    if (e instanceof DerError) return null;
    throw e;
  }
}
