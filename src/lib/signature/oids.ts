/** Object identifiers the signature check reads, with display names. */

export const OID = {
  signedData: '1.2.840.113549.1.7.2',
  data: '1.2.840.113549.1.7.1',
  tstInfo: '1.2.840.113549.1.9.16.1.4',
  contentType: '1.2.840.113549.1.9.3',
  messageDigest: '1.2.840.113549.1.9.4',
  signingTime: '1.2.840.113549.1.9.5',
  signatureTimeStampToken: '1.2.840.113549.1.9.16.2.14',
  signingCertificateV2: '1.2.840.113549.1.9.16.2.47',
  rsaEncryption: '1.2.840.113549.1.1.1',
  rsaPss: '1.2.840.113549.1.1.10',
  mgf1: '1.2.840.113549.1.1.8',
  ecPublicKey: '1.2.840.10045.2.1',
  ed25519: '1.3.101.112',
  ed448: '1.3.101.113',
  dsa: '1.2.840.10040.4.1',
  keyUsage: '2.5.29.15',
  basicConstraints: '2.5.29.19',
  subjectKeyIdentifier: '2.5.29.14',
  authorityKeyIdentifier: '2.5.29.35',
} as const;

export type HashName = 'SHA-1' | 'SHA-256' | 'SHA-384' | 'SHA-512';

/** Digest algorithm OIDs WebCrypto can compute. */
export const HASHES: Record<string, HashName> = {
  '1.3.14.3.2.26': 'SHA-1',
  '2.16.840.1.101.3.4.2.1': 'SHA-256',
  '2.16.840.1.101.3.4.2.2': 'SHA-384',
  '2.16.840.1.101.3.4.2.3': 'SHA-512',
};

/** Hashes WebCrypto can't compute, named for the "couldn't verify" message. */
export const OTHER_HASHES: Record<string, string> = {
  '2.16.840.1.101.3.4.2.4': 'SHA-224',
  '1.2.840.113549.2.5': 'MD5',
  '1.3.36.3.2.1': 'RIPEMD-160',
  '2.16.840.1.101.3.4.2.8': 'SHA3-256',
  '2.16.840.1.101.3.4.2.9': 'SHA3-384',
  '2.16.840.1.101.3.4.2.10': 'SHA3-512',
  '1.2.643.7.1.1.2.2': 'GOST R 34.11-2012 (256-bit)',
  '1.2.643.7.1.1.2.3': 'GOST R 34.11-2012 (512-bit)',
  '1.2.156.10197.1.401': 'SM3',
};

export function hashLabel(oid: string): string {
  return HASHES[oid] ?? OTHER_HASHES[oid] ?? oid;
}

/** Signature algorithms: how to verify, and the hash they fix (if any). */
export const SIG_ALGS: Record<
  string,
  { name: string; kind: 'rsa' | 'pss' | 'ecdsa' | 'eddsa' | 'other'; hash?: HashName }
> = {
  '1.2.840.113549.1.1.1': { name: 'RSA (PKCS #1 v1.5)', kind: 'rsa' },
  '1.2.840.113549.1.1.5': { name: 'RSA (PKCS #1 v1.5) with SHA-1', kind: 'rsa', hash: 'SHA-1' },
  '1.2.840.113549.1.1.11': {
    name: 'RSA (PKCS #1 v1.5) with SHA-256',
    kind: 'rsa',
    hash: 'SHA-256',
  },
  '1.2.840.113549.1.1.12': {
    name: 'RSA (PKCS #1 v1.5) with SHA-384',
    kind: 'rsa',
    hash: 'SHA-384',
  },
  '1.2.840.113549.1.1.13': {
    name: 'RSA (PKCS #1 v1.5) with SHA-512',
    kind: 'rsa',
    hash: 'SHA-512',
  },
  '1.2.840.113549.1.1.10': { name: 'RSA-PSS', kind: 'pss' },
  '1.2.840.10045.2.1': { name: 'ECDSA', kind: 'ecdsa' },
  '1.2.840.10045.4.1': { name: 'ECDSA with SHA-1', kind: 'ecdsa', hash: 'SHA-1' },
  '1.2.840.10045.4.3.2': { name: 'ECDSA with SHA-256', kind: 'ecdsa', hash: 'SHA-256' },
  '1.2.840.10045.4.3.3': { name: 'ECDSA with SHA-384', kind: 'ecdsa', hash: 'SHA-384' },
  '1.2.840.10045.4.3.4': { name: 'ECDSA with SHA-512', kind: 'ecdsa', hash: 'SHA-512' },
  '1.3.101.112': { name: 'Ed25519', kind: 'eddsa' },
  '1.3.101.113': { name: 'Ed448', kind: 'other' },
  '1.2.840.113549.1.1.14': { name: 'RSA with SHA-224', kind: 'other' },
  '1.2.840.113549.1.1.4': { name: 'RSA with MD5', kind: 'other' },
  '1.2.840.10040.4.3': { name: 'DSA with SHA-1', kind: 'other' },
  '2.16.840.1.101.3.4.3.2': { name: 'DSA with SHA-256', kind: 'other' },
  '1.2.643.7.1.1.3.2': { name: 'GOST R 34.10-2012 (256-bit)', kind: 'other' },
  '1.2.643.7.1.1.3.3': { name: 'GOST R 34.10-2012 (512-bit)', kind: 'other' },
  '1.2.156.10197.1.501': { name: 'SM2 with SM3', kind: 'other' },
};

export function sigAlgLabel(oid: string): string {
  return SIG_ALGS[oid]?.name ?? oid;
}

/** Named curves WebCrypto supports, with their field size in bytes. */
export const CURVES: Record<string, { name: 'P-256' | 'P-384' | 'P-521'; size: number }> = {
  '1.2.840.10045.3.1.7': { name: 'P-256', size: 32 },
  '1.3.132.0.34': { name: 'P-384', size: 48 },
  '1.3.132.0.35': { name: 'P-521', size: 66 },
};

export const OTHER_CURVES: Record<string, string> = {
  '1.3.36.3.3.2.8.1.1.7': 'brainpoolP256r1',
  '1.3.36.3.3.2.8.1.1.11': 'brainpoolP384r1',
  '1.3.36.3.3.2.8.1.1.13': 'brainpoolP512r1',
  '1.3.132.0.10': 'secp256k1',
};

/** Name attributes, short label first. */
export const NAME_ATTRS: Record<string, string> = {
  '2.5.4.3': 'CN',
  '2.5.4.4': 'SN',
  '2.5.4.5': 'serialNumber',
  '2.5.4.6': 'C',
  '2.5.4.7': 'L',
  '2.5.4.8': 'ST',
  '2.5.4.9': 'street',
  '2.5.4.10': 'O',
  '2.5.4.11': 'OU',
  '2.5.4.12': 'title',
  '2.5.4.42': 'GN',
  '2.5.4.97': 'organizationIdentifier',
  '1.2.840.113549.1.9.1': 'emailAddress',
  '0.9.2342.19200300.100.1.25': 'DC',
  '0.9.2342.19200300.100.1.1': 'UID',
};

export const KEY_USAGE = [
  'digital signature',
  'non-repudiation',
  'key encipherment',
  'data encipherment',
  'key agreement',
  'certificate signing',
  'CRL signing',
  'encipher only',
  'decipher only',
];
