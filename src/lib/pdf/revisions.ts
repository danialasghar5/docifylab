/**
 * Raw-byte reading of a PDF's save history: every `startxref … %%EOF` section, the cross-reference
 * data each one points at (classic tables, cross-reference streams and hybrid files), the /Prev
 * chain between them, and the signature /ByteRange values. Pure (bytes in, plain objects out), so
 * it is unit-tested without pdf.js, and it never throws on damaged input: what can't be read is
 * reported in `notes`.
 *
 * A PDF that is saved "incrementally" keeps its earlier bytes and appends the changed objects, a
 * new cross-reference section and a new %%EOF. So each %%EOF closes one revision, and the bytes
 * up to it are the file as it was at that save. Linearized ("fast web view") files are the one
 * ordinary exception: they are written with two cross-reference sections and two %%EOF markers in
 * a single save, so those are grouped into one revision.
 */
import { inflateSync, unzlibSync } from 'fflate';

// ---- a small PDF object parser (dictionaries, arrays, strings, numbers, refs) ----

export type Raw =
  | { t: 'num'; v: number }
  | { t: 'name'; v: string }
  | { t: 'str'; v: Uint8Array; hex: boolean }
  | { t: 'ref'; n: number; g: number }
  | { t: 'arr'; v: Raw[] }
  | { t: 'dict'; v: Map<string, Raw> }
  | { t: 'bool'; v: boolean }
  | { t: 'null' }
  | { t: 'kw'; v: string };

const isWhite = (c: number) => c === 0 || c === 9 || c === 10 || c === 12 || c === 13 || c === 32;
const isDelim = (c: number) =>
  c === 0x28 || // (
  c === 0x29 || // )
  c === 0x3c || // <
  c === 0x3e || // >
  c === 0x5b || // [
  c === 0x5d || // ]
  c === 0x7b || // {
  c === 0x7d || // }
  c === 0x2f || // /
  c === 0x25; // %
const isDigit = (c: number) => c >= 0x30 && c <= 0x39;

class ParseError extends Error {}

/** Reads PDF objects from `bytes` starting at `pos`. Throws ParseError on malformed input. */
export class RawParser {
  pos: number;
  private depth = 0;
  constructor(
    readonly bytes: Uint8Array,
    pos = 0,
  ) {
    this.pos = pos;
  }

  private peek(k = 0): number {
    const c = this.bytes[this.pos + k];
    if (c === undefined) throw new ParseError('end of data');
    return c;
  }

  skipSpace(): void {
    const b = this.bytes;
    while (this.pos < b.length) {
      const c = b[this.pos] as number;
      if (isWhite(c)) this.pos++;
      else if (c === 0x25) {
        while (this.pos < b.length && b[this.pos] !== 10 && b[this.pos] !== 13) this.pos++;
      } else break;
    }
  }

  /** A bare token (keyword or number text) without consuming delimiters. */
  token(): string {
    this.skipSpace();
    const start = this.pos;
    while (this.pos < this.bytes.length) {
      const c = this.bytes[this.pos] as number;
      if (isWhite(c) || isDelim(c)) break;
      this.pos++;
    }
    let s = '';
    for (let i = start; i < this.pos; i++) s += String.fromCharCode(this.bytes[i] as number);
    return s;
  }

  /** Reads a non-negative integer, or returns null (position restored). */
  int(): number | null {
    const save = this.pos;
    const t = this.token();
    if (/^\d+$/.test(t)) return Number(t);
    this.pos = save;
    return null;
  }

  value(): Raw {
    this.skipSpace();
    if (++this.depth > 64) throw new ParseError('nested too deeply');
    try {
      const c = this.peek();
      if (c === 0x2f) return this.name();
      if (c === 0x3c) {
        if (this.peek(1) === 0x3c) return this.dict();
        return this.hexString();
      }
      if (c === 0x28) return this.literal();
      if (c === 0x5b) {
        this.pos++;
        const v: Raw[] = [];
        for (;;) {
          this.skipSpace();
          if (this.peek() === 0x5d) {
            this.pos++;
            return { t: 'arr', v };
          }
          v.push(this.value());
        }
      }
      if (isDigit(c) || c === 0x2b || c === 0x2d || c === 0x2e) {
        const t = this.token();
        const n = Number(t);
        if (!Number.isFinite(n)) throw new ParseError(`bad number ${t}`);
        if (/^\d+$/.test(t)) {
          // "n g R" is a reference.
          const save = this.pos;
          const g = this.int();
          if (g !== null) {
            this.skipSpace();
            if (this.bytes[this.pos] === 0x52 /* R */) {
              const after = this.bytes[this.pos + 1];
              if (after === undefined || isWhite(after) || isDelim(after)) {
                this.pos++;
                return { t: 'ref', n, g };
              }
            }
          }
          this.pos = save;
        }
        return { t: 'num', v: n };
      }
      if (isDelim(c)) throw new ParseError(`unexpected ${String.fromCharCode(c)}`);
      const t = this.token();
      if (t === 'true' || t === 'false') return { t: 'bool', v: t === 'true' };
      if (t === 'null') return { t: 'null' };
      return { t: 'kw', v: t };
    } finally {
      this.depth--;
    }
  }

  private name(): Raw {
    this.pos++;
    let s = '';
    while (this.pos < this.bytes.length) {
      const c = this.bytes[this.pos] as number;
      if (isWhite(c) || isDelim(c)) break;
      if (c === 0x23 && this.pos + 2 < this.bytes.length) {
        const hex = String.fromCharCode(
          this.bytes[this.pos + 1] as number,
          this.bytes[this.pos + 2] as number,
        );
        if (/^[0-9a-f]{2}$/i.test(hex)) {
          s += String.fromCharCode(Number.parseInt(hex, 16));
          this.pos += 3;
          continue;
        }
      }
      s += String.fromCharCode(c);
      this.pos++;
    }
    return { t: 'name', v: s };
  }

  private dict(): Raw {
    this.pos += 2;
    const v = new Map<string, Raw>();
    for (;;) {
      this.skipSpace();
      if (this.peek() === 0x3e && this.peek(1) === 0x3e) {
        this.pos += 2;
        return { t: 'dict', v };
      }
      const key = this.value();
      if (key.t !== 'name') throw new ParseError('dictionary key is not a name');
      v.set(key.v, this.value());
    }
  }

  private hexString(): Raw {
    this.pos++;
    const digits: number[] = [];
    for (;;) {
      const c = this.peek();
      this.pos++;
      if (c === 0x3e) break;
      if (isWhite(c)) continue;
      const d = Number.parseInt(String.fromCharCode(c), 16);
      if (Number.isNaN(d)) throw new ParseError('bad hex string');
      digits.push(d);
    }
    if (digits.length % 2) digits.push(0);
    const out = new Uint8Array(digits.length / 2);
    for (let i = 0; i < out.length; i++)
      out[i] = ((digits[2 * i] as number) << 4) | (digits[2 * i + 1] as number);
    return { t: 'str', v: out, hex: true };
  }

  private literal(): Raw {
    this.pos++;
    const out: number[] = [];
    let nest = 1;
    for (;;) {
      const c = this.peek();
      this.pos++;
      if (c === 0x5c) {
        const e = this.peek();
        this.pos++;
        const map: Record<number, number> = {
          110: 10,
          114: 13,
          116: 9,
          98: 8,
          102: 12,
          40: 0x28,
          41: 0x29,
          92: 0x5c,
        };
        if (map[e] !== undefined) out.push(map[e] as number);
        else if (e >= 0x30 && e <= 0x37) {
          let oct = e - 0x30;
          for (let k = 0; k < 2; k++) {
            const d = this.bytes[this.pos];
            if (d === undefined || d < 0x30 || d > 0x37) break;
            oct = oct * 8 + (d - 0x30);
            this.pos++;
          }
          out.push(oct & 0xff);
        } else if (e === 13) {
          if (this.bytes[this.pos] === 10) this.pos++;
        } else if (e !== 10) out.push(e);
        continue;
      }
      if (c === 0x28) nest++;
      if (c === 0x29 && --nest === 0) break;
      out.push(c);
    }
    return { t: 'str', v: Uint8Array.from(out), hex: false };
  }
}

/** Parses the value at `pos`, or returns null when it is malformed. */
export function parseAt(bytes: Uint8Array, pos: number): Raw | null {
  try {
    return new RawParser(bytes, pos).value();
  } catch {
    return null;
  }
}

export const num = (r: Raw | undefined): number | null => (r?.t === 'num' ? r.v : null);
export const nameVal = (r: Raw | undefined): string | null => (r?.t === 'name' ? r.v : null);

/** Bytes of a string as hex, for comparing /ID entries. */
export function toHexString(b: Uint8Array): string {
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
}

// ---- cross-reference sections ----

export interface XrefEntry {
  num: number;
  gen: number;
  /** 0 free, 1 at a byte offset, 2 inside an object stream. */
  type: 0 | 1 | 2;
  /** Byte offset (type 1), or the object stream's number (type 2). */
  offset: number;
  /** Index inside the object stream (type 2). */
  index?: number;
}

export type XrefKind = 'table' | 'stream' | 'hybrid';

export interface XrefSection {
  /** Where the section actually starts (may differ from startxref when repaired). */
  offset: number;
  kind: XrefKind;
  entries: XrefEntry[];
  trailer: Map<string, Raw>;
  /** startxref pointed somewhere else and the section was found by searching. */
  repaired: boolean;
}

/** One `startxref <n> %%EOF` marker and what it points at. */
export interface EofSection {
  /** The number after startxref. */
  startxref: number;
  /** Byte just after %%EOF and its line ending. */
  end: number;
  /** Where the `startxref` keyword is. */
  markerPos: number;
  xref: XrefSection | null;
}

const latin1 = new TextDecoder('latin1');

function decodeStream(data: Uint8Array, dict: Map<string, Raw>): Uint8Array {
  const filter = dict.get('Filter');
  const filters =
    filter?.t === 'name'
      ? [filter.v]
      : filter?.t === 'arr'
        ? filter.v.map((f) => nameVal(f) ?? '')
        : [];
  let out = data;
  for (const f of filters) {
    if (f !== 'FlateDecode' && f !== 'Fl') throw new ParseError(`unsupported filter ${f}`);
    try {
      out = unzlibSync(out);
    } catch {
      out = inflateSync(out);
    }
  }
  const parms = dict.get('DecodeParms');
  const p =
    parms?.t === 'dict'
      ? parms.v
      : parms?.t === 'arr' && parms.v[0]?.t === 'dict'
        ? parms.v[0].v
        : null;
  const predictor = p ? (num(p.get('Predictor')) ?? 1) : 1;
  if (predictor >= 10) out = unpredictPng(out, p ? (num(p.get('Columns')) ?? 1) : 1);
  return out;
}

/** Undoes PNG row predictors (one byte per sample, one colour), as xref streams use them. */
export function unpredictPng(data: Uint8Array, columns: number): Uint8Array {
  const row = columns + 1;
  const rows = Math.floor(data.length / row);
  const out = new Uint8Array(rows * columns);
  for (let r = 0; r < rows; r++) {
    const type = data[r * row] as number;
    for (let i = 0; i < columns; i++) {
      const x = data[r * row + 1 + i] as number;
      const left = i > 0 ? (out[r * columns + i - 1] as number) : 0;
      const up = r > 0 ? (out[(r - 1) * columns + i] as number) : 0;
      const ul = r > 0 && i > 0 ? (out[(r - 1) * columns + i - 1] as number) : 0;
      let v = x;
      if (type === 1) v = x + left;
      else if (type === 2) v = x + up;
      else if (type === 3) v = x + ((left + up) >> 1);
      else if (type === 4) {
        const pa = Math.abs(up - ul);
        const pb = Math.abs(left - ul);
        const pc = Math.abs(left + up - 2 * ul);
        v = x + (pa <= pb && pa <= pc ? left : pb <= pc ? up : ul);
      }
      out[r * columns + i] = v & 0xff;
    }
  }
  return out;
}

function parseTable(bytes: Uint8Array, offset: number): XrefSection {
  const p = new RawParser(bytes, offset);
  if (p.token() !== 'xref') throw new ParseError('no xref keyword');
  const entries: XrefEntry[] = [];
  for (;;) {
    const save = p.pos;
    const t = p.token();
    if (t === 'trailer') break;
    if (!/^\d+$/.test(t)) {
      p.pos = save;
      throw new ParseError('bad xref subsection');
    }
    const start = Number(t);
    const count = p.int();
    if (count === null) throw new ParseError('bad xref subsection count');
    for (let k = 0; k < count; k++) {
      const off = p.int();
      const gen = p.int();
      const kind = p.token();
      if (off === null || gen === null || (kind !== 'n' && kind !== 'f'))
        throw new ParseError('bad xref entry');
      entries.push({ num: start + k, gen, type: kind === 'n' ? 1 : 0, offset: off });
    }
  }
  const trailer = p.value();
  if (trailer.t !== 'dict') throw new ParseError('trailer is not a dictionary');
  return { offset, kind: 'table', entries, trailer: trailer.v, repaired: false };
}

/** Reads `n g obj <<dict>>` at offset; returns the dict and where the value ended. */
export function readObjectHeader(
  bytes: Uint8Array,
  offset: number,
): { num: number; gen: number; dict: Map<string, Raw> | null; after: number } | null {
  try {
    const p = new RawParser(bytes, offset);
    const n = p.int();
    const g = p.int();
    if (n === null || g === null || p.token() !== 'obj') return null;
    const v = p.value();
    return { num: n, gen: g, dict: v.t === 'dict' ? v.v : null, after: p.pos };
  } catch {
    return null;
  }
}

function streamData(bytes: Uint8Array, dict: Map<string, Raw>, after: number): Uint8Array {
  const p = new RawParser(bytes, after);
  if (p.token() !== 'stream') throw new ParseError('no stream keyword');
  let start = p.pos;
  if (bytes[start] === 13) start++;
  if (bytes[start] === 10) start++;
  const len = num(dict.get('Length'));
  if (len !== null && start + len <= bytes.length) {
    const end = latin1.decode(bytes.subarray(start + len, start + len + 32));
    if (/^\s*endstream/.test(end)) return bytes.subarray(start, start + len);
  }
  const text = latin1.decode(bytes.subarray(start, Math.min(bytes.length, start + 50_000_000)));
  const k = text.indexOf('endstream');
  if (k < 0) throw new ParseError('no endstream');
  let end = start + k;
  if (bytes[end - 1] === 10) end--;
  if (bytes[end - 1] === 13) end--;
  return bytes.subarray(start, end);
}

function parseXrefStream(bytes: Uint8Array, offset: number): XrefSection {
  const head = readObjectHeader(bytes, offset);
  if (!head?.dict || nameVal(head.dict.get('Type')) !== 'XRef')
    throw new ParseError('not a cross-reference stream');
  const dict = head.dict;
  const data = decodeStream(streamData(bytes, dict, head.after), dict);
  const w = dict.get('W');
  if (w?.t !== 'arr' || w.v.length < 3) throw new ParseError('bad /W');
  const widths = w.v.map((x) => num(x) ?? 0);
  const size = num(dict.get('Size')) ?? 0;
  const index = dict.get('Index');
  const ranges = index?.t === 'arr' ? index.v.map((x) => num(x) ?? 0) : [0, size];
  const rowLen = widths.reduce((a, b) => a + b, 0);
  if (rowLen <= 0) throw new ParseError('bad /W');
  const entries: XrefEntry[] = [];
  let at = 0;
  const field = (width: number, dflt: number) => {
    if (width === 0) return dflt;
    let v = 0;
    for (let k = 0; k < width; k++) v = v * 256 + (data[at + k] ?? 0);
    at += width;
    return v;
  };
  for (let r = 0; r + 1 < ranges.length; r += 2) {
    const first = ranges[r] as number;
    const count = ranges[r + 1] as number;
    for (let k = 0; k < count && at + rowLen <= data.length; k++) {
      const type = field(widths[0] as number, 1);
      const f2 = field(widths[1] as number, 0);
      const f3 = field(widths[2] as number, 0);
      if (type === 0) entries.push({ num: first + k, gen: f3, type: 0, offset: f2 });
      else if (type === 1) entries.push({ num: first + k, gen: f3, type: 1, offset: f2 });
      else if (type === 2) entries.push({ num: first + k, gen: 0, type: 2, offset: f2, index: f3 });
    }
  }
  return { offset, kind: 'stream', entries, trailer: dict, repaired: false };
}

/** The cross-reference section at `offset`: a table (maybe hybrid) or a stream. */
export function parseXrefAt(bytes: Uint8Array, offset: number): XrefSection | null {
  if (offset < 0 || offset >= bytes.length) return null;
  const p = new RawParser(bytes, offset);
  p.skipSpace();
  const at = p.pos;
  try {
    if (latin1.decode(bytes.subarray(at, at + 4)) === 'xref') {
      const sec = parseTable(bytes, at);
      const stm = num(sec.trailer.get('XRefStm'));
      if (stm !== null) {
        try {
          const extra = parseXrefStream(bytes, stm);
          // A hybrid file's table wins for objects listed in both.
          const listed = new Set(sec.entries.map((e) => e.num));
          sec.entries.push(...extra.entries.filter((e) => !listed.has(e.num) || e.type === 2));
          sec.kind = 'hybrid';
        } catch {
          // The table alone still describes the section.
        }
      }
      return sec;
    }
    return parseXrefStream(bytes, at);
  } catch {
    return null;
  }
}

// ---- revisions ----

export interface Revision {
  /** 1-based, in file order. */
  index: number;
  /** Byte range [start, end) that this save wrote. The file as of this save is [0, end). */
  start: number;
  end: number;
  sections: EofSection[];
  /** How its cross-reference data was stored; 'none' when it couldn't be read. */
  xref: XrefKind | 'none';
  /** Trailer of the section that closes the revision. */
  trailer: Map<string, Raw> | null;
  /** Objects this save wrote (in its own bytes or in an object stream it wrote). */
  written: XrefEntry[];
  /** Object numbers this save marked as deleted. */
  deleted: number[];
  /** Objects found by their `n g obj` headers when the cross-reference couldn't be read. */
  fromHeaders: boolean;
}

export interface SignatureSpan {
  /** Byte offset of the /ByteRange keyword. */
  at: number;
  byteRange: [number, number, number, number];
  /** Bytes the signature covers end here (offset of the second range's end). */
  end: number;
  /** /M, /Name, /Reason, /SubFilter of the signature dictionary, when written in plain text. */
  signedAt: string | null;
  name: string | null;
  subFilter: string | null;
  /** /Type /DocTimeStamp: a document time stamp rather than a person's signature. */
  timestamp: boolean;
}

export interface RevisionScan {
  fileSize: number;
  revisions: Revision[];
  /** Linearized ("fast web view") file: its first two sections are one save. */
  linearized: boolean;
  /** The trailer the file ends with (where /ID, /Info and /Root are read). */
  trailer: Map<string, Raw> | null;
  /** /ID as two hex strings. */
  id: [string, string] | null;
  encrypted: boolean;
  signatures: SignatureSpan[];
  /** Plain sentences about parts that couldn't be read. */
  notes: string[];
}

const EOF_RE = /startxref[\0\t\n\f\r ]+(\d+)[\0\t\n\f\r ]+%%EOF/g;

/** Finds the section near `from..to` when startxref points elsewhere. */
function repair(bytes: Uint8Array, text: string, from: number, to: number): XrefSection | null {
  const slice = text.slice(from, to);
  const candidates: number[] = [];
  for (const m of slice.matchAll(/(?:^|[\r\n])(xref)[\0\t\n\f\r ]/g)) {
    candidates.push(from + (m.index ?? 0) + m[0].indexOf('xref'));
  }
  for (const m of slice.matchAll(
    /(\d+)[\0\t\n\f\r ]+(\d+)[\0\t\n\f\r ]+obj[\0\t\n\f\r ]*<<[^>]*\/Type[\0\t\n\f\r ]*\/XRef/g,
  )) {
    candidates.push(from + (m.index ?? 0));
  }
  candidates.sort((a, b) => b - a);
  for (const c of candidates) {
    const sec = parseXrefAt(bytes, c);
    if (sec) return { ...sec, repaired: true };
  }
  return null;
}

/** Objects defined by `n g obj` headers in [from, to), for when cross-references can't be read. */
function headerObjects(text: string, from: number, to: number): XrefEntry[] {
  const out: XrefEntry[] = [];
  const re = /(?:^|[\r\n\0\t\f ])(\d+)[\0\t\n\f\r ]+(\d+)[\0\t\n\f\r ]+obj\b/g;
  re.lastIndex = Math.max(0, from - 1);
  for (;;) {
    const m = re.exec(text);
    if (!m || m.index >= to) break;
    const start = m.index + (m[0].length - m[0].trimStart().length);
    out.push({ num: Number(m[1]), gen: Number(m[2]), type: 1, offset: start });
  }
  return out;
}

function linearizedLength(bytes: Uint8Array): number | null | undefined {
  const head = latin1.decode(bytes.subarray(0, Math.min(bytes.length, 4096)));
  const m = /(\d+)[\0\t\n\f\r ]+(\d+)[\0\t\n\f\r ]+obj[\0\t\n\f\r ]*<</.exec(head);
  if (!m) return undefined;
  const obj = readObjectHeader(bytes, m.index);
  if (!obj?.dict?.has('Linearized')) return undefined;
  return num(obj.dict.get('L'));
}

function signatureSpans(text: string): SignatureSpan[] {
  const out: SignatureSpan[] = [];
  const re =
    /\/ByteRange[\0\t\n\f\r ]*\[[\0\t\n\f\r ]*(\d+)[\0\t\n\f\r ]+(\d+)[\0\t\n\f\r ]+(\d+)[\0\t\n\f\r ]+(\d+)[\0\t\n\f\r ]*\]/g;
  for (const m of text.matchAll(re)) {
    const at = m.index ?? 0;
    const br = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])] as [
      number,
      number,
      number,
      number,
    ];
    // The signature dictionary: from its `obj` header to `endobj`.
    const objStart = text.lastIndexOf(' obj', at);
    const objEnd = text.indexOf('endobj', at);
    const dictText = text.slice(
      objStart < 0 ? Math.max(0, at - 4000) : objStart,
      objEnd < 0 ? at + 4000 : objEnd,
    );
    // Drop the long /Contents hex so the other keys are found quickly.
    const small = dictText.replace(/\/Contents[\0\t\n\f\r ]*<[0-9a-fA-F\s]*>/, '');
    const str = (key: string) => {
      const k = new RegExp(`/${key}[\\0\\t\\n\\f\\r ]*\\(`).exec(small);
      if (!k) return null;
      const rest = small.slice(k.index + k[0].length - 1, k.index + k[0].length + 1000);
      const v = parseAt(
        Uint8Array.from(rest, (ch) => ch.charCodeAt(0) & 0xff),
        0,
      );
      return v?.t === 'str' ? decodePdfText(v.v) : null;
    };
    out.push({
      at,
      byteRange: br,
      end: br[2] + br[3],
      signedAt: str('M'),
      name: str('Name'),
      subFilter: /\/SubFilter[\0\t\n\f\r ]*\/([^\s/<>[\]()]+)/.exec(small)?.[1] ?? null,
      timestamp: /\/Type[\0\t\n\f\r ]*\/DocTimeStamp/.test(small),
    });
  }
  return out;
}

/** PDF text string bytes (UTF-16BE with BOM, UTF-8 with BOM, or PDFDocEncoding≈Latin-1). */
export function decodePdfText(b: Uint8Array): string {
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b.subarray(2));
  if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf)
    return new TextDecoder().decode(b.subarray(3));
  return latin1.decode(b);
}

/** Reads every save in the file. Never throws: damage is reported in `notes`. */
export function scanRevisions(bytes: Uint8Array): RevisionScan {
  const text = latin1.decode(bytes);
  const notes: string[] = [];
  const sections: EofSection[] = [];
  for (const m of text.matchAll(EOF_RE)) {
    let end = (m.index ?? 0) + m[0].length;
    if (text[end] === '\r') end++;
    if (text[end] === '\n') end++;
    sections.push({ startxref: Number(m[1]), end, markerPos: m.index ?? 0, xref: null });
  }
  const linLength = linearizedLength(bytes);
  const linearized = linLength !== undefined;
  let prevEnd = 0;
  for (const [i, s] of sections.entries()) {
    s.xref = parseXrefAt(bytes, s.startxref);
    if (!s.xref) {
      // startxref may be wrong (a damaged or hand-edited file): look for the section itself.
      const found = repair(bytes, text, prevEnd, s.markerPos);
      // A linearized file's first-page section often says "startxref 0"; that's by design.
      const silent = linearized && i === 0;
      if (found) {
        s.xref = found;
        if (!silent)
          notes.push(
            `The end-of-file marker at byte ${s.markerPos.toLocaleString('en')} points to byte ${s.startxref.toLocaleString('en')}, where there is no cross-reference section; the section at byte ${found.offset.toLocaleString('en')} was used instead.`,
          );
      } else {
        notes.push(
          `The cross-reference section for the save ending at byte ${s.end.toLocaleString('en')} couldn't be read; the objects of that save were found from their headers instead.`,
        );
      }
    }
    prevEnd = s.end;
  }
  if (sections.length === 0) {
    notes.push(
      'No end-of-file marker with a cross-reference pointer was found, so the save history could not be read.',
    );
  }

  // Group sections into saves.
  const groups: EofSection[][] = [];
  if (linearized && sections.length >= 2) {
    // /L is the file length when it was linearized: every marker up to it is that one save.
    // (Files with cross-reference streams often have only one marker for both sections.)
    let first = sections.filter((s) => linLength != null && s.end <= linLength + 2);
    if (first.length === 0) first = sections.slice(0, 1);
    groups.push(first);
    for (const s of sections.slice(first.length)) groups.push([s]);
  } else {
    for (const s of sections) groups.push([s]);
  }

  // Cumulative object map, to tell new objects from re-listed old ones.
  const known = new Map<number, XrefEntry>();
  const revisions: Revision[] = [];
  let start = 0;
  for (const [k, group] of groups.entries()) {
    const last = group[group.length - 1] as EofSection;
    const end = last.end;
    const readable = group.filter((s) => s.xref);
    let entries = readable.flatMap((s) => s.xref?.entries ?? []);
    const fromHeaders = readable.length < group.length;
    if (fromHeaders) entries = [...entries, ...headerObjects(text, start, last.markerPos)];
    const inThis = (off: number) => off >= start && off < end;
    const byNum = new Map(entries.map((e) => [e.num, e]));
    const written: XrefEntry[] = [];
    const deleted: number[] = [];
    const seen = new Set<number>();
    for (const e of entries) {
      if (seen.has(e.num)) continue;
      seen.add(e.num);
      if (e.type === 1 && (k === 0 || inThis(e.offset))) written.push(e);
      else if (e.type === 2) {
        const container = byNum.get(e.offset) ?? known.get(e.offset);
        if (k === 0 || (container?.type === 1 && inThis(container.offset))) written.push(e);
      } else if (
        e.type === 0 &&
        e.num > 0 &&
        k > 0 &&
        known.get(e.num)?.type !== 0 &&
        known.has(e.num)
      )
        deleted.push(e.num);
    }
    for (const e of written) known.set(e.num, e);
    for (const n of deleted) known.set(n, { num: n, gen: 0, type: 0, offset: 0 });
    const kinds = readable.map((s) => s.xref?.kind as XrefKind);
    revisions.push({
      index: k + 1,
      start,
      end,
      sections: group,
      xref: kinds.includes('hybrid')
        ? 'hybrid'
        : kinds.includes('stream')
          ? 'stream'
          : kinds.includes('table')
            ? 'table'
            : 'none',
      trailer: last.xref?.trailer ?? readable[readable.length - 1]?.xref?.trailer ?? null,
      written: written.sort((a, b) => a.num - b.num),
      deleted,
      fromHeaders,
    });
    start = end;
  }

  // Follow /Prev from the last section and report sections the chain never reaches.
  const lastSection = sections[sections.length - 1];
  if (lastSection?.xref) {
    const offsets = new Map(
      sections.filter((s) => s.xref).map((s) => [s.xref?.offset as number, s]),
    );
    const reached = new Set<EofSection>();
    let cur: EofSection | undefined = lastSection;
    for (let guard = 0; cur && guard < sections.length + 2; guard++) {
      if (reached.has(cur)) break;
      reached.add(cur);
      const prev = num(cur.xref?.trailer.get('Prev'));
      if (prev === null) break;
      const next = offsets.get(prev);
      if (!next) {
        const repaired = parseXrefAt(bytes, prev);
        if (!repaired)
          notes.push(
            `A cross-reference section points back to byte ${prev.toLocaleString('en')} (/Prev), where there is no cross-reference section.`,
          );
        break;
      }
      cur = next;
    }
    // Linearized files start their chain at the first-page section, which /Prev links forward.
    const first = sections[0];
    if (linearized && first?.xref && !reached.has(first)) {
      let c: EofSection | undefined = first;
      for (let guard = 0; c && guard < sections.length + 2 && !reached.has(c); guard++) {
        reached.add(c);
        const prev = num(c.xref?.trailer.get('Prev'));
        c = prev === null ? undefined : offsets.get(prev);
      }
    }
    const missed = sections.filter((s) => s.xref && !reached.has(s));
    if (missed.length > 0) {
      notes.push(
        `${missed.length === 1 ? '1 cross-reference section is' : `${missed.length} cross-reference sections are`} not linked into the /Prev chain from the end of the file. Readers that follow the chain ignore ${missed.length === 1 ? 'it' : 'them'}.`,
      );
    }
  }

  const trailer = [...revisions].reverse().find((r) => r.trailer)?.trailer ?? null;
  const idRaw = trailer?.get('ID');
  let id: [string, string] | null = null;
  if (idRaw?.t === 'arr' && idRaw.v[0]?.t === 'str' && idRaw.v[1]?.t === 'str') {
    id = [toHexString(idRaw.v[0].v), toHexString(idRaw.v[1].v)];
  }
  return {
    fileSize: bytes.length,
    revisions,
    linearized,
    trailer,
    id,
    encrypted: revisions.some((r) => r.trailer?.has('Encrypt')),
    signatures: signatureSpans(text),
    notes,
  };
}
