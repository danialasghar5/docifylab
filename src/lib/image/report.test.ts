import { describe, expect, it } from 'vitest';
import { summariseMetadata } from './exif';
import type { RegionCheck } from './redact';
import { checkSummary, originalFindings } from './report';
import { jpegFile, makeRgbaPng, textChunk, tiff } from './test-fixtures';

const ok = (checked = 100): RegionCheck => ({ status: 'ok', checked, mismatched: 0, maxDiff: 0 });
const size = { width: 640, height: 480 };
const base = { colour: '#000000', metadata: [], saved: size, expected: size };

describe('originalFindings', () => {
  it('lists camera, date and GPS presence without coordinates', () => {
    const s = summariseMetadata(
      jpegFile({
        exif: tiff({
          make: 'Acme',
          model: 'Acme Pocket 7',
          dateTimeOriginal: '2026:03:01 08:09:10',
          gps: 'location',
          thumbnail: true,
          orientation: 6,
        }),
        xmp: '<x/>',
      }),
      'jpeg',
    );
    expect(originalFindings(s)).toEqual([
      'Camera or device: Acme Pocket 7',
      'Date: 2026-03-01 08:09:10',
      'GPS location present (removed)',
      'Embedded thumbnail, a small copy of the picture that editors don’t always update (removed)',
      'Orientation tag 6 (the copy is saved upright instead)',
      'All EXIF fields above (removed)',
      'XMP metadata (removed)',
    ]);
  });

  it('lists PNG text keywords and returns nothing for a bare file', () => {
    const png = makeRgbaPng(1, 1, new Uint8ClampedArray(4), {
      after: [textChunk('Software', 'x'), textChunk('Comment', 'y')],
    });
    expect(originalFindings(summariseMetadata(png, 'png'))).toEqual([
      'Text entries: Software and Comment (removed)',
    ]);
    expect(originalFindings(summariseMetadata(jpegFile(), 'jpeg'))).toEqual([]);
  });
});

describe('checkSummary', () => {
  it('PNG pass: states what was checked, as findings', () => {
    const s = checkSummary({ ...base, checks: [ok(), ok(), ok()], format: 'png' });
    expect(s.tone).toBe('pass');
    expect(s.headline).toBe(
      'Checked: 3 regions are solid #000000 in the saved file; no EXIF, XMP or text metadata found.',
    );
    expect(s.details.join(' ')).not.toMatch(/\bsafe\b|clean|guarantee/i);
  });

  it('JPEG pass: explains the inset and tolerance and gives the largest difference', () => {
    const s = checkSummary({
      ...base,
      checks: [{ ...ok(), maxDiff: 3 }],
      format: 'jpeg',
      colour: '#FFFFFF',
    });
    expect(s.headline).toBe(
      'Checked: 1 region is solid #FFFFFF in the saved file; no EXIF, XMP or text metadata found.',
    );
    expect(s.details[0]).toBe(
      'JPEG compression blurs sharp edges slightly, so each region was checked 2 pixels in from its edges, allowing each colour channel to be up to 24 of 255 levels off. The largest difference found was 3.',
    );
  });

  it('JPEG with a region too thin to check is reported as partial', () => {
    const s = checkSummary({
      ...base,
      checks: [ok(), { status: 'too-small', checked: 0, mismatched: 0, maxDiff: 0 }],
      format: 'jpeg',
    });
    expect(s.tone).toBe('partial');
    expect(s.headline).toBe(
      'Checked: 1 of 2 regions is solid #000000 in the saved file; no EXIF, XMP or text metadata found.',
    );
    expect(s.details[1]).toMatch(/^Region 2 is under 5 pixels wide or tall/);
  });

  it('fails clearly on a region that differs, metadata left behind, or a wrong size', () => {
    const bad = checkSummary({
      ...base,
      checks: [ok(), { status: 'mismatch', checked: 1200, mismatched: 37, maxDiff: 200 }],
      metadata: ['EXIF (APP1)'],
      format: 'png',
    });
    expect(bad.tone).toBe('fail');
    expect(bad.headline).toBe(
      'Check failed: region 2 is not solid #000000 in the saved file (37 of 1,200 pixels differ); the saved file still contains EXIF (APP1).',
    );
    const resized = checkSummary({
      ...base,
      checks: [ok()],
      format: 'png',
      saved: { width: 320, height: 240 },
    });
    expect(resized.headline).toBe(
      'Check failed: the saved file is 320 × 240 pixels, not 640 × 480.',
    );
  });

  it('no regions: says only metadata was handled', () => {
    expect(checkSummary({ ...base, checks: [], format: 'png' }).headline).toBe(
      'Checked: no regions were marked, so nothing was covered; no EXIF, XMP or text metadata found in the saved file.',
    );
  });
});
