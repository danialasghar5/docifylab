import { unzlibSync } from 'fflate';
import {
  decodePDFRawStream,
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFRef,
  PDFStream,
  PDFString,
} from 'pdf-lib';
import { PdfEngineError, type ProgressFn } from './errors.ts';
import { loadPdf } from './load.ts';

// ---------------------------------------------------------------------------------------------
// Injected codec

/** 8-bit pixels, row-major, no padding. */
export interface RawImage {
  width: number;
  height: number;
  channels: 1 | 3 | 4;
  data: Uint8Array;
}

export type CodecSource =
  | { kind: 'jpeg'; bytes: Uint8Array; width: number; height: number }
  | { kind: 'raw'; image: RawImage };

export interface CodecTarget {
  width: number;
  height: number;
  /** JPEG quality, 0..1. */
  quality: number;
  /**
   * The source colour space has one component (DeviceGray, 1-component ICCBased, Indexed over
   * grey): the codec must return a 1-channel JPEG. When false, the codec still returns 1 channel
   * if every decoded pixel is neutral (see grayJpegFromRgba).
   */
  grayscale: boolean;
}

export interface EncodedJpeg {
  bytes: Uint8Array;
  width: number;
  height: number;
  /** 1 = greyscale JPEG (written by gray-jpeg.ts; canvases cannot), 3 = colour. */
  channels: 1 | 3;
}

/**
 * Decodes, resizes and re-encodes one image as JPEG. The browser implementation lives in
 * render.ts (createImageBitmap + OffscreenCanvas); tests inject a stub.
 */
export interface ImageCodec {
  transcode(src: CodecSource, target: CodecTarget): Promise<EncodedJpeg>;
}

/** One page rendered to JPEG, for the rasterise-everything fallback. */
export interface RasterPage {
  jpeg: Uint8Array;
  /** Page size to use in the output, in points. */
  widthPt: number;
  heightPt: number;
}

export type Rasterizer = (
  bytes: Uint8Array,
  opts: { dpi: number; quality: number; onProgress?: ProgressFn },
) => Promise<RasterPage[]>;

/** Lossless rewrite step (qpdf.optimizeLossless in the engine). */
export type LosslessOptimizer = (bytes: Uint8Array) => Promise<Uint8Array>;

// ---------------------------------------------------------------------------------------------
// Raw image decoding (Flate + PNG/TIFF predictors)

function num(ctx: PDFDocument['context'], v: unknown, fallback: number): number {
  const o = ctx.lookup(v as PDFRef);
  return o instanceof PDFNumber ? o.asNumber() : fallback;
}

/** Reverses PNG (10–15) and TIFF (2) predictors for 8-bit samples. */
export function unpredict(
  data: Uint8Array,
  predictor: number,
  columns: number,
  colors: number,
): Uint8Array {
  if (predictor <= 1) return data;
  const rowLen = columns * colors;
  if (predictor === 2) {
    const out = data.slice();
    for (let r = 0; r * rowLen < out.length; r++) {
      const start = r * rowLen;
      for (let i = colors; i < rowLen && start + i < out.length; i++) {
        out[start + i] = ((out[start + i] as number) + (out[start + i - colors] as number)) & 0xff;
      }
    }
    return out;
  }
  const rows = Math.floor(data.length / (rowLen + 1));
  const out = new Uint8Array(rows * rowLen);
  for (let r = 0; r < rows; r++) {
    const filter = data[r * (rowLen + 1)] as number;
    const src = r * (rowLen + 1) + 1;
    const dst = r * rowLen;
    for (let i = 0; i < rowLen; i++) {
      const x = data[src + i] as number;
      const a = i >= colors ? (out[dst + i - colors] as number) : 0;
      const b = r > 0 ? (out[dst - rowLen + i] as number) : 0;
      const c = r > 0 && i >= colors ? (out[dst - rowLen + i - colors] as number) : 0;
      let v: number;
      switch (filter) {
        case 1:
          v = x + a;
          break;
        case 2:
          v = x + b;
          break;
        case 3:
          v = x + ((a + b) >> 1);
          break;
        case 4: {
          const p = a + b - c;
          const pa = Math.abs(p - a);
          const pb = Math.abs(p - b);
          const pc = Math.abs(p - c);
          v = x + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
          break;
        }
        default:
          v = x;
      }
      out[dst + i] = v & 0xff;
    }
  }
  return out;
}

type Candidate = {
  ref: PDFRef;
  stream: PDFRawStream;
  width: number;
  height: number;
  /** Output colour space when the codec returns 3 channels (keeps ICCBased RGB). */
  rgbSpace: unknown;
  /** The source colour space has one component. */
  gray: boolean;
  source: () => CodecSource;
};

/** Component count of a colour space, or null for spaces we do not re-encode. */
function components(ctx: PDFDocument['context'], cs: unknown): number | null {
  if (cs instanceof PDFName) {
    const n = cs.decodeText();
    return n === 'DeviceRGB' ? 3 : n === 'DeviceGray' ? 1 : n === 'DeviceCMYK' ? 4 : null;
  }
  if (cs instanceof PDFArray && ctx.lookup(cs.get(0))?.toString() === '/ICCBased') {
    const profile = ctx.lookup(cs.get(1));
    if (profile instanceof PDFStream) return num(ctx, profile.dict.get(PDFName.of('N')), 0) || null;
  }
  return null;
}

/** Palette bytes of an [/Indexed base hival lookup] space whose base has one component, else null. */
function greyPalette(ctx: PDFDocument['context'], cs: unknown): Uint8Array | null {
  if (!(cs instanceof PDFArray) || cs.size() !== 4) return null;
  if (ctx.lookup(cs.get(0))?.toString() !== '/Indexed') return null;
  if (components(ctx, ctx.lookup(cs.get(1))) !== 1) return null;
  const hival = num(ctx, cs.get(2), -1);
  const lookup = ctx.lookup(cs.get(3));
  let table: Uint8Array | null = null;
  if (lookup instanceof PDFString || lookup instanceof PDFHexString) table = lookup.asBytes();
  else if (lookup instanceof PDFRawStream) {
    try {
      table = decodePDFRawStream(lookup).decode();
    } catch {
      return null;
    }
  }
  if (!table || hival < 0 || hival > 255 || table.length < hival + 1) return null;
  const palette = new Uint8Array(256);
  palette.set(table.subarray(0, hival + 1));
  for (let i = hival + 1; i < 256; i++) palette[i] = table[hival] as number; // out-of-range: clamp
  return palette;
}

/** Returns null for images we leave alone (masks, 1-bit, colour Indexed, JPX, CCITT, JBIG2, Decode arrays …). */
function asCandidate(doc: PDFDocument, ref: PDFRef, stream: PDFRawStream): Candidate | null {
  const ctx = doc.context;
  const d = stream.dict;
  if (d.get(PDFName.of('ImageMask'))?.toString() === 'true') return null;
  if (d.has(PDFName.of('Decode'))) return null;
  const width = num(ctx, d.get(PDFName.of('Width')), 0);
  const height = num(ctx, d.get(PDFName.of('Height')), 0);
  if (width < 1 || height < 1) return null;

  let filter = ctx.lookup(d.get(PDFName.of('Filter')));
  if (filter instanceof PDFArray) {
    if (filter.size() !== 1) return null;
    filter = ctx.lookup(filter.get(0));
  }
  const filterName = filter instanceof PDFName ? filter.decodeText() : null;

  const cs = ctx.lookup(d.get(PDFName.of('ColorSpace')));
  const palette = greyPalette(ctx, cs);
  const colors = palette ? 1 : components(ctx, cs);
  if (colors === null) return null;
  // Keep an ICCBased RGB space when the codec returns colour.
  const rgbSpace: unknown =
    cs instanceof PDFArray && colors === 3
      ? d.get(PDFName.of('ColorSpace'))
      : PDFName.of('DeviceRGB');
  const gray = colors === 1;

  if (filterName === 'DCTDecode') {
    // CMYK JPEGs decode to RGB in the browser; Adobe-inverted CMYK is common, so skip CMYK.
    if (colors === 4 || palette) return null;
    return {
      ref,
      stream,
      width,
      height,
      rgbSpace,
      gray,
      source: () => ({ kind: 'jpeg', bytes: stream.getContents(), width, height }),
    };
  }
  if (filterName === 'FlateDecode') {
    if (num(ctx, d.get(PDFName.of('BitsPerComponent')), 8) !== 8) return null;
    if (colors !== 1 && colors !== 3) return null;
    const parms = ctx.lookup(d.get(PDFName.of('DecodeParms')));
    const predictor =
      parms instanceof PDFDict ? num(ctx, parms.get(PDFName.of('Predictor')), 1) : 1;
    const channels = colors as 1 | 3;
    return {
      ref,
      stream,
      width,
      height,
      rgbSpace,
      gray,
      source: () => {
        const inflated = unzlibSync(stream.getContents());
        let data = unpredict(inflated, predictor, width, channels).subarray(
          0,
          width * height * channels,
        );
        if (data.length < width * height * channels) throw new Error('short image data');
        if (palette) data = data.map((i) => palette[i] as number);
        return { kind: 'raw', image: { width, height, channels, data } };
      },
    };
  }
  return null;
}

/** Finds image XObjects, the masks to leave alone, and the smallest page each image sits on. */
function collectImages(doc: PDFDocument): {
  images: Map<string, { ref: PDFRef; stream: PDFRawStream; pageInches: [number, number] }>;
  masks: Set<string>;
} {
  const ctx = doc.context;
  const images = new Map<
    string,
    { ref: PDFRef; stream: PDFRawStream; pageInches: [number, number] }
  >();
  const masks = new Set<string>();
  const walk = (resRef: unknown, pageInches: [number, number], seen: Set<string>) => {
    const res = ctx.lookup(resRef as PDFRef);
    if (!(res instanceof PDFDict)) return;
    const xobjects = ctx.lookup(res.get(PDFName.of('XObject')));
    if (!(xobjects instanceof PDFDict)) return;
    for (const [, v] of xobjects.entries()) {
      if (!(v instanceof PDFRef)) continue;
      const key = v.toString();
      if (seen.has(key)) continue;
      seen.add(key);
      const obj = ctx.lookup(v);
      if (!(obj instanceof PDFStream)) continue;
      const subtype = obj.dict.get(PDFName.of('Subtype'))?.toString();
      if (subtype === '/Form') {
        walk(obj.dict.get(PDFName.of('Resources')), pageInches, seen);
      } else if (subtype === '/Image' && obj instanceof PDFRawStream) {
        for (const k of ['SMask', 'Mask']) {
          const m = obj.dict.get(PDFName.of(k));
          if (m instanceof PDFRef) masks.add(m.toString());
        }
        const prev = images.get(key);
        // An image reused across pages: plan for the largest page (lowest DPI bound is safest).
        if (!prev || pageInches[0] * pageInches[1] > prev.pageInches[0] * prev.pageInches[1]) {
          images.set(key, { ref: v, stream: obj, pageInches });
        }
      }
    }
  };
  for (const page of doc.getPages()) {
    const { width, height } = page.getSize();
    walk(page.node.Resources(), [width / 72, height / 72], new Set());
  }
  return { images, masks };
}

/**
 * Lowest DPI the image can be displayed at, assuming it fits on its page in either orientation.
 * Real DPI is never lower than this, so downscaling to `maxDpi` from it never undershoots.
 */
export function minEffectiveDpi(px: [number, number], pageInches: [number, number]): number {
  const [w, h] = px;
  const [pw, ph] = pageInches;
  const upright = Math.max(w / pw, h / ph);
  const turned = Math.max(w / ph, h / pw);
  return Math.min(upright, turned);
}

export interface ImagePassOptions {
  codec: ImageCodec;
  /** JPEG quality 0..1. Default 0.75. */
  quality?: number;
  /** Downscale images above this DPI. Default 150. */
  maxDpi?: number;
  /** Skip image streams smaller than this many bytes. Default 4096. */
  minBytes?: number;
  onProgress?: ProgressFn;
}

export interface ImagePassResult {
  bytes: Uint8Array;
  imagesFound: number;
  imagesReplaced: number;
}

/** Re-encodes eligible images as JPEG at the given quality and DPI cap. Text and vectors are untouched. */
export async function recompressImages(
  bytes: Uint8Array,
  opts: ImagePassOptions,
): Promise<ImagePassResult> {
  const doc = await loadPdf(bytes);
  const quality = opts.quality ?? 0.75;
  const maxDpi = opts.maxDpi ?? 150;
  const minBytes = opts.minBytes ?? 4096;
  const { images, masks } = collectImages(doc);
  let replaced = 0;
  let i = 0;
  for (const [key, info] of images) {
    opts.onProgress?.(i++, images.size, `Image ${i} of ${images.size}`);
    if (masks.has(key)) continue;
    const original = info.stream.getContents().byteLength;
    if (original < minBytes) continue;
    const cand = asCandidate(doc, info.ref, info.stream);
    if (!cand) continue;
    const dpi = minEffectiveDpi([cand.width, cand.height], info.pageInches);
    const scale = Math.min(1, maxDpi / dpi);
    const target = {
      width: Math.max(1, Math.round(cand.width * scale)),
      height: Math.max(1, Math.round(cand.height * scale)),
      quality,
      grayscale: cand.gray,
    };
    let encoded: EncodedJpeg;
    try {
      encoded = await opts.codec.transcode(cand.source(), target);
    } catch {
      continue; // undecodable image: leave it as it was
    }
    if (encoded.bytes.byteLength >= original * 0.95) continue;
    const dict = cand.stream.dict.clone(doc.context);
    dict.set(PDFName.of('Filter'), PDFName.of('DCTDecode'));
    dict.delete(PDFName.of('DecodeParms'));
    dict.set(PDFName.of('Width'), PDFNumber.of(encoded.width));
    dict.set(PDFName.of('Height'), PDFNumber.of(encoded.height));
    dict.set(PDFName.of('BitsPerComponent'), PDFNumber.of(8));
    dict.set(
      PDFName.of('ColorSpace'),
      encoded.channels === 1 ? PDFName.of('DeviceGray') : (cand.rgbSpace as PDFName),
    );
    dict.set(PDFName.of('Length'), PDFNumber.of(encoded.bytes.byteLength));
    doc.context.assign(cand.ref, PDFRawStream.of(dict, encoded.bytes));
    replaced++;
  }
  opts.onProgress?.(images.size, images.size, 'Saving');
  return {
    bytes: await doc.save({ useObjectStreams: true, updateFieldAppearances: false }),
    imagesFound: images.size,
    imagesReplaced: replaced,
  };
}

/** Builds a PDF from rendered page images (no text layer). */
export async function pdfFromRaster(pages: RasterPage[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setProducer('DocifyLab (pdf-lib)');
  for (const p of pages) {
    const img = await doc.embedJpg(p.jpeg);
    const page = doc.addPage([p.widthPt, p.heightPt]);
    page.drawImage(img, { x: 0, y: 0, width: p.widthPt, height: p.heightPt });
  }
  return doc.save({ useObjectStreams: true });
}

// ---------------------------------------------------------------------------------------------
// Public API

export type CompressMode = 'unchanged' | 'lossless' | 'images' | 'rasterized';

export interface CompressDeps {
  /** Required for the image pass. */
  codec?: ImageCodec;
  /** Lossless step; usually qpdf.optimizeLossless. Skipped when absent. */
  lossless?: LosslessOptimizer;
  /** Required for rasterize mode. */
  rasterize?: Rasterizer;
}

export interface CompressOptions extends CompressDeps {
  /** JPEG quality 0..1 for the image pass. Default 0.75. */
  quality?: number;
  /** DPI cap for images. Default 150. */
  maxDpi?: number;
  /** Replace every page with a JPEG image (scanned documents). Text stops being selectable. */
  rasterizeAll?: boolean;
  onProgress?: ProgressFn;
}

export interface CompressResult {
  bytes: Uint8Array;
  originalSize: number;
  size: number;
  mode: CompressMode;
  quality: number | null;
  dpi: number | null;
  imagesReplaced: number;
}

function smallest(
  original: Uint8Array,
  ...candidates: { bytes: Uint8Array; mode: CompressMode }[]
) {
  let best: { bytes: Uint8Array; mode: CompressMode } = { bytes: original, mode: 'unchanged' };
  for (const c of candidates) if (c.bytes.byteLength < best.bytes.byteLength) best = c;
  return best;
}

async function losslessStep(bytes: Uint8Array, deps: CompressDeps): Promise<Uint8Array> {
  if (!deps.lossless) return bytes;
  const out = await deps.lossless(bytes);
  return out.byteLength < bytes.byteLength ? out : bytes;
}

/** One compression pass at fixed settings. Never returns a file larger than the input. */
export async function compressPdf(
  bytes: Uint8Array,
  opts: CompressOptions = {},
): Promise<CompressResult> {
  const quality = opts.quality ?? 0.75;
  const maxDpi = opts.maxDpi ?? 150;
  if (opts.rasterizeAll) {
    if (!opts.rasterize)
      throw new PdfEngineError('NOT_CONFIGURED', 'No page renderer is available.');
    const raster = await pdfFromRaster(
      await opts.rasterize(bytes, { dpi: maxDpi, quality, onProgress: opts.onProgress }),
    );
    const best = smallest(bytes, { bytes: raster, mode: 'rasterized' });
    return result(bytes, best, quality, maxDpi, 0);
  }
  const lossless = await losslessStep(bytes, opts);
  let imagePass: ImagePassResult | null = null;
  if (opts.codec) {
    imagePass = await recompressImages(lossless, {
      codec: opts.codec,
      quality,
      maxDpi,
      onProgress: opts.onProgress,
    });
  }
  const best = smallest(
    bytes,
    { bytes: lossless, mode: 'lossless' },
    ...(imagePass && imagePass.imagesReplaced > 0
      ? [{ bytes: imagePass.bytes, mode: 'images' as const }]
      : []),
  );
  return result(
    bytes,
    best,
    quality,
    maxDpi,
    best.mode === 'images' ? (imagePass?.imagesReplaced ?? 0) : 0,
  );
}

function result(
  original: Uint8Array,
  best: { bytes: Uint8Array; mode: CompressMode },
  quality: number,
  dpi: number,
  imagesReplaced: number,
): CompressResult {
  const lossy = best.mode === 'images' || best.mode === 'rasterized';
  return {
    bytes: best.bytes,
    originalSize: original.byteLength,
    size: best.bytes.byteLength,
    mode: best.mode,
    quality: lossy ? quality : null,
    dpi: lossy ? dpi : null,
    imagesReplaced,
  };
}

// ---- size targeting ----

export interface TargetAttempt {
  mode: CompressMode;
  quality: number;
  dpi: number;
  size: number;
}

export interface TargetResult extends CompressResult {
  targetBytes: number;
  /** True when size <= targetBytes. When false, `bytes` is the smallest file we could make. */
  met: boolean;
  attempts: TargetAttempt[];
}

export interface TargetOptions extends CompressDeps {
  /** Allow falling back to rasterising every page (removes selectable text). Default false. */
  allowRasterize?: boolean;
  /** Binary-search steps per stage. Default 6. */
  steps?: number;
  /** Highest-quality settings tried. */
  maxQuality?: number;
  maxDpi?: number;
  /** Lowest settings tried before giving up (or rasterising). */
  minQuality?: number;
  minDpi?: number;
  onProgress?: ProgressFn;
}

/**
 * Maps a strength s in [0, 1] to settings: quality falls linearly, DPI falls geometrically.
 * Size is (close to) monotonic in s, which is what the binary search relies on.
 */
export function settingsFor(
  s: number,
  range: { maxQuality: number; minQuality: number; maxDpi: number; minDpi: number },
): { quality: number; dpi: number } {
  const quality = range.maxQuality - (range.maxQuality - range.minQuality) * s;
  const dpi = range.maxDpi * (range.minDpi / range.maxDpi) ** s;
  return { quality: Math.round(quality * 100) / 100, dpi: Math.round(dpi) };
}

type Output = {
  bytes: Uint8Array;
  mode: CompressMode;
  quality: number;
  dpi: number;
  images: number;
};

/**
 * Binary-searches the gentlest setting that brings the file under `targetBytes`.
 * Order: lossless only → image pass (search) → optional rasterise (search).
 * When nothing meets the target, returns the smallest file produced, with `met: false`.
 */
export async function compressToTarget(
  bytes: Uint8Array,
  targetBytes: number,
  opts: TargetOptions = {},
): Promise<TargetResult> {
  if (!(targetBytes > 0))
    throw new PdfEngineError('INVALID_OPTION', 'Enter a target size above 0.');
  const steps = opts.steps ?? 6;
  const totalSteps = 1 + (opts.codec ? steps + 2 : 0) + (opts.allowRasterize ? steps + 2 : 0);
  const attempts: TargetAttempt[] = [];
  let smallestOut: Output = { bytes, mode: 'unchanged', quality: 1, dpi: 0, images: 0 };

  const finish = (chosen: Output): TargetResult => {
    const lossy = chosen.mode === 'images' || chosen.mode === 'rasterized';
    opts.onProgress?.(totalSteps, totalSteps, 'Done');
    return {
      bytes: chosen.bytes,
      originalSize: bytes.byteLength,
      size: chosen.bytes.byteLength,
      mode: chosen.mode,
      quality: lossy ? chosen.quality : null,
      dpi: lossy ? chosen.dpi : null,
      imagesReplaced: chosen.images,
      targetBytes,
      met: chosen.bytes.byteLength <= targetBytes,
      attempts,
    };
  };
  const record = (o: Output): boolean => {
    attempts.push({ mode: o.mode, quality: o.quality, dpi: o.dpi, size: o.bytes.byteLength });
    if (o.bytes.byteLength < smallestOut.bytes.byteLength) smallestOut = o;
    return o.bytes.byteLength <= targetBytes;
  };

  if (bytes.byteLength <= targetBytes) {
    attempts.push({ mode: 'unchanged', quality: 1, dpi: 0, size: bytes.byteLength });
    return finish(smallestOut);
  }

  opts.onProgress?.(0, totalSteps, 'Lossless pass');
  const lossless = await losslessStep(bytes, opts);
  const losslessOut: Output = { bytes: lossless, mode: 'lossless', quality: 1, dpi: 0, images: 0 };
  if (record(losslessOut)) return finish(losslessOut);

  const search = async (
    mode: 'images' | 'rasterized',
    range: { maxQuality: number; minQuality: number; maxDpi: number; minDpi: number },
    run: (quality: number, dpi: number) => Promise<{ bytes: Uint8Array; images: number }>,
  ): Promise<Output | null> => {
    const at = async (s: number) => {
      const { quality, dpi } = settingsFor(s, range);
      opts.onProgress?.(
        attempts.length,
        totalSteps,
        `${mode === 'images' ? 'Images' : 'Pages'} at quality ${Math.round(quality * 100)}, ${dpi} DPI`,
      );
      const r = await run(quality, dpi);
      const out: Output = { bytes: r.bytes, mode, quality, dpi, images: r.images };
      return { ok: record(out), out };
    };
    // Strongest first: if even that misses, searching is pointless.
    const strongest = await at(1);
    if (!strongest.ok) return null;
    const gentlest = await at(0);
    if (gentlest.ok) return gentlest.out;
    let found = strongest.out;
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < steps; i++) {
      const mid = (lo + hi) / 2;
      const r = await at(mid);
      if (r.ok) {
        hi = mid;
        found = r.out;
      } else {
        lo = mid;
      }
    }
    return found;
  };

  const range = {
    maxQuality: opts.maxQuality ?? 0.85,
    minQuality: opts.minQuality ?? 0.35,
    maxDpi: opts.maxDpi ?? 200,
    minDpi: opts.minDpi ?? 72,
  };

  if (opts.codec) {
    const codec = opts.codec;
    const found = await search('images', range, async (quality, dpi) => {
      const r = await recompressImages(lossless, { codec, quality, maxDpi: dpi });
      return { bytes: r.bytes, images: r.imagesReplaced };
    });
    if (found) return finish(found);
  }

  if (opts.allowRasterize && opts.rasterize) {
    const rasterize = opts.rasterize;
    const rasterRange = {
      ...range,
      maxDpi: Math.min(range.maxDpi, 150),
      minDpi: Math.min(range.minDpi, 50),
    };
    const found = await search('rasterized', rasterRange, async (quality, dpi) => ({
      bytes: await pdfFromRaster(await rasterize(bytes, { dpi, quality })),
      images: 0,
    }));
    if (found) return finish(found);
  }
  return finish(smallestOut);
}
