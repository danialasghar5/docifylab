import {
  concatTransformationMatrix,
  drawObject,
  PDFDocument,
  type PDFImage,
  popGraphicsState,
  pushGraphicsState,
} from 'pdf-lib';
import { PdfEngineError, type ProgressFn } from './errors.ts';

export type ImageKind = 'jpeg' | 'png' | 'webp' | 'unknown';
export type PageSizeOption = 'a4' | 'letter' | 'fit';
export type OrientationOption = 'auto' | 'portrait' | 'landscape';

export interface ImagesToPdfOptions {
  pageSize?: PageSizeOption;
  orientation?: OrientationOption;
  /** Margin on every side, in millimetres. Default 0 for "fit", 10 otherwise. */
  marginMm?: number;
  onProgress?: ProgressFn;
}

export interface ImageInput {
  bytes: Uint8Array;
  name?: string;
}

/**
 * Converts formats pdf-lib cannot embed (WebP, and anything else the caller supports) to PNG or
 * JPEG bytes. Browser implementation: createImageBitmap + OffscreenCanvas.convertToBlob.
 */
export type ImageDecoder = (
  bytes: Uint8Array,
  kind: ImageKind,
) => Promise<{ bytes: Uint8Array; kind: 'jpeg' | 'png' }>;

export const PAGE_SIZES: Record<'a4' | 'letter', [number, number]> = {
  a4: [595.28, 841.89],
  letter: [612, 792],
};
export const MM_TO_PT = 72 / 25.4;

export function sniffImage(bytes: Uint8Array): ImageKind {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg';
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47)
    return 'png';
  const ascii = (o: number, n: number) => String.fromCharCode(...bytes.subarray(o, o + n));
  if (ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP') return 'webp';
  return 'unknown';
}

/**
 * Removes metadata segments from a JPEG without touching the image data: APP1 (EXIF, including GPS
 * location, and XMP), APP13 (Photoshop/IPTC) and COM (comments). APP0 (JFIF), APP2 (ICC colour
 * profile) and APP14 (Adobe colour transform) are kept because decoders need them. Everything from
 * the start of scan onwards is copied unchanged. Returns the input when it isn't a JPEG it can walk.
 */
export function stripJpegMetadata(bytes: Uint8Array): Uint8Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.byteLength < 4 || view.getUint16(0) !== 0xffd8) return bytes;
  const keep: Uint8Array[] = [bytes.subarray(0, 2)];
  let dropped = false;
  let offset = 2;
  // Walk the header segments; stop at start of scan, end of image, or anything that isn't a marker.
  while (offset + 4 <= view.byteLength) {
    const marker = view.getUint16(offset);
    if ((marker & 0xff00) !== 0xff00 || marker === 0xffda || marker === 0xffd9) break;
    const end = offset + 2 + view.getUint16(offset + 2);
    if (end > view.byteLength) return bytes;
    if (marker === 0xffe1 || marker === 0xffed || marker === 0xfffe) dropped = true;
    else keep.push(bytes.subarray(offset, end));
    offset = end;
  }
  if (!dropped) return bytes;
  keep.push(bytes.subarray(offset));
  const out = new Uint8Array(keep.reduce((n, k) => n + k.length, 0));
  let at = 0;
  for (const k of keep) {
    out.set(k, at);
    at += k.length;
  }
  return out;
}

/**
 * Reads the EXIF Orientation tag (1–8) from a JPEG. Returns 1 when absent or unreadable.
 */
export function readJpegOrientation(bytes: Uint8Array): number {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.byteLength < 4 || view.getUint16(0) !== 0xffd8) return 1;
  let offset = 2;
  while (offset + 4 <= view.byteLength) {
    const marker = view.getUint16(offset);
    if ((marker & 0xff00) !== 0xff00) return 1;
    if (marker === 0xffda || marker === 0xffd9) return 1; // start of scan / end: no EXIF before image data
    const length = view.getUint16(offset + 2);
    if (marker === 0xffe1 && offset + 10 <= view.byteLength) {
      const isExif = view.getUint32(offset + 4) === 0x45786966 && view.getUint16(offset + 8) === 0;
      if (isExif) return readTiffOrientation(view, offset + 10, offset + 2 + length);
    }
    offset += 2 + length;
  }
  return 1;
}

function readTiffOrientation(view: DataView, tiff: number, end: number): number {
  if (tiff + 8 > end || end > view.byteLength) return 1;
  const order = view.getUint16(tiff);
  if (order !== 0x4949 && order !== 0x4d4d) return 1;
  const little = order === 0x4949;
  const ifd = tiff + view.getUint32(tiff + 4, little);
  if (ifd + 2 > end) return 1;
  const entries = view.getUint16(ifd, little);
  for (let i = 0; i < entries; i++) {
    const entry = ifd + 2 + i * 12;
    if (entry + 12 > end) return 1;
    if (view.getUint16(entry, little) === 0x0112) {
      const value = view.getUint16(entry + 8, little);
      return value >= 1 && value <= 8 ? value : 1;
    }
  }
  return 1;
}

export interface Placement {
  pageWidth: number;
  pageHeight: number;
  /** Rectangle the (oriented) image occupies, bottom-left origin, points. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** PDF `cm` matrix [a b c d e f] mapping the image unit square onto the page. */
  matrix: [number, number, number, number, number, number];
}

/**
 * Maps a stored-image point (sx, sy; top-down, 0..1) to its displayed position for each EXIF
 * orientation value.
 */
function orient(o: number, sx: number, sy: number): [number, number] {
  switch (o) {
    case 2:
      return [1 - sx, sy];
    case 3:
      return [1 - sx, 1 - sy];
    case 4:
      return [sx, 1 - sy];
    case 5:
      return [sy, sx];
    case 6:
      return [1 - sy, sx];
    case 7:
      return [1 - sy, 1 - sx];
    case 8:
      return [sy, 1 - sx];
    default:
      return [sx, sy];
  }
}

/**
 * Pure geometry: page size and image placement for one image. Images are fitted inside the
 * margins (scaled up or down, aspect ratio kept) and centred. With pageSize "fit", the page is the
 * image at 1 px = 1 pt plus margins.
 */
export function computePlacement(
  pixelWidth: number,
  pixelHeight: number,
  exifOrientation: number,
  opts: { pageSize?: PageSizeOption; orientation?: OrientationOption; marginMm?: number } = {},
): Placement {
  const pageSize = opts.pageSize ?? 'a4';
  const swap = exifOrientation >= 5 && exifOrientation <= 8;
  const imgW = swap ? pixelHeight : pixelWidth;
  const imgH = swap ? pixelWidth : pixelHeight;
  const marginMm = opts.marginMm ?? (pageSize === 'fit' ? 0 : 10);
  if (!(marginMm >= 0)) throw new PdfEngineError('INVALID_OPTION', 'Margin cannot be negative.');
  const margin = marginMm * MM_TO_PT;

  let pageWidth: number;
  let pageHeight: number;
  if (pageSize === 'fit') {
    pageWidth = imgW + 2 * margin;
    pageHeight = imgH + 2 * margin;
  } else {
    const [w, h] = PAGE_SIZES[pageSize];
    const orientation = opts.orientation ?? 'auto';
    const landscape = orientation === 'landscape' || (orientation === 'auto' && imgW > imgH);
    [pageWidth, pageHeight] = landscape ? [h, w] : [w, h];
  }

  const boxW = pageWidth - 2 * margin;
  const boxH = pageHeight - 2 * margin;
  if (boxW <= 0 || boxH <= 0) {
    throw new PdfEngineError(
      'INVALID_OPTION',
      `A ${marginMm} mm margin leaves no room on the page.`,
    );
  }
  const scale = Math.min(boxW / imgW, boxH / imgH);
  const width = imgW * scale;
  const height = imgH * scale;
  const x = margin + (boxW - width) / 2;
  const y = margin + (boxH - height) / 2;

  // Image space: (u, v) in unit square, v bottom-up. Stored top-down coords: sx = u, sy = 1 - v.
  const map = (u: number, v: number): [number, number] => {
    const [dx, dy] = orient(exifOrientation, u, 1 - v);
    return [x + dx * width, y + (1 - dy) * height];
  };
  const [e, f] = map(0, 0);
  const [ux, uy] = map(1, 0);
  const [vx, vy] = map(0, 1);
  return {
    pageWidth,
    pageHeight,
    x,
    y,
    width,
    height,
    matrix: [ux - e, uy - f, vx - e, vy - f, e, f],
  };
}

async function embed(
  doc: PDFDocument,
  input: ImageInput,
  label: string,
  decode?: ImageDecoder,
): Promise<{ image: PDFImage; orientation: number }> {
  let bytes = input.bytes;
  let kind = sniffImage(bytes);
  // EXIF orientation only applies to the original JPEG; a decoder output is already upright.
  if (kind !== 'jpeg' && kind !== 'png') {
    if (!decode) {
      throw new PdfEngineError(
        'UNSUPPORTED_IMAGE',
        `${label} is not a JPG or PNG image${kind === 'webp' ? ' (WebP needs a decoder in this browser)' : ''}.`,
      );
    }
    const out = await decode(bytes, kind);
    bytes = out.bytes;
    kind = out.kind;
  }
  try {
    if (kind === 'jpeg') {
      // Read the orientation first, then drop EXIF/XMP so camera details and GPS never reach the PDF.
      return { image: await doc.embedJpg(stripJpegMetadata(bytes)), orientation: readJpegOrientation(bytes) };
    }
    return { image: await doc.embedPng(bytes), orientation: 1 };
  } catch {
    throw new PdfEngineError('UNSUPPORTED_IMAGE', `${label} could not be read. It may be damaged.`);
  }
}

/** One page per image, in the order given. */
export async function imagesToPdf(
  images: ImageInput[],
  opts: ImagesToPdfOptions & { decode?: ImageDecoder } = {},
): Promise<Uint8Array> {
  if (images.length === 0) throw new PdfEngineError('EMPTY_INPUT', 'Add at least one image.');
  const doc = await PDFDocument.create();
  doc.setProducer('DocifyLab (pdf-lib)');
  doc.setCreator('DocifyLab');
  for (const [i, input] of images.entries()) {
    const label = input.name ? `"${input.name}"` : `Image ${i + 1}`;
    opts.onProgress?.(i, images.length, `Adding ${label}`);
    const { image, orientation } = await embed(doc, input, label, opts.decode);
    const p = computePlacement(image.width, image.height, orientation, opts);
    const page = doc.addPage([p.pageWidth, p.pageHeight]);
    const name = page.node.newXObject('Image', image.ref);
    page.pushOperators(
      pushGraphicsState(),
      concatTransformationMatrix(...p.matrix),
      drawObject(name),
      popGraphicsState(),
    );
  }
  opts.onProgress?.(images.length, images.length, 'Saving');
  return doc.save({ useObjectStreams: true });
}
