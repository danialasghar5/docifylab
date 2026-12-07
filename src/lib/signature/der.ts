/**
 * A small ASN.1 reader for the DER (and the BER that some signers emit) inside PDF signatures.
 * It reads tag, length and value; constructed values are parsed into children eagerly.
 * Indefinite lengths (0x80) are accepted for constructed values, ended by 00 00, as Adobe and
 * some smart-card middleware write them. A tiny encoder at the bottom builds the few values we
 * have to re-encode (signed attributes as a SET, ECDSA public keys).
 */

export class DerError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DerError';
  }
}

export const CLASS_UNIVERSAL = 0;
export const CLASS_CONTEXT = 2;

export const TAG = {
  BOOLEAN: 1,
  INTEGER: 2,
  BIT_STRING: 3,
  OCTET_STRING: 4,
  NULL: 5,
  OID: 6,
  UTF8: 12,
  SEQUENCE: 16,
  SET: 17,
  PRINTABLE: 19,
  T61: 20,
  IA5: 22,
  UTC_TIME: 23,
  GENERALIZED_TIME: 24,
  VISIBLE: 26,
  UNIVERSAL: 28,
  BMP: 30,
} as const;

export interface Asn1 {
  /** 0 universal, 1 application, 2 context-specific, 3 private. */
  cls: number;
  constructed: boolean;
  tag: number;
  /** Offset of the first identifier byte in `buf`. */
  start: number;
  headerLength: number;
  /** Length of the contents (for indefinite lengths: up to the end-of-contents marker). */
  length: number;
  indefinite: boolean;
  /** Offset just past this element, including any end-of-contents marker. */
  end: number;
  buf: Uint8Array;
  children: Asn1[];
}

const MAX_DEPTH = 64;

/** Parses one element at `offset`. Throws DerError when the bytes run out or are malformed. */
export function parseDer(buf: Uint8Array, offset = 0, depth = 0): Asn1 {
  if (depth > MAX_DEPTH) throw new DerError('Nested too deeply.');
  let p = offset;
  const need = (n: number) => {
    if (p + n > buf.length) throw new DerError(`Truncated at byte ${p}: ${n} more byte(s) needed.`);
  };
  need(1);
  const id = buf[p++]!;
  const cls = id >> 6;
  const constructed = (id & 0x20) !== 0;
  let tag = id & 0x1f;
  if (tag === 0x1f) {
    tag = 0;
    for (let i = 0; ; i++) {
      need(1);
      const b = buf[p++]!;
      tag = tag * 128 + (b & 0x7f);
      if ((b & 0x80) === 0) break;
      if (i > 4) throw new DerError('Tag number too large.');
    }
  }
  need(1);
  const first = buf[p++]!;
  let length = 0;
  let indefinite = false;
  if (first < 0x80) {
    length = first;
  } else if (first === 0x80) {
    if (!constructed) throw new DerError('Indefinite length on a primitive value.');
    indefinite = true;
  } else {
    const n = first & 0x7f;
    if (n > 6) throw new DerError('Length too large.');
    need(n);
    for (let i = 0; i < n; i++) length = length * 256 + buf[p++]!;
  }
  const headerLength = p - offset;
  const children: Asn1[] = [];
  let end: number;
  if (indefinite) {
    let q = p;
    for (;;) {
      if (q + 2 > buf.length) throw new DerError('Truncated: missing end-of-contents marker.');
      if (buf[q] === 0 && buf[q + 1] === 0) break;
      const child = parseDer(buf, q, depth + 1);
      children.push(child);
      q = child.end;
    }
    length = q - p;
    end = q + 2;
  } else {
    end = p + length;
    if (end > buf.length)
      throw new DerError(
        `Truncated: a value declares ${length} bytes but only ${buf.length - p} remain.`,
      );
    if (constructed) {
      let q = p;
      while (q < end) {
        const child = parseDer(buf, q, depth + 1);
        if (child.end > end) throw new DerError('A nested value runs past its parent.');
        children.push(child);
        q = child.end;
      }
    }
  }
  return {
    cls,
    constructed,
    tag,
    start: offset,
    headerLength,
    length,
    indefinite,
    end,
    buf,
    children,
  };
}

/** The value bytes (without tag and length). */
export function contents(n: Asn1): Uint8Array {
  const s = n.start + n.headerLength;
  return n.buf.subarray(s, s + n.length);
}

/** The whole element, tag and length included. */
export function raw(n: Asn1): Uint8Array {
  return n.buf.subarray(n.start, n.end);
}

export function is(n: Asn1 | undefined, tag: number, cls = CLASS_UNIVERSAL): n is Asn1 {
  return n !== undefined && n.cls === cls && n.tag === tag;
}

export function expect(
  n: Asn1 | undefined,
  tag: number,
  what: string,
  cls = CLASS_UNIVERSAL,
): Asn1 {
  if (!is(n, tag, cls)) throw new DerError(`Expected ${what}.`);
  return n;
}

export function child(n: Asn1, i: number, what: string): Asn1 {
  const c = n.children[i];
  if (!c) throw new DerError(`Missing ${what}.`);
  return c;
}

/** Dotted OID string. */
export function oid(n: Asn1): string {
  if (!is(n, TAG.OID)) throw new DerError('Expected an object identifier.');
  const b = contents(n);
  if (b.length === 0) throw new DerError('Empty object identifier.');
  const parts: number[] = [];
  let v = 0;
  for (const byte of b) {
    v = v * 128 + (byte & 0x7f);
    if ((byte & 0x80) === 0) {
      parts.push(v);
      v = 0;
    }
  }
  const head = parts.shift()!;
  const a = head < 40 ? 0 : head < 80 ? 1 : 2;
  return [a, head - a * 40, ...parts].join('.');
}

/** Contents of an OCTET STRING, joining the pieces of a constructed (BER) one. */
export function octets(n: Asn1): Uint8Array {
  if (!n.constructed) return contents(n);
  return concat(n.children.map(octets));
}

/** Contents of a BIT STRING without the unused-bits byte. */
export function bits(n: Asn1): Uint8Array {
  const c = n.constructed
    ? concat(n.children.map((x) => contents(x).subarray(1)))
    : contents(n).subarray(1);
  return c;
}

/** INTEGER as a non-negative bigint (serials, RSA moduli). */
export function bigint(n: Asn1): bigint {
  let v = 0n;
  for (const b of contents(n)) v = (v << 8n) | BigInt(b);
  return v;
}

export function smallInt(n: Asn1): number {
  const b = contents(n);
  if (b.length > 6) throw new DerError('Integer too large.');
  let v = 0;
  for (const x of b) v = v * 256 + x;
  if (b.length > 0 && b[0]! & 0x80) v -= 2 ** (8 * b.length);
  return v;
}

/** Decodes the string types used in names. */
export function text(n: Asn1): string {
  const b = n.constructed ? octets(n) : contents(n);
  switch (n.tag) {
    case TAG.UTF8:
      return new TextDecoder('utf-8').decode(b);
    case TAG.BMP: {
      let s = '';
      for (let i = 0; i + 1 < b.length; i += 2) s += String.fromCharCode((b[i]! << 8) | b[i + 1]!);
      return s;
    }
    case TAG.UNIVERSAL: {
      let s = '';
      for (let i = 0; i + 3 < b.length; i += 4)
        s += String.fromCodePoint(
          ((b[i]! << 24) | (b[i + 1]! << 16) | (b[i + 2]! << 8) | b[i + 3]!) >>> 0,
        );
      return s;
    }
    default:
      return new TextDecoder('latin1').decode(b);
  }
}

/** UTCTime or GeneralizedTime as a Date (UTC). */
export function time(n: Asn1): Date {
  const s = new TextDecoder('latin1').decode(contents(n));
  let m: RegExpMatchArray | null;
  if (n.tag === TAG.UTC_TIME) {
    m = s.match(/^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?Z$/);
    if (!m) throw new DerError(`Unreadable UTCTime "${s}".`);
    const yy = Number(m[1]);
    return new Date(
      Date.UTC(
        yy >= 50 ? 1900 + yy : 2000 + yy,
        Number(m[2]) - 1,
        Number(m[3]),
        Number(m[4]),
        Number(m[5]),
        Number(m[6] ?? 0),
      ),
    );
  }
  if (n.tag === TAG.GENERALIZED_TIME) {
    m = s.match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?(?:[.,](\d+))?Z$/);
    if (!m) throw new DerError(`Unreadable GeneralizedTime "${s}".`);
    const ms = m[7] ? Math.round(Number(`0.${m[7]}`) * 1000) : 0;
    return new Date(
      Date.UTC(
        Number(m[1]),
        Number(m[2]) - 1,
        Number(m[3]),
        Number(m[4]),
        Number(m[5]),
        Number(m[6] ?? 0),
        ms,
      ),
    );
  }
  throw new DerError('Expected a time.');
}

export function concat(parts: Uint8Array[]): Uint8Array {
  let len = 0;
  for (const p of parts) len += p.length;
  const out = new Uint8Array(len);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

export function hex(b: Uint8Array, sep = ''): string {
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join(sep);
}

// ---------------------------------------------------------------- encoder

function lengthBytes(n: number): number[] {
  if (n < 0x80) return [n];
  const out: number[] = [];
  while (n > 0) {
    out.unshift(n & 0xff);
    n = Math.floor(n / 256);
  }
  return [0x80 | out.length, ...out];
}

/** One element with a single-byte identifier and a definite length. */
export function tlv(id: number, body: Uint8Array): Uint8Array {
  return concat([Uint8Array.of(id, ...lengthBytes(body.length)), body]);
}

/** Re-encodes a constructed element with a new identifier byte and a definite length (DER). */
export function retag(n: Asn1, id: number): Uint8Array {
  if (!n.indefinite) {
    const out = raw(n).slice();
    out[0] = id;
    return out;
  }
  return tlv(
    id,
    concat(n.children.map((c) => (c.indefinite ? retag(c, c.buf[c.start]!) : raw(c)))),
  );
}
