/**
 * Fixture generators for the engine's tests. Everything is built in memory with pdf-lib so the
 * repo carries no binary fixtures. Not imported by production code.
 */
import { zlibSync } from 'fflate';
import { degrees, PDFDocument, StandardFonts } from 'pdf-lib';

export interface TextPdfOptions {
  /** Page size in points; default 300x400. */
  size?: [number, number];
  /** /Rotate per page index. */
  rotations?: Record<number, number>;
  objectStreams?: boolean;
  title?: string;
  author?: string;
}

/** One page per string. A string may contain "\n" for several lines. */
export async function textPdf(pages: string[], opts: TextPdfOptions = {}): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  if (opts.title) doc.setTitle(opts.title);
  if (opts.author) doc.setAuthor(opts.author);
  for (const [i, text] of pages.entries()) {
    const page = doc.addPage(opts.size ?? [300, 400]);
    let y = page.getHeight() - 40;
    for (const line of text.split('\n')) {
      if (line !== '') page.drawText(line, { x: 20, y, font, size: 12 });
      y -= 16;
    }
    const rot = opts.rotations?.[i];
    if (rot !== undefined) page.setRotation(degrees(rot));
  }
  return doc.save({ useObjectStreams: opts.objectStreams ?? true });
}

/** A document whose page N carries the marker "P<N>". */
export function markerPdf(count: number, opts: TextPdfOptions = {}): Promise<Uint8Array> {
  return textPdf(
    Array.from({ length: count }, (_, i) => `P${i + 1}`),
    opts,
  );
}

/**
 * A structurally valid JPEG header (SOI, optional EXIF APP1 with Orientation, SOF0 with the given
 * size) padded to `padBytes`. pdf-lib only reads the header, so this embeds fine; it does not
 * decode as a picture, which is enough for geometry and size-targeting tests.
 */
export function fakeJpeg(
  width: number,
  height: number,
  opts: { orientation?: number; padBytes?: number; littleEndian?: boolean } = {},
): Uint8Array {
  const parts: number[] = [0xff, 0xd8];
  if (opts.orientation) {
    const le = opts.littleEndian ?? false;
    const u16 = (v: number) => (le ? [v & 0xff, v >> 8] : [v >> 8, v & 0xff]);
    const u32 = (v: number) =>
      le
        ? [v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, v >>> 24]
        : [v >>> 24, (v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff];
    const tiff = [
      ...(le ? [0x49, 0x49] : [0x4d, 0x4d]),
      ...u16(42),
      ...u32(8),
      ...u16(1), // one IFD entry
      ...u16(0x0112),
      ...u16(3), // SHORT
      ...u32(1),
      ...u16(opts.orientation),
      0,
      0,
      ...u32(0),
    ];
    const payload = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
    const len = payload.length + 2;
    parts.push(0xff, 0xe1, len >> 8, len & 0xff, ...payload);
  }
  // SOF0: length 17, precision 8, height, width, 3 components.
  parts.push(0xff, 0xc0, 0, 17, 8, height >> 8, height & 0xff, width >> 8, width & 0xff, 3);
  parts.push(1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1);
  const pad = Math.max(0, (opts.padBytes ?? 0) - parts.length - 2);
  const out = new Uint8Array(parts.length + pad + 2);
  out.set(parts);
  for (let i = 0; i < pad; i++) out[parts.length + i] = (i * 31 + 7) & 0x7f; // incompressible-ish
  out[out.length - 2] = 0xff;
  out[out.length - 1] = 0xd9;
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

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = (CRC_TABLE[(c ^ b) & 0xff] as number) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** A real RGB PNG (filter 0 rows) filled by `pixel(x, y)`. */
export function makePng(
  width: number,
  height: number,
  pixel: (x: number, y: number) => [number, number, number] = (x, y) => [
    x & 0xff,
    y & 0xff,
    (x * y) & 0xff,
  ],
): Uint8Array {
  const raw = new Uint8Array(height * (1 + width * 3));
  for (let y = 0; y < height; y++) {
    const row = y * (1 + width * 3);
    for (let x = 0; x < width; x++) {
      const [r, g, b] = pixel(x, y);
      raw.set([r, g, b], row + 1 + x * 3);
    }
  }
  const chunk = (type: string, data: Uint8Array) => {
    const body = new Uint8Array(4 + data.length);
    body.set([...type].map((c) => c.charCodeAt(0)));
    body.set(data, 4);
    const out = new Uint8Array(12 + data.length);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, data.length);
    out.set(body, 4);
    dv.setUint32(8 + data.length, crc32(body));
    return out;
  };
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, width);
  dv.setUint32(4, height);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const parts = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlibSync(raw)),
    chunk('IEND', new Uint8Array()),
  ];
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/** A PDF with one full-page image per page and no text: what a scanner produces. */
export async function scannedPdf(pages: number, jpegBytes = 50_000): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) {
    const img = await doc.embedJpg(fakeJpeg(2480, 3508, { padBytes: jpegBytes }));
    const page = doc.addPage([595.28, 841.89]);
    page.drawImage(img, { x: 0, y: 0, width: 595.28, height: 841.89 });
  }
  return doc.save();
}

/** Node needs pdf.js's legacy build. Call in beforeAll. */
export async function useLegacyPdfJs(): Promise<void> {
  const { configurePdfJs } = await import('./pdfjs.ts');
  configurePdfJs({ load: () => import('pdfjs-dist/legacy/build/pdf.mjs') });
}

/** Text of each page, via the engine's own extractor. */
export async function pageTexts(bytes: Uint8Array): Promise<string[]> {
  const { extractText } = await import('./text.ts');
  return (await extractText(bytes)).pages.map((p) => p.text);
}

export interface DecodedJpeg {
  width: number;
  height: number;
  numComponents: number;
  getData(o: { width: number; height: number; forceRGB: boolean }): Uint8Array;
}

/** pdf.js's own JPEG decoder (the one that draws DCTDecode images), for checking our output. */
export async function pdfJsJpegDecoder(): Promise<(bytes: Uint8Array) => DecodedJpeg> {
  const { JpegImage } = (await import(
    // @ts-expect-error untyped build file
    'pdfjs-dist/image_decoders/pdf.image_decoders.mjs'
  )) as { JpegImage: new () => DecodedJpeg & { parse(b: Uint8Array): void } };
  return (bytes) => {
    const img = new JpegImage();
    img.parse(bytes);
    return img;
  };
}

export interface UpdateObject {
  num: number;
  /** The object's value, e.g. "<< /Type /Page … >>". For streams, the dictionary (no /Length). */
  body: string;
  /** Stream data; /Length is added to `body`. */
  stream?: Uint8Array | string;
}

const latin1Bytes = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 0xff);

/**
 * Appends an incremental update by hand, the way an editor saves: the new or replaced objects, a
 * cross-reference section listing only them (a classic table, or a stream with `xrefStream`), and
 * a trailer pointing back with /Prev.
 */
export async function appendUpdate(
  base: Uint8Array,
  objects: UpdateObject[],
  opts: { xrefStream?: boolean; trailer?: string; deleted?: number[] } = {},
): Promise<Uint8Array> {
  const { scanRevisions } = await import('./revisions.ts');
  const scan = scanRevisions(base);
  const trailer = scan.trailer;
  const last = scan.revisions[scan.revisions.length - 1];
  const prev = last?.sections[last.sections.length - 1]?.xref?.offset ?? 0;
  const ref = (key: string) => {
    const r = trailer?.get(key);
    return r?.t === 'ref' ? `/${key} ${r.n} ${r.g} R` : '';
  };
  const prevSize = trailer?.get('Size');
  let size = prevSize?.t === 'num' ? prevSize.v : 0;
  for (const o of objects) size = Math.max(size, o.num + 1);

  const parts: Uint8Array[] = [base];
  let offset = base.length;
  const push = (b: Uint8Array | string) => {
    const bytes = typeof b === 'string' ? latin1Bytes(b) : b;
    parts.push(bytes);
    offset += bytes.length;
  };
  if (base[base.length - 1] !== 10) push('\n');
  const offsets = new Map<number, number>();
  for (const o of objects) {
    offsets.set(o.num, offset);
    if (o.stream !== undefined) {
      const data = typeof o.stream === 'string' ? latin1Bytes(o.stream) : o.stream;
      const dict = o.body.replace(/>>\s*$/, ` /Length ${data.length} >>`);
      push(`${o.num} 0 obj\n${dict}\nstream\n`);
      push(data);
      push('\nendstream\nendobj\n');
    } else push(`${o.num} 0 obj\n${o.body}\nendobj\n`);
  }
  const extra = opts.trailer ?? '';
  const xrefAt = offset;
  const nums = () => [...offsets.keys(), ...(opts.deleted ?? [])].sort((a, b) => a - b);
  if (opts.xrefStream) {
    const xnum = size;
    size += 1;
    offsets.set(xnum, xrefAt);
    const rows: number[] = [];
    const listed = nums();
    for (const n of listed) {
      const off = offsets.get(n);
      if (off === undefined) rows.push(0, 0, 0, 0, 0, 0, 1);
      else
        rows.push(
          1,
          (off >>> 24) & 0xff,
          (off >>> 16) & 0xff,
          (off >>> 8) & 0xff,
          off & 0xff,
          0,
          0,
        );
    }
    const index = listed.map((n) => `${n} 1`).join(' ');
    const data = Uint8Array.from(rows);
    push(
      `${xnum} 0 obj\n<< /Type /XRef /Size ${size} /W [1 4 2] /Index [${index}] ${ref('Root')} ${ref('Info')} /Prev ${prev} ${extra} /Length ${data.length} >>\nstream\n`,
    );
    push(data);
    push(`\nendstream\nendobj\nstartxref\n${xrefAt}\n%%EOF\n`);
  } else {
    let table = 'xref\n';
    for (const n of nums()) {
      const off = offsets.get(n);
      table +=
        off === undefined
          ? `${n} 1\n0000000000 00001 f\r\n`
          : `${n} 1\n${String(off).padStart(10, '0')} 00000 n\r\n`;
    }
    push(
      `${table}trailer\n<< /Size ${size} ${ref('Root')} ${ref('Info')} /Prev ${prev} ${extra} >>\nstartxref\n${xrefAt}\n%%EOF\n`,
    );
  }
  const out = new Uint8Array(offset);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/** Runs the qpdf command line (WASM) on `input`, e.g. ['--linearize']. */
export async function runQpdf(input: Uint8Array, args: string[]): Promise<Uint8Array> {
  const { createRequire } = await import('node:module');
  const require = createRequire(import.meta.url);
  const wasm = require.resolve('@neslinesli93/qpdf-wasm/dist/qpdf.wasm');
  const mod = (await import('@neslinesli93/qpdf-wasm')) as unknown as {
    default: (o: object) => Promise<{
      callMain(a: string[]): number;
      FS: { writeFile(p: string, b: Uint8Array): void; readFile(p: string): Uint8Array };
    }>;
  };
  const q = await mod.default({
    noInitialRun: true,
    locateFile: () => wasm,
    print: () => {},
    printErr: () => {},
  });
  q.FS.writeFile('/in.pdf', input);
  const code = q.callMain(['/in.pdf', ...args, '/out.pdf']);
  if (code !== 0 && code !== 3) throw new Error(`qpdf exited with ${code}`);
  return q.FS.readFile('/out.pdf').slice();
}
