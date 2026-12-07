/**
 * Browser side of Redact image: decode the picture upright, paint the regions into a new canvas,
 * save it, then decode the saved bytes again and run the self-check on them. The decisions live
 * in the pure modules under src/lib/image; this file only moves pixels through canvas APIs.
 */
import {
  type ImageFormat,
  metadataInOutput,
  sniffFormat,
  stripPngMetadata,
} from '../image/containers';
import { type MetadataSummary, summariseMetadata } from '../image/exif';
import {
  CHECK_RULES,
  insetRegion,
  JPEG_QUALITY,
  mergeChecks,
  orientationMatrix,
  orientedSize,
  outputFormat,
  type RegionCheck,
  type Rgb,
  solidPixels,
  verifyRegion,
} from '../image/redact';
import type { Region, Size } from '../image/regions';
import { readJpegOrientation, stripJpegMetadata } from '../pdf/images-to-pdf';
import { ToolInputError } from './tool';

export interface LoadedImage {
  format: ImageFormat;
  /** The upright picture at full resolution. */
  source: CanvasImageSource;
  size: Size;
  summary: MetadataSummary;
}

/** Largest canvas area Chrome accepts (2^28 pixels); other browsers may refuse less, caught below. */
const MAX_PIXELS = 268_435_456;

const UNSUPPORTED: Record<string, string> = {
  heif: 'This looks like a HEIC or HEIF photo (the iPhone camera format), which this tool can’t read. On the iPhone, share it as JPEG or take a screenshot, or set Camera › Formats to Most Compatible; on a Mac, open it in Preview and export as JPEG or PNG.',
  avif: 'This is an AVIF image, which this tool doesn’t read. Save it as PNG or JPEG first.',
  gif: 'This is a GIF, which this tool doesn’t read. Save it as PNG first.',
  unknown: 'This file isn’t a JPG, PNG or WebP image this tool can read.',
};

const TOO_BIG =
  'This image is too large for this browser to work on. Try a desktop browser, or reduce its size in an image editor first.';

function canvas(size: Size): { c: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  if (size.width * size.height > MAX_PIXELS || size.width > 32_767 || size.height > 32_767)
    throw new ToolInputError(TOO_BIG);
  const c = document.createElement('canvas');
  c.width = size.width;
  c.height = size.height;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new ToolInputError(TOO_BIG);
  return { c, ctx };
}

async function decode(blob: Blob, options?: ImageBitmapOptions): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(blob, options);
  } catch {
    throw new ToolInputError(
      'This image couldn’t be opened. It may be damaged, or too large for this browser.',
    );
  }
}

/**
 * Reads the file and decodes it upright. For JPEG the EXIF segments are removed before decoding,
 * so the browser hands over the stored pixels exactly, and the orientation tag is applied here.
 * PNG and WebP are drawn the way the browser shows them.
 */
export async function loadImage(file: File): Promise<LoadedImage> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const format = sniffFormat(bytes);
  if (format !== 'jpeg' && format !== 'png' && format !== 'webp')
    throw new ToolInputError(UNSUPPORTED[format] ?? UNSUPPORTED.unknown!);
  const summary = summariseMetadata(bytes, format);
  if (format !== 'jpeg') {
    const bmp = await decode(new Blob([bytes], { type: `image/${format}` }));
    return { format, source: bmp, size: { width: bmp.width, height: bmp.height }, summary };
  }
  const orientation = readJpegOrientation(bytes);
  const raw = await decode(
    new Blob([stripJpegMetadata(bytes) as Uint8Array<ArrayBuffer>], { type: 'image/jpeg' }),
  );
  if (orientation === 1)
    return { format, source: raw, size: { width: raw.width, height: raw.height }, summary };
  const size = orientedSize(raw.width, raw.height, orientation);
  const { c, ctx } = canvas(size);
  ctx.setTransform(...orientationMatrix(orientation, raw.width, raw.height));
  ctx.drawImage(raw, 0, 0);
  raw.close();
  return { format, source: c, size, summary };
}

export interface RedactResult {
  bytes: Uint8Array;
  format: 'jpeg' | 'png';
  checks: RegionCheck[];
  metadata: string[];
  saved: Size;
}

type Progress = (done: number, total: number, text: string) => void;

/** Rows checked at a time, so a huge region never needs one huge pixel buffer. */
const STRIP_PIXELS = 4_000_000;

export async function redactAndCheck(
  img: LoadedImage,
  regions: Region[],
  colour: Rgb,
  progress: Progress,
): Promise<RedactResult> {
  const format = outputFormat(img.format);
  const type = `image/${format}`;
  progress(1, 4, 'Filling regions');
  const { c, ctx } = canvas(img.size);
  ctx.drawImage(img.source, 0, 0);
  // Each region's pixels are replaced outright with an opaque block; nothing is layered on top.
  for (const r of regions)
    ctx.putImageData(
      new ImageData(solidPixels(r.width, r.height, colour), r.width, r.height),
      r.x,
      r.y,
    );

  progress(2, 4, 'Saving');
  const blob = await new Promise<Blob | null>((resolve) =>
    c.toBlob(resolve, type, format === 'jpeg' ? JPEG_QUALITY : undefined),
  );
  c.width = c.height = 0;
  if (!blob) throw new ToolInputError(TOO_BIG);
  const encoded = new Uint8Array(await blob.arrayBuffer());
  // Canvas encoders shouldn't write metadata, but some browsers add a little; drop it before checking.
  const bytes = format === 'jpeg' ? stripJpegMetadata(encoded) : stripPngMetadata(encoded);

  progress(3, 4, 'Checking the saved file');
  const saved = await decode(new Blob([bytes as Uint8Array<ArrayBuffer>], { type }), {
    colorSpaceConversion: 'none',
    premultiplyAlpha: 'none',
  });
  const savedSize = { width: saved.width, height: saved.height };
  const rule = CHECK_RULES[format];
  const checks: RegionCheck[] = [];
  const sameSize = savedSize.width === img.size.width && savedSize.height === img.size.height;
  for (const r of sameSize ? regions : []) {
    const inner = insetRegion(r, rule.inset);
    if (!inner) {
      checks.push(mergeChecks([]));
      continue;
    }
    const rows = Math.max(1, Math.floor(STRIP_PIXELS / inner.width));
    const parts: RegionCheck[] = [];
    const strip = canvas({ width: inner.width, height: Math.min(rows, inner.height) });
    for (let y = 0; y < inner.height; y += rows) {
      const h = Math.min(rows, inner.height - y);
      strip.ctx.clearRect(0, 0, inner.width, h);
      strip.ctx.drawImage(saved, inner.x, inner.y + y, inner.width, h, 0, 0, inner.width, h);
      const data = strip.ctx.getImageData(0, 0, inner.width, h).data;
      parts.push(
        verifyRegion(data, inner.width, { x: 0, y: 0, width: inner.width, height: h }, colour, {
          ...rule,
          inset: 0,
        }),
      );
    }
    strip.c.width = strip.c.height = 0;
    checks.push(mergeChecks(parts));
  }
  saved.close();
  progress(4, 4, 'Done');
  return { bytes, format, checks, metadata: metadataInOutput(bytes, format), saved: savedSize };
}
