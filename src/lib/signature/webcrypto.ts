/**
 * Hashing and signature verification with WebCrypto (crypto.subtle), which exists in browsers,
 * workers and Node. Supported: RSASSA-PKCS1-v1_5, RSA-PSS, ECDSA on P-256/P-384/P-521 and,
 * where the runtime has it, Ed25519. Everything else comes back as `unsupported` with a name.
 */
import {
  type Asn1,
  CLASS_CONTEXT,
  child,
  concat,
  contents,
  is,
  oid,
  parseDer,
  smallInt,
  TAG,
  tlv,
} from './der.ts';
import { CURVES, HASHES, type HashName, hashLabel, OID, SIG_ALGS, sigAlgLabel } from './oids.ts';
import type { AlgorithmId, PublicKeyInfo } from './x509.ts';

const subtle = () => globalThis.crypto.subtle;

/** Hashes the parts as one message. */
export async function digest(hash: HashName, parts: Uint8Array[]): Promise<Uint8Array> {
  const data = parts.length === 1 ? parts[0]! : concat(parts);
  return new Uint8Array(await subtle().digest(hash, data as Uint8Array<ArrayBuffer>));
}

export function hashFor(alg: AlgorithmId): HashName | undefined {
  return HASHES[alg.oid];
}

export type VerifyOutcome =
  | { result: 'intact' }
  | { result: 'broken' }
  | { result: 'unsupported'; reason: string };

interface PssParams {
  hash: HashName;
  saltLength: number;
}

/** RSASSA-PSS-params: [0] hash (SHA-1), [1] MGF1 with hash (SHA-1), [2] salt length (20). */
export function parsePssParams(params: Asn1 | undefined): PssParams | { unsupported: string } {
  let hash: HashName = 'SHA-1';
  let mgfHash: HashName = 'SHA-1';
  let saltLength = 20;
  for (const p of params?.children ?? []) {
    if (!is(p, p.tag, CLASS_CONTEXT)) continue;
    const inner = p.children[0];
    if (!inner) continue;
    if (p.tag === 0) {
      const id = oid(child(inner, 0, 'hash'));
      const h = HASHES[id];
      if (!h) return { unsupported: `RSA-PSS with ${hashLabel(id)}` };
      hash = h;
    } else if (p.tag === 1) {
      const mgf = oid(child(inner, 0, 'mask generation function'));
      if (mgf !== OID.mgf1) return { unsupported: `RSA-PSS with mask generation ${mgf}` };
      const h = inner.children[1] ? HASHES[oid(child(inner.children[1], 0, 'MGF1 hash'))] : 'SHA-1';
      if (!h) return { unsupported: 'RSA-PSS with an unsupported MGF1 hash' };
      mgfHash = h;
    } else if (p.tag === 2) {
      saltLength = smallInt(inner);
    }
  }
  if (mgfHash !== hash)
    return {
      unsupported: `RSA-PSS with ${hash} and MGF1 ${mgfHash} (WebCrypto needs them to match)`,
    };
  return { hash, saltLength };
}

/** WebCrypto wants rsaEncryption in the SPKI; a key marked id-RSASSA-PSS is rewritten to it. */
function rsaSpki(key: PublicKeyInfo, spki: Uint8Array): Uint8Array {
  if (key.algorithmOid !== OID.rsaPss) return spki;
  const algId = Uint8Array.from([
    0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00,
  ]);
  return tlv(0x30, concat([algId, tlv(0x03, concat([Uint8Array.of(0), key.keyBits]))]));
}

/** DER Ecdsa-Sig-Value SEQUENCE { r, s } → r || s, each left-padded to the field size. */
export function ecdsaRaw(der: Uint8Array, size: number): Uint8Array | null {
  try {
    const seq = parseDer(der);
    if (!is(seq, TAG.SEQUENCE) || seq.children.length !== 2 || seq.end !== der.length) return null;
    const out = new Uint8Array(size * 2);
    for (let k = 0; k < 2; k++) {
      let v = contents(child(seq, k, k ? 's' : 'r'));
      while (v.length > 0 && v[0] === 0) v = v.subarray(1);
      if (v.length > size) return null;
      out.set(v, size * (k + 1) - v.length);
    }
    return out;
  } catch {
    return null;
  }
}

/**
 * Verifies `signature` over `data` with the key in `spki`. `digestHash` is the SignerInfo's
 * digest algorithm, used when the signature algorithm doesn't fix its own hash (rsaEncryption,
 * id-ecPublicKey).
 */
export async function verifySignature(
  key: PublicKeyInfo,
  spki: Uint8Array,
  alg: AlgorithmId,
  digestHash: HashName | undefined,
  data: Uint8Array,
  signature: Uint8Array,
): Promise<VerifyOutcome> {
  const info = SIG_ALGS[alg.oid];
  if (!info || info.kind === 'other')
    return {
      result: 'unsupported',
      reason: `the algorithm ${sigAlgLabel(alg.oid)} is not supported in this browser`,
    };
  const d = data as Uint8Array<ArrayBuffer>;
  const s = signature as Uint8Array<ArrayBuffer>;
  try {
    if (info.kind === 'rsa' || info.kind === 'pss') {
      if (key.type !== 'RSA')
        return {
          result: 'unsupported',
          reason: `the certificate holds a ${key.type} key but the signature is ${info.name}`,
        };
      const spkiBytes = rsaSpki(key, spki) as Uint8Array<ArrayBuffer>;
      if (info.kind === 'rsa') {
        const hash = info.hash ?? digestHash;
        if (!hash)
          return {
            result: 'unsupported',
            reason: 'the signature uses a hash this browser does not support',
          };
        const k = await subtle().importKey(
          'spki',
          spkiBytes,
          { name: 'RSASSA-PKCS1-v1_5', hash },
          false,
          ['verify'],
        );
        return (await subtle().verify('RSASSA-PKCS1-v1_5', k, s, d))
          ? { result: 'intact' }
          : { result: 'broken' };
      }
      const pss = parsePssParams(alg.params);
      if ('unsupported' in pss)
        return {
          result: 'unsupported',
          reason: `the algorithm ${pss.unsupported} is not supported in this browser`,
        };
      const k = await subtle().importKey(
        'spki',
        spkiBytes,
        { name: 'RSA-PSS', hash: pss.hash },
        false,
        ['verify'],
      );
      return (await subtle().verify({ name: 'RSA-PSS', saltLength: pss.saltLength }, k, s, d))
        ? { result: 'intact' }
        : { result: 'broken' };
    }
    if (info.kind === 'ecdsa') {
      if (key.type !== 'EC')
        return {
          result: 'unsupported',
          reason: `the certificate holds a ${key.type} key but the signature is ${info.name}`,
        };
      const curve = key.curveOid ? CURVES[key.curveOid] : undefined;
      if (!curve)
        return {
          result: 'unsupported',
          reason: `the curve ${key.curve} is not supported in this browser`,
        };
      const hash = info.hash ?? digestHash;
      if (!hash)
        return {
          result: 'unsupported',
          reason: 'the signature uses a hash this browser does not support',
        };
      const rawSig = ecdsaRaw(signature, curve.size);
      if (!rawSig) return { result: 'broken' };
      const k = await subtle().importKey(
        'spki',
        spki as Uint8Array<ArrayBuffer>,
        { name: 'ECDSA', namedCurve: curve.name },
        false,
        ['verify'],
      );
      return (await subtle().verify(
        { name: 'ECDSA', hash },
        k,
        rawSig as Uint8Array<ArrayBuffer>,
        d,
      ))
        ? { result: 'intact' }
        : { result: 'broken' };
    }
    // Ed25519
    let k: CryptoKey;
    try {
      k = await subtle().importKey(
        'spki',
        spki as Uint8Array<ArrayBuffer>,
        { name: 'Ed25519' },
        false,
        ['verify'],
      );
    } catch {
      return {
        result: 'unsupported',
        reason: 'the algorithm Ed25519 is not supported in this browser',
      };
    }
    return (await subtle().verify({ name: 'Ed25519' }, k, s, d))
      ? { result: 'intact' }
      : { result: 'broken' };
  } catch (e) {
    return {
      result: 'unsupported',
      reason: `the browser could not use the certificate's key (${e instanceof Error ? e.message : String(e)})`,
    };
  }
}
