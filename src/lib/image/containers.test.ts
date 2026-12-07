import { describe, expect, it } from 'vitest';
import { stripJpegMetadata } from '../pdf/images-to-pdf';
import {
  metadataInOutput,
  scanJpeg,
  scanPng,
  scanWebp,
  sniffFormat,
  stripPngMetadata,
} from './containers';
import {
  decodePng,
  jpegFile,
  makeRgbaPng,
  pngChunk,
  textChunk,
  tiff,
  webpFile,
} from './test-fixtures';

const pixels = (n: number) => Uint8ClampedArray.from({ length: n * 4 }, (_, i) => (i * 37) & 0xff);

describe('sniffFormat', () => {
  it('recognises the three supported formats and the ones it refuses', () => {
    expect(sniffFormat(jpegFile())).toBe('jpeg');
    expect(sniffFormat(makeRgbaPng(1, 1, pixels(1)))).toBe('png');
    expect(sniffFormat(webpFile([]))).toBe('webp');
    const ftyp = (brand: string) =>
      new Uint8Array([0, 0, 0, 24, ...[...`ftyp${brand}`].map((c) => c.charCodeAt(0))]);
    expect(sniffFormat(ftyp('heic'))).toBe('heif');
    expect(sniffFormat(ftyp('mif1'))).toBe('heif');
    expect(sniffFormat(ftyp('avif'))).toBe('avif');
    expect(sniffFormat(new TextEncoder().encode('GIF89a'))).toBe('gif');
    expect(sniffFormat(new Uint8Array([1, 2, 3]))).toBe('unknown');
  });
});

describe('scanJpeg', () => {
  it('names each header segment and what it holds, up to the start of scan', () => {
    const scan = scanJpeg(
      jpegFile({
        exif: tiff({ make: 'Acme' }),
        xmp: '<x/>',
        icc: true,
        iptc: true,
        comment: 'hello',
      }),
    );
    expect(scan.complete).toBe(true);
    expect(scan.segments.map((s) => `${s.name}:${s.kind}`)).toEqual([
      'APP0:jfif',
      'APP1:exif',
      'APP1:xmp',
      'APP2:icc',
      'APP13:iptc',
      'COM:comment',
      'SOF0:other',
    ]);
    expect(scan.trailingBytes).toBe(0);
  });

  it('counts bytes after the end of the image (e.g. an appended picture), ignoring zero padding', () => {
    expect(scanJpeg(jpegFile({ trailing: [0, 0, 0] })).trailingBytes).toBe(0);
    expect(scanJpeg(jpegFile({ trailing: [0xff, 0xd8, 0xff, 0xe0] })).trailingBytes).toBe(4);
  });

  it('reports an incomplete walk for truncated or non-JPEG input', () => {
    const full = jpegFile({ comment: 'x' });
    expect(scanJpeg(full.subarray(0, 25)).complete).toBe(false);
    expect(scanJpeg(new Uint8Array([0x89, 0x50])).complete).toBe(false);
  });
});

describe('scanPng and stripPngMetadata', () => {
  const meta = [
    textChunk('Comment', 'synthetic'),
    pngChunk('tIME', [7, 234, 12, 7, 10, 0, 0]),
    pngChunk('eXIf', tiff({ make: 'Acme' })),
  ];
  const png = makeRgbaPng(3, 2, pixels(6), {
    before: [pngChunk('iCCP', [...'sRGB'].map((c) => c.charCodeAt(0)).concat([0, 0, 1, 2]))],
    after: meta,
  });

  it('lists every chunk in order', () => {
    const scan = scanPng(png);
    expect(scan.complete).toBe(true);
    expect(scan.chunks.map((c) => c.type)).toEqual([
      'IHDR',
      'iCCP',
      'IDAT',
      'tEXt',
      'tIME',
      'eXIf',
      'IEND',
    ]);
  });

  it('drops text, EXIF and time chunks and leaves a valid PNG with the same pixels', () => {
    const out = stripPngMetadata(png);
    expect(scanPng(out).chunks.map((c) => c.type)).toEqual(['IHDR', 'iCCP', 'IDAT', 'IEND']);
    expect(decodePng(out).data).toEqual(decodePng(png).data);
    expect(metadataInOutput(png, 'png')).toEqual(['tEXt chunk', 'tIME chunk', 'eXIf chunk']);
    expect(metadataInOutput(out, 'png')).toEqual([]);
  });

  it('counts bytes left after IEND, as in the leftovers of a cropped screenshot', () => {
    const plain = makeRgbaPng(2, 2, pixels(4));
    const withTail = new Uint8Array([...plain, 0, 0, 0x49, 0x44, 0x41, 0x54, 7]);
    expect(scanPng(withTail).trailingBytes).toBe(5);
    expect(metadataInOutput(withTail, 'png')).toEqual(['5 bytes after the end of the image']);
  });

  it('returns a PNG with nothing to drop unchanged', () => {
    const plain = makeRgbaPng(1, 1, pixels(1));
    expect(stripPngMetadata(plain)).toBe(plain);
  });
});

describe('metadataInOutput (JPEG)', () => {
  it('flags APP1, APP13 and COM, and passes once they are stripped', () => {
    const jpeg = jpegFile({
      exif: tiff({ gps: 'location' }),
      xmp: '<x/>',
      iptc: true,
      comment: 'c',
      icc: true,
    });
    expect(metadataInOutput(jpeg, 'jpeg')).toEqual([
      'EXIF (APP1)',
      'XMP (APP1)',
      'IPTC/Photoshop (APP13)',
      'comment (COM)',
    ]);
    // The ICC profile (APP2) is a colour description, not metadata the check is about.
    expect(metadataInOutput(stripJpegMetadata(jpeg), 'jpeg')).toEqual([]);
  });

  it('flags data after the end of the image and unreadable headers', () => {
    expect(metadataInOutput(jpegFile({ trailing: [1, 2] }), 'jpeg')).toEqual([
      '2 bytes after the end of the image',
    ]);
    expect(metadataInOutput(jpegFile().subarray(0, 10), 'jpeg')).toEqual([
      'a JPEG header that could not be read to the image data',
    ]);
  });
});

describe('scanWebp', () => {
  it('lists the RIFF chunks, honouring odd-length padding', () => {
    const scan = scanWebp(
      webpFile([
        { type: 'ICCP', data: [1, 2, 3] },
        { type: 'EXIF', data: tiff() },
        { type: 'XMP ', data: [60, 120, 47, 62] },
      ]),
    );
    expect(scan.complete).toBe(true);
    expect(scan.chunks.map((c) => c.type)).toEqual(['VP8X', 'ICCP', 'EXIF', 'XMP ', 'VP8L']);
  });
});
