/**
 * Document-level facts (catalog, XMP, encryption, outline) and the checks on them.
 */
import type { PDFContext, PDFDict } from 'pdf-lib';
import { bool, dict, get, has, streamBytes, text } from './objects.ts';
import { BOOKMARK_PAGES } from './registry.ts';
import type { CheckResult } from './types.ts';

export interface Encryption {
  /** The encryption dictionary has a /P entry. */
  hasP: boolean;
  /** /P as a signed 32-bit integer, or null. */
  p: number | null;
}

export interface DocumentFacts {
  pageCount: number;
  /** /MarkInfo /Marked true. */
  marked: boolean;
  /** /MarkInfo /Suspects true. */
  suspects: boolean;
  hasStructTreeRoot: boolean;
  lang: string | null;
  /** /ViewerPreferences /DisplayDocTitle: true, false, or null when absent. */
  displayDocTitle: boolean | null;
  hasXmp: boolean;
  xmpTitle: string | null;
  infoTitle: string | null;
  pdfuaPart: number | null;
  outlineItems: number;
  encryption: Encryption | null;
  /** Pages that have some text (from pdf.js). */
  pagesWithText: number;
}

/** Reads the PDF/UA part number from XMP, in attribute or element form. */
export function pdfuaPart(xmp: string): number | null {
  const v =
    /pdfuaid:part\s*=\s*["'](\d+)["']/.exec(xmp)?.[1] ??
    /<pdfuaid:part>\s*(\d+)\s*<\/pdfuaid:part>/.exec(xmp)?.[1];
  return v ? Number(v) : null;
}

/** The first non-empty dc:title entry in XMP. */
export function xmpTitle(xmp: string): string | null {
  const block = /<dc:title\b[^>]*>([\s\S]*?)<\/dc:title>/.exec(xmp)?.[1];
  if (!block) return null;
  for (const m of block.matchAll(/<rdf:li\b[^>]*>([\s\S]*?)<\/rdf:li>/g)) {
    const t = decodeXml(m[1] ?? '').trim();
    if (t !== '') return t;
  }
  const plain = decodeXml(block.replace(/<[^>]+>/g, '')).trim();
  return plain === '' ? null : plain;
}

function decodeXml(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(Number.parseInt(h, 16)))
    .replace(/&amp;/g, '&');
}

/**
 * Well-formed BCP 47 language tag (RFC 5646 syntax: language, optional script, region, variants,
 * extensions, private use). Checks the shape, not that each subtag is registered.
 */
export function isLanguageTag(tag: string): boolean {
  const re =
    /^[a-z]{2,3}(?:-[a-z]{3}){0,3}(?:-[a-z]{4})?(?:-(?:[a-z]{2}|\d{3}))?(?:-(?:[a-z\d]{5,8}|\d[a-z\d]{3}))*(?:-[\da-wyz](?:-[a-z\d]{2,8})+)*(?:-x(?:-[a-z\d]{1,8})+)?$/i;
  return re.test(tag) || /^x(?:-[a-z\d]{1,8})+$/i.test(tag) || /^i-[a-z]+$/i.test(tag);
}

/**
 * Reads the encryption dictionary's /P straight from the bytes: the dictionary is never
 * encrypted itself, and pdf-lib can't parse an encrypted file's object streams.
 */
export function readEncryption(bytes: Uint8Array): Encryption | null {
  const s = new TextDecoder('latin1').decode(bytes);
  const inline = /\/Encrypt\s*<<([\s\S]*?)>>/.exec(s);
  let body: string | null = inline?.[1] ?? null;
  if (!body) {
    const ref = /\/Encrypt\s+(\d+)\s+(\d+)\s+R/.exec(s);
    if (!ref) return null;
    const obj = new RegExp(`(?:^|[^\\d])${ref[1]}\\s+${ref[2]}\\s+obj([\\s\\S]*?)endobj`).exec(s);
    body = obj?.[1] ?? '';
  }
  const p = /\/P\s*(-?\d+)/.exec(body);
  return { hasP: !!p, p: p ? Number(p[1]) | 0 : null };
}

function countOutline(ctx: PDFContext, catalog: PDFDict): number {
  const outlines = dict(ctx, catalog, 'Outlines');
  const seen = new Set<PDFDict>();
  let n = 0;
  const walk = (first: PDFDict | undefined) => {
    for (let it = first; it && !seen.has(it) && n < 10_000; it = dict(ctx, it, 'Next')) {
      seen.add(it);
      n++;
      walk(dict(ctx, it, 'First'));
    }
  };
  walk(dict(ctx, outlines, 'First'));
  return n;
}

export function readDocument(
  ctx: PDFContext,
  catalog: PDFDict,
  info: PDFDict | undefined,
  pageCount: number,
  encryption: Encryption | null,
): Omit<DocumentFacts, 'pagesWithText'> {
  const markInfo = dict(ctx, catalog, 'MarkInfo');
  const meta = get(ctx, catalog, 'Metadata');
  const xmpBytes = streamBytes(meta);
  const xmp = xmpBytes ? new TextDecoder('utf-8').decode(xmpBytes) : null;
  const lang = text(ctx, catalog, 'Lang');
  return {
    pageCount,
    marked: bool(ctx, markInfo, 'Marked') === true,
    suspects: bool(ctx, markInfo, 'Suspects') === true,
    hasStructTreeRoot: has(catalog, 'StructTreeRoot') && !!dict(ctx, catalog, 'StructTreeRoot'),
    lang: lang === null ? null : lang.trim(),
    displayDocTitle: bool(ctx, dict(ctx, catalog, 'ViewerPreferences'), 'DisplayDocTitle'),
    hasXmp: xmp !== null,
    xmpTitle: xmp ? xmpTitle(xmp) : null,
    infoTitle: text(ctx, info, 'Title')?.trim() || null,
    pdfuaPart: xmp ? pdfuaPart(xmp) : null,
    outlineItems: countOutline(ctx, catalog),
    encryption,
  };
}

const ok = (detail: string): CheckResult => ({
  result: 'passed',
  detail,
  pages: [],
  count: 0,
  items: [],
});
const fail = (detail: string, count = 1): CheckResult => ({
  result: 'failed',
  detail,
  pages: [],
  count,
  items: [],
});
const review = (detail: string, count = 1): CheckResult => ({
  result: 'review',
  detail,
  pages: [],
  count,
  items: [],
});
const na = (detail: string): CheckResult => ({
  result: 'na',
  detail,
  pages: [],
  count: 0,
  items: [],
});

export function checkDocument(f: DocumentFacts): Record<string, CheckResult> {
  const out: Record<string, CheckResult> = {};
  const tagged = f.marked && f.hasStructTreeRoot;
  out.tagged = tagged
    ? ok('The document is marked as tagged and has a structure tree.')
    : fail(
        !f.hasStructTreeRoot && !f.marked
          ? 'The document has no tags: no structure tree and no tagged-PDF flag. Screen readers have to guess the order and meaning of everything on the page.'
          : !f.hasStructTreeRoot
            ? 'The document says it is tagged, but it has no structure tree.'
            : 'The document has a structure tree but is not marked as tagged (MarkInfo /Marked is not true).',
      );
  out.suspects = !f.hasStructTreeRoot
    ? na('No tags to check.')
    : f.suspects
      ? fail(
          'The tags are flagged as suspect (MarkInfo /Suspects true): the program that made them was not sure they are right.',
        )
      : ok('The tags are not flagged as suspect.');

  const title = f.xmpTitle;
  out['title-metadata'] = title
    ? ok(`The title is “${title}”.`)
    : fail(
        !f.hasXmp
          ? f.infoTitle
            ? `The document has a title in its properties (“${f.infoTitle}”) but no XMP metadata, where PDF/UA expects it.`
            : 'The document has no title and no XMP metadata.'
          : f.infoTitle
            ? `The XMP metadata has no dc:title, though the document properties say “${f.infoTitle}”.`
            : 'The document has no title.',
      );
  out['display-title'] =
    f.displayDocTitle === true
      ? ok('The window or tab shows the document title.')
      : fail(
          f.displayDocTitle === false
            ? 'DisplayDocTitle is set to false, so readers show the file name instead of the title.'
            : 'DisplayDocTitle is not set, so readers show the file name instead of the title.',
        );

  out.language =
    f.lang === null || f.lang === ''
      ? fail(
          'No document language is set, so screen readers may read the text with the wrong pronunciation.',
        )
      : isLanguageTag(f.lang)
        ? ok(`The document language is ${f.lang}.`)
        : fail(
            `The document language “${f.lang}” is not a valid language tag (such as en-US or fr).`,
          );

  const e = f.encryption;
  out.encryption = !e
    ? ok('The file is not encrypted.')
    : !e.hasP
      ? fail('The file is encrypted, but its encryption settings have no permissions entry (/P).')
      : (e.p ?? 0) & 512
        ? ok(
            'The file is encrypted, and its permissions allow assistive technology to read the text.',
          )
        : fail(
            'The file is encrypted, and its permissions block text access for assistive technology (bit 10 of /P is off).',
          );

  out['pdfua-id'] =
    f.pdfuaPart !== null
      ? ok(
          `The metadata claims PDF/UA-${f.pdfuaPart}. This is a claim by the program that made the file, not a check.`,
        )
      : review(
          'The metadata doesn’t claim PDF/UA. That’s only needed if the file must state PDF/UA conformance; it says nothing about how accessible the content is.',
        );

  if (f.pageCount > BOOKMARK_PAGES) {
    out.bookmarks =
      f.outlineItems > 0
        ? ok(
            `${f.pageCount} pages, with ${f.outlineItems} bookmark${f.outlineItems === 1 ? '' : 's'}.`,
          )
        : fail(
            `${f.pageCount} pages and no bookmarks. Over ${BOOKMARK_PAGES} pages, bookmarks are the way to move around the document.`,
          );
  } else {
    out.bookmarks =
      f.outlineItems > 0
        ? ok(
            `${f.pageCount} page${f.pageCount === 1 ? '' : 's'}, with ${f.outlineItems} bookmark${f.outlineItems === 1 ? '' : 's'}.`,
          )
        : na(
            `${f.pageCount} page${f.pageCount === 1 ? '' : 's'}: bookmarks are checked over ${BOOKMARK_PAGES} pages.`,
          );
  }
  return out;
}
