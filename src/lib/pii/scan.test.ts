import { PDFDocument, StandardFonts } from 'pdf-lib';
import { beforeAll, describe, expect, it } from 'vitest';
import { fakeJpeg, useLegacyPdfJs } from '../pdf/test-fixtures.ts';
import { extractTextItems, type PositionedText } from '../pdf/text.ts';
import { DETECTOR_IDS } from './detectors.ts';
import { presetDetectors } from './presets.ts';
import { pageLines, scanPage, scanPages } from './scan.ts';

beforeAll(useLegacyPdfJs);

const run = (str: string, x: number, y: number, size = 10): PositionedText => ({
  str,
  x,
  y,
  width: str.length * size * 0.5,
  size,
});

describe('pageLines', () => {
  it('joins runs on a baseline and keeps lines apart', () => {
    const { text } = pageLines([
      run('Tel', 0, 20),
      run('020 7946 0958', 20, 20),
      run('next', 0, 34),
    ]);
    expect(text).toBe('Tel 020 7946 0958\nnext');
  });
  it('puts a tab at a column gap so numbers do not join across columns', () => {
    const { text } = pageLines([run('020 7946', 0, 20), run('0958', 200, 20)]);
    expect(text).toBe('020 7946\t0958');
    const page = scanPage(
      { page: 1, width: 600, height: 800, items: [run('020 7946', 0, 20), run('0958', 200, 20)] },
      DETECTOR_IDS,
    );
    expect(page.findings).toEqual([]);
  });
  it('maps a match back to an approximate position', () => {
    const page = scanPage(
      {
        page: 1,
        width: 600,
        height: 800,
        items: [run('Email:', 50, 100), run('alex@example.com', 90, 100)],
      },
      DETECTOR_IDS,
    );
    expect(page.findings).toHaveLength(1);
    expect(page.findings[0]?.rect.x).toBe(90);
    expect(page.findings[0]?.rect.y).toBe(92);
    expect(page.findings[0]?.rect.width).toBe(80);
  });
});

/** Two text pages with a mix of items, then a scanned page. */
async function mixedPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const write = (lines: string[]) => {
    const page = doc.addPage([612, 792]);
    for (const [i, line] of lines.entries())
      page.drawText(line, { x: 72, y: 720 - i * 18, font, size: 11 });
  };
  write([
    'Patient: (name withheld)',
    'Email: jordan.sample@example.org',
    'Mobile: 07700 900123',
    'NHS number: 943 476 5919',
    'Card on file: 4111 1111 1111 1111',
    'Invoice 2023-01-15, total 1,234.56',
    'Order ref 4111 1111 1111 1112',
  ]);
  write([
    'IBAN: GB29 NWBK 6016 1331 9268 19',
    'SSN 123-45-6789 (and 666-12-3456 is not issued)',
    'Date of birth: 04/07/1985',
    'NI number: AB 12 34 56 C',
    'Sort code: 20-00-00 Account number: 12345678',
  ]);
  const img = await doc.embedJpg(fakeJpeg(1240, 1754, { padBytes: 2000 }));
  doc.addPage([612, 792]).drawImage(img, { x: 0, y: 0, width: 612, height: 792 });
  return doc.save();
}

describe('scanPages on a real PDF', () => {
  it('finds items on each text page and reports the scanned page as not checked', async () => {
    const { pages } = await extractTextItems(await mixedPdf());
    const r = scanPages(pages, presetDetectors('all', false));
    expect(r.pageCount).toBe(3);
    expect(r.scannedPages).toEqual([3]);
    expect(r.pages[0]?.findings.map((f) => [f.label, f.value, f.validation])).toEqual([
      ['Email address', 'jordan.sample@example.org', 'format'],
      ['Phone number', '07700 900123', 'format'],
      ['NHS number', '943 476 5919', 'checksum'],
      ['Payment card number', '4111 1111 1111 1111', 'checksum'],
    ]);
    expect(r.pages[1]?.findings.map((f) => [f.label, f.value])).toEqual([
      ['IBAN', 'GB29 NWBK 6016 1331 9268 19'],
      ['US Social Security number', '123-45-6789'],
      ['Date of birth', '04/07/1985'],
      ['UK National Insurance number', 'AB 12 34 56 C'],
      ['UK sort code', '20-00-00'],
      ['UK account number', '12345678'],
    ]);
    expect(r.total).toBe(10);
    expect(r.byLabel.find((c) => c.label === 'Payment card number')).toEqual({
      label: 'Payment card number',
      count: 1,
      checksum: 1,
    });
    // Positions land on the right line: the email is on the second line from the top.
    const emailRect = r.pages[0]?.findings[0]?.rect;
    expect(emailRect?.x).toBeGreaterThan(72);
    expect(emailRect?.y).toBeGreaterThan(792 - 720 + 18 - 12);
    expect(emailRect?.y).toBeLessThan(792 - 720 + 18 + 2);
  });

  it("runs only the preset's detectors", async () => {
    const { pages } = await extractTextItems(await mixedPdf());
    const hipaa = scanPages(pages, presetDetectors('hipaa', false));
    const labels = hipaa.pages.flatMap((p) => p.findings.map((f) => f.label));
    expect(labels).not.toContain('NHS number');
    expect(labels).not.toContain('UK National Insurance number');
    expect(labels).toContain('US Social Security number');
    const uk = scanPages(pages, presetDetectors('uk-gdpr', false));
    expect(uk.pages.flatMap((p) => p.findings.map((f) => f.label))).not.toContain(
      'US Social Security number',
    );
  });
});
