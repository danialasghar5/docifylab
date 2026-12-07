import { describe, expect, it } from 'vitest';
import { contents, DerError, octets, oid, parseDer, retag, text, time } from './der.ts';
import { der } from './test-fixtures.ts';

const b = (...x: number[]) => Uint8Array.from(x);

describe('parseDer', () => {
  it('reads short and long-form lengths', () => {
    const short = parseDer(b(0x04, 0x03, 1, 2, 3));
    expect([short.tag, short.length, short.end]).toEqual([4, 3, 5]);
    const body = new Uint8Array(300).fill(7);
    const long = parseDer(der.octet(body));
    expect(long.headerLength).toBe(4); // 04 82 01 2c
    expect(long.length).toBe(300);
    expect(contents(long)).toEqual(body);
  });

  it('parses constructed values into children and ignores trailing padding', () => {
    const seq = parseDer(b(0x30, 0x05, 0x02, 0x01, 0x05, 0x05, 0x00, 0x00, 0x00, 0x00));
    // The SEQUENCE is 7 bytes; the rest is padding the caller decides about.
    expect(seq.end).toBe(7);
    expect(seq.children.map((c) => c.tag)).toEqual([2, 5]);
  });

  it('reads BER indefinite lengths for constructed values, including nesting', () => {
    const inner = der.indef(0x30, der.int(1), der.indef(0xa0, der.octet(b(9, 9))));
    const n = parseDer(concatAll(inner, b(0, 0, 0)));
    expect(n.indefinite).toBe(true);
    expect(n.end).toBe(inner.length);
    expect(n.children).toHaveLength(2);
    expect(n.children[1]!.children[0]!.length).toBe(2);
    // Re-encoded as DER with a definite length.
    const re = parseDer(retag(n, 0x31));
    expect(re.indefinite).toBe(false);
    expect(re.tag).toBe(17);
    expect(re.children).toHaveLength(2);
  });

  it('joins the pieces of a constructed OCTET STRING', () => {
    const n = parseDer(der.indef(0x24, der.octet(b(1, 2)), der.octet(b(3))));
    expect(octets(n)).toEqual(b(1, 2, 3));
  });

  it('rejects truncated data, indefinite primitives and children that overrun', () => {
    expect(() => parseDer(b(0x30, 0x05, 0x02, 0x01))).toThrow(DerError);
    expect(() => parseDer(b(0x30, 0x82, 0x01))).toThrow(/Truncated/);
    expect(() => parseDer(b(0x04, 0x80, 0x00, 0x00))).toThrow(/primitive/);
    expect(() => parseDer(b(0x30, 0x80, 0x02, 0x01, 0x01))).toThrow(/end-of-contents/);
    expect(() => parseDer(b(0x30, 0x03, 0x04, 0x05, 0x00))).toThrow(DerError);
  });

  it('reads high tag numbers', () => {
    const n = parseDer(b(0x9f, 0x81, 0x00, 0x01, 0xff));
    expect([n.cls, n.tag, n.length]).toEqual([2, 128, 1]);
  });
});

describe('value readers', () => {
  it('decodes OIDs, including large arcs', () => {
    expect(oid(parseDer(der.oid('1.2.840.113549.1.9.16.2.14')))).toBe('1.2.840.113549.1.9.16.2.14');
    expect(oid(parseDer(der.oid('2.16.840.1.101.3.4.2.1')))).toBe('2.16.840.1.101.3.4.2.1');
  });

  it('decodes UTCTime around the 1950/2050 pivot and GeneralizedTime with fractions', () => {
    const utc = (s: string) =>
      time(parseDer(concatAll(b(0x17, s.length), new TextEncoder().encode(s))));
    expect(utc('491231235959Z').toISOString()).toBe('2049-12-31T23:59:59.000Z');
    expect(utc('500101000000Z').toISOString()).toBe('1950-01-01T00:00:00.000Z');
    const g = '20261130140509.25Z';
    expect(
      time(parseDer(concatAll(b(0x18, g.length), new TextEncoder().encode(g)))).toISOString(),
    ).toBe('2026-11-30T14:05:09.250Z');
  });

  it('decodes BMPString and UTF8String names', () => {
    expect(text(parseDer(b(0x1e, 0x04, 0x00, 0x4a, 0x00, 0xe9)))).toBe('Jé');
    expect(text(parseDer(der.utf8('Zoë')))).toBe('Zoë');
  });
});

function concatAll(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}
