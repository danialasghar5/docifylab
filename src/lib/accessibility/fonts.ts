/**
 * Font facts read with pdf-lib from each page's resources (and the forms they draw): whether the
 * font program is embedded (Matterhorn 31-009) and whether its characters can be mapped to Unicode
 * from the font dictionary alone (31-027).
 */
import { type PDFContext, PDFDict, type PDFPage, PDFRef, PDFStream } from 'pdf-lib';
import { arr, dict, get, has, name, nameOf, num, resolve, text } from './objects.ts';

export interface FontFacts {
  name: string;
  subtype: string;
  embedded: boolean;
  /** Characters can be mapped to Unicode (ToUnicode or a rule in 31-027). */
  mapsToUnicode: boolean;
  pages: number[];
}

const STANDARD_ENCODINGS = new Set(['MacRomanEncoding', 'MacExpertEncoding', 'WinAnsiEncoding']);
const CJK_ORDERINGS = new Set(['GB1', 'CNS1', 'Japan1', 'Korea1']);

function descriptorOf(ctx: PDFContext, font: PDFDict): PDFDict | undefined {
  const own = dict(ctx, font, 'FontDescriptor');
  if (own) return own;
  const kids = arr(ctx, font, 'DescendantFonts');
  const first = kids?.[0] ? resolve(ctx, kids[0]) : undefined;
  return first instanceof PDFDict ? dict(ctx, first, 'FontDescriptor') : undefined;
}

export function describeFont(ctx: PDFContext, font: PDFDict): Omit<FontFacts, 'pages'> {
  const subtype = name(ctx, font, 'Subtype') ?? 'Unknown';
  const base =
    name(ctx, font, 'BaseFont') ?? (subtype === 'Type3' ? 'Type 3 font' : 'unnamed font');
  const fd = descriptorOf(ctx, font);
  const embedded =
    subtype === 'Type3' ||
    (!!fd && (has(fd, 'FontFile') || has(fd, 'FontFile2') || has(fd, 'FontFile3')));
  let maps = has(font, 'ToUnicode');
  if (!maps) {
    const enc = get(ctx, font, 'Encoding');
    const encName = nameOf(enc) ?? (enc instanceof PDFDict ? name(ctx, enc, 'BaseEncoding') : null);
    if (subtype === 'Type0') {
      const kids = arr(ctx, font, 'DescendantFonts');
      const cid = kids?.[0] ? resolve(ctx, kids[0]) : undefined;
      const info = cid instanceof PDFDict ? dict(ctx, cid, 'CIDSystemInfo') : undefined;
      const o = info ? text(ctx, info, 'Ordering') : null;
      maps = o !== null && CJK_ORDERINGS.has(o);
    } else if (encName && STANDARD_ENCODINGS.has(encName)) {
      maps = true;
    } else if (subtype === 'Type1' || subtype === 'MMType1' || subtype === 'Type3') {
      // Glyph names usually come from the Adobe Glyph List; pdf.js text extraction confirms it.
      maps = true;
    } else if (subtype === 'TrueType') {
      const flags = fd ? (num(ctx, fd, 'Flags') ?? 0) : 0;
      maps = (flags & 4) === 0; // non-symbolic
    }
  }
  return { name: base.replace(/^[A-Z]{6}\+/, ''), subtype, embedded, mapsToUnicode: maps };
}

export function readFonts(ctx: PDFContext, pages: PDFPage[]): FontFacts[] {
  const byFont = new Map<PDFDict, FontFacts>();
  pages.forEach((page, i) => {
    const seen = new Set<PDFDict>();
    const visit = (res: PDFDict | undefined, depth: number) => {
      if (!res || seen.has(res) || depth > 8) return;
      seen.add(res);
      const fonts = dict(ctx, res, 'Font');
      for (const [, v] of fonts?.entries() ?? []) {
        const f = resolve(ctx, v);
        if (!(f instanceof PDFDict)) continue;
        let facts = byFont.get(f);
        if (!facts) {
          facts = { ...describeFont(ctx, f), pages: [] };
          byFont.set(f, facts);
        }
        if (!facts.pages.includes(i + 1)) facts.pages.push(i + 1);
        if (name(ctx, f, 'Subtype') === 'Type3') visit(dict(ctx, f, 'Resources'), depth + 1);
      }
      const xobjects = dict(ctx, res, 'XObject');
      for (const [, v] of xobjects?.entries() ?? []) {
        const x = v instanceof PDFRef ? resolve(ctx, v) : v;
        if (x instanceof PDFStream && name(ctx, x.dict, 'Subtype') === 'Form') {
          visit(dict(ctx, x.dict, 'Resources'), depth + 1);
        }
      }
    };
    visit(page.node.Resources(), 0);
  });
  return [...byFont.values()];
}
