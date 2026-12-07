/**
 * A raw-byte view of a PDF for signature checking: a small object lexer, an index of every
 * object definition in file order (including those in object streams), and the revision
 * boundaries (each %%EOF). Reading the raw bytes, rather than a PDF library's model, matters
 * here: the byte range and /Contents of a signature are positions in the file as saved, and each
 * incremental update is a separate layer that a library would merge away.
 */
import { unzlibSync } from 'fflate';

export type PdfValue = number | boolean | null | PdfName | PdfString | PdfRef | PdfArray | PdfDict;
export interface PdfName {
  t: 'name';
  v: string;
}
export interface PdfString {
  t: 'str';
  bytes: Uint8Array;
  hex: boolean;
  /** Offsets of the opening and just past the closing delimiter, in the buffer it was read from. */
  start: number;
  end: number;
}
export interface PdfRef {
  t: 'ref';
  num: number;
  gen: number;
}
export interface PdfArray {
  t: 'arr';
  items: PdfValue[];
}
export interface PdfDict {
  t: 'dict';
  map: Map<string, PdfValue>;
  start: number;
  end: number;
}

export class PdfSyntaxError extends Error {}

const WS = new Set([0, 9, 10, 12, 13, 32]);
const DELIM = new Set([40, 41, 60, 62, 91, 93, 123, 125, 47, 37]);
const isRegular = (b: number | undefined) => b !== undefined && !WS.has(b) && !DELIM.has(b);

export class Lexer {
  constructor(
    readonly buf: Uint8Array,
    public pos = 0,
  ) {}

  skipWs(): void {
    const b = this.buf;
    while (this.pos < b.length) {
      const c = b[this.pos]!;
      if (WS.has(c)) this.pos++;
      else if (c === 37) {
        while (this.pos < b.length && b[this.pos] !== 10 && b[this.pos] !== 13) this.pos++;
      } else break;
    }
  }

  /** A run of regular characters (keyword or number), without consuming it. */
  peekWord(): string {
    this.skipWs();
    let e = this.pos;
    while (isRegular(this.buf[e])) e++;
    return String.fromCharCode(...this.buf.subarray(this.pos, Math.min(e, this.pos + 64)));
  }

  word(): string {
    const w = this.peekWord();
    let e = this.pos;
    while (isRegular(this.buf[e])) e++;
    this.pos = e;
    return w;
  }

  value(depth = 0): PdfValue {
    if (depth > 64) throw new PdfSyntaxError('Nested too deeply.');
    this.skipWs();
    const b = this.buf;
    const c = b[this.pos];
    if (c === undefined) throw new PdfSyntaxError('Unexpected end of data.');
    if (c === 60 && b[this.pos + 1] === 60) return this.dict(depth);
    if (c === 60) return this.hexString();
    if (c === 40) return this.literalString();
    if (c === 47) return this.name();
    if (c === 91) {
      this.pos++;
      const items: PdfValue[] = [];
      for (;;) {
        this.skipWs();
        if (b[this.pos] === 93) {
          this.pos++;
          return { t: 'arr', items };
        }
        if (this.pos >= b.length) throw new PdfSyntaxError('Unterminated array.');
        items.push(this.value(depth + 1));
      }
    }
    const w = this.word();
    if (w === 'true') return true;
    if (w === 'false') return false;
    if (w === 'null') return null;
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(w)) {
      const n = Number(w);
      if (/^\d+$/.test(w)) {
        // "num gen R"?
        const save = this.pos;
        const g = this.word();
        if (/^\d+$/.test(g) && this.word() === 'R') return { t: 'ref', num: n, gen: Number(g) };
        this.pos = save;
      }
      return n;
    }
    throw new PdfSyntaxError(`Unexpected "${w || String.fromCharCode(c)}" at byte ${this.pos}.`);
  }

  private dict(depth: number): PdfDict {
    const start = this.pos;
    this.pos += 2;
    const map = new Map<string, PdfValue>();
    for (;;) {
      this.skipWs();
      if (this.buf[this.pos] === 62 && this.buf[this.pos + 1] === 62) {
        this.pos += 2;
        return { t: 'dict', map, start, end: this.pos };
      }
      if (this.pos >= this.buf.length) throw new PdfSyntaxError('Unterminated dictionary.');
      const key = this.value(depth + 1);
      if (typeof key !== 'object' || key === null || key.t !== 'name')
        throw new PdfSyntaxError(`Dictionary key expected at byte ${this.pos}.`);
      map.set(key.v, this.value(depth + 1));
    }
  }

  private name(): PdfName {
    this.pos++;
    let e = this.pos;
    while (isRegular(this.buf[e])) e++;
    const s = String.fromCharCode(...this.buf.subarray(this.pos, e)).replace(
      /#([0-9a-fA-F]{2})/g,
      (_, h) => String.fromCharCode(Number.parseInt(h, 16)),
    );
    this.pos = e;
    return { t: 'name', v: s };
  }

  private hexString(): PdfString {
    const start = this.pos++;
    const b = this.buf;
    const out: number[] = [];
    let hi = -1;
    while (this.pos < b.length && b[this.pos] !== 62) {
      const c = b[this.pos++]!;
      if (WS.has(c)) continue;
      const v =
        c >= 48 && c <= 57
          ? c - 48
          : c >= 65 && c <= 70
            ? c - 55
            : c >= 97 && c <= 102
              ? c - 87
              : -1;
      if (v < 0) throw new PdfSyntaxError(`Invalid hex digit at byte ${this.pos - 1}.`);
      if (hi < 0) hi = v;
      else {
        out.push(hi * 16 + v);
        hi = -1;
      }
    }
    if (this.pos >= b.length) throw new PdfSyntaxError('Unterminated hex string.');
    if (hi >= 0) out.push(hi * 16);
    this.pos++;
    return { t: 'str', bytes: Uint8Array.from(out), hex: true, start, end: this.pos };
  }

  private literalString(): PdfString {
    const start = this.pos++;
    const b = this.buf;
    const out: number[] = [];
    let depth = 1;
    while (this.pos < b.length) {
      const c = b[this.pos++]!;
      if (c === 92) {
        const n = b[this.pos++];
        if (n === undefined) break;
        const esc: Record<number, number> = {
          110: 10,
          114: 13,
          116: 9,
          98: 8,
          102: 12,
          40: 40,
          41: 41,
          92: 92,
        };
        if (esc[n] !== undefined) out.push(esc[n]);
        else if (n >= 48 && n <= 55) {
          let v = n - 48;
          for (let k = 0; k < 2 && b[this.pos]! >= 48 && b[this.pos]! <= 55; k++)
            v = v * 8 + (b[this.pos++]! - 48);
          out.push(v & 0xff);
        } else if (n === 13) {
          if (b[this.pos] === 10) this.pos++;
        } else if (n !== 10) out.push(n);
      } else if (c === 40) {
        depth++;
        out.push(c);
      } else if (c === 41) {
        if (--depth === 0)
          return { t: 'str', bytes: Uint8Array.from(out), hex: false, start, end: this.pos };
        out.push(c);
      } else out.push(c);
    }
    throw new PdfSyntaxError('Unterminated string.');
  }
}

// ---------------------------------------------------------------- helpers

export const isDict = (v: PdfValue | undefined): v is PdfDict =>
  typeof v === 'object' && v !== null && v.t === 'dict';
export const isRef = (v: PdfValue | undefined): v is PdfRef =>
  typeof v === 'object' && v !== null && v.t === 'ref';
export const isArr = (v: PdfValue | undefined): v is PdfArray =>
  typeof v === 'object' && v !== null && v.t === 'arr';
export const isStr = (v: PdfValue | undefined): v is PdfString =>
  typeof v === 'object' && v !== null && v.t === 'str';
export function nameOf(v: PdfValue | undefined): string | undefined {
  return typeof v === 'object' && v !== null && v.t === 'name' ? v.v : undefined;
}

/** PDF text string: UTF-16BE or UTF-8 with a BOM, otherwise PDFDocEncoding (read as Latin-1). */
export function textString(bytes: Uint8Array): string {
  if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    let s = '';
    for (let i = 2; i + 1 < bytes.length; i += 2)
      s += String.fromCharCode((bytes[i]! << 8) | bytes[i + 1]!);
    return s;
  }
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf)
    return new TextDecoder('utf-8').decode(bytes.subarray(3));
  return new TextDecoder('latin1').decode(bytes);
}

/** "D:20261201093000+01'00'" → Date, or undefined when unreadable. */
export function pdfDate(s: string): Date | undefined {
  const m = s.match(
    /^(?:D:)?(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?([Zz+-])?(\d{2})?'?(\d{2})?'?/,
  );
  if (!m) return undefined;
  const utc = Date.UTC(
    Number(m[1]),
    Number(m[2] ?? 1) - 1,
    Number(m[3] ?? 1),
    Number(m[4] ?? 0),
    Number(m[5] ?? 0),
    Number(m[6] ?? 0),
  );
  const sign = m[7] === '+' ? 1 : m[7] === '-' ? -1 : 0;
  const offset = sign * (Number(m[8] ?? 0) * 60 + Number(m[9] ?? 0));
  const d = new Date(utc - offset * 60000);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

/** Stable text form of a value, for comparing two versions of an object. */
export function serialize(v: PdfValue | undefined): string {
  if (v === undefined) return '';
  if (v === null || typeof v !== 'object') return String(v);
  switch (v.t) {
    case 'name':
      return `/${v.v}`;
    case 'str':
      return `<${Array.from(v.bytes, (x) => x.toString(16).padStart(2, '0')).join('')}>`;
    case 'ref':
      return `${v.num} ${v.gen} R`;
    case 'arr':
      return `[${v.items.map(serialize).join(' ')}]`;
    case 'dict':
      return `<<${[...v.map.entries()]
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([k, x]) => `/${k} ${serialize(x)}`)
        .join(' ')}>>`;
  }
}

// ---------------------------------------------------------------- object index

export interface PdfObject {
  num: number;
  gen: number;
  /** File offset of the definition (for objects in an object stream: of the stream). */
  offset: number;
  value: PdfValue;
  /** Stream data bounds in the file, for stream objects. */
  stream?: { start: number; end: number };
  /** Object number of the containing object stream, if any. */
  inObjStm?: number;
  /** 0-based revision the definition belongs to. */
  revision: number;
}

export interface Revision {
  /** Offset just past %%EOF and its end-of-line. */
  end: number;
  /** Offset of the %%EOF marker. */
  eof: number;
}

export interface PdfIndex {
  bytes: Uint8Array;
  /** Every definition in file order. */
  objects: PdfObject[];
  revisions: Revision[];
  encrypted: boolean;
  /** True when some object streams couldn't be read (encrypted or unusual filters). */
  unreadObjectStreams: number;
}

/** Each %%EOF ends a revision. A linearized file's first-page %%EOF is folded into the first. */
export function findRevisions(bytes: Uint8Array, latin1: string): Revision[] {
  const out: Revision[] = [];
  const re = /%%EOF/g;
  for (let m = re.exec(latin1); m; m = re.exec(latin1)) {
    let end = m.index + 5;
    if (bytes[end] === 13) end++;
    if (bytes[end] === 10) end++;
    out.push({ eof: m.index, end });
  }
  if (out.length > 1 && /\/Linearized\b/.test(latin1.slice(0, 1024))) out.shift();
  return out;
}

function revisionOf(revs: Revision[], offset: number): number {
  for (let i = 0; i < revs.length; i++) if (offset < revs[i]!.end) return i;
  return Math.max(0, revs.length - 1);
}

function streamBounds(
  bytes: Uint8Array,
  latin1: string,
  dict: PdfDict,
  after: number,
): { start: number; end: number; next: number } | null {
  const lx = new Lexer(bytes, after);
  if (lx.peekWord() !== 'stream') return null;
  lx.word();
  let start = lx.pos;
  if (bytes[start] === 13) start++;
  if (bytes[start] === 10) start++;
  const len = dict.map.get('Length');
  if (typeof len === 'number' && start + len <= bytes.length) {
    const tail = latin1.slice(start + len, start + len + 32);
    if (/^\s*endstream/.test(tail)) {
      const e = start + len;
      return { start, end: e, next: e + tail.indexOf('endstream') + 9 };
    }
  }
  const e = latin1.indexOf('endstream', start);
  if (e < 0) return { start, end: bytes.length, next: bytes.length };
  let end = e;
  if (bytes[end - 1] === 10) end--;
  if (bytes[end - 1] === 13) end--;
  return { start, end, next: e + 9 };
}

function readObjStm(obj: PdfObject, bytes: Uint8Array): PdfObject[] | null {
  const d = obj.value as PdfDict;
  const filter = d.map.get('Filter');
  const fname =
    nameOf(filter) ??
    (isArr(filter) && filter.items.length === 1 ? nameOf(filter.items[0]) : undefined);
  if (filter !== undefined && fname !== 'FlateDecode') return null;
  if (d.map.has('DecodeParms')) return null;
  const raw = bytes.subarray(obj.stream!.start, obj.stream!.end);
  let data: Uint8Array;
  try {
    data = fname ? unzlibSync(raw) : raw;
  } catch {
    return null;
  }
  const n = d.map.get('N');
  const first = d.map.get('First');
  if (typeof n !== 'number' || typeof first !== 'number') return null;
  const lx = new Lexer(data, 0);
  const pairs: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const a = Number(lx.word());
    const b = Number(lx.word());
    if (!Number.isInteger(a) || !Number.isInteger(b)) return null;
    pairs.push([a, b]);
  }
  const out: PdfObject[] = [];
  for (const [num, off] of pairs) {
    try {
      const value = new Lexer(data, first + off).value();
      out.push({
        num,
        gen: 0,
        offset: obj.offset,
        value,
        inObjStm: obj.num,
        revision: obj.revision,
      });
    } catch {}
  }
  return out;
}

export function indexPdf(bytes: Uint8Array): PdfIndex {
  const latin1 = new TextDecoder('latin1').decode(bytes);
  const revisions = findRevisions(bytes, latin1);
  const encrypted = /\/Encrypt\s*(?:\d+\s+\d+\s+R|<<)/.test(latin1);
  const objects: PdfObject[] = [];
  const re = /(\d+)[\0\t\n\f\r ]+(\d+)[\0\t\n\f\r ]+obj\b/g;
  for (let m = re.exec(latin1); m; m = re.exec(latin1)) {
    const before = m.index > 0 ? bytes[m.index - 1] : 10;
    if (isRegular(before)) continue;
    const lx = new Lexer(bytes, m.index + m[0].length);
    let value: PdfValue;
    try {
      value = lx.value();
    } catch {
      continue;
    }
    const obj: PdfObject = {
      num: Number(m[1]),
      gen: Number(m[2]),
      offset: m.index,
      value,
      revision: revisionOf(revisions, m.index),
    };
    if (isDict(value)) {
      const s = streamBounds(bytes, latin1, value, lx.pos);
      if (s) {
        obj.stream = { start: s.start, end: s.end };
        re.lastIndex = s.next;
      } else re.lastIndex = lx.pos;
    } else re.lastIndex = lx.pos;
    objects.push(obj);
  }
  let unreadObjectStreams = 0;
  const all: PdfObject[] = [];
  for (const o of objects) {
    all.push(o);
    if (o.stream && isDict(o.value) && nameOf(o.value.map.get('Type')) === 'ObjStm') {
      const inner = encrypted ? null : readObjStm(o, bytes);
      if (inner) all.push(...inner);
      else unreadObjectStreams++;
    }
  }
  return { bytes, objects: all, revisions, encrypted, unreadObjectStreams };
}

/** Object lookups as of the end of a revision (latest definition wins). */
export class PdfState {
  private readonly map = new Map<number, PdfObject>();
  constructor(
    readonly index: PdfIndex,
    readonly revision: number,
  ) {
    for (const o of index.objects) if (o.revision <= revision) this.map.set(o.num, o);
  }

  get(num: number): PdfObject | undefined {
    return this.map.get(num);
  }

  resolve(v: PdfValue | undefined, depth = 0): PdfValue | undefined {
    if (isRef(v) && depth < 16) return this.resolve(this.map.get(v.num)?.value, depth + 1);
    return v;
  }

  dict(v: PdfValue | undefined): PdfDict | undefined {
    const r = this.resolve(v);
    return isDict(r) ? r : undefined;
  }

  all(): IterableIterator<PdfObject> {
    return this.map.values();
  }

  /** The catalog: the last /Type /Catalog object defined up to this revision. */
  catalog(): PdfDict | undefined {
    let best: PdfObject | undefined;
    for (const o of this.index.objects) {
      if (o.revision > this.revision) break;
      if (
        isDict(o.value) &&
        nameOf(o.value.map.get('Type')) === 'Catalog' &&
        this.map.get(o.num) === o
      )
        best = o;
    }
    return best ? (best.value as PdfDict) : undefined;
  }

  /** Pages in order: object number, inherited resources, contents refs. */
  pages(): { num: number; dict: PdfDict; resources?: PdfDict }[] {
    const out: { num: number; dict: PdfDict; resources?: PdfDict }[] = [];
    const root = this.catalog()?.map.get('Pages');
    const seen = new Set<number>();
    const walk = (v: PdfValue | undefined, inherited: PdfDict | undefined, depth: number) => {
      if (!isRef(v) || seen.has(v.num) || depth > 64) return;
      seen.add(v.num);
      const d = this.dict(v);
      if (!d) return;
      const res = this.dict(d.map.get('Resources')) ?? inherited;
      const type = nameOf(d.map.get('Type'));
      const kids = this.resolve(d.map.get('Kids'));
      if (type === 'Pages' || (type === undefined && isArr(kids))) {
        if (isArr(kids)) for (const k of kids.items) walk(k, res, depth + 1);
      } else out.push({ num: v.num, dict: d, resources: res });
    };
    walk(root, undefined, 0);
    return out;
  }
}

/** Object numbers referenced (one level) by a value: refs in it or in an array it resolves to. */
export function refsIn(state: PdfState, v: PdfValue | undefined): number[] {
  if (isRef(v)) {
    const r = state.resolve(v);
    if (isArr(r)) return [v.num, ...r.items.filter(isRef).map((x) => x.num)];
    return [v.num];
  }
  if (isArr(v)) return v.items.filter(isRef).map((x) => x.num);
  return [];
}
