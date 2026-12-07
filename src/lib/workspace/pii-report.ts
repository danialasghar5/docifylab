/**
 * Wording and exports for Find personal data in PDF: masking, the headline, positions, the CSV
 * report and the copyable text. Pure, so it is unit-tested. It states what the checked types
 * found; it never says a document has no personal data.
 */
import type { Validation } from '../pii/detectors';
import { type Coverage, PRESETS, type PresetId } from '../pii/presets';
import type { Finding, PageScan, ScanReport } from '../pii/scan';
import { type CsvCell, toCsv } from '../statements/csv';

const count = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString('en')} ${n === 1 ? one : many}`;

/** Every letter and digit except the last four becomes •; spaces and punctuation stay. */
export function mask(value: string): string {
  const total = (value.match(/[\p{L}\p{N}]/gu) ?? []).length;
  let seen = 0;
  return value.replace(/[\p{L}\p{N}]/gu, (c) => (++seen > total - 4 ? c : '•'));
}

export const validationLabel = (v: Validation) =>
  v === 'checksum' ? 'Format + checksum valid' : 'Format only';

/** Shown with every result. */
export const LIMIT_NOTE =
  'Pattern matching finds the types listed, in the PDF’s text layer only. Names, street addresses, photos and anything in a scanned page are not found. Read the document as well.';

export interface Headline {
  tone: 'found' | 'none' | 'empty';
  text: string;
  details: string[];
}

function pageList(pages: number[]): string {
  const shown = pages.slice(0, 12).join(', ');
  return `page${pages.length === 1 ? '' : 's'} ${shown}${pages.length > 12 ? ', …' : ''}`;
}

export function headline(r: ScanReport): Headline {
  if (r.scannedPages.length === r.pageCount) {
    return {
      tone: 'empty',
      text: `No text layer to check: ${r.pageCount === 1 ? 'the page is an image' : `all ${count(r.pageCount, 'page')} are images`}.`,
      details: [
        'This looks like a scan or pages saved as pictures. Reading text in images needs OCR, which this tool does not have yet, so nothing was checked.',
      ],
    };
  }
  const details: string[] = [];
  if (r.scannedPages.length > 0) {
    details.push(
      `${count(r.scannedPages.length, 'page has', 'pages have')} no text layer (${pageList(r.scannedPages)}), likely scanned, so ${r.scannedPages.length === 1 ? 'it was' : 'they were'} not checked. OCR is not available here yet.`,
    );
  }
  if (r.total === 0)
    return { tone: 'none', text: 'No items of the checked types were found.', details };
  const withHits = r.pages.filter((p) => p.findings.length > 0).length;
  const checked = r.pageCount - r.scannedPages.length;
  return {
    tone: 'found',
    text: `Found ${count(r.total, 'likely personal data item')} on ${withHits.toLocaleString('en')} of ${count(checked, 'checked page')}.`,
    details,
  };
}

/** Where on the page, in words and points from the top-left. */
export function position(f: Finding, page: Pick<PageScan, 'width' | 'height'>): string {
  const cx = (f.rect.x + f.rect.width / 2) / (page.width || 1);
  const cy = (f.rect.y + f.rect.height / 2) / (page.height || 1);
  const v = cy < 1 / 3 ? 'top' : cy < 2 / 3 ? 'middle' : 'bottom';
  const h = cx < 1 / 3 ? 'left' : cx < 2 / 3 ? 'centre' : 'right';
  const words = v === 'middle' && h === 'centre' ? 'centre' : `${v} ${h}`;
  return `${words}, about ${Math.round(f.rect.x)} × ${Math.round(f.rect.y)} pt from the top-left`;
}

/** The identifiers a preset does not cover, and those it covers only partly. */
export function gaps(
  preset: PresetId,
  addresses: boolean,
): { notDetected: Coverage[]; partial: Coverage[] } {
  const c = PRESETS[preset].coverage(addresses);
  return {
    notDetected: c.filter((x) => x.status === 'not-detected'),
    partial: c.filter((x) => x.status === 'partial'),
  };
}

export interface ExportOptions {
  /** Write full values instead of masked ones. */
  full: boolean;
}

/** One row per finding: page, type, value, validation, reason, position. */
export function csvReport(r: ScanReport, opts: ExportOptions): string {
  const rows: CsvCell[][] = [
    [
      'Page',
      'Type',
      opts.full ? 'Value' : 'Value (masked)',
      'Validation',
      'Reason',
      'Also fits',
      'X (pt)',
      'Y (pt)',
    ],
  ];
  for (const p of r.pages) {
    for (const f of p.findings) {
      rows.push([
        { number: String(f.page) },
        f.label,
        opts.full ? f.value : mask(f.value),
        validationLabel(f.validation),
        f.reason,
        f.alsoFits?.join('; ') ?? '',
        { number: String(Math.round(f.rect.x)) },
        { number: String(Math.round(f.rect.y)) },
      ]);
    }
  }
  return toCsv(rows, { bom: true });
}

/** Plain text for the Copy button, masked or not as shown on screen. */
export function findingsText(
  r: ScanReport,
  preset: PresetId,
  addresses: boolean,
  masked: boolean,
): string {
  const h = headline(r);
  const lines = [`Find personal data in PDF: ${PRESETS[preset].name}`, h.text, ...h.details, ''];
  for (const c of r.byLabel) lines.push(`${c.label}: ${c.count}`);
  if (r.byLabel.length > 0) lines.push('');
  for (const p of r.pages) {
    if (p.findings.length === 0) continue;
    lines.push(`Page ${p.page}`);
    for (const f of p.findings) {
      lines.push(
        `  ${f.label}: ${masked ? mask(f.value) : f.value} (${validationLabel(f.validation)})`,
      );
    }
  }
  const g = gaps(preset, addresses);
  lines.push('', 'Not detected by this check:');
  for (const c of g.notDetected) lines.push(`  ${c.identifier}`);
  if (g.partial.length > 0) {
    lines.push('Only partly detected:');
    for (const c of g.partial) lines.push(`  ${c.identifier}: ${c.note}`);
  }
  return `${lines.join('\n')}\n`;
}
