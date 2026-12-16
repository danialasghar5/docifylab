/**
 * Wording for the PDF Inspector: the headline, the file and page facts, fonts, next steps and the
 * plain-text report. Pure, so it is unit-tested. It reports what the file contains and what it says
 * about itself; it never judges the document.
 */
import { formatBytes } from '../bytes';
import type { PageReport, SpecimenReport } from '../pdf';
import { showDate } from '../pdf/edit-signals';

const count = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString('en')} ${n === 1 ? one : many}`;

/** Shown with every result. */
export const LIMIT_NOTE =
  'Metadata and the PDF/A line are what the file says about itself, not checked facts. Counts are read from the file’s structure and can miss items in damaged or unusual files.';

/** "1, 3–5, 9" for sorted page numbers. */
export function pageRanges(pages: readonly number[]): string {
  const out: string[] = [];
  for (let i = 0; i < pages.length; i++) {
    const start = pages[i]!;
    let end = start;
    while (pages[i + 1] === end + 1) end = pages[++i]!;
    out.push(end === start ? `${start}` : `${start}–${end}`);
  }
  return out.join(', ');
}

const pagesLabel = (pages: readonly number[]) =>
  `${pages.length === 1 ? 'Page' : 'Pages'} ${pageRanges(pages)}`;

/** Size of one page as displayed: "A4 portrait, 210 × 297 mm (595 × 842 pt)". */
export function pageSize(p: PageReport): string {
  const orient = p.widthPt === p.heightPt ? 'square' : p.widthPt > p.heightPt ? 'landscape' : 'portrait';
  const mm = `${Math.round(p.widthMm)} × ${Math.round(p.heightMm)} mm`;
  const pt = `${Math.round(p.widthPt)} × ${Math.round(p.heightPt)} pt`;
  const rot = p.rotation ? `, rotated ${p.rotation}°` : '';
  return `${p.paperSize ? `${p.paperSize} ${orient}` : `Custom ${orient}`}, ${mm} (${pt})${rot}`;
}

/** Consecutive pages with the same size, as "Pages 1–3: A4 portrait, …". */
export function pageSizeLines(r: SpecimenReport): string[] {
  const groups: { size: string; pages: number[] }[] = [];
  for (const p of r.pages) {
    const size = pageSize(p);
    const last = groups.at(-1);
    if (last?.size === size && last.pages.at(-1) === p.page - 1) last.pages.push(p.page);
    else groups.push({ size, pages: [p.page] });
  }
  return groups.map((g) => `${pagesLabel(g.pages)}: ${g.size}`);
}

const distinctSizes = (r: SpecimenReport) =>
  new Set(r.pages.map((p) => `${Math.round(p.widthMm)}x${Math.round(p.heightMm)}`)).size;

/** Text-layer line: all pages, or which ones have none and which of those look scanned. */
export function textLayerLine(r: SpecimenReport): string {
  if (r.pages.length === 0) return 'Not read';
  const missing = r.pagesWithoutText;
  if (missing.length === 0) return 'Every page has a text layer';
  const scanned = r.pages.filter((p) => p.likelyScanned).map((p) => p.page);
  const looks = (n: number) => (n === 1 ? 'has an image and looks like a scan' : 'have images and look like scans');
  const scanNote = !scanned.length
    ? ''
    : scanned.length === missing.length
      ? `; ${scanned.length === 1 ? 'it' : 'they'} ${looks(scanned.length)}`
      : `; ${pagesLabel(scanned).toLowerCase()} ${looks(scanned.length)}`;
  if (missing.length === r.pages.length) return `No page has a text layer${scanNote}`;
  return `Missing on ${pagesLabel(missing).toLowerCase()}${scanNote}`;
}

export function fontsLine(r: SpecimenReport): string {
  if (r.fonts === null) return 'Could not be read';
  if (r.fonts.length === 0) return 'None (no text drawn with fonts)';
  const missing = r.fonts.filter((f) => !f.embedded);
  const names = missing.map((f) => f.name).join(', ');
  if (missing.length === 0) return `${count(r.fonts.length, 'font')}, all embedded`;
  if (missing.length === r.fonts.length)
    return `${count(r.fonts.length, 'font')}, ${missing.length === 1 ? 'not' : 'none'} embedded: ${names}`;
  return `${count(r.fonts.length, 'font')}; ${missing.length} not embedded: ${names}`;
}

export function encryptionLine(r: SpecimenReport): string {
  if (r.needsPassword) return 'Encrypted; needs a password to open';
  return r.encrypted ? 'Encrypted; opens without a password, so it may limit printing or copying' : 'Not encrypted';
}

export function pdfaLine(r: SpecimenReport): string {
  return r.pdfa
    ? `Claims PDF/A-${r.pdfa.part}${r.pdfa.conformance ?? ''} (a claim in the file, not a validation)`
    : 'No PDF/A claim';
}

/** File-level facts, in the order the report shows them. */
export function summaryRows(r: SpecimenReport): [string, string][] {
  const rows: [string, string][] = [
    ['File size', `${formatBytes(r.fileSize)} (${count(r.fileSize, 'byte')})`],
    ['PDF version', r.pdfVersion ?? 'Not stated'],
    ['Encryption', encryptionLine(r)],
  ];
  if (r.needsPassword) return rows;
  rows.push(
    ['Pages', r.pageCount === null ? 'Not read' : r.pageCount.toLocaleString('en')],
    ['Text layer', textLayerLine(r)],
    ['Fonts', fontsLine(r)],
    ['Images', r.imageCount === null ? 'Could not be counted' : r.imageCount.toLocaleString('en')],
    ['PDF/A', pdfaLine(r)],
    ['Form fields', r.hasForms ? 'Yes' : 'None'],
    ['Signature fields', r.hasSignatures ? 'Yes' : 'None'],
    ['Fast web view', r.linearized ? 'Yes (linearized)' : 'No'],
  );
  return rows;
}

const when = (iso: string | null) => (iso ? showDate(Date.parse(iso)) : null);

/** Document properties stored in the file, blanks left out. */
export function metadataRows(r: SpecimenReport): [string, string][] {
  const m = r.metadata;
  const rows: [string, string | null][] = [
    ['Title', m.title],
    ['Author', m.author],
    ['Subject', m.subject],
    ['Keywords', m.keywords],
    ['Made with', m.creator],
    ['PDF written by', m.producer],
    ['Created', when(m.created)],
    ['Modified', when(m.modified)],
  ];
  return rows.filter((x): x is [string, string] => x[1] !== null && x[1].trim() !== '');
}

export interface Headline {
  text: string;
  details: string[];
}

export function headline(r: SpecimenReport): Headline {
  if (r.needsPassword)
    return {
      text: 'This PDF needs a password to open.',
      details: ['Enter the password and inspect it again to see its pages, fonts and properties.'],
    };
  const pages = r.pageCount === null ? 'Pages not read' : count(r.pageCount, 'page');
  const sizes = distinctSizes(r);
  const sizeText =
    sizes === 1 && r.pages[0] ? `, ${pageSize(r.pages[0]).split(',')[0]}` : sizes > 1 ? `, ${sizes} page sizes` : '';
  return {
    text: `${pages}${sizeText}, ${formatBytes(r.fileSize)}, PDF ${r.pdfVersion ?? 'version not stated'}.`,
    details: [`Text layer: ${textLayerLine(r)}.`, `Fonts: ${fontsLine(r)}.`],
  };
}

export interface NextStep {
  text: string;
  /** Tool to open, when one does the job. */
  href?: string;
  label?: string;
}

const MB = 1024 * 1024;

/** Suggestions that follow from the report; each one names the fact it comes from. */
export function nextSteps(r: SpecimenReport): NextStep[] {
  if (r.needsPassword) return [];
  const out: NextStep[] = [];
  if (r.fileSize > MB)
    out.push({
      text: `At ${formatBytes(r.fileSize)}, this file may be over an upload limit.`,
      href: '/compress-pdf',
      label: 'Compress PDF',
    });
  const scanned = r.pages.filter((p) => p.likelyScanned).map((p) => p.page);
  if (scanned.length)
    out.push({
      text:
        scanned.length === 1
          ? `${pagesLabel(scanned)} is a picture with no text layer, so its words can’t be searched, copied or read aloud until it is run through OCR.`
          : `${pagesLabel(scanned)} are pictures with no text layer, so their words can’t be searched, copied or read aloud until they are run through OCR.`,
    });
  const notEmbedded = r.fonts?.filter((f) => !f.embedded) ?? [];
  if (notEmbedded.length)
    out.push({
      text: `${count(notEmbedded.length, 'font')} ${notEmbedded.length === 1 ? 'isn’t' : 'aren’t'} embedded, so the text can look different on other devices. Journals and print shops often ask for every font to be embedded: export again with font embedding turned on.`,
    });
  if (distinctSizes(r) > 1)
    out.push({
      text: 'The pages are not all the same size.',
      href: '/resize-pdf-to-a4',
      label: 'Resize PDF to A4 or Letter',
    });
  if (r.encrypted)
    out.push({
      text: 'The file is encrypted. If it is yours and limits printing or copying, you can remove that.',
      href: '/unlock-pdf',
      label: 'Unlock PDF',
    });
  if (r.hasSignatures)
    out.push({
      text: 'The file has signature fields.',
      href: '/verify-pdf-signature',
      label: 'Verify PDF signature',
    });
  return out;
}

/** Plain-text report for download. */
export function reportText(r: SpecimenReport, fileName: string, at: Date): string {
  const h = headline(r);
  const L: string[] = ['PDF inspection', ''];
  L.push(`File: ${fileName}`);
  L.push(`Inspected: ${at.toISOString().replace('T', ' ').slice(0, 16)} UTC, in the browser (nothing uploaded)`);
  L.push('', h.text, '');
  for (const [k, v] of summaryRows(r)) L.push(`${k}: ${v}`);
  L.push('');
  if (r.pages.length) L.push('Page sizes', '', ...pageSizeLines(r), '');
  if (r.fonts?.length) {
    L.push('Fonts', '');
    for (const f of r.fonts)
      L.push(`${f.name} (${f.type}): ${f.embedded ? (f.subset ? 'embedded, subset' : 'embedded') : 'not embedded'}`);
    L.push('');
  }
  const meta = metadataRows(r);
  if (meta.length) L.push('Properties stored in the file', '', ...meta.map(([k, v]) => `${k}: ${v}`), '');
  const steps = nextSteps(r);
  if (steps.length) L.push('Next steps', '', ...steps.map((s) => (s.label ? `${s.text} ${s.label}: https://docifylab.org${s.href}` : s.text)), '');
  L.push(LIMIT_NOTE, '');
  return L.join('\n');
}
