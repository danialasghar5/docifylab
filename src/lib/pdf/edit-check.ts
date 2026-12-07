/**
 * "Check if a PDF was edited": reads the save history (revisions.ts), classifies what each later
 * save wrote with pdf-lib (loading the file as it was at each save), reads metadata and draws each
 * page's content with pdf.js for cover-and-retype and annotations over text, then turns the facts
 * into signals with the rules in edit-signals.ts.
 *
 * It reports what is in the file and where. It never decides whether a file is original.
 */
import {
  PDFArray,
  PDFDict,
  type PDFDocument,
  PDFName,
  type PDFObject,
  PDFRef,
  PDFStream,
} from 'pdf-lib';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  type AnnotationOverText,
  annotationSignals,
  annotationsOverText,
  byStrength,
  type ChangedObject,
  type ChangeKind,
  coverAndRetype,
  describeChanges,
  type EditSignal,
  fontSignals,
  type MetadataSummary,
  metadataSignals,
  type PageContentChange,
  type PageFont,
  parseXmp,
  type RetypeFinding,
  type RevisionSummary,
  retypeSignals,
  revisionSignals,
  type SignatureSummary,
  signatureSignals,
  summarizeSignatures,
} from './edit-signals.ts';
import { PdfEngineError, type ProgressFn } from './errors.ts';
import { fontReport } from './inspect.ts';
import { closePdfJs, getPdfJs, openPdfJs } from './pdfjs.ts';
import { annotationMarks, fontLookup, type RawAnnotation, walkOperatorList } from './redaction.ts';
import { nameVal, type Revision, readObjectHeader, scanRevisions } from './revisions.ts';

export interface EditReport {
  fileSize: number;
  pageCount: number;
  linearized: boolean;
  encrypted: boolean;
  revisions: RevisionSummary[];
  signatures: SignatureSummary[];
  metadata: MetadataSummary;
  /** Strongest first. */
  signals: EditSignal[];
  retype: RetypeFinding[];
  annotationsOverText: AnnotationOverText[];
  /** No page has a text layer (a scan or a flattened print): most signals can't apply. */
  noTextLayer: boolean;
  /** Parts of the file that couldn't be read. */
  notes: string[];
}

/** Saves beyond this many are listed by their objects' own types, without loading each one. */
export const MAX_LOADED_REVISIONS = 30;

// ---- what each object is, from the document that uses it ----

interface Use {
  kind: ChangeKind;
  pages: Set<number>;
  detail?: string;
}

interface DocIndex {
  uses: Map<number, Use>;
  /** Page object number → its content stream object numbers, in order. */
  contents: Map<number, number[]>;
  /** Page object number → page number. */
  pageNo: Map<number, number>;
  pageCount: number;
  fonts: PageFont[];
}

const PRIORITY: Record<ChangeKind, number> = {
  'page-content': 9,
  signatures: 8,
  'form-fields': 7,
  annotations: 6,
  fonts: 5,
  images: 4,
  metadata: 3,
  pages: 2,
  structure: 1,
  other: 0,
};

const N = (s: string) => PDFName.of(s);
const nameOf = (v: unknown) => (v instanceof PDFName ? v.decodeText() : null);

function indexDocument(doc: PDFDocument): DocIndex {
  const ctx = doc.context;
  const uses = new Map<number, Use>();
  const contents = new Map<number, number[]>();
  const pageNo = new Map<number, number>();
  const fonts: PageFont[] = [];
  const mark = (v: unknown, kind: ChangeKind, page?: number, detail?: string) => {
    if (!(v instanceof PDFRef)) return;
    const cur = uses.get(v.objectNumber);
    if (cur && PRIORITY[cur.kind] > PRIORITY[kind]) {
      if (page) cur.pages.add(page);
      return;
    }
    if (cur && cur.kind === kind) {
      if (page) cur.pages.add(page);
      return;
    }
    uses.set(v.objectNumber, {
      kind,
      pages: new Set([...(cur?.pages ?? []), ...(page ? [page] : [])]),
      ...(detail ? { detail } : {}),
    });
  };
  const look = (v: unknown): PDFObject | undefined => {
    try {
      return ctx.lookup(v as PDFRef);
    } catch {
      return undefined;
    }
  };
  /** Every indirect object reachable from `v` (bounded), marked as `kind`. */
  const markAll = (v: unknown, kind: ChangeKind, depth = 0, seen = new Set<number>()) => {
    if (depth > 6) return;
    if (v instanceof PDFRef) {
      if (seen.has(v.objectNumber)) return;
      seen.add(v.objectNumber);
      mark(v, kind);
    }
    const o = v instanceof PDFRef ? look(v) : v;
    const dict = o instanceof PDFStream ? o.dict : o;
    if (dict instanceof PDFDict)
      for (const [, x] of dict.entries()) markAll(x, kind, depth + 1, seen);
    else if (dict instanceof PDFArray)
      for (const x of dict.asArray()) markAll(x, kind, depth + 1, seen);
  };

  const trailer = ctx.trailerInfo;
  mark(trailer.Root, 'structure', undefined, 'catalog');
  mark(trailer.Info, 'metadata', undefined, 'document properties (Info dictionary)');
  const catalog = look(trailer.Root);
  if (catalog instanceof PDFDict) {
    mark(catalog.get(N('Metadata')), 'metadata', undefined, 'XMP metadata');
    markAll(catalog.get(N('DSS')), 'signatures');
    mark(catalog.get(N('AcroForm')), 'structure', undefined, 'form');
    const walkPages = (v: unknown, depth: number) => {
      if (depth > 64) return;
      const node = look(v);
      if (!(node instanceof PDFDict) || nameOf(node.get(N('Type'))) !== 'Pages') return;
      mark(v, 'structure', undefined, 'page tree');
      const kids = look(node.get(N('Kids')));
      if (kids instanceof PDFArray) for (const k of kids.asArray()) walkPages(k, depth + 1);
    };
    walkPages(catalog.get(N('Pages')), 0);
  }

  let pages: ReturnType<PDFDocument['getPages']> = [];
  try {
    pages = doc.getPages();
  } catch {
    pages = [];
  }
  const fontSeen = new Set<string>();
  pages.forEach((page, i) => {
    const p = i + 1;
    pageNo.set(page.ref.objectNumber, p);
    mark(page.ref, 'pages', p);
    // Content streams, in drawing order.
    const raw = page.node.get(N('Contents'));
    const arr =
      raw instanceof PDFArray
        ? raw
        : look(raw) instanceof PDFArray
          ? (look(raw) as PDFArray)
          : null;
    if (arr && raw instanceof PDFRef) mark(raw, 'page-content', p);
    const refs = arr ? arr.asArray() : raw ? [raw] : [];
    contents.set(
      page.ref.objectNumber,
      refs.filter((r): r is PDFRef => r instanceof PDFRef).map((r) => r.objectNumber),
    );
    for (const r of refs) mark(r, 'page-content', p);
    // Resources: fonts, images, and forms drawn by the page (their content is page content).
    const walkResources = (res: unknown, depth: number, seen: Set<number>) => {
      if (depth > 12) return;
      if (res instanceof PDFRef) mark(res, 'pages', p);
      const dict = look(res);
      if (!(dict instanceof PDFDict)) return;
      const fontDict = look(dict.get(N('Font')));
      if (fontDict instanceof PDFDict) {
        for (const [, f] of fontDict.entries()) {
          const fd = look(f);
          if (!(fd instanceof PDFDict)) continue;
          let rep: ReturnType<typeof fontReport> | null = null;
          try {
            rep = fontReport(doc, fd);
          } catch {
            rep = null;
          }
          const name = rep?.name ?? '(unnamed)';
          markAll(f, 'fonts');
          const u = f instanceof PDFRef ? uses.get(f.objectNumber) : undefined;
          if (u && u.kind === 'fonts') u.detail = name;
          const key = `${p}|${f instanceof PDFRef ? f.objectNumber : name}`;
          if (rep && !fontSeen.has(key)) {
            fontSeen.add(key);
            fonts.push({
              page: p,
              name,
              embedded: rep.embedded,
              ref: f instanceof PDFRef ? f.objectNumber : null,
            });
          }
        }
      }
      const xo = look(dict.get(N('XObject')));
      if (!(xo instanceof PDFDict)) return;
      for (const [, x] of xo.entries()) {
        const s = look(x);
        if (!(s instanceof PDFStream)) continue;
        const sub = nameOf(s.dict.get(N('Subtype')));
        if (sub === 'Image') {
          mark(x, 'images', p);
          mark(s.dict.get(N('SMask')), 'images', p);
        } else if (sub === 'Form' && x instanceof PDFRef && !seen.has(x.objectNumber)) {
          seen.add(x.objectNumber);
          mark(x, 'page-content', p);
          walkResources(s.dict.get(N('Resources')), depth + 1, seen);
        }
      }
    };
    walkResources(page.node.get(N('Resources')) ?? page.node.Resources(), 0, new Set());
    // Annotations and their appearance streams.
    const annots = look(page.node.get(N('Annots')));
    if (page.node.get(N('Annots')) instanceof PDFRef)
      mark(page.node.get(N('Annots')), 'annotations', p);
    if (annots instanceof PDFArray) {
      for (const a of annots.asArray()) {
        const ad = look(a);
        if (!(ad instanceof PDFDict)) continue;
        const sub = nameOf(ad.get(N('Subtype'))) ?? 'annotation';
        const widget = sub === 'Widget';
        const isSig = nameOf(ad.get(N('FT'))) === 'Sig';
        const kind: ChangeKind = isSig ? 'signatures' : widget ? 'form-fields' : 'annotations';
        mark(a, kind, p, widget ? fieldName(ad) : sub);
        const ap = look(ad.get(N('AP')));
        if (ap instanceof PDFDict) {
          for (const [, v] of ap.entries()) {
            mark(v, kind, p, widget ? fieldName(ad) : sub);
            const states = look(v);
            if (states instanceof PDFDict)
              for (const [, s] of states.entries()) mark(s, kind, p, widget ? fieldName(ad) : sub);
          }
        }
        mark(ad.get(N('Popup')), 'annotations', p, 'Popup');
      }
    }
  });

  // Form fields (including those without a widget on a page) and signature values.
  if (catalog instanceof PDFDict) {
    const form = look(catalog.get(N('AcroForm')));
    const walkField = (v: unknown, depth: number) => {
      if (depth > 32) return;
      const f = look(v);
      if (!(f instanceof PDFDict)) return;
      const sig = nameOf(f.get(N('FT'))) === 'Sig';
      mark(v, sig ? 'signatures' : 'form-fields', undefined, fieldName(f));
      if (sig) markAll(f.get(N('V')), 'signatures');
      else mark(f.get(N('V')), 'form-fields', undefined, fieldName(f));
      const kids = look(f.get(N('Kids')));
      if (kids instanceof PDFArray) for (const k of kids.asArray()) walkField(k, depth + 1);
    };
    if (form instanceof PDFDict) {
      const fields = look(form.get(N('Fields')));
      if (fields instanceof PDFArray) for (const f of fields.asArray()) walkField(f, 0);
    }
  }
  return { uses, contents, pageNo, pageCount: pages.length, fonts };
}

function fieldName(d: PDFDict): string | undefined {
  const t = d.get(N('T'));
  const s = t as unknown as { decodeText?: () => string } | undefined;
  try {
    return s?.decodeText?.() || undefined;
  } catch {
    return undefined;
  }
}

/** What an object is from its own dictionary, when no document use was found. */
function intrinsicKind(
  dict: PDFDict | null,
  isStream: boolean,
): { kind: ChangeKind; detail?: string } {
  if (!dict) return { kind: 'other' };
  const type = nameOf(dict.get(N('Type')));
  const sub = nameOf(dict.get(N('Subtype')));
  if (type === 'Page') return { kind: 'pages' };
  if (type === 'Pages' || type === 'Catalog')
    return { kind: 'structure', detail: type === 'Catalog' ? 'catalog' : 'page tree' };
  if (type === 'Annot')
    return sub === 'Widget'
      ? { kind: 'form-fields' }
      : { kind: 'annotations', ...(sub ? { detail: sub } : {}) };
  if (type === 'Font' || type === 'FontDescriptor') return { kind: 'fonts' };
  if (sub === 'Image') return { kind: 'images' };
  if (sub === 'Form') return { kind: 'page-content' };
  if (type === 'Metadata') return { kind: 'metadata', detail: 'XMP metadata' };
  if (type === 'Sig' || type === 'DocTimeStamp' || dict.has(N('ByteRange')))
    return { kind: 'signatures' };
  if (dict.has(N('FT'))) return { kind: 'form-fields' };
  if (['Producer', 'Creator', 'CreationDate', 'ModDate'].some((k) => dict.has(N(k))))
    return { kind: 'metadata', detail: 'document properties (Info dictionary)' };
  if (isStream && ['Length1', 'Length2', 'Length3'].some((k) => dict.has(N(k))))
    return { kind: 'fonts' };
  return { kind: 'other' };
}

function infoFromPdfLib(doc: PDFDocument): MetadataSummary['info'] {
  const out: MetadataSummary['info'] = {
    producer: null,
    creator: null,
    created: null,
    modified: null,
  };
  try {
    const info = doc.context.lookup(doc.context.trailerInfo.Info);
    if (!(info instanceof PDFDict)) return out;
    const text = (k: string) => {
      const v = info.lookup(N(k)) as unknown as { decodeText?: () => string } | undefined;
      const t = v?.decodeText?.().trim();
      return t ? t : null;
    };
    return {
      producer: text('Producer'),
      creator: text('Creator'),
      created: text('CreationDate'),
      modified: text('ModDate'),
    };
  } catch {
    return out;
  }
}

async function loadAt(bytes: Uint8Array, end: number): Promise<PDFDocument | null> {
  try {
    const { PDFDocument } = await import('pdf-lib');
    return await PDFDocument.load(bytes.subarray(0, end), {
      ignoreEncryption: true,
      updateMetadata: false,
      throwOnInvalidObject: false,
    });
  } catch {
    return null;
  }
}

function contentChanges(
  prev: DocIndex | null,
  cur: DocIndex,
  written: Set<number>,
): PageContentChange[] {
  const out: PageContentChange[] = [];
  for (const [pageRef, streams] of cur.contents) {
    const page = cur.pageNo.get(pageRef) as number;
    const before = prev?.contents.get(pageRef);
    const formsChanged = [...cur.uses].some(
      ([n, u]) =>
        u.kind === 'page-content' && u.pages.has(page) && written.has(n) && !streams.includes(n),
    );
    if (!before) {
      if (prev && written.has(pageRef))
        out.push({ page, how: 'new-page', before: 0, after: streams.length });
      continue;
    }
    const newStreams = streams.filter((s) => written.has(s));
    if (newStreams.length === 0 && !formsChanged && streams.join() === before.join()) continue;
    const appended =
      streams.length > before.length &&
      before.every((s, k) => streams[k] === s && !written.has(s)) &&
      streams.slice(before.length).every((s) => written.has(s));
    out.push({
      page,
      how: appended ? 'appended' : 'replaced',
      before: before.length,
      after: streams.length,
    });
  }
  return out.sort((a, b) => a.page - b.page);
}

// ---- the whole check ----

export async function checkEdits(
  bytes: Uint8Array,
  opts: { password?: string; onProgress?: ProgressFn } = {},
): Promise<EditReport> {
  const scan = scanRevisions(bytes);
  const notes = [...scan.notes];
  const lib = await getPdfJs();
  let doc: PDFDocumentProxy | null = null;
  try {
    doc = await openPdfJs(bytes, { password: opts.password });
  } catch (err) {
    const code = err instanceof PdfEngineError ? err.code : null;
    if (code === 'PASSWORD_REQUIRED' || code === 'WRONG_PASSWORD' || scan.revisions.length === 0)
      throw err;
    notes.push(
      'The file is too damaged for the page reader, so its pages weren’t drawn and covered text and annotations weren’t checked. The save history and metadata come from the raw file.',
    );
  }
  try {
    const R = scan.revisions.length;
    let n = doc?.numPages ?? 0;
    const total = R + n;
    let step = 0;
    const tick = (label: string) => opts.onProgress?.(step++, total, label);

    // 1. Saves: what each one wrote.
    const firstWritten = new Map<number, number>();
    const summaries: RevisionSummary[] = [];
    let prevIndex: DocIndex | null = null;
    let lastIndex: DocIndex | null = null;
    let lastLoaded: PDFDocument | null = null;
    if (R > MAX_LOADED_REVISIONS)
      notes.push(
        `The file has ${R} saves. Only the first ${MAX_LOADED_REVISIONS} were opened one by one; later saves are described from their objects' own types.`,
      );
    for (const rev of scan.revisions) {
      tick(`Reading save ${rev.index} of ${R}`);
      const loaded =
        rev.index <= MAX_LOADED_REVISIONS || rev.index === R ? await loadAt(bytes, rev.end) : null;
      const index = loaded ? indexDocument(loaded) : null;
      if (!loaded && rev.index <= MAX_LOADED_REVISIONS)
        notes.push(
          `Save ${rev.index} couldn't be opened on its own, so its objects are described from their own types.`,
        );
      for (const e of rev.written) if (!firstWritten.has(e.num)) firstWritten.set(e.num, rev.index);
      summaries.push(summarize(rev, bytes, loaded, index, prevIndex, firstWritten));
      if (index && loaded) {
        prevIndex = index;
        lastIndex = index;
        lastLoaded = loaded;
      }
    }

    // 2. Signatures.
    const onlySpaceAfter = (from: number) => {
      for (let i = from; i < bytes.length; i++) {
        const c = bytes[i] as number;
        if (c !== 0 && c !== 9 && c !== 10 && c !== 12 && c !== 13 && c !== 32) return false;
      }
      return true;
    };
    const signatures = summarizeSignatures(
      scan.signatures,
      scan.revisions,
      bytes.length,
      onlySpaceAfter,
    );

    // 3. Metadata (pdf.js decrypts strings in protected files).
    const metadata: MetadataSummary = {
      info: { producer: null, creator: null, created: null, modified: null },
      xmp: null,
      id: scan.id,
    };
    if (!doc) {
      n = lastIndex?.pageCount ?? 0;
      if (lastLoaded) metadata.info = infoFromPdfLib(lastLoaded);
    } else
      try {
        const { info, metadata: xmp } = (await doc.getMetadata()) as {
          info: Record<string, unknown>;
          metadata: { getRaw?: () => string } | null;
        };
        const str = (v: unknown) => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null);
        metadata.info = {
          producer: str(info.Producer),
          creator: str(info.Creator),
          created: str(info.CreationDate),
          modified: str(info.ModDate),
        };
        const raw = xmp?.getRaw?.();
        if (typeof raw === 'string' && raw.trim() !== '') metadata.xmp = parseXmp(raw);
      } catch {
        notes.push('The document properties couldn’t be read.');
      }

    // 4. Pages: cover-and-retype and annotations over text.
    const retype: RetypeFinding[] = [];
    const overText: AnnotationOverText[] = [];
    let glyphPages = 0;
    for (let i = 1; doc && i <= n; i++) {
      tick(`Reading page ${i} of ${n}`);
      try {
        const page = await doc.getPage(i);
        const viewport = page.getViewport({ scale: 1 });
        const list = await page.getOperatorList({ annotationMode: lib.AnnotationMode.DISABLE });
        const walk = walkOperatorList(list, lib.OPS, viewport.transform, fontLookup(page));
        if (walk.glyphs.some((g) => g.str.trim() !== '')) glyphPages++;
        retype.push(...coverAndRetype(i, { width: viewport.width, height: viewport.height }, walk));
        const raw = (await page.getAnnotations({ intent: 'display' })) as (RawAnnotation & {
          contentsObj?: { str?: string };
        })[];
        const marks = annotationMarks(raw, viewport.transform).map((m, k) => ({
          ...m,
          contents:
            raw.filter((a) => a.subtype && a.rect?.length === 4)[k]?.contentsObj?.str ?? null,
        }));
        overText.push(...annotationsOverText(i, walk.glyphs, marks));
        page.cleanup();
      } catch {
        notes.push(`Page ${i} couldn’t be drawn, so it wasn’t checked for covered text.`);
      }
    }
    opts.onProgress?.(total, total, 'Done');

    // 5. Signals.
    const contentChangedOn = new Map<number, number>();
    for (const r of summaries.slice(1))
      for (const c of r.content)
        if (!contentChangedOn.has(c.page)) contentChangedOn.set(c.page, r.index);
    const signals = [
      ...revisionSignals(summaries),
      ...signatureSignals(signatures, summaries),
      ...retypeSignals(retype, contentChangedOn),
      ...annotationSignals(overText),
      ...fontSignals(lastIndex?.fonts ?? [], firstWritten),
      ...metadataSignals(metadata),
    ].sort(byStrength);

    return {
      fileSize: bytes.length,
      pageCount: n,
      linearized: scan.linearized,
      encrypted: scan.encrypted,
      revisions: summaries,
      signatures,
      metadata,
      signals,
      retype,
      annotationsOverText: overText,
      noTextLayer: doc !== null && n > 0 && glyphPages === 0,
      notes,
    };
  } finally {
    if (doc) await closePdfJs(doc);
  }
}

function summarize(
  rev: Revision,
  bytes: Uint8Array,
  loaded: PDFDocument | null,
  index: DocIndex | null,
  prev: DocIndex | null,
  firstWritten: Map<number, number>,
): RevisionSummary {
  const objects: ChangedObject[] = [];
  const written = new Set(rev.written.map((e) => e.num));
  if (rev.index > 1) {
    for (const e of rev.written) {
      // Skip the containers: cross-reference streams and object streams.
      let rawDict: PDFDict | null = null;
      let isStream = false;
      if (e.type === 1) {
        const head = readObjectHeader(bytes, e.offset);
        const t = nameVal(head?.dict?.get('Type'));
        if (t === 'XRef' || t === 'ObjStm') continue;
      }
      if (loaded) {
        try {
          const o = loaded.context.lookup(PDFRef.of(e.num, e.gen));
          isStream = o instanceof PDFStream;
          rawDict = o instanceof PDFStream ? o.dict : o instanceof PDFDict ? o : null;
        } catch {
          rawDict = null;
        }
      }
      const use = index?.uses.get(e.num);
      const own = intrinsicKind(rawDict, isStream);
      const kind = use?.kind ?? own.kind;
      objects.push({
        num: e.num,
        added: firstWritten.get(e.num) === rev.index,
        kind,
        pages: use ? [...use.pages].sort((a, b) => a - b) : [],
        ...((use?.detail ?? own.detail) ? { detail: use?.detail ?? own.detail } : {}),
      });
    }
  }
  const content = rev.index > 1 && index ? contentChanges(prev, index, written) : [];
  const pagesBefore = prev?.pageCount ?? null;
  const pagesAfter = index?.pageCount ?? null;
  return {
    index: rev.index,
    start: rev.start,
    end: rev.end,
    xref: rev.xref,
    fromHeaders: rev.fromHeaders,
    objects,
    deleted: rev.deleted,
    content,
    pagesBefore,
    pagesAfter,
    changes:
      rev.index > 1 ? describeChanges(objects, content, pagesBefore, pagesAfter, rev.deleted) : [],
  };
}
