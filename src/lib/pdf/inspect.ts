import {
  decodePDFRawStream,
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFRawStream,
  PDFRef,
  PDFStream,
  PDFString,
} from 'pdf-lib';
import { PdfEngineError, type ProgressFn } from './errors.ts';
import { closePdfJs, openPdfJs } from './pdfjs.ts';
import { countChars, getPositionedText, layoutText, MIN_TEXT_CHARS } from './text.ts';

export interface PageReport {
  page: number;
  /** Displayed size in points (after /Rotate), from the crop box. */
  widthPt: number;
  heightPt: number;
  widthMm: number;
  heightMm: number;
  rotation: number;
  /** "A4", "Letter", … when within 3 pt of a known size; null otherwise. */
  paperSize: string | null;
  hasText: boolean;
  charCount: number;
  /** Image XObjects drawn on the page (unique, including inside form XObjects). -1 if unknown. */
  imageCount: number;
  /** No text layer, at least one image: probably a scan or photo of a page. */
  likelyScanned: boolean;
}

export interface FontReport {
  name: string;
  /** Type1, TrueType, Type0, Type3, … */
  type: string;
  embedded: boolean;
  /** Name has a subset prefix such as "ABCDEF+". */
  subset: boolean;
}

export interface SpecimenReport {
  fileSize: number;
  /** From the header, e.g. "1.7"; the catalog /Version wins when newer. */
  pdfVersion: string | null;
  encrypted: boolean;
  /** True when the PDF cannot be opened without a password; most other fields are then empty. */
  needsPassword: boolean;
  pageCount: number | null;
  pages: PageReport[];
  metadata: {
    title: string | null;
    author: string | null;
    subject: string | null;
    keywords: string | null;
    creator: string | null;
    producer: string | null;
    /** ISO 8601 strings. */
    created: string | null;
    modified: string | null;
  };
  /** Pages with no text layer. */
  pagesWithoutText: number[];
  /** At least half the pages look scanned. */
  likelyScanned: boolean;
  /** null when fonts could not be read (e.g. encrypted object streams). */
  fonts: FontReport[] | null;
  /** Unique image XObjects across all pages; null if unknown. */
  imageCount: number | null;
  /** PDF/A identification claimed in XMP (a claim, not a validation). */
  pdfa: { part: number; conformance: string | null } | null;
  linearized: boolean;
  hasForms: boolean;
  hasSignatures: boolean;
}

const PAPER_SIZES: [string, number, number][] = [
  ['A3', 841.89, 1190.55],
  ['A4', 595.28, 841.89],
  ['A5', 419.53, 595.28],
  ['Letter', 612, 792],
  ['Legal', 612, 1008],
  ['Tabloid', 792, 1224],
  ['B5', 498.9, 708.66],
];

export function paperSizeName(w: number, h: number): string | null {
  const [short, long] = w < h ? [w, h] : [h, w];
  for (const [name, sw, sh] of PAPER_SIZES) {
    if (Math.abs(short - sw) <= 3 && Math.abs(long - sh) <= 3) return name;
  }
  return null;
}

const PT_TO_MM = 25.4 / 72;
const round1 = (n: number) => Math.round(n * 10) / 10;

/** Parses "D:20240131120000+05'30'" into an ISO string. Returns null when unparseable. */
export function parsePdfDate(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const m =
    /^(?:D:)?(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?([Zz+-])?(\d{2})?'?(\d{2})?'?/.exec(
      raw.trim(),
    );
  if (!m) return null;
  const [, y, mo = '01', d = '01', h = '00', mi = '00', s = '00', sign, oh = '00', om = '00'] = m;
  const utc = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s));
  if (Number.isNaN(utc)) return null;
  let offset = 0;
  if (sign === '+' || sign === '-') {
    offset = (Number(oh) * 60 + Number(om)) * (sign === '+' ? 1 : -1);
  }
  return new Date(utc - offset * 60_000).toISOString();
}

export function headerVersion(bytes: Uint8Array): string | null {
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 1024));
  return /%PDF-(\d\.\d)/.exec(head)?.[1] ?? null;
}

/** Reads `pdfaid:part` / `pdfaid:conformance` in either attribute or element form. */
export function parsePdfaClaim(xmp: string): { part: number; conformance: string | null } | null {
  const read = (key: string) =>
    new RegExp(`pdfaid:${key}\\s*=\\s*["']([^"']+)["']`).exec(xmp)?.[1] ??
    new RegExp(`<pdfaid:${key}>\\s*([^<\\s]+)\\s*</pdfaid:${key}>`).exec(xmp)?.[1] ??
    null;
  const part = read('part');
  if (!part || !/^\d+$/.test(part)) return null;
  return { part: Number(part), conformance: read('conformance')?.toUpperCase() ?? null };
}

// ---- pdf-lib object walking (fonts, images, XMP) ----

interface Walked {
  perPageImages: number[];
  imageRefs: Set<string>;
  fonts: FontReport[];
  xmp: string | null;
  catalogVersion: string | null;
}

function nameOf(v: unknown): string | null {
  return v instanceof PDFName ? v.decodeText() : null;
}

export function fontReport(doc: PDFDocument, dict: PDFDict): FontReport {
  const ctx = doc.context;
  const type = nameOf(dict.get(PDFName.of('Subtype'))) ?? 'Unknown';
  const name =
    nameOf(dict.get(PDFName.of('BaseFont'))) ?? (type === 'Type3' ? '(Type 3 font)' : '(unnamed)');
  let descDict = dict;
  if (type === 'Type0') {
    const desc = ctx.lookup(dict.get(PDFName.of('DescendantFonts')));
    const first = desc instanceof PDFArray ? ctx.lookup(desc.get(0)) : undefined;
    if (first instanceof PDFDict) descDict = first;
  }
  const fd = ctx.lookup(descDict.get(PDFName.of('FontDescriptor')));
  const embedded =
    type === 'Type3' ||
    (fd instanceof PDFDict &&
      ['FontFile', 'FontFile2', 'FontFile3'].some((k) => fd.has(PDFName.of(k))));
  return { name, type, embedded, subset: /^[A-Z]{6}\+/.test(name) };
}

function walkDocument(doc: PDFDocument): Walked {
  const ctx = doc.context;
  const imageRefs = new Set<string>();
  const fontsByKey = new Map<string, FontReport>();
  const perPageImages: number[] = [];

  const walkResources = (res: unknown, pageImages: Set<string>, seen: Set<string>) => {
    const resources = ctx.lookup(res as PDFRef);
    if (!(resources instanceof PDFDict)) return;
    const fonts = ctx.lookup(resources.get(PDFName.of('Font')));
    if (fonts instanceof PDFDict) {
      for (const [, v] of fonts.entries()) {
        const key = v instanceof PDFRef ? v.toString() : `inline-${fontsByKey.size}`;
        if (fontsByKey.has(key)) continue;
        const fd = ctx.lookup(v);
        if (fd instanceof PDFDict) fontsByKey.set(key, fontReport(doc, fd));
      }
    }
    const xobjects = ctx.lookup(resources.get(PDFName.of('XObject')));
    if (!(xobjects instanceof PDFDict)) return;
    for (const [, v] of xobjects.entries()) {
      const key = v instanceof PDFRef ? v.toString() : null;
      if (key && seen.has(key)) continue;
      if (key) seen.add(key);
      const obj = ctx.lookup(v);
      if (!(obj instanceof PDFStream)) continue;
      const subtype = nameOf(obj.dict.get(PDFName.of('Subtype')));
      if (subtype === 'Image') {
        const id = key ?? `inline-${imageRefs.size}`;
        pageImages.add(id);
        imageRefs.add(id);
      } else if (subtype === 'Form') {
        walkResources(obj.dict.get(PDFName.of('Resources')), pageImages, seen);
      }
    }
  };

  for (const page of doc.getPages()) {
    const pageImages = new Set<string>();
    walkResources(page.node.Resources(), pageImages, new Set());
    perPageImages.push(pageImages.size);
  }

  let xmp: string | null = null;
  const meta = ctx.lookup(doc.catalog.get(PDFName.of('Metadata')));
  if (meta instanceof PDFRawStream) {
    try {
      xmp = new TextDecoder().decode(decodePDFRawStream(meta).decode());
    } catch {
      xmp = null;
    }
  }
  const v = doc.catalog.get(PDFName.of('Version'));
  return {
    perPageImages,
    imageRefs,
    fonts: [...fontsByKey.values()],
    xmp,
    catalogVersion: nameOf(v),
  };
}

function infoString(v: unknown): string | null {
  if (typeof v === 'string') return v.trim() === '' ? null : v;
  if (v instanceof PDFString || v instanceof PDFHexString) return v.decodeText();
  return null;
}

export async function inspectPdf(
  bytes: Uint8Array,
  opts: { password?: string; onProgress?: ProgressFn } = {},
): Promise<SpecimenReport> {
  const report: SpecimenReport = {
    fileSize: bytes.byteLength,
    pdfVersion: headerVersion(bytes),
    encrypted: false,
    needsPassword: false,
    pageCount: null,
    pages: [],
    metadata: {
      title: null,
      author: null,
      subject: null,
      keywords: null,
      creator: null,
      producer: null,
      created: null,
      modified: null,
    },
    pagesWithoutText: [],
    likelyScanned: false,
    fonts: null,
    imageCount: null,
    pdfa: null,
    linearized: false,
    hasForms: false,
    hasSignatures: false,
  };

  let doc: Awaited<ReturnType<typeof openPdfJs>>;
  try {
    doc = await openPdfJs(bytes, { password: opts.password });
  } catch (err) {
    if (err instanceof PdfEngineError && err.code === 'PASSWORD_REQUIRED') {
      report.encrypted = true;
      report.needsPassword = true;
      return report;
    }
    throw err;
  }

  try {
    const { info } = (await doc.getMetadata()) as { info: Record<string, unknown> };
    report.encrypted = info.EncryptFilterName != null;
    report.linearized = info.IsLinearized === true;
    report.hasForms = info.IsAcroFormPresent === true || info.IsXFAPresent === true;
    report.hasSignatures = info.IsSignaturesPresent === true;
    if (typeof info.PDFFormatVersion === 'string') report.pdfVersion = info.PDFFormatVersion;
    report.metadata = {
      title: infoString(info.Title),
      author: infoString(info.Author),
      subject: infoString(info.Subject),
      keywords: infoString(info.Keywords),
      creator: infoString(info.Creator),
      producer: infoString(info.Producer),
      created: parsePdfDate(infoString(info.CreationDate)),
      modified: parsePdfDate(infoString(info.ModDate)),
    };

    // Structure (fonts, images, XMP) via pdf-lib. Best effort: encrypted files may not parse.
    let walked: Walked | null = null;
    try {
      const libDoc = await PDFDocument.load(bytes, {
        ignoreEncryption: true,
        updateMetadata: false,
      });
      if (!report.encrypted) walked = walkDocument(libDoc);
      else walked = { ...walkDocument(libDoc), xmp: null };
    } catch {
      walked = null;
    }
    if (walked) {
      report.fonts = walked.fonts;
      report.imageCount = walked.imageRefs.size;
      if (walked.xmp) report.pdfa = parsePdfaClaim(walked.xmp);
      if (walked.catalogVersion && report.pdfVersion && walked.catalogVersion > report.pdfVersion) {
        report.pdfVersion = walked.catalogVersion;
      }
    }

    const n = doc.numPages;
    report.pageCount = n;
    for (let i = 1; i <= n; i++) {
      opts.onProgress?.(i - 1, n, `Reading page ${i}`);
      const page = await doc.getPage(i);
      const viewport = page.getViewport({ scale: 1 });
      const charCount = countChars(layoutText(await getPositionedText(page)));
      const hasText = charCount >= MIN_TEXT_CHARS;
      const imageCount = walked?.perPageImages[i - 1] ?? -1;
      report.pages.push({
        page: i,
        widthPt: round1(viewport.width),
        heightPt: round1(viewport.height),
        widthMm: round1(viewport.width * PT_TO_MM),
        heightMm: round1(viewport.height * PT_TO_MM),
        rotation: page.rotate,
        paperSize: paperSizeName(viewport.width, viewport.height),
        hasText,
        charCount,
        imageCount,
        likelyScanned: !hasText && imageCount > 0,
      });
      page.cleanup();
    }
    opts.onProgress?.(n, n, 'Done');
    report.pagesWithoutText = report.pages.filter((p) => !p.hasText).map((p) => p.page);
    const scanned = report.pages.filter((p) => p.likelyScanned).length;
    report.likelyScanned = n > 0 && scanned / n >= 0.5;
    return report;
  } finally {
    await closePdfJs(doc);
  }
}
