/**
 * Byte-level scanners for the three image containers Redact image reads and writes: JPEG
 * segments, PNG chunks and WebP (RIFF) chunks. They find where metadata lives, so the tool can
 * say what an original carried and prove that a saved copy carries none of it. Pure; no DOM.
 */

export type ImageFormat = 'jpeg' | 'png' | 'webp';

export function sniffFormat(bytes: Uint8Array): ImageFormat | 'heif' | 'avif' | 'gif' | 'unknown' {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg';
  if (bytes[0] === 0x89 && ascii(bytes, 1, 3) === 'PNG') return 'png';
  if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') return 'webp';
  if (ascii(bytes, 0, 3) === 'GIF') return 'gif';
  if (ascii(bytes, 4, 4) === 'ftyp') {
    const brand = ascii(bytes, 8, 4);
    if (brand === 'avif' || brand === 'avis') return 'avif';
    if (/^(heic|heix|heim|heis|hevc|hevx|mif1|msf1)$/.test(brand)) return 'heif';
  }
  return 'unknown';
}

export function ascii(bytes: Uint8Array, offset: number, length: number): string {
  let s = '';
  for (let i = offset; i < Math.min(bytes.length, offset + length); i++)
    s += String.fromCharCode(bytes[i]!);
  return s;
}

// ---------------------------------------------------------------- JPEG

export type JpegSegmentKind =
  | 'exif'
  | 'xmp'
  | 'xmp-extension'
  | 'iptc'
  | 'comment'
  | 'icc'
  | 'mpf'
  | 'jfif'
  | 'other';

export interface JpegSegment {
  /** e.g. 0xffe1 */
  marker: number;
  /** "APP1", "COM", "DQT"… */
  name: string;
  /** What an APPn or COM segment holds, from its identifier. */
  kind: JpegSegmentKind;
  /** Offset of the marker. */
  offset: number;
  /** Payload start (after the 2-byte length) and its length. */
  dataOffset: number;
  dataLength: number;
}

export interface JpegScan {
  /** Segments before the image data (start of scan). */
  segments: JpegSegment[];
  /** False when the header couldn't be walked to the start of scan. */
  complete: boolean;
  /** Bytes after the end-of-image marker (other than zero padding), e.g. extra pictures. */
  trailingBytes: number;
}

const MARKER_NAMES: Record<number, string> = {
  192: 'SOF0',
  193: 'SOF1',
  194: 'SOF2',
  196: 'DHT',
  219: 'DQT',
  221: 'DRI',
  254: 'COM',
};

function markerName(marker: number): string {
  const low = marker & 0xff;
  if (low >= 0xe0 && low <= 0xef) return `APP${low - 0xe0}`;
  return MARKER_NAMES[low] ?? `0x${marker.toString(16).toUpperCase()}`;
}

function segmentKind(bytes: Uint8Array, marker: number, data: number): JpegSegmentKind {
  const id = (n: number) => ascii(bytes, data, n);
  if (marker === 0xfffe) return 'comment';
  if (marker === 0xffe0 && id(5) === 'JFIF\0') return 'jfif';
  if (marker === 0xffe1) {
    if (id(6) === 'Exif\0\0') return 'exif';
    if (id(29) === 'http://ns.adobe.com/xap/1.0/\0') return 'xmp';
    if (id(35) === 'http://ns.adobe.com/xmp/extension/\0') return 'xmp-extension';
  }
  if (marker === 0xffe2) {
    if (id(12) === 'ICC_PROFILE\0') return 'icc';
    if (id(4) === 'MPF\0') return 'mpf';
  }
  if (marker === 0xffed) return 'iptc';
  return 'other';
}

/** Walks a JPEG's header segments up to the start of scan, and measures anything after its end. */
export function scanJpeg(bytes: Uint8Array): JpegScan {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const segments: JpegSegment[] = [];
  if (bytes.length < 4 || view.getUint16(0) !== 0xffd8)
    return { segments, complete: false, trailingBytes: 0 };
  let offset = 2;
  while (offset + 4 <= bytes.length) {
    const marker = view.getUint16(offset);
    if ((marker & 0xff00) !== 0xff00) return { segments, complete: false, trailingBytes: 0 };
    if (marker === 0xffff) {
      offset++; // fill byte
      continue;
    }
    if (marker === 0xffda)
      return { segments, complete: true, trailingBytes: trailing(bytes, offset) };
    if (marker === 0xffd9) break;
    const length = view.getUint16(offset + 2);
    if (length < 2 || offset + 2 + length > bytes.length)
      return { segments, complete: false, trailingBytes: 0 };
    segments.push({
      marker,
      name: markerName(marker),
      kind: segmentKind(bytes, marker, offset + 4),
      offset,
      dataOffset: offset + 4,
      dataLength: length - 2,
    });
    offset += 2 + length;
  }
  return { segments, complete: false, trailingBytes: 0 };
}

/** Non-zero bytes after the last end-of-image marker that follows the scan at `from`. */
function trailing(bytes: Uint8Array, from: number): number {
  // Entropy-coded data never contains FF D9 except as the end marker (0xFF is stuffed as FF 00).
  for (let i = from; i + 1 < bytes.length; i++) {
    if (bytes[i] === 0xff && bytes[i + 1] === 0xd9) {
      let extra = 0;
      for (let j = i + 2; j < bytes.length; j++) if (bytes[j] !== 0) extra++;
      return extra;
    }
  }
  return 0;
}

// ---------------------------------------------------------------- PNG

export interface PngChunk {
  type: string;
  /** Offset of the chunk's length field. */
  offset: number;
  dataOffset: number;
  dataLength: number;
}

export interface PngScan {
  chunks: PngChunk[];
  /** False when the signature is wrong or a chunk runs past the end before IEND. */
  complete: boolean;
  /** Non-zero bytes after IEND, such as the leftovers of a longer image the file once held. */
  trailingBytes: number;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

export function scanPng(bytes: Uint8Array): PngScan {
  const chunks: PngChunk[] = [];
  if (bytes.length < 8 || PNG_SIGNATURE.some((b, i) => bytes[i] !== b))
    return { chunks, complete: false, trailingBytes: 0 };
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 8;
  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset);
    const type = ascii(bytes, offset + 4, 4);
    if (offset + 12 + length > bytes.length) return { chunks, complete: false, trailingBytes: 0 };
    chunks.push({ type, offset, dataOffset: offset + 8, dataLength: length });
    offset += 12 + length;
    if (type === 'IEND') {
      let trailingBytes = 0;
      for (let i = offset; i < bytes.length; i++) if (bytes[i] !== 0) trailingBytes++;
      return { chunks, complete: true, trailingBytes };
    }
  }
  return { chunks, complete: false, trailingBytes: 0 };
}

/** PNG chunks that carry text, EXIF or a timestamp. None of them affect how the picture looks. */
export const PNG_METADATA_CHUNKS = ['tEXt', 'iTXt', 'zTXt', 'eXIf', 'tIME'];

/** Keyword of a tEXt, zTXt or iTXt chunk (the text before the first zero byte). */
export function pngTextKeyword(bytes: Uint8Array, chunk: PngChunk): string {
  let end = chunk.dataOffset;
  const stop = Math.min(chunk.dataOffset + chunk.dataLength, chunk.dataOffset + 80);
  while (end < stop && bytes[end] !== 0) end++;
  return ascii(bytes, chunk.dataOffset, end - chunk.dataOffset);
}

/**
 * Removes the metadata chunks (PNG_METADATA_CHUNKS) from a PNG, copying every other chunk byte
 * for byte. Each chunk carries its own CRC, so dropping whole chunks leaves a valid file.
 * Returns the input unchanged when it can't be walked or there is nothing to drop.
 */
export function stripPngMetadata(bytes: Uint8Array): Uint8Array {
  const scan = scanPng(bytes);
  if (!scan.complete) return bytes;
  const keep = scan.chunks.filter((c) => !PNG_METADATA_CHUNKS.includes(c.type));
  if (keep.length === scan.chunks.length) return bytes;
  const parts = [
    bytes.subarray(0, 8),
    ...keep.map((c) => bytes.subarray(c.offset, c.dataOffset + c.dataLength + 4)),
  ];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

// ---------------------------------------------------------------- WebP

export interface RiffChunk {
  /** FourCC, e.g. "VP8X", "EXIF", "XMP ". */
  type: string;
  dataOffset: number;
  dataLength: number;
}

export function scanWebp(bytes: Uint8Array): { chunks: RiffChunk[]; complete: boolean } {
  const chunks: RiffChunk[] = [];
  if (ascii(bytes, 0, 4) !== 'RIFF' || ascii(bytes, 8, 4) !== 'WEBP')
    return { chunks, complete: false };
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = Math.min(bytes.length, 8 + view.getUint32(4, true));
  let offset = 12;
  while (offset + 8 <= end) {
    const type = ascii(bytes, offset, 4);
    const length = view.getUint32(offset + 4, true);
    if (offset + 8 + length > end) return { chunks, complete: false };
    chunks.push({ type, dataOffset: offset + 8, dataLength: length });
    offset += 8 + length + (length & 1);
  }
  return { chunks, complete: offset >= end };
}

// ---------------------------------------------------------------- Output check

/**
 * Metadata found in a saved file, by the rule the self-check applies: in a JPEG any APP1 (EXIF,
 * XMP), APP13 (IPTC/Photoshop) or COM segment; in a PNG any tEXt, iTXt, zTXt, eXIf or tIME chunk.
 * Also reported: a file that can't be walked, and data after the end of the image.
 * An empty list means none of those were found.
 */
export function metadataInOutput(bytes: Uint8Array, format: 'jpeg' | 'png'): string[] {
  const found: string[] = [];
  if (format === 'jpeg') {
    const scan = scanJpeg(bytes);
    if (!scan.complete) found.push('a JPEG header that could not be read to the image data');
    for (const s of scan.segments) {
      if (s.marker === 0xffe1)
        found.push(
          s.kind === 'exif'
            ? 'EXIF (APP1)'
            : s.kind.startsWith('xmp')
              ? 'XMP (APP1)'
              : 'APP1 segment',
        );
      else if (s.marker === 0xffed) found.push('IPTC/Photoshop (APP13)');
      else if (s.marker === 0xfffe) found.push('comment (COM)');
    }
    if (scan.trailingBytes > 0)
      found.push(`${scan.trailingBytes} bytes after the end of the image`);
  } else {
    const scan = scanPng(bytes);
    if (!scan.complete) found.push('a PNG that could not be read to its end');
    for (const c of scan.chunks)
      if (PNG_METADATA_CHUNKS.includes(c.type)) found.push(`${c.type} chunk`);
    if (scan.trailingBytes > 0)
      found.push(`${scan.trailingBytes} bytes after the end of the image`);
  }
  return found;
}
