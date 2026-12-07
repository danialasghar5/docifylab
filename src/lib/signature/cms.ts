/**
 * CMS SignedData (RFC 5652) and RFC 3161 TSTInfo, read as far as signature checking needs:
 * the signer infos, their signed and unsigned attributes, the embedded certificates and the
 * encapsulated content.
 */
import {
  type Asn1,
  CLASS_CONTEXT,
  child,
  contents,
  DerError,
  expect,
  is,
  octets,
  oid,
  parseDer,
  raw,
  retag,
  TAG,
  time,
} from './der.ts';
import { OID } from './oids.ts';
import { type AlgorithmId, algorithmId, formatName, parseName } from './x509.ts';

export type SignerId =
  | { kind: 'issuerSerial'; issuerDer: Uint8Array; serial: Uint8Array }
  | { kind: 'keyId'; keyId: Uint8Array };

export interface SignerInfo {
  sid: SignerId;
  digestAlgorithm: AlgorithmId;
  /** Signed attributes by OID, each with its values. */
  signedAttrs?: Map<string, Asn1[]>;
  /** The signed attributes re-encoded as a DER SET (tag 0x31): the bytes the signature covers. */
  signedAttrsDer?: Uint8Array;
  signatureAlgorithm: AlgorithmId;
  signature: Uint8Array;
  unsignedAttrs?: Map<string, Asn1[]>;
}

export interface SignedData {
  eContentType: string;
  /** Encapsulated content; absent for detached signatures. */
  eContent?: Uint8Array;
  /** DER of each certificate carried in the signature. */
  certificates: Uint8Array[];
  crls: number;
  signerInfos: SignerInfo[];
}

export interface ParsedContentInfo {
  signedData: SignedData;
  /** Bytes the ContentInfo occupies; anything after it in /Contents is padding. */
  length: number;
}

function attributes(n: Asn1): Map<string, Asn1[]> {
  const map = new Map<string, Asn1[]>();
  for (const attr of n.children) {
    const type = oid(child(attr, 0, 'attribute type'));
    const values = expect(attr.children[1], TAG.SET, 'attribute values');
    map.set(type, [...(map.get(type) ?? []), ...values.children]);
  }
  return map;
}

function parseSignerInfo(n: Asn1): SignerInfo {
  expect(n, TAG.SEQUENCE, 'a signer info');
  let i = 1; // skip version
  const sidNode = child(n, i++, 'signer identifier');
  let sid: SignerId;
  if (sidNode.cls === 0 && sidNode.tag === TAG.SEQUENCE) {
    sid = {
      kind: 'issuerSerial',
      issuerDer: raw(child(sidNode, 0, 'issuer')),
      serial: contents(expect(sidNode.children[1], TAG.INTEGER, 'a serial number')),
    };
  } else if (sidNode.cls === CLASS_CONTEXT && sidNode.tag === 0) {
    sid = { kind: 'keyId', keyId: sidNode.constructed ? octets(sidNode) : contents(sidNode) };
  } else {
    throw new DerError('Unrecognised signer identifier.');
  }
  const digestAlgorithm = algorithmId(child(n, i++, 'digest algorithm'));
  let signedAttrs: Map<string, Asn1[]> | undefined;
  let signedAttrsDer: Uint8Array | undefined;
  if (is(n.children[i], 0, CLASS_CONTEXT)) {
    const node = n.children[i++]!;
    signedAttrs = attributes(node);
    signedAttrsDer = retag(node, 0x31);
  }
  const signatureAlgorithm = algorithmId(child(n, i++, 'signature algorithm'));
  const signature = octets(expect(n.children[i++], TAG.OCTET_STRING, 'a signature value'));
  let unsignedAttrs: Map<string, Asn1[]> | undefined;
  if (is(n.children[i], 1, CLASS_CONTEXT)) unsignedAttrs = attributes(n.children[i]!);
  return {
    sid,
    digestAlgorithm,
    signedAttrs,
    signedAttrsDer,
    signatureAlgorithm,
    signature,
    unsignedAttrs,
  };
}

/** Parses a ContentInfo holding SignedData. Throws DerError on anything malformed. */
export function parseContentInfo(bytes: Uint8Array): ParsedContentInfo {
  const ci = parseDer(bytes);
  expect(ci, TAG.SEQUENCE, 'a CMS ContentInfo');
  const type = oid(child(ci, 0, 'content type'));
  if (type !== OID.signedData)
    throw new DerError(`The signature is CMS content of type ${type}, not SignedData.`);
  const wrapper = expect(ci.children[1], 0, 'the SignedData content', CLASS_CONTEXT);
  const sd = expect(wrapper.children[0], TAG.SEQUENCE, 'SignedData');
  // version, digestAlgorithms, encapContentInfo
  const encap = expect(sd.children[2], TAG.SEQUENCE, 'the encapsulated content info');
  const eContentType = oid(child(encap, 0, 'content type'));
  let eContent: Uint8Array | undefined;
  const ec = encap.children[1];
  if (ec && is(ec, 0, CLASS_CONTEXT)) {
    const inner = ec.children[0];
    if (inner) eContent = octets(inner);
  }
  let i = 3;
  const certificates: Uint8Array[] = [];
  let crls = 0;
  if (is(sd.children[i], 0, CLASS_CONTEXT)) {
    for (const c of sd.children[i]!.children) if (is(c, TAG.SEQUENCE)) certificates.push(raw(c));
    i++;
  }
  if (is(sd.children[i], 1, CLASS_CONTEXT)) {
    crls = sd.children[i]!.children.length;
    i++;
  }
  const infos = expect(sd.children[i], TAG.SET, 'the signer infos');
  return {
    signedData: {
      eContentType,
      eContent,
      certificates,
      crls,
      signerInfos: infos.children.map(parseSignerInfo),
    },
    length: ci.end,
  };
}

export function messageDigest(si: SignerInfo): Uint8Array | undefined {
  const v = si.signedAttrs?.get(OID.messageDigest)?.[0];
  return v ? octets(v) : undefined;
}

export function signingTime(si: SignerInfo): Date | undefined {
  const v = si.signedAttrs?.get(OID.signingTime)?.[0];
  if (!v) return undefined;
  try {
    return time(v);
  } catch {
    return undefined;
  }
}

export interface TstInfo {
  policy: string;
  hashAlgorithm: AlgorithmId;
  imprint: Uint8Array;
  serial: Uint8Array;
  genTime: Date;
  /** The TSA's name from the token, if given. */
  tsa?: string;
}

function generalName(n: Asn1): string {
  if (n.tag === 4 && n.children[0]) return formatName(parseName(n.children[0]));
  if (n.tag === 1 || n.tag === 2 || n.tag === 6)
    return new TextDecoder('latin1').decode(contents(n));
  return '(unreadable name)';
}

export function parseTstInfo(der: Uint8Array): TstInfo {
  const t = parseDer(der);
  expect(t, TAG.SEQUENCE, 'TSTInfo');
  const policy = oid(child(t, 1, 'policy'));
  const mi = expect(t.children[2], TAG.SEQUENCE, 'a message imprint');
  const hashAlgorithm = algorithmId(child(mi, 0, 'imprint hash algorithm'));
  const imprint = octets(expect(mi.children[1], TAG.OCTET_STRING, 'a hashed message'));
  const serial = contents(expect(t.children[3], TAG.INTEGER, 'a token serial'));
  const genTime = time(expect(t.children[4], TAG.GENERALIZED_TIME, 'genTime'));
  let tsa: string | undefined;
  for (const c of t.children.slice(5)) {
    if (is(c, 0, CLASS_CONTEXT) && c.children[0]) tsa = generalName(c.children[0]);
  }
  return { policy, hashAlgorithm, imprint, serial, genTime, tsa };
}
