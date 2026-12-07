/**
 * What an incremental update changed, at a basic level: new signatures and timestamps,
 * validation data (DSS), form fields, annotations, and page content. Page content changes are
 * the ones that matter after signing. Deeper revision comparison lives in Check if PDF was edited.
 */
import {
  isDict,
  isRef,
  nameOf,
  type PdfDict,
  type PdfIndex,
  type PdfObject,
  PdfState,
  refsIn,
  serialize,
} from './pdf-objects.ts';

export interface RevisionChange {
  /** 1-based revision number. */
  revision: number;
  /** Object definitions in this revision. */
  objects: number;
  signatures: number;
  timestamps: number;
  /** Validation data: a /DSS or /VRI dictionary was written. */
  dss: boolean;
  formFields: number;
  annotations: number;
  pagesAdded: number;
  /** One plain line per page-content change, e.g. "Page 1: content stream replaced". */
  pageContent: string[];
  metadata: boolean;
  /** Existing objects that changed but don't fit a category above. */
  other: number;
  /** Objects in object streams this tool couldn't read (encrypted files). */
  unread: number;
}

const ANNOT_SUBTYPES = new Set([
  'Text',
  'Link',
  'FreeText',
  'Line',
  'Square',
  'Circle',
  'Polygon',
  'PolyLine',
  'Highlight',
  'Underline',
  'Squiggly',
  'StrikeOut',
  'Stamp',
  'Caret',
  'Ink',
  'Popup',
  'FileAttachment',
  'Sound',
  'Movie',
  'Screen',
  'PrinterMark',
  'TrapNet',
  'Watermark',
  '3D',
  'Redact',
  'RichMedia',
  'Projection',
]);

function withoutAnnots(d: PdfDict): string {
  const copy: PdfDict = { ...d, map: new Map([...d.map].filter(([k]) => k !== 'Annots')) };
  return serialize(copy);
}

function pageFacts(state: PdfState) {
  const pageNo = new Map<number, number>();
  const contentOwner = new Map<number, number>();
  const xobjectOwner = new Map<number, number>();
  const neutral = new Set<number>();
  const form = state.catalog()?.map.get('AcroForm');
  if (isRef(form)) neutral.add(form.num);
  const fields = state.dict(form)?.map.get('Fields');
  if (isRef(fields)) neutral.add(fields.num);
  state.pages().forEach((p, i) => {
    pageNo.set(p.num, i + 1);
    for (const n of refsIn(state, p.dict.map.get('Contents')))
      if (!contentOwner.has(n)) contentOwner.set(n, i + 1);
    const xo = p.resources?.map.get('XObject');
    if (isRef(xo) && !xobjectOwner.has(xo.num)) xobjectOwner.set(xo.num, i + 1);
    const xd = state.dict(xo);
    if (xd)
      for (const v of xd.map.values())
        if (isRef(v) && !xobjectOwner.has(v.num)) xobjectOwner.set(v.num, i + 1);
    const annots = p.dict.map.get('Annots');
    if (isRef(annots)) neutral.add(annots.num);
    const r = p.dict.map.get('Resources');
    if (isRef(r) && !xobjectOwner.has(r.num)) xobjectOwner.set(r.num, i + 1);
  });
  return { pageNo, contentOwner, xobjectOwner, neutral };
}

function classify(
  obj: PdfObject,
  before: PdfState,
  facts: ReturnType<typeof pageFacts>,
  c: RevisionChange,
): void {
  const prev = before.get(obj.num);
  const d = isDict(obj.value) ? obj.value : undefined;
  const type = nameOf(d?.map.get('Type'));
  const subtype = nameOf(d?.map.get('Subtype'));
  if (type === 'XRef' || type === 'ObjStm' || type === 'Catalog') return;
  if (d?.map.has('ByteRange')) {
    if (type === 'DocTimeStamp' || nameOf(d.map.get('SubFilter')) === 'ETSI.RFC3161')
      c.timestamps++;
    else c.signatures++;
    return;
  }
  if (
    type === 'DSS' ||
    type === 'VRI' ||
    (d && (d.map.has('VRI') || d.map.has('OCSPs') || (d.map.has('Certs') && d.map.has('CRLs'))))
  ) {
    c.dss = true;
    return;
  }
  if (type === 'Page' || (d && facts.pageNo.has(obj.num))) {
    if (!prev) {
      c.pagesAdded++;
      return;
    }
    const pd = isDict(prev.value) ? prev.value : undefined;
    if (d && pd && withoutAnnots(d) !== withoutAnnots(pd)) {
      const no = facts.pageNo.get(obj.num);
      const what =
        serialize(d.map.get('Contents')) !== serialize(pd.map.get('Contents'))
          ? 'content replaced'
          : 'page settings or resources changed';
      c.pageContent.push(`Page ${no ?? '(new)'}: ${what}`);
    }
    return;
  }
  if (type === 'Pages') {
    if (
      prev &&
      isDict(prev.value) &&
      serialize(prev.value.map.get('Kids')) !== serialize(d?.map.get('Kids'))
    )
      c.pageContent.push('Pages added, removed or reordered');
    return;
  }
  if (
    subtype === 'Widget' ||
    d?.map.has('FT') ||
    (d?.map.has('T') && (d.map.has('V') || d.map.has('Parent') || d.map.has('Kids')))
  ) {
    c.formFields++;
    return;
  }
  if (d?.map.has('Fields')) return; // the AcroForm dictionary itself
  if (type === 'Annot' || (subtype !== undefined && ANNOT_SUBTYPES.has(subtype))) {
    c.annotations++;
    return;
  }
  if (type === 'Metadata') {
    c.metadata = true;
    return;
  }
  if (prev) {
    const owner = facts.contentOwner.get(obj.num);
    if (owner !== undefined) {
      c.pageContent.push(`Page ${owner}: content stream replaced`);
      return;
    }
    const xo = facts.xobjectOwner.get(obj.num);
    if (xo !== undefined) {
      c.pageContent.push(
        `Page ${xo}: ${subtype === 'Image' ? 'image' : 'resources or graphics'} replaced`,
      );
      return;
    }
    // Annotation appearance streams and fonts are rewritten during form filling and commenting.
    if (subtype === 'Form' || type === 'Font' || type === 'FontDescriptor' || type === 'XObject')
      return;
    // A page's /Annots array or the form's /Fields array, held as its own object.
    if (facts.neutral.has(obj.num)) return;
    // The document information dictionary (Producer, ModDate) is rewritten on most saves.
    if (d && (d.map.has('ModDate') || d.map.has('Producer'))) return;
    c.other++;
  }
  // New objects with no category (appearance streams, fonts, certificate streams) are supporting data.
}

/** Changes in each revision after `signedRevision` (0-based), compared revision by revision. */
export function laterChanges(index: PdfIndex, signedRevision: number): RevisionChange[] {
  const out: RevisionChange[] = [];
  for (let r = signedRevision + 1; r < index.revisions.length; r++) {
    const before = new PdfState(index, r - 1);
    const facts = pageFacts(before);
    const c: RevisionChange = {
      revision: r + 1,
      objects: 0,
      signatures: 0,
      timestamps: 0,
      dss: false,
      formFields: 0,
      annotations: 0,
      pagesAdded: 0,
      pageContent: [],
      metadata: false,
      other: 0,
      unread: 0,
    };
    for (const o of index.objects) {
      if (o.revision !== r) continue;
      c.objects++;
      if (
        o.stream &&
        isDict(o.value) &&
        nameOf(o.value.map.get('Type')) === 'ObjStm' &&
        index.encrypted
      )
        c.unread++;
      classify(o, before, facts, c);
    }
    c.pageContent = [...new Set(c.pageContent)];
    out.push(c);
  }
  return out;
}

export type DocMdpLevel = 1 | 2 | 3;

/** What a certification signature's /P allows after it, and what in `changes` goes beyond that. */
export function docMdpExcess(
  p: DocMdpLevel,
  changes: RevisionChange[],
): { beyond: string[]; unknown: boolean } {
  const beyond = new Set<string>();
  let unknown = false;
  for (const c of changes) {
    if (c.pageContent.length > 0 || c.pagesAdded > 0) beyond.add('page content');
    if (c.annotations > 0 && p < 3) beyond.add('comments and other annotations');
    if (p === 1 && c.signatures > 0) beyond.add('new signatures');
    if (p === 1 && c.formFields > 0) beyond.add('form field values');
    if (c.other > 0) unknown = true;
    if (c.unread > 0) unknown = true;
  }
  return { beyond: [...beyond], unknown };
}
