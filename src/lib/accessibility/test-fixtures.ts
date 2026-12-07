/**
 * Tagged-PDF fixtures for the accessibility checker's tests, built in memory with pdf-lib's
 * low-level API: pdf-lib can't tag, so this writes the structure tree, parent tree, marked-content
 * operators and annotations itself. Not imported by production code.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  type PDFContext,
  type PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  type PDFObject,
  type PDFRef,
  PDFString,
} from 'pdf-lib';
import { makePng } from '../pdf/test-fixtures.ts';

export interface AnnotSpec {
  subtype: 'Link' | 'Widget' | 'Text';
  contents?: string;
  /** Widgets: tooltip. */
  tu?: string;
  hidden?: boolean;
}

export interface El {
  /** Structure type as written, e.g. "H1", "P", "Figure", or a custom type. */
  s: string;
  /** Leaf text, drawn as one line with its own MCID. */
  text?: string;
  alt?: string;
  actualText?: string;
  /** Draw a filled rectangle as the element's content (for figures). */
  graphic?: boolean;
  kids?: El[];
  /** Text colour, 0..1. Default black. */
  color?: [number, number, number];
  /** Text size in points. Default 12. */
  size?: number;
  scope?: 'Row' | 'Column' | 'Both';
  headers?: string[];
  colSpan?: number;
  /** An annotation referenced from this element through an OBJR. */
  annot?: AnnotSpec;
}

export interface PageSpec {
  content?: El[];
  /** Lines of text not inside any marked content. */
  untagged?: string[];
  /** Lines of text inside /Artifact BMC. */
  artifact?: string[];
  /** A full-page picture (a scan), drawn before any text. */
  image?: boolean;
  /** Annotations not referenced from the structure tree. */
  annots?: AnnotSpec[];
  /** Tabs value; default "S" when the page has annotations, absent otherwise. null: never set. */
  tabs?: string | null;
  /** A rectangle of this colour behind all the text (as an artifact). */
  background?: [number, number, number];
}

export interface FixtureSpec {
  /** Write MarkInfo, the structure tree and marked content. Default true. */
  tagged?: boolean;
  /** Catalog /Lang; null for none. Default "en-US". */
  lang?: string | null;
  /** XMP dc:title (and Info Title); null for none. Default "Annual report 2026". */
  title?: string | null;
  /** /ViewerPreferences /DisplayDocTitle; null for none. Default true. */
  displayDocTitle?: boolean | null;
  pdfua?: boolean;
  /** Embed the font program (Liberation Sans). false: non-embedded Helvetica. Default true. */
  embedFont?: boolean;
  suspects?: boolean;
  roleMap?: Record<string, string>;
  /** Number of bookmarks to add. */
  outline?: number;
  pages: PageSpec[];
}

const FONT_PATH = fileURLToPath(
  new URL(
    '../../../node_modules/pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf',
    import.meta.url,
  ),
);

const esc = (s: string) => s.replace(/[\\()]/g, (c) => `\\${c}`);
const str = (s: string) => PDFHexString.fromText(s);

function fontDict(ctx: PDFContext, embed: boolean): PDFRef {
  const widths = Array.from({ length: 95 }, (_, i) => (i === 0 ? 278 : 556));
  if (!embed) {
    return ctx.register(
      ctx.obj({
        Type: 'Font',
        Subtype: 'Type1',
        BaseFont: 'Helvetica',
        Encoding: 'WinAnsiEncoding',
      }),
    );
  }
  const bytes = readFileSync(FONT_PATH);
  const file = ctx.register(ctx.flateStream(bytes, { Length1: bytes.length }));
  const fd = ctx.register(
    ctx.obj({
      Type: 'FontDescriptor',
      FontName: 'LiberationSans',
      Flags: 32,
      FontBBox: [-203, -303, 1050, 910],
      ItalicAngle: 0,
      Ascent: 905,
      Descent: -212,
      CapHeight: 729,
      StemV: 80,
      FontFile2: file,
    }),
  );
  return ctx.register(
    ctx.obj({
      Type: 'Font',
      Subtype: 'TrueType',
      BaseFont: 'LiberationSans',
      FirstChar: 32,
      LastChar: 126,
      Widths: widths,
      Encoding: 'WinAnsiEncoding',
      FontDescriptor: fd,
    }),
  );
}

function xmp(title: string | null, pdfua: boolean): string {
  return [
    '<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?>',
    '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">',
    '<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:pdfuaid="http://www.aiim.org/pdfua/ns/id/">',
    title
      ? `<dc:title><rdf:Alt><rdf:li xml:lang="x-default">${title}</rdf:li></rdf:Alt></dc:title>`
      : '',
    pdfua ? '<pdfuaid:part>1</pdfuaid:part>' : '',
    '</rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="w"?>',
  ].join('');
}

export async function taggedPdf(spec: FixtureSpec): Promise<Uint8Array> {
  const tagged = spec.tagged ?? true;
  const doc = await PDFDocument.create({ updateMetadata: false });
  const ctx = doc.context;
  const catalog = doc.catalog;
  const font = fontDict(ctx, spec.embedFont ?? true);
  const lang = spec.lang === undefined ? 'en-US' : spec.lang;
  const title = spec.title === undefined ? 'Annual report 2026' : spec.title;
  const display = spec.displayDocTitle === undefined ? true : spec.displayDocTitle;
  if (lang !== null) catalog.set(PDFName.of('Lang'), PDFString.of(lang));
  if (title !== null) doc.setTitle(title);
  if (display !== null)
    catalog.set(PDFName.of('ViewerPreferences'), ctx.obj({ DisplayDocTitle: display }));
  if (title !== null || spec.pdfua) {
    const meta = ctx.stream(xmp(title, !!spec.pdfua), { Type: 'Metadata', Subtype: 'XML' });
    catalog.set(PDFName.of('Metadata'), ctx.register(meta));
  }

  const rootRef = ctx.nextRef();
  const docElRef = ctx.nextRef();
  const docKids: PDFRef[] = [];
  const parentTree: PDFObject[] = [];
  let nextStructParent = spec.pages.length;
  const pageRefs: PDFRef[] = [];

  for (const [pi, ps] of spec.pages.entries()) {
    const page = doc.addPage([300, 400]);
    pageRefs.push(page.ref);
    const ops: string[] = [];
    const mcidRefs: PDFRef[] = [];
    const resources: Record<string, unknown> = { Font: { F1: font } };
    const annotRefs: PDFRef[] = [];
    let y = 370;

    const line = (text: string, size = 12, color?: [number, number, number]) => {
      const c = color ?? [0, 0, 0];
      ops.push(`BT /F1 ${size} Tf ${c.join(' ')} rg 20 ${y} Td (${esc(text)}) Tj ET`);
      y -= size + 6;
    };

    if (ps.background) {
      const bg = `${ps.background.join(' ')} rg 0 0 300 400 re f`;
      ops.push(tagged ? `/Artifact BMC ${bg} EMC` : bg);
    }
    if (ps.image) {
      const img = await doc.embedPng(makePng(16, 16, () => [200, 200, 200]));
      resources.XObject = { Im1: img.ref };
    }
    const drawImage = () => ops.push('q 260 0 0 360 20 20 cm /Im1 Do Q');
    if (ps.image && !(ps.content ?? []).some((e) => e.graphic && e.s === 'Figure')) {
      ops.push(
        tagged
          ? `/Artifact BMC ${'q 260 0 0 360 20 20 cm /Im1 Do Q'} EMC`
          : 'q 260 0 0 360 20 20 cm /Im1 Do Q',
      );
    }

    const makeAnnot = (a: AnnotSpec, structParent: number | null): PDFRef => {
      const rect = [20, y - 4, 200, y + 12];
      const d: Record<string, unknown> = {
        Type: 'Annot',
        Subtype: a.subtype,
        Rect: rect,
        P: page.ref,
      };
      if (a.hidden) d.F = 2;
      if (a.subtype === 'Link') d.A = { S: 'URI', URI: PDFString.of('https://example.org/') };
      if (a.subtype === 'Widget') {
        d.FT = 'Tx';
        d.T = PDFString.of(`field${annotRefs.length + 1}`);
      }
      const dict = ctx.obj(d as Record<string, never>) as PDFDict;
      if (a.contents !== undefined) dict.set(PDFName.of('Contents'), str(a.contents));
      if (a.tu !== undefined) dict.set(PDFName.of('TU'), str(a.tu));
      if (structParent !== null) dict.set(PDFName.of('StructParent'), PDFNumber.of(structParent));
      const ref = ctx.register(dict);
      annotRefs.push(ref);
      return ref;
    };

    const build = (el: El, parent: PDFRef): PDFRef => {
      const ref = ctx.nextRef();
      const kids: PDFObject[] = [];
      const d: Record<string, unknown> = { Type: 'StructElem', S: el.s, P: parent, Pg: page.ref };
      if (el.text !== undefined || el.graphic) {
        const mcid = mcidRefs.length;
        mcidRefs.push(ref);
        kids.push(PDFNumber.of(mcid));
        ops.push(`/${el.s} <</MCID ${mcid}>> BDC`);
        if (el.graphic) {
          if (ps.image && el.s === 'Figure') drawImage();
          else ops.push(`0.2 0.4 0.8 rg 20 ${y - 40} 120 50 re f`);
          y -= 60;
        }
        if (el.text !== undefined) line(el.text, el.size, el.color);
        ops.push('EMC');
      }
      if (el.annot) {
        const sp = nextStructParent++;
        const aref = makeAnnot(el.annot, sp);
        parentTree.push(PDFNumber.of(sp), ref);
        kids.push(ctx.obj({ Type: 'OBJR', Obj: aref, Pg: page.ref }));
      }
      for (const k of el.kids ?? []) kids.push(build(k, ref));
      const dict = ctx.obj(d as Record<string, never>) as PDFDict;
      dict.set(PDFName.of('K'), kids.length === 1 ? (kids[0] as PDFObject) : ctx.obj(kids));
      if (el.alt !== undefined) dict.set(PDFName.of('Alt'), str(el.alt));
      if (el.actualText !== undefined) dict.set(PDFName.of('ActualText'), str(el.actualText));
      const attrs: Record<string, unknown> = {};
      if (el.scope) attrs.Scope = el.scope;
      if (el.colSpan) attrs.ColSpan = el.colSpan;
      if (el.headers) attrs.Headers = el.headers.map((h) => PDFString.of(h));
      if (Object.keys(attrs).length > 0)
        dict.set(PDFName.of('A'), ctx.obj({ O: 'Table', ...attrs }));
      ctx.assign(ref, dict);
      return ref;
    };

    const drawPlain = (el: El) => {
      if (el.graphic) {
        if (ps.image && el.s === 'Figure') drawImage();
        else ops.push(`0.2 0.4 0.8 rg 20 ${y - 40} 120 50 re f`);
        y -= 60;
      }
      if (el.text !== undefined) line(el.text, el.size, el.color);
      if (el.annot) makeAnnot(el.annot, null);
      for (const k of el.kids ?? []) drawPlain(k);
    };

    for (const el of ps.content ?? []) {
      if (tagged) docKids.push(build(el, docElRef));
      else drawPlain(el);
    }
    for (const t of ps.artifact ?? []) {
      ops.push('/Artifact BMC');
      line(t);
      ops.push('EMC');
    }
    for (const t of ps.untagged ?? []) line(t);
    for (const a of ps.annots ?? []) makeAnnot(a, null);

    const contents = ctx.register(ctx.stream(ops.join('\n')));
    page.node.set(PDFName.of('Contents'), contents);
    page.node.set(PDFName.of('Resources'), ctx.obj(resources as never));
    if (annotRefs.length > 0) {
      page.node.set(PDFName.of('Annots'), ctx.obj(annotRefs));
      const tabs = ps.tabs === undefined ? 'S' : ps.tabs;
      if (tabs !== null) page.node.set(PDFName.of('Tabs'), PDFName.of(tabs));
    }
    if (tagged) {
      page.node.set(PDFName.of('StructParents'), PDFNumber.of(pi));
      parentTree.push(PDFNumber.of(pi), ctx.obj(mcidRefs));
    }
  }

  if (tagged) {
    const nums: PDFObject[] = [];
    // Number trees must be sorted by key: page keys first (0..n-1), then annotation keys.
    const pairs: [number, PDFObject][] = [];
    for (let i = 0; i < parentTree.length; i += 2) {
      pairs.push([(parentTree[i] as PDFNumber).asNumber(), parentTree[i + 1] as PDFObject]);
    }
    pairs.sort((a, b) => a[0] - b[0]);
    for (const [k, v] of pairs) nums.push(PDFNumber.of(k), v);
    const docEl = ctx.obj({ Type: 'StructElem', S: 'Document', P: rootRef }) as PDFDict;
    docEl.set(PDFName.of('K'), ctx.obj(docKids));
    ctx.assign(docElRef, docEl);
    const root = ctx.obj({
      Type: 'StructTreeRoot',
      K: docElRef,
      ParentTreeNextKey: nextStructParent,
    }) as PDFDict;
    root.set(PDFName.of('ParentTree'), ctx.obj({ Nums: ctx.obj(nums) }));
    if (spec.roleMap) root.set(PDFName.of('RoleMap'), ctx.obj(spec.roleMap));
    ctx.assign(rootRef, root);
    catalog.set(PDFName.of('StructTreeRoot'), rootRef);
    catalog.set(
      PDFName.of('MarkInfo'),
      ctx.obj({ Marked: true, ...(spec.suspects ? { Suspects: true } : {}) }),
    );
  }

  if (spec.outline && spec.outline > 0) {
    const outlinesRef = ctx.nextRef();
    const items = Array.from({ length: spec.outline }, () => ctx.nextRef());
    items.forEach((ref, i) => {
      const d = ctx.obj({
        Parent: outlinesRef,
        Dest: [pageRefs[Math.min(i, pageRefs.length - 1)] as PDFRef, 'Fit'],
      }) as PDFDict;
      d.set(PDFName.of('Title'), str(`Section ${i + 1}`));
      if (i > 0) d.set(PDFName.of('Prev'), items[i - 1] as PDFRef);
      if (i < items.length - 1) d.set(PDFName.of('Next'), items[i + 1] as PDFRef);
      ctx.assign(ref, d);
    });
    ctx.assign(
      outlinesRef,
      ctx.obj({
        Type: 'Outlines',
        First: items[0] as PDFRef,
        Last: items[items.length - 1] as PDFRef,
        Count: items.length,
      }),
    );
    catalog.set(PDFName.of('Outlines'), outlinesRef);
  }
  return doc.save({ useObjectStreams: false });
}

/** A short tagged document that passes the document-level checks. */
export const GOOD: FixtureSpec = {
  pages: [
    {
      content: [
        { s: 'H1', text: 'Annual report 2026' },
        { s: 'P', text: 'Our year in numbers.' },
        { s: 'Figure', graphic: true, alt: 'Bar chart: income rose from 2 to 3 million.' },
        { s: 'H2', text: 'Income' },
        {
          s: 'P',
          text: 'Income rose by half.',
          kids: [{ s: 'Link', annot: { subtype: 'Link', contents: 'Full accounts' } }],
        },
      ],
      artifact: ['Page 1'],
    },
  ],
};

/** The worked example on the tool page: one page with four problems for the checker to find. */
export const EXAMPLE: FixtureSpec = {
  lang: null,
  displayDocTitle: null,
  pages: [
    {
      content: [
        { s: 'H1', text: 'Annual report 2026' },
        { s: 'Figure', graphic: true },
        { s: 'H3', text: 'Income' },
        { s: 'P', text: 'Income rose by half.', color: [0.67, 0.67, 0.67] },
      ],
      artifact: ['Page 1'],
    },
  ],
};
