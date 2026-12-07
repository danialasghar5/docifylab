/**
 * What metadata an image file carries, read with a small EXIF (TIFF) parser and the container
 * scanners: camera, date, GPS present or not, embedded thumbnail, XMP, IPTC, comments, PNG text.
 * Used to tell people what Redact image removes. GPS coordinates are deliberately never decoded:
 * the summary only says whether a location is there. Pure; no DOM.
 */
import { ascii, type ImageFormat, pngTextKeyword, scanJpeg, scanPng, scanWebp } from './containers';

export interface ExifFields {
  make?: string;
  model?: string;
  software?: string;
  /** DateTimeOriginal, else DateTime, as "YYYY-MM-DD HH:MM:SS". */
  date?: string;
  /** Orientation tag (1–8) when present. */
  orientation?: number;
  /** 'location' when latitude and longitude tags are present; 'fields' for other GPS tags only. */
  gps: 'location' | 'fields' | 'none';
  /** Artist, copyright, camera owner or body serial number present. */
  people: string[];
  /** ImageDescription or UserComment present. */
  description: boolean;
  /** A second image directory with a thumbnail. */
  thumbnail: boolean;
}

export interface MetadataSummary {
  format: ImageFormat;
  exif?: ExifFields;
  xmp: boolean;
  iptc: boolean;
  comment: boolean;
  iccProfile: boolean;
  /** PNG text chunk keywords (tEXt, zTXt, iTXt), XMP excluded. */
  textKeys: string[];
  /** PNG tIME chunk present. */
  modifiedTime: boolean;
  /** Animated PNG or WebP. */
  animated: boolean;
  /** JPEG multi-picture data (MPF), or bytes after the end of a JPEG or PNG image. */
  extraImages: boolean;
}

const TAG = {
  imageDescription: 0x010e,
  make: 0x010f,
  model: 0x0110,
  orientation: 0x0112,
  software: 0x0131,
  dateTime: 0x0132,
  artist: 0x013b,
  thumbnailOffset: 0x0201,
  copyright: 0x8298,
  exifIfd: 0x8769,
  gpsIfd: 0x8825,
  dateTimeOriginal: 0x9003,
  userComment: 0x9286,
  ownerName: 0xa430,
  serialNumber: 0xa431,
} as const;

interface Entry {
  tag: number;
  type: number;
  count: number;
  /** Offset of the 4-byte value field. */
  at: number;
}

const TYPE_SIZE: Record<number, number> = {
  1: 1,
  2: 1,
  3: 2,
  4: 4,
  5: 8,
  6: 1,
  7: 1,
  8: 2,
  9: 4,
  10: 8,
  11: 4,
  12: 8,
};

/**
 * Reads the EXIF fields from a TIFF structure (the body of a JPEG APP1 "Exif" segment after its
 * 6-byte identifier, a PNG eXIf chunk, or a WebP EXIF chunk). Returns undefined if it isn't one.
 */
export function readTiffExif(
  bytes: Uint8Array,
  start: number,
  end: number,
): ExifFields | undefined {
  end = Math.min(end, bytes.length);
  if (start < 0 || start + 8 > end) return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const order = view.getUint16(start);
  if (order !== 0x4949 && order !== 0x4d4d) return undefined;
  const le = order === 0x4949;
  if (view.getUint16(start + 2, le) !== 42) return undefined;
  const seen = new Set<number>();

  const ifd = (rel: number): { entries: Entry[]; next: number } | undefined => {
    const at = start + rel;
    if (rel < 8 || at + 2 > end || seen.has(rel)) return undefined;
    seen.add(rel);
    const n = view.getUint16(at, le);
    const entries: Entry[] = [];
    for (let i = 0; i < n; i++) {
      const e = at + 2 + i * 12;
      if (e + 12 > end) break;
      entries.push({
        tag: view.getUint16(e, le),
        type: view.getUint16(e + 2, le),
        count: view.getUint32(e + 4, le),
        at: e + 8,
      });
    }
    const nextAt = at + 2 + n * 12;
    const next = nextAt + 4 <= end ? view.getUint32(nextAt, le) : 0;
    return { entries, next };
  };
  const dataAt = (e: Entry): number | undefined => {
    const size = (TYPE_SIZE[e.type] ?? 1) * e.count;
    const at = size <= 4 ? e.at : start + view.getUint32(e.at, le);
    return at + size <= end ? at : undefined;
  };
  const text = (e: Entry | undefined): string | undefined => {
    if (e?.type !== 2) return undefined;
    const at = dataAt(e);
    if (at === undefined) return undefined;
    // Up to the first zero byte, with other control characters turned into spaces.
    let raw = '';
    for (let i = at; i < at + Math.min(e.count, 256) && bytes[i] !== 0; i++) {
      const c = bytes[i] as number;
      raw += c < 0x20 || c === 0x7f ? ' ' : String.fromCharCode(c);
    }
    const clean = raw.trim();
    return clean === '' ? undefined : clean.length > 64 ? `${clean.slice(0, 63)}…` : clean;
  };
  const uint = (e: Entry | undefined): number | undefined => {
    if (!e || e.count < 1) return undefined;
    if (e.type === 3) return view.getUint16(e.at, le);
    if (e.type === 4 || e.type === 13) return view.getUint32(e.at, le);
    return undefined;
  };
  const find = (entries: Entry[], tag: number) => entries.find((e) => e.tag === tag);

  const ifd0 = ifd(view.getUint32(start + 4, le));
  if (!ifd0) return undefined;
  const fields: ExifFields = { gps: 'none', people: [], description: false, thumbnail: false };
  const t0 = ifd0.entries;
  fields.make = text(find(t0, TAG.make));
  fields.model = text(find(t0, TAG.model));
  fields.software = text(find(t0, TAG.software));
  const orientation = uint(find(t0, TAG.orientation));
  if (orientation !== undefined && orientation >= 1 && orientation <= 8)
    fields.orientation = orientation;
  let date = text(find(t0, TAG.dateTime));
  if (find(t0, TAG.artist)) fields.people.push('artist');
  if (find(t0, TAG.copyright)) fields.people.push('copyright');
  if (find(t0, TAG.imageDescription)) fields.description = true;

  const exifIfd = ifd(uint(find(t0, TAG.exifIfd)) ?? 0);
  if (exifIfd) {
    date = text(find(exifIfd.entries, TAG.dateTimeOriginal)) ?? date;
    if (find(exifIfd.entries, TAG.ownerName)) fields.people.push('camera owner');
    if (find(exifIfd.entries, TAG.serialNumber)) fields.people.push('camera serial number');
    if (find(exifIfd.entries, TAG.userComment)) fields.description = true;
  }
  if (date)
    fields.date = /^\d{4}:\d\d:\d\d /.test(date)
      ? date.replace(/^(\d{4}):(\d\d):(\d\d)/, '$1-$2-$3')
      : date;

  const gpsIfd = ifd(uint(find(t0, TAG.gpsIfd)) ?? 0);
  if (gpsIfd) {
    const has = (tag: number) => gpsIfd.entries.some((e) => e.tag === tag);
    // GPSLatitude (2) and GPSLongitude (4); their values are never read.
    fields.gps = has(2) && has(4) ? 'location' : gpsIfd.entries.length > 0 ? 'fields' : 'none';
  }

  const ifd1 = ifd0.next ? ifd(ifd0.next) : undefined;
  if (
    ifd1 &&
    (find(ifd1.entries, TAG.thumbnailOffset) || ifd1.entries.some((e) => e.tag === 0x0111))
  )
    fields.thumbnail = true;
  return fields;
}

function emptySummary(format: ImageFormat): MetadataSummary {
  return {
    format,
    xmp: false,
    iptc: false,
    comment: false,
    iccProfile: false,
    textKeys: [],
    modifiedTime: false,
    animated: false,
    extraImages: false,
  };
}

/** What metadata the file carries. Unreadable parts are skipped, never thrown. */
export function summariseMetadata(bytes: Uint8Array, format: ImageFormat): MetadataSummary {
  const s = emptySummary(format);
  if (format === 'jpeg') {
    const scan = scanJpeg(bytes);
    for (const seg of scan.segments) {
      if (seg.kind === 'exif' && !s.exif)
        s.exif = readTiffExif(bytes, seg.dataOffset + 6, seg.dataOffset + seg.dataLength);
      else if (seg.kind === 'xmp' || seg.kind === 'xmp-extension') s.xmp = true;
      else if (seg.kind === 'iptc') s.iptc = true;
      else if (seg.kind === 'comment') s.comment = true;
      else if (seg.kind === 'icc') s.iccProfile = true;
      else if (seg.kind === 'mpf') s.extraImages = true;
    }
    if (scan.trailingBytes > 0) s.extraImages = true;
  } else if (format === 'png') {
    const scan = scanPng(bytes);
    if (scan.trailingBytes > 0) s.extraImages = true;
    for (const c of scan.chunks) {
      if (c.type === 'eXIf')
        s.exif ??= readTiffExif(bytes, c.dataOffset, c.dataOffset + c.dataLength);
      else if (c.type === 'tIME') s.modifiedTime = true;
      else if (c.type === 'iCCP') s.iccProfile = true;
      else if (c.type === 'acTL') s.animated = true;
      else if (c.type === 'tEXt' || c.type === 'zTXt' || c.type === 'iTXt') {
        const key = pngTextKeyword(bytes, c);
        if (key === 'XML:com.adobe.xmp') s.xmp = true;
        else if (/^Raw profile type (iptc|8bim)$/i.test(key)) s.iptc = true;
        else if (/^Raw profile type exif$/i.test(key))
          s.exif ??= { gps: 'none', people: [], description: false, thumbnail: false };
        else if (!s.textKeys.includes(key)) s.textKeys.push(key);
      }
    }
  } else {
    for (const c of scanWebp(bytes).chunks) {
      if (c.type === 'EXIF') {
        // Some writers keep JPEG's "Exif\0\0" prefix inside the chunk.
        const skip = ascii(bytes, c.dataOffset, 6) === 'Exif\0\0' ? 6 : 0;
        s.exif ??= readTiffExif(bytes, c.dataOffset + skip, c.dataOffset + c.dataLength);
      } else if (c.type === 'XMP ') s.xmp = true;
      else if (c.type === 'ICCP') s.iccProfile = true;
      else if (c.type === 'ANIM' || c.type === 'ANMF') s.animated = true;
    }
  }
  return s;
}

/** True when the summary found anything worth removing (a colour profile alone doesn't count). */
export function hasMetadata(s: MetadataSummary): boolean {
  return Boolean(
    s.exif || s.xmp || s.iptc || s.comment || s.textKeys.length || s.modifiedTime || s.extraImages,
  );
}
