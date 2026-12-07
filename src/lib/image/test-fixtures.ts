/**
 * Synthetic image files for the image tests: TIFF/EXIF blocks, JPEGs with chosen header segments,
 * RGBA PNGs with chosen chunks (plus a small PNG decoder), and WebP containers. Every value is
 * invented; the GPS position is the null island (0° N, 0° E) plus a made-up offset.
 */
import { unzlibSync, zlibSync } from 'fflate';

const enc = (s: string) => [...s].map((c) => c.charCodeAt(0));

export interface TiffOptions {
  littleEndian?: boolean;
  make?: string;
  model?: string;
  software?: string;
  dateTime?: string;
  dateTimeOriginal?: string;
  orientation?: number;
  artist?: string;
  serialNumber?: string;
  /** Adds a GPS IFD; 'location' with latitude/longitude, 'fields' with only a version tag. */
  gps?: 'location' | 'fields';
  thumbnail?: boolean;
}

/** A TIFF structure as found inside EXIF: IFD0, optional Exif and GPS IFDs, optional IFD1. */
export function tiff(o: TiffOptions = {}): Uint8Array {
  const le = o.littleEndian ?? false;
  const buf: number[] = [];
  const u16 = (v: number) => (le ? [v & 0xff, v >> 8] : [v >> 8, v & 0xff]);
  const u32 = (v: number) =>
    le
      ? [v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, v >>> 24]
      : [v >>> 24, (v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff];
  type Val = { tag: number; type: number; count: number; data: number[] };
  const ascii = (tag: number, s: string): Val => ({
    tag,
    type: 2,
    count: s.length + 1,
    data: [...enc(s), 0],
  });
  const short = (tag: number, v: number): Val => ({ tag, type: 3, count: 1, data: u16(v) });
  const long = (tag: number, v: number): Val => ({ tag, type: 4, count: 1, data: u32(v) });
  const rationals = (tag: number, vals: [number, number][]): Val => ({
    tag,
    type: 5,
    count: vals.length,
    data: vals.flatMap(([n, d]) => [...u32(n), ...u32(d)]),
  });

  // Layout: header, then IFDs written one after another, each followed by its out-of-line data.
  const writeIfd = (at: number, vals: Val[], next: number): number[] => {
    vals.sort((a, b) => a.tag - b.tag);
    const out: number[] = [...u16(vals.length)];
    const extra = at + 2 + vals.length * 12 + 4;
    const tail: number[] = [];
    for (const v of vals) {
      out.push(...u16(v.tag), ...u16(v.type), ...u32(v.count));
      if (v.data.length <= 4) out.push(...v.data, ...new Array(4 - v.data.length).fill(0));
      else {
        out.push(...u32(extra + tail.length));
        tail.push(...v.data);
        if (tail.length & 1) tail.push(0);
      }
    }
    out.push(...u32(next));
    return [...out, ...tail];
  };
  const ifdLength = (vals: Val[]) => writeIfd(0, [...vals], 0).length;

  const ifd0: Val[] = [];
  if (o.make) ifd0.push(ascii(0x010f, o.make));
  if (o.model) ifd0.push(ascii(0x0110, o.model));
  if (o.software) ifd0.push(ascii(0x0131, o.software));
  if (o.dateTime) ifd0.push(ascii(0x0132, o.dateTime));
  if (o.artist) ifd0.push(ascii(0x013b, o.artist));
  if (o.orientation) ifd0.push(short(0x0112, o.orientation));
  const exif: Val[] = [];
  if (o.dateTimeOriginal) exif.push(ascii(0x9003, o.dateTimeOriginal));
  if (o.serialNumber) exif.push(ascii(0xa431, o.serialNumber));
  const gps: Val[] = [];
  if (o.gps) {
    gps.push({ tag: 0x0000, type: 1, count: 4, data: [2, 3, 0, 0] });
    if (o.gps === 'location') {
      gps.push(
        ascii(0x0001, 'N'),
        rationals(0x0002, [
          [0, 1],
          [1, 1],
          [234, 100],
        ]),
      );
      gps.push(
        ascii(0x0003, 'E'),
        rationals(0x0004, [
          [0, 1],
          [2, 1],
          [345, 100],
        ]),
      );
    }
  }
  const ifd1: Val[] = o.thumbnail ? [long(0x0201, 0), long(0x0202, 0)] : [];
  // Pointers are placeholders of the right size until offsets are known.
  if (exif.length) ifd0.push(long(0x8769, 0));
  if (gps.length) ifd0.push(long(0x8825, 0));

  let at = 8;
  const ifd0At = at;
  at += ifdLength(ifd0);
  const exifAt = at;
  at += exif.length ? ifdLength(exif) : 0;
  const gpsAt = at;
  at += gps.length ? ifdLength(gps) : 0;
  const ifd1At = at;
  for (const v of ifd0) {
    if (v.tag === 0x8769) v.data = u32(exifAt);
    if (v.tag === 0x8825) v.data = u32(gpsAt);
  }
  buf.push(...(le ? [0x49, 0x49] : [0x4d, 0x4d]), ...u16(42), ...u32(ifd0At));
  buf.push(...writeIfd(ifd0At, ifd0, ifd1.length ? ifd1At : 0));
  if (exif.length) buf.push(...writeIfd(exifAt, exif, 0));
  if (gps.length) buf.push(...writeIfd(gpsAt, gps, 0));
  if (ifd1.length) buf.push(...writeIfd(ifd1At, ifd1, 0));
  return new Uint8Array(buf);
}

function segment(marker: number, payload: number[] | Uint8Array): number[] {
  const len = payload.length + 2;
  return [0xff, marker, len >> 8, len & 0xff, ...payload];
}

export interface JpegOptions {
  exif?: Uint8Array;
  xmp?: string;
  comment?: string;
  iptc?: boolean;
  icc?: boolean;
  /** Bytes appended after the end-of-image marker. */
  trailing?: number[];
  width?: number;
  height?: number;
}

/**
 * A JPEG-shaped file: SOI, JFIF, the chosen metadata segments, a frame header, a start of scan
 * with a few bytes of (fake) image data and EOI. Enough for every header scanner; not decodable.
 */
export function jpegFile(o: JpegOptions = {}): Uint8Array {
  const w = o.width ?? 40;
  const h = o.height ?? 30;
  const out: number[] = [
    0xff,
    0xd8,
    ...segment(0xe0, [...enc('JFIF'), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]),
  ];
  if (o.exif) out.push(...segment(0xe1, [...enc('Exif'), 0, 0, ...o.exif]));
  if (o.xmp) out.push(...segment(0xe1, [...enc('http://ns.adobe.com/xap/1.0/'), 0, ...enc(o.xmp)]));
  if (o.icc) out.push(...segment(0xe2, [...enc('ICC_PROFILE'), 0, 1, 1, ...new Array(16).fill(0)]));
  if (o.iptc)
    out.push(
      ...segment(0xed, [...enc('Photoshop 3.0'), 0, ...enc('8BIM'), 4, 4, 0, 0, 0, 0, 0, 0]),
    );
  if (o.comment) out.push(...segment(0xfe, enc(o.comment)));
  out.push(...segment(0xc0, [8, h >> 8, h & 0xff, w >> 8, w & 0xff, 1, 1, 0x11, 0]));
  out.push(...segment(0xda, [1, 1, 0, 0, 63, 0]), 0x12, 0x34, 0xff, 0x00, 0x56, 0xff, 0xd9);
  if (o.trailing) out.push(...o.trailing);
  return new Uint8Array(out);
}

/** Splices extra header segments into a real JPEG, straight after SOI. */
export function withJpegSegments(
  jpeg: Uint8Array,
  segments: { marker: number; payload: number[] | Uint8Array }[],
): Uint8Array {
  const extra = segments.flatMap((s) => segment(s.marker, s.payload));
  const out = new Uint8Array(jpeg.length + extra.length);
  out.set(jpeg.subarray(0, 2));
  out.set(extra, 2);
  out.set(jpeg.subarray(2), 2 + extra.length);
  return out;
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function pngChunk(type: string, data: number[] | Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  out.set(enc(type), 4);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

export const textChunk = (key: string, value: string) =>
  pngChunk('tEXt', [...enc(key), 0, ...enc(value)]);

/**
 * An RGBA PNG (colour type 6, filter 0 rows). `before` chunks go between IHDR and IDAT, `after`
 * chunks between IDAT and IEND.
 */
export function makeRgbaPng(
  width: number,
  height: number,
  rgba: Uint8Array | Uint8ClampedArray,
  extra: { before?: Uint8Array[]; after?: Uint8Array[] } = {},
): Uint8Array {
  const raw = new Uint8Array(height * (1 + width * 4));
  for (let y = 0; y < height; y++)
    raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * (1 + width * 4) + 1);
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, width);
  dv.setUint32(4, height);
  ihdr.set([8, 6, 0, 0, 0], 8);
  const parts = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    ...(extra.before ?? []),
    pngChunk('IDAT', zlibSync(raw)),
    ...(extra.after ?? []),
    pngChunk('IEND', []),
  ];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** Decodes an 8-bit RGBA or RGB, non-interlaced PNG (all five row filters) to RGBA. */
export function decodePng(bytes: Uint8Array): {
  width: number;
  height: number;
  data: Uint8ClampedArray;
} {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let width = 0;
  let height = 0;
  let channels = 4;
  const idat: Uint8Array[] = [];
  for (let at = 8; at + 12 <= bytes.length; ) {
    const len = dv.getUint32(at);
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    const data = bytes.subarray(at + 8, at + 8 + len);
    if (crc32(bytes.subarray(at + 4, at + 8 + len)) !== dv.getUint32(at + 8 + len))
      throw new Error(`bad CRC in ${type}`);
    if (type === 'IHDR') {
      width = dv.getUint32(at + 8);
      height = dv.getUint32(at + 12);
      if (data[8] !== 8 || data[12] !== 0 || (data[9] !== 6 && data[9] !== 2))
        throw new Error('unsupported PNG');
      channels = data[9] === 6 ? 4 : 3;
    }
    if (type === 'IDAT') idat.push(data);
    at += 12 + len;
  }
  const z = new Uint8Array(idat.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of idat) {
    z.set(p, o);
    o += p.length;
  }
  const raw = unzlibSync(z);
  const stride = width * channels;
  const rows = new Uint8Array(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!;
    for (let x = 0; x < stride; x++) {
      const v = raw[y * (stride + 1) + 1 + x]!;
      const a = x >= channels ? rows[y * stride + x - channels]! : 0;
      const b = y > 0 ? rows[(y - 1) * stride + x]! : 0;
      const c = x >= channels && y > 0 ? rows[(y - 1) * stride + x - channels]! : 0;
      const p = a + b - c;
      const pa = Math.abs(p - a);
      const pb = Math.abs(p - b);
      const pc = Math.abs(p - c);
      const paeth = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      const add = [0, a, b, (a + b) >> 1, paeth][filter]!;
      rows[y * stride + x] = (v + add) & 0xff;
    }
  }
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data.set(rows.subarray(i * channels, i * channels + 3), i * 4);
    data[i * 4 + 3] = channels === 4 ? rows[i * channels + 3]! : 255;
  }
  return { width, height, data };
}

/** A WebP container with the given chunks after a minimal VP8L bitstream header. */
export function webpFile(chunks: { type: string; data: number[] | Uint8Array }[]): Uint8Array {
  const body: number[] = [...enc('WEBP')];
  for (const c of [
    { type: 'VP8X', data: new Array(10).fill(0) },
    ...chunks,
    { type: 'VP8L', data: [0x2f, 0, 0, 0, 0] },
  ]) {
    const n = c.data.length;
    body.push(...enc(c.type), n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, n >>> 24, ...c.data);
    if (n & 1) body.push(0);
  }
  const n = body.length;
  return new Uint8Array([
    ...enc('RIFF'),
    n & 0xff,
    (n >> 8) & 0xff,
    (n >> 16) & 0xff,
    n >>> 24,
    ...body,
  ]);
}
