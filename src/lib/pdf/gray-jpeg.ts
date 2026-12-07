/**
 * Baseline greyscale (single-component) JPEG encoder, plus the check for "this colour picture is
 * really grey". Browser canvases can only write 3-channel JPEGs, so Compress PDF uses this to keep
 * greyscale scans greyscale (and a third of the components). Pure TypeScript, no DOM.
 */

// Standard tables from ITU T.81 Annex K.
const LUMA_QUANT = [
  16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56,
  14, 17, 22, 29, 51, 87, 80, 62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113,
  92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99,
];
const ZIGZAG = [
  0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20,
  13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52,
  45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63,
];
const DC_BITS = [0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0];
const DC_VALS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const AC_BITS = [0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 0x7d];
// prettier-ignore
const AC_VALS = [
  0x01, 0x02, 0x03, 0x00, 0x04, 0x11, 0x05, 0x12, 0x21, 0x31, 0x41, 0x06, 0x13, 0x51, 0x61, 0x07,
  0x22, 0x71, 0x14, 0x32, 0x81, 0x91, 0xa1, 0x08, 0x23, 0x42, 0xb1, 0xc1, 0x15, 0x52, 0xd1, 0xf0,
  0x24, 0x33, 0x62, 0x72, 0x82, 0x09, 0x0a, 0x16, 0x17, 0x18, 0x19, 0x1a, 0x25, 0x26, 0x27, 0x28,
  0x29, 0x2a, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x49,
  0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69,
  0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89,
  0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7,
  0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5,
  0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda, 0xe1, 0xe2,
  0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf1, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8,
  0xf9, 0xfa,
];

/** Canonical Huffman codes: symbol -> [code, length]. */
function huffman(bits: number[], vals: number[]): Map<number, [number, number]> {
  const out = new Map<number, [number, number]>();
  let code = 0;
  let k = 0;
  for (let len = 1; len <= 16; len++) {
    for (let i = 0; i < (bits[len - 1] as number); i++) out.set(vals[k++] as number, [code++, len]);
    code <<= 1;
  }
  return out;
}
const DC_CODES = huffman(DC_BITS, DC_VALS);
const AC_CODES = huffman(AC_BITS, AC_VALS);

/** cos((2x+1)uπ/16) · C(u)/2, so a 1-D pass is a plain dot product. */
const COS = new Float64Array(64);
for (let u = 0; u < 8; u++) {
  for (let x = 0; x < 8; x++) {
    COS[u * 8 + x] =
      ((u === 0 ? Math.SQRT1_2 : 1) / 2) * Math.cos(((2 * x + 1) * u * Math.PI) / 16);
  }
}

/** libjpeg's quality scaling (the same curve browsers use for canvas JPEG quality). */
export function grayQuantTable(quality: number): number[] {
  const q = Math.min(100, Math.max(1, Math.round(quality * 100)));
  const scale = q < 50 ? 5000 / q : 200 - 2 * q;
  return LUMA_QUANT.map((b) => Math.min(255, Math.max(1, Math.floor((b * scale + 50) / 100))));
}

class BitWriter {
  private buf = new Uint8Array(1 << 16);
  private len = 0;
  private acc = 0;
  private n = 0;
  byte(b: number) {
    if (this.len === this.buf.length) {
      const next = new Uint8Array(this.buf.length * 2);
      next.set(this.buf);
      this.buf = next;
    }
    this.buf[this.len++] = b;
  }
  bytes(bs: number[]) {
    for (const b of bs) this.byte(b);
  }
  bits(value: number, count: number) {
    for (let i = count - 1; i >= 0; i--) {
      this.acc = (this.acc << 1) | ((value >> i) & 1);
      if (++this.n === 8) {
        this.byte(this.acc);
        if (this.acc === 0xff) this.byte(0); // byte stuffing
        this.acc = 0;
        this.n = 0;
      }
    }
  }
  flush() {
    if (this.n > 0) this.bits(0x7f, 8 - this.n); // pad with 1-bits
  }
  result(): Uint8Array {
    return this.buf.slice(0, this.len);
  }
}

function category(v: number): number {
  let a = Math.abs(v);
  let c = 0;
  while (a) {
    c++;
    a >>= 1;
  }
  return c;
}

function writeCoded(w: BitWriter, table: Map<number, [number, number]>, symbol: number) {
  const [code, len] = table.get(symbol) as [number, number];
  w.bits(code, len);
}

function writeValue(w: BitWriter, v: number, size: number) {
  if (size) w.bits(v < 0 ? v + (1 << size) - 1 : v, size);
}

/**
 * Encodes 8-bit greyscale pixels (row-major, `width * height` bytes) as a baseline JFIF JPEG with
 * one component. `quality` is 0..1, as for canvas.convertToBlob.
 */
export function encodeGrayJpeg(
  gray: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  quality: number,
): Uint8Array {
  if (width < 1 || height < 1 || width > 65535 || height > 65535) {
    throw new Error('bad JPEG dimensions');
  }
  if (gray.length < width * height) throw new Error('short pixel data');
  const qt = grayQuantTable(quality);
  const w = new BitWriter();
  w.bytes([0xff, 0xd8]); // SOI
  w.bytes([0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]); // JFIF
  w.bytes([0xff, 0xdb, 0, 67, 0]);
  for (let i = 0; i < 64; i++) w.byte(qt[ZIGZAG[i] as number] as number);
  w.bytes([
    0xff,
    0xc0,
    0,
    11,
    8,
    height >> 8,
    height & 0xff,
    width >> 8,
    width & 0xff,
    1,
    1,
    0x11,
    0,
  ]);
  w.bytes([0xff, 0xc4, 0, 3 + 16 + DC_VALS.length, 0x00, ...DC_BITS, ...DC_VALS]);
  w.bytes([0xff, 0xc4, 0, 3 + 16 + AC_VALS.length, 0x10, ...AC_BITS, ...AC_VALS]);
  w.bytes([0xff, 0xda, 0, 8, 1, 1, 0x00, 0, 63, 0]);

  const block = new Float64Array(64);
  const tmp = new Float64Array(64);
  const coef = new Int32Array(64);
  let prevDc = 0;
  for (let by = 0; by < height; by += 8) {
    for (let bx = 0; bx < width; bx += 8) {
      for (let y = 0; y < 8; y++) {
        const row = Math.min(by + y, height - 1) * width;
        for (let x = 0; x < 8; x++) {
          block[y * 8 + x] = (gray[row + Math.min(bx + x, width - 1)] as number) - 128;
        }
      }
      // Separable 2-D DCT: rows, then columns.
      for (let y = 0; y < 8; y++) {
        for (let u = 0; u < 8; u++) {
          let s = 0;
          for (let x = 0; x < 8; x++)
            s += (COS[u * 8 + x] as number) * (block[y * 8 + x] as number);
          tmp[y * 8 + u] = s;
        }
      }
      for (let u = 0; u < 8; u++) {
        for (let v = 0; v < 8; v++) {
          let s = 0;
          for (let y = 0; y < 8; y++) s += (COS[v * 8 + y] as number) * (tmp[y * 8 + u] as number);
          const k = v * 8 + u;
          coef[k] = Math.round(s / (qt[k] as number));
        }
      }
      const diff = (coef[0] as number) - prevDc;
      prevDc = coef[0] as number;
      const dcSize = category(diff);
      writeCoded(w, DC_CODES, dcSize);
      writeValue(w, diff, dcSize);
      let run = 0;
      for (let i = 1; i < 64; i++) {
        const v = coef[ZIGZAG[i] as number] as number;
        if (v === 0) {
          run++;
          continue;
        }
        while (run > 15) {
          writeCoded(w, AC_CODES, 0xf0); // ZRL
          run -= 16;
        }
        const size = category(v);
        writeCoded(w, AC_CODES, (run << 4) | size);
        writeValue(w, v, size);
        run = 0;
      }
      if (run > 0) writeCoded(w, AC_CODES, 0x00); // EOB
    }
  }
  w.flush();
  w.bytes([0xff, 0xd9]); // EOI
  return w.result();
}

/** Largest channel spread (max − min of R, G, B) still treated as grey. Absorbs JPEG chroma noise. */
export const NEUTRAL_TOLERANCE = 6;

/** True when every pixel has R, G and B within `tolerance` of each other. `stride` is 3 or 4. */
export function isNeutral(
  pixels: Uint8Array | Uint8ClampedArray,
  stride: 3 | 4,
  tolerance = NEUTRAL_TOLERANCE,
): boolean {
  for (let i = 0; i + 2 < pixels.length; i += stride) {
    const r = pixels[i] as number;
    const g = pixels[i + 1] as number;
    const b = pixels[i + 2] as number;
    if (Math.max(r, g, b) - Math.min(r, g, b) > tolerance) return false;
  }
  return true;
}

/** BT.601 luma of RGB(A) pixels. */
export function toGray(pixels: Uint8Array | Uint8ClampedArray, stride: 3 | 4): Uint8Array {
  const n = Math.floor(pixels.length / stride);
  const out = new Uint8Array(n);
  for (let i = 0, j = 0; i < n; i++, j += stride) {
    out[i] = Math.round(
      0.299 * (pixels[j] as number) +
        0.587 * (pixels[j + 1] as number) +
        0.114 * (pixels[j + 2] as number),
    );
  }
  return out;
}

/**
 * The codec's greyscale decision for decoded RGBA pixels: a 1-component JPEG when the source
 * colour space has one component (`sourceGray`) or the pixels are all neutral; otherwise null,
 * meaning "encode in colour".
 */
export function grayJpegFromRgba(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  quality: number,
  sourceGray: boolean,
): Uint8Array | null {
  if (!sourceGray && !isNeutral(rgba, 4)) return null;
  return encodeGrayJpeg(toGray(rgba, 4), width, height, quality);
}
