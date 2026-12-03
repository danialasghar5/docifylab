import { PDFDocument, PDFName, StandardFonts } from 'pdf-lib';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  headerVersion,
  inspectPdf,
  paperSizeName,
  parsePdfaClaim,
  parsePdfDate,
} from './inspect.ts';
import { mergePdfs } from './merge.ts';
import { markerPdf, scannedPdf, textPdf, useLegacyPdfJs } from './test-fixtures.ts';

beforeAll(useLegacyPdfJs);

describe('helpers', () => {
  it('parses PDF dates with offsets', () => {
    expect(parsePdfDate("D:20240131120000+05'30'")).toBe('2024-01-31T06:30:00.000Z');
    expect(parsePdfDate('D:20240131120000Z')).toBe('2024-01-31T12:00:00.000Z');
    expect(parsePdfDate('D:2024')).toBe('2024-01-01T00:00:00.000Z');
    expect(parsePdfDate('garbage')).toBeNull();
    expect(parsePdfDate(null)).toBeNull();
  });

  it('names paper sizes in either orientation', () => {
    expect(paperSizeName(595, 842)).toBe('A4');
    expect(paperSizeName(842, 595)).toBe('A4');
    expect(paperSizeName(612, 792)).toBe('Letter');
    expect(paperSizeName(300, 400)).toBeNull();
  });

  it('reads PDF/A claims in attribute and element form', () => {
    expect(parsePdfaClaim('<rdf:Description pdfaid:part="2" pdfaid:conformance="b"/>')).toEqual({
      part: 2,
      conformance: 'B',
    });
    expect(
      parsePdfaClaim('<pdfaid:part>1</pdfaid:part><pdfaid:conformance>A</pdfaid:conformance>'),
    ).toEqual({
      part: 1,
      conformance: 'A',
    });
    expect(parsePdfaClaim('<x:xmpmeta/>')).toBeNull();
  });

  it('reads the header version', () => {
    expect(headerVersion(new TextEncoder().encode('%PDF-1.4\n'))).toBe('1.4');
  });
});

async function pdfaDoc(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle('Archived');
  const font = await doc.embedFont(StandardFonts.Helvetica);
  doc.addPage([595.28, 841.89]).drawText('Archive copy', { x: 50, y: 700, font, size: 12 });
  const xmp = `<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:pdfaid="http://www.aiim.org/pdfa/ns/id/" pdfaid:part="2" pdfaid:conformance="B"/></rdf:RDF></x:xmpmeta><?xpacket end="w"?>`;
  const stream = doc.context.flateStream(new TextEncoder().encode(xmp), {
    Type: 'Metadata',
    Subtype: 'XML',
  });
  doc.catalog.set(PDFName.of('Metadata'), doc.context.register(stream));
  return doc.save();
}

describe('inspectPdf', () => {
  it('reports a text PDF', async () => {
    const bytes = await textPdf(['Hello there', 'Page two text'], {
      title: 'Specimen',
      author: 'A. Author',
      rotations: { 1: 90 },
    });
    const r = await inspectPdf(bytes);
    expect(r.fileSize).toBe(bytes.byteLength);
    expect(r.pageCount).toBe(2);
    expect(r.pdfVersion).toBe('1.7');
    expect(r.encrypted).toBe(false);
    expect(r.needsPassword).toBe(false);
    expect(r.metadata.title).toBe('Specimen');
    expect(r.metadata.author).toBe('A. Author');
    expect(r.metadata.producer).toMatch(/pdf-lib/);
    expect(r.metadata.created).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(r.pages[0]).toMatchObject({
      widthPt: 300,
      heightPt: 400,
      rotation: 0,
      hasText: true,
      imageCount: 0,
    });
    // Rotated page reports its displayed size.
    expect(r.pages[1]).toMatchObject({ widthPt: 400, heightPt: 300, rotation: 90 });
    expect(r.pages[0]?.widthMm).toBeCloseTo(105.8, 1);
    expect(r.pagesWithoutText).toEqual([]);
    expect(r.likelyScanned).toBe(false);
    expect(r.fonts).toEqual([{ name: 'Helvetica', type: 'Type1', embedded: false, subset: false }]);
    expect(r.imageCount).toBe(0);
    expect(r.pdfa).toBeNull();
  });

  it('flags scanned documents', async () => {
    const r = await inspectPdf(await scannedPdf(3, 1000));
    expect(
      r.pages.every((p) => p.likelyScanned && p.paperSize === 'A4' && p.imageCount === 1),
    ).toBe(true);
    expect(r.likelyScanned).toBe(true);
    expect(r.pagesWithoutText).toEqual([1, 2, 3]);
    expect(r.imageCount).toBe(3);
  });

  it('does not call a mostly typed document scanned', async () => {
    const mixed = await mergePdfs([
      { bytes: await markerPdf(3) },
      { bytes: await scannedPdf(1, 500) },
    ]);
    const r = await inspectPdf(mixed);
    expect(r.likelyScanned).toBe(false);
    expect(r.pagesWithoutText).toEqual([4]);
  });

  it('reads a PDF/A claim from XMP', async () => {
    const r = await inspectPdf(await pdfaDoc());
    expect(r.pdfa).toEqual({ part: 2, conformance: 'B' });
    expect(r.pages[0]?.paperSize).toBe('A4');
  });

  it('handles a 200-page document', async () => {
    const r = await inspectPdf(await markerPdf(200));
    expect(r.pageCount).toBe(200);
    expect(r.pages[199]).toMatchObject({ page: 200, hasText: true, charCount: 4 });
  }, 60_000);

  it('rejects garbage', async () => {
    await expect(inspectPdf(new TextEncoder().encode('not a pdf'))).rejects.toMatchObject({
      code: 'INVALID_PDF',
    });
  });
});
