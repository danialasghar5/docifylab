import { describe, expect, it } from 'vitest';
import { readJpegOrientation } from '../pdf/images-to-pdf';
import { hasMetadata, readTiffExif, summariseMetadata } from './exif';
import { jpegFile, makeRgbaPng, pngChunk, textChunk, tiff, webpFile } from './test-fixtures';

const phone = {
  make: 'Acme',
  model: 'Pocket 7',
  software: 'Acme OS 3.1',
  dateTime: '2026:03:02 09:10:11',
  dateTimeOriginal: '2026:03:01 08:09:10',
  orientation: 6,
  gps: 'location' as const,
  serialNumber: 'SN-0000-TEST',
  thumbnail: true,
};

describe('readTiffExif', () => {
  for (const littleEndian of [false, true]) {
    it(`reads camera, date, orientation, GPS presence and thumbnail (${littleEndian ? 'little' : 'big'}-endian)`, () => {
      const t = tiff({ ...phone, littleEndian });
      expect(readTiffExif(t, 0, t.length)).toEqual({
        make: 'Acme',
        model: 'Pocket 7',
        software: 'Acme OS 3.1',
        date: '2026-03-01 08:09:10',
        orientation: 6,
        gps: 'location',
        people: ['camera serial number'],
        description: false,
        thumbnail: true,
      });
    });
  }

  it('falls back to DateTime and tells GPS fields without coordinates apart', () => {
    const t = tiff({ dateTime: '2025:12:31 23:59:00', gps: 'fields', artist: 'A. Example' });
    expect(readTiffExif(t, 0, t.length)).toMatchObject({
      date: '2025-12-31 23:59:00',
      gps: 'fields',
      people: ['artist'],
      thumbnail: false,
    });
  });

  it('returns undefined for bytes that are not TIFF, and never reads past the end', () => {
    expect(readTiffExif(new Uint8Array(16), 0, 16)).toBeUndefined();
    const t = tiff(phone);
    expect(() => readTiffExif(t, 0, 30)).not.toThrow();
  });

  it('survives an IFD that points to itself', () => {
    // IFD0 at 8 with zero entries whose "next IFD" is 8 again.
    const loop = new Uint8Array([0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 0, 0, 0, 0, 8]);
    expect(readTiffExif(loop, 0, loop.length)).toMatchObject({ gps: 'none', thumbnail: false });
  });
});

describe('summariseMetadata', () => {
  it('JPEG with GPS EXIF, XMP, IPTC and a comment: everything is reported, coordinates are not', () => {
    const jpeg = jpegFile({
      exif: tiff(phone),
      xmp: '<x:xmpmeta/>',
      iptc: true,
      comment: 'synthetic',
      icc: true,
    });
    const s = summariseMetadata(jpeg, 'jpeg');
    expect(s.exif?.gps).toBe('location');
    expect(s.exif?.make).toBe('Acme');
    expect(s).toMatchObject({
      xmp: true,
      iptc: true,
      comment: true,
      iccProfile: true,
      extraImages: false,
    });
    expect(JSON.stringify(s)).not.toMatch(/234|345/); // the made-up seconds of arc are never decoded
    expect(hasMetadata(s)).toBe(true);
    // The shared orientation reader sees the same tag.
    expect(readJpegOrientation(jpeg)).toBe(6);
  });

  it('JPEG with nothing but JFIF and a colour profile has no metadata to remove', () => {
    const s = summariseMetadata(jpegFile({ icc: true }), 'jpeg');
    expect(s.exif).toBeUndefined();
    expect(hasMetadata(s)).toBe(false);
  });

  it('JPEG with data after the end of the image reports extra images', () => {
    expect(summariseMetadata(jpegFile({ trailing: [0xff, 0xd8] }), 'jpeg').extraImages).toBe(true);
  });

  it('PNG: text keywords, XMP, eXIf, tIME and animation', () => {
    const png = makeRgbaPng(1, 1, new Uint8ClampedArray(4), {
      before: [pngChunk('acTL', [0, 0, 0, 1, 0, 0, 0, 0])],
      after: [
        textChunk('Software', 'Synthetic Shot'),
        textChunk('XML:com.adobe.xmp', '<x/>'),
        pngChunk('eXIf', tiff({ dateTimeOriginal: '2026:01:02 03:04:05', littleEndian: true })),
        pngChunk('tIME', [7, 234, 1, 2, 3, 4, 5]),
      ],
    });
    const s = summariseMetadata(png, 'png');
    expect(s).toMatchObject({
      textKeys: ['Software'],
      xmp: true,
      modifiedTime: true,
      animated: true,
    });
    expect(s.exif?.date).toBe('2026-01-02 03:04:05');
  });

  it('WebP: EXIF (with or without the JPEG-style prefix), XMP and animation', () => {
    const prefixed = new Uint8Array([
      ...[69, 120, 105, 102, 0, 0],
      ...tiff({ model: 'Pocket 7', gps: 'location' }),
    ]);
    const s = summariseMetadata(
      webpFile([
        { type: 'ANIM', data: new Array(6).fill(0) },
        { type: 'EXIF', data: prefixed },
        { type: 'XMP ', data: [60, 47, 62] },
      ]),
      'webp',
    );
    expect(s).toMatchObject({ xmp: true, animated: true });
    expect(s.exif).toMatchObject({ model: 'Pocket 7', gps: 'location' });
    expect(
      summariseMetadata(webpFile([{ type: 'EXIF', data: tiff({ make: 'Acme' }) }]), 'webp').exif
        ?.make,
    ).toBe('Acme');
  });
});
