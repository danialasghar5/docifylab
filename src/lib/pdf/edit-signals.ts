/**
 * Edit signals: the pure rules behind "Check if a PDF was edited". Each function takes facts read
 * from the file (revisions, metadata, fonts, glyph and box geometry) and returns signals, each
 * with a strength from the documented rule table (RULES). No pdf.js or pdf-lib here, so every
 * rule is unit-tested directly.
 *
 * Wording: signals describe what the file contains. They never say a file is or isn't original.
 */
import {
  type AnnotationMark,
  COVER_THRESHOLD,
  type Cover,
  type Glyph,
  joinGlyphs,
  OPAQUE_ALPHA,
  type WalkResult,
} from './redaction.ts';
import { area, type Box, colourDistance, overlapRatio } from './redaction-geometry.ts';
import type { XrefKind } from './revisions.ts';

export type Strength = 'strong' | 'check' | 'common';

export const STRENGTH_LABEL: Record<Strength, string> = {
  strong: 'Strong',
  check: 'Worth checking',
  common: 'Common and usually innocent',
};

const RANK: Record<Strength, number> = { strong: 3, check: 2, common: 1 };
export const stronger = (a: Strength, b: Strength): Strength => (RANK[a] >= RANK[b] ? a : b);
export const byStrength = (a: { strength: Strength }, b: { strength: Strength }) =>
  RANK[b.strength] - RANK[a.strength];

/**
 * The rule table, shown on the page as written here. A test checks that the page guide lists
 * exactly these lines, so the guide and the code can't drift apart.
 */
export const RULES: { signal: string; when: string; strength: Strength }[] = [
  {
    signal: 'Later save',
    when: 'a save after the first replaced or added a page content stream, or added a page',
    strength: 'strong',
  },
  {
    signal: 'Later save',
    when: 'a save after the first added or replaced fonts or images, but no page content',
    strength: 'check',
  },
  {
    signal: 'Later save',
    when: 'a save after the first changed only annotations, form field values, signatures, validation data, metadata or document structure',
    strength: 'common',
  },
  {
    signal: 'Signed, then changed',
    when: 'a save after a signature changed page content',
    strength: 'strong',
  },
  {
    signal: 'Signed, then changed',
    when: 'a save after a signature added fonts, images or other objects',
    strength: 'check',
  },
  {
    signal: 'Signed, then changed',
    when: 'saves after a signature only filled form fields, added annotations, signatures or validation data',
    strength: 'common',
  },
  {
    signal: 'Cover and retype',
    when: 'a box in the page colour over existing text, with new text on top, and the page content changed in a later save',
    strength: 'strong',
  },
  {
    signal: 'Cover and retype',
    when: 'the same, all in one save',
    strength: 'check',
  },
  {
    signal: 'Annotation over text',
    when: 'a FreeText or Stamp annotation sits on top of page text',
    strength: 'check',
  },
  {
    signal: 'Font subsets',
    when: 'one page uses the same font as two or more subsets, and one was added in a later save',
    strength: 'strong',
  },
  {
    signal: 'Font subsets',
    when: 'one page uses the same font as two or more subsets',
    strength: 'check',
  },
  {
    signal: 'Font subsets',
    when: 'the same font is embedded as different subsets on different pages only',
    strength: 'common',
  },
  {
    signal: 'Mixed embedding',
    when: 'one page uses embedded and non-embedded versions of the same font family',
    strength: 'check',
  },
  {
    signal: 'Two metadata copies disagree',
    when: 'Producer, Creator or dates differ between the Info dictionary and XMP',
    strength: 'check',
  },
  {
    signal: 'Dates',
    when: 'the modification date is more than a minute after the creation date, or before it',
    strength: 'check',
  },
  {
    signal: 'File ID',
    when: 'the two /ID strings in the trailer differ',
    strength: 'check',
  },
  {
    signal: 'XMP history',
    when: 'a later history entry names different software from the first',
    strength: 'check',
  },
  {
    signal: 'XMP history',
    when: 'history entries from the same software',
    strength: 'common',
  },
  {
    signal: 'Producer and Creator',
    when: 'Producer names different software from Creator',
    strength: 'common',
  },
];

/** The rule table as display lines, the way the page guide prints it. */
export function ruleLines(): string[] {
  return RULES.map((r) => `${r.signal}: ${r.when} → ${STRENGTH_LABEL[r.strength].toLowerCase()}`);
}

export type SignalKind =
  | 'later-save'
  | 'signed-then-changed'
  | 'cover-retype'
  | 'annotation-over-text'
  | 'font-subsets'
  | 'mixed-embedding'
  | 'metadata-mismatch'
  | 'dates'
  | 'file-id'
  | 'xmp-history'
  | 'producer-creator'
  /** Bank statement checker: figures in the transaction table drawn in a font the rest don't use. */
  | 'table-font';

export interface EditSignal {
  kind: SignalKind;
  strength: Strength;
  /** One sentence: what was found. */
  title: string;
  /** What it means and the usual innocent causes. */
  detail: string;
  /** Where in the file it came from. */
  where: string;
  page?: number;
  revision?: number;
}

// ---- revisions ----

export type ChangeKind =
  | 'page-content'
  | 'pages'
  | 'fonts'
  | 'images'
  | 'annotations'
  | 'form-fields'
  | 'signatures'
  | 'metadata'
  | 'structure'
  | 'other';

export const CHANGE_ORDER: ChangeKind[] = [
  'page-content',
  'pages',
  'fonts',
  'images',
  'annotations',
  'form-fields',
  'signatures',
  'metadata',
  'structure',
  'other',
];

export interface ChangedObject {
  num: number;
  /** New object number (true) or a replacement for an object an earlier save wrote (false). */
  added: boolean;
  kind: ChangeKind;
  pages: number[];
  /** Font name, annotation subtype, field name or the like. */
  detail?: string;
}

export interface PageContentChange {
  page: number;
  /** appended: new streams after the old ones; replaced: the page draws different streams. */
  how: 'appended' | 'replaced' | 'new-page';
  /** Content streams the page had before and has after this save. */
  before: number;
  after: number;
}

export interface RevisionSummary {
  index: number;
  start: number;
  end: number;
  xref: XrefKind | 'none';
  fromHeaders: boolean;
  objects: ChangedObject[];
  deleted: number[];
  content: PageContentChange[];
  pagesBefore: number | null;
  pagesAfter: number | null;
  /** Plain lines describing what this save added or replaced, by kind. */
  changes: { kind: ChangeKind; text: string }[];
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function listPages(pages: number[]): string {
  const ps = [...new Set(pages)].sort((a, b) => a - b);
  if (ps.length === 0) return '';
  const shown = ps.slice(0, 10).join(', ');
  return `page${ps.length === 1 ? '' : 's'} ${shown}${ps.length > 10 ? ', …' : ''}`;
}

function countBy(items: string[]): string {
  const m = new Map<string, number>();
  for (const i of items) m.set(i, (m.get(i) ?? 0) + 1);
  return [...m].map(([k, n]) => (n === 1 ? k : `${n} × ${k}`)).join(', ');
}

/** Lines describing a save's changes, in CHANGE_ORDER. */
export function describeChanges(
  objects: readonly ChangedObject[],
  content: readonly PageContentChange[],
  pagesBefore: number | null,
  pagesAfter: number | null,
  deleted: readonly number[],
): { kind: ChangeKind; text: string }[] {
  const out: { kind: ChangeKind; text: string }[] = [];
  const of = (k: ChangeKind) => objects.filter((o) => o.kind === k);
  for (const kind of CHANGE_ORDER) {
    const objs = of(kind);
    let text = '';
    if (kind === 'page-content') {
      const parts = content.map((c) =>
        c.how === 'new-page'
          ? `page ${c.page} is a new page`
          : c.how === 'appended'
            ? `${plural(c.after - c.before, 'new content stream')} drawn on top of page ${c.page}'s ${plural(c.before, 'earlier stream')}`
            : `what page ${c.page} draws was replaced`,
      );
      const unplaced = objs.filter((o) => o.pages.length === 0).length;
      if (unplaced > 0 && parts.length === 0)
        parts.push(`${plural(unplaced, 'drawing stream')} not used by any page`);
      if (parts.length) text = `Page content: ${parts.join('; ')}`;
    } else if (kind === 'pages') {
      const parts: string[] = [];
      const pages = objs.flatMap((o) => o.pages);
      if (pages.length) parts.push(`page settings rewritten for ${listPages(pages)}`);
      if (pagesBefore !== null && pagesAfter !== null && pagesAfter < pagesBefore)
        parts.push(`${plural(pagesBefore - pagesAfter, 'page')} removed`);
      if (parts.length) text = `Pages: ${parts.join('; ')}`;
    } else if (objs.length > 0) {
      const added = objs.filter((o) => o.added).length;
      const how =
        added === objs.length
          ? 'added'
          : added === 0
            ? 'replaced'
            : `${added} added, ${objs.length - added} replaced`;
      const names = objs.map((o) => o.detail).filter((d): d is string => !!d);
      const pages = listPages(objs.flatMap((o) => o.pages));
      const label = {
        fonts: 'Fonts',
        images: 'Images',
        annotations: 'Annotations',
        'form-fields': 'Form fields',
        signatures: 'Signatures and validation data',
        metadata: 'Metadata',
        structure: 'Document structure',
        other: 'Other objects',
        'page-content': '',
        pages: '',
      }[kind];
      const what =
        kind === 'fonts' && names.length
          ? [...new Set(names)].join(', ')
          : kind === 'annotations' && names.length
            ? countBy(names)
            : kind === 'metadata' || kind === 'structure'
              ? [...new Set(names)].join(', ') || plural(objs.length, 'object')
              : kind === 'form-fields' && names.length
                ? `${plural(objs.length, 'field')} (${[...new Set(names)].slice(0, 6).join(', ')})`
                : plural(objs.length, kind === 'images' ? 'image' : 'object');
      text = `${label}: ${what} ${how}${pages && kind !== 'fonts' ? ` on ${pages}` : ''}`;
    }
    if (text) out.push({ kind, text });
  }
  if (deleted.length > 0)
    out.push({
      kind: 'other',
      text: `Deleted: ${plural(deleted.length, 'object')} marked as free`,
    });
  return out;
}

/** Strength of one save after the first, from what it changed (RULES, "Later save"). */
export function revisionStrength(r: RevisionSummary): Strength {
  if (
    r.content.length > 0 ||
    r.objects.some((o) => o.kind === 'page-content' && o.pages.length > 0)
  )
    return 'strong';
  if (r.objects.some((o) => o.kind === 'fonts' || o.kind === 'images')) return 'check';
  return 'common';
}

export function revisionSignals(revisions: readonly RevisionSummary[]): EditSignal[] {
  const out: EditSignal[] = [];
  for (const r of revisions.slice(1)) {
    const strength = revisionStrength(r);
    const changes = r.changes.map((c) => c.text);
    const contentPages = [...new Set(r.content.map((c) => c.page))];
    const title =
      strength === 'strong'
        ? `Save ${r.index} changed what ${listPages(contentPages) || 'a page'} ${contentPages.length > 1 ? 'draw' : 'draws'}.`
        : strength === 'check'
          ? `Save ${r.index} added or replaced fonts or images.`
          : changes.length > 0
            ? `Save ${r.index} changed annotations, form fields, signatures or metadata only.`
            : `Save ${r.index} wrote no objects that were found.`;
    const detail =
      strength === 'strong'
        ? 'The file was saved again after it was first written, and that save changed the drawing instructions of a page. Editors that add or change text save this way; so do some tools that add stamps, headers or page numbers.'
        : strength === 'check'
          ? 'Fonts and images are usually added with text or pictures. Look at the page content of this save and the next.'
          : 'Filling in a form, adding comments, signing and updating properties all save this way.';
    out.push({
      kind: 'later-save',
      strength,
      title,
      detail: changes.length ? `${detail} Changes: ${changes.join('. ')}.` : detail,
      where: `Bytes ${r.start.toLocaleString('en')}–${r.end.toLocaleString('en')} (save ${r.index} of ${revisions.length})`,
      revision: r.index,
      ...(contentPages.length === 1 ? { page: contentPages[0] } : {}),
    });
  }
  return out;
}

// ---- signatures ----

export interface SignatureSummary {
  index: number;
  name: string | null;
  signedAt: string | null;
  timestamp: boolean;
  /** Where the signed bytes end. */
  end: number;
  /** The save this signature closed, if it lines up with one. */
  revision: number | null;
  /** Saves written after it. */
  laterRevisions: number[];
  /** ByteRange runs past the end of the file or doesn't start at 0. */
  malformed: boolean;
}

export function summarizeSignatures(
  spans: readonly {
    byteRange: [number, number, number, number];
    end: number;
    name: string | null;
    signedAt: string | null;
    timestamp: boolean;
  }[],
  revisions: readonly { index: number; start: number; end: number }[],
  fileSize: number,
  /** True when only whitespace follows byte `from` (the signature covers the whole file). */
  onlySpaceAfter: (from: number) => boolean,
): SignatureSummary[] {
  return spans.map((s, i) => {
    const malformed = s.byteRange[0] !== 0 || s.end > fileSize || s.byteRange[2] < s.byteRange[1];
    const rev = revisions.find((r) => Math.abs(r.end - s.end) <= 2);
    const later = onlySpaceAfter(s.end)
      ? []
      : revisions.filter((r) => r.start >= s.end - 2 && r.end > s.end + 2).map((r) => r.index);
    return {
      index: i + 1,
      name: s.name,
      signedAt: s.signedAt,
      timestamp: s.timestamp,
      end: s.end,
      revision: rev?.index ?? null,
      laterRevisions: later,
      malformed,
    };
  });
}

const INNOCENT_AFTER_SIGNING = new Set<ChangeKind>([
  'annotations',
  'form-fields',
  'signatures',
  'metadata',
  'structure',
  'pages',
]);

export function signatureSignals(
  sigs: readonly SignatureSummary[],
  revisions: readonly RevisionSummary[],
): EditSignal[] {
  const out: EditSignal[] = [];
  for (const s of sigs) {
    const who = `${s.timestamp ? 'Document time stamp' : 'Signature'} ${s.index}${s.name ? ` (${s.name})` : ''}`;
    if (s.malformed) {
      out.push({
        kind: 'signed-then-changed',
        strength: 'check',
        title: `${who} has a byte range that doesn't fit this file.`,
        detail:
          'The signed byte range should start at byte 0 and end inside the file. Check the signature itself with Verify PDF signature.',
        where: `/ByteRange of signature ${s.index}`,
      });
      continue;
    }
    if (s.laterRevisions.length === 0) continue;
    const later = revisions.filter((r) => s.laterRevisions.includes(r.index));
    const content = later.some((r) => revisionStrength(r) === 'strong');
    const onlyInnocent = later.every(
      (r) => r.objects.every((o) => INNOCENT_AFTER_SIGNING.has(o.kind)) && r.content.length === 0,
    );
    const strength: Strength = content ? 'strong' : onlyInnocent ? 'common' : 'check';
    const saves = later.map((r) => r.index);
    const changed = later.flatMap((r) => r.changes.map((c) => `save ${r.index}: ${c.text}`));
    out.push({
      kind: 'signed-then-changed',
      strength,
      title: `${who} covers the file up to byte ${s.end.toLocaleString('en')}; ${plural(saves.length, 'later save')} (${saves.join(', ')}) came after it.`,
      detail: `${
        strength === 'strong'
          ? 'A save after signing changed page content, so what you see may differ from what was signed. Open the earlier save to compare.'
          : strength === 'check'
            ? 'A save after signing added objects other than form values, annotations or signatures.'
            : 'Filling in form fields, adding comments, further signatures and validation data (DSS) after signing is normal.'
      } Checking the signature itself (certificate and hash) is a separate step: use Verify PDF signature.${changed.length ? ` Changes: ${changed.join('. ')}.` : ''}`,
      where: `/ByteRange of signature ${s.index}, ends at byte ${s.end.toLocaleString('en')}`,
      revision: saves[0],
    });
  }
  return out;
}

// ---- metadata ----

export interface HistoryEntry {
  action: string | null;
  softwareAgent: string | null;
  when: string | null;
  changed: string | null;
}

export interface XmpSummary {
  producer: string | null;
  creatorTool: string | null;
  createDate: string | null;
  modifyDate: string | null;
  history: HistoryEntry[];
}

export interface MetadataSummary {
  info: {
    producer: string | null;
    creator: string | null;
    /** Raw PDF date strings, e.g. D:20250101120000Z. */
    created: string | null;
    modified: string | null;
  };
  xmp: XmpSummary | null;
  /** Trailer /ID, both strings as hex. */
  id: [string, string] | null;
}

const decodeXml = (s: string) =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(Number.parseInt(h, 16)))
    .replace(/&amp;/g, '&')
    .trim();

/** A property in attribute (`pdf:Producer="…"`) or element form (`<pdf:Producer>…</…>`). */
function xmpProp(xml: string, name: string): string | null {
  const esc = name.replace(':', '\\:');
  const attr = new RegExp(`${esc}\\s*=\\s*"([^"]*)"|${esc}\\s*=\\s*'([^']*)'`).exec(xml);
  if (attr) return decodeXml(attr[1] ?? attr[2] ?? '') || null;
  const el = new RegExp(`<${esc}(?:\\s[^>]*)?>([\\s\\S]*?)</${esc}>`).exec(xml);
  if (!el) return null;
  // Language alternatives: take the first rdf:li.
  const inner = el[1] ?? '';
  const li = /<rdf:li[^>]*>([\s\S]*?)<\/rdf:li>/.exec(inner);
  return decodeXml(li ? (li[1] ?? '') : inner.replace(/<[^>]+>/g, '')) || null;
}

export function parseXmp(xml: string): XmpSummary {
  const history: HistoryEntry[] = [];
  const hist = /<xmpMM:History[^>]*>([\s\S]*?)<\/xmpMM:History>/.exec(xml)?.[1] ?? '';
  for (const m of hist.matchAll(/<rdf:li\b([^>]*?)(?:\/>|>([\s\S]*?)<\/rdf:li>)/g)) {
    const chunk = `${m[1] ?? ''} ${m[2] ?? ''}`;
    history.push({
      action: xmpProp(chunk, 'stEvt:action'),
      softwareAgent: xmpProp(chunk, 'stEvt:softwareAgent'),
      when: xmpProp(chunk, 'stEvt:when'),
      changed: xmpProp(chunk, 'stEvt:changed'),
    });
  }
  return {
    producer: xmpProp(xml, 'pdf:Producer'),
    creatorTool: xmpProp(xml, 'xmp:CreatorTool'),
    createDate: xmpProp(xml, 'xmp:CreateDate'),
    modifyDate: xmpProp(xml, 'xmp:ModifyDate'),
    history,
  };
}

/** PDF date (D:YYYYMMDDHHmmSS+HH'mm') or ISO 8601 → epoch ms; null when unreadable. */
export function parseAnyDate(raw: string | null): number | null {
  if (!raw) return null;
  const pdf =
    /^(?:D:)?(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?\s*([Zz+-])?(\d{2})?'?(\d{2})?'?/.exec(
      raw.trim(),
    );
  if (pdf && !raw.includes('-', 4)) {
    const [, y, mo = '01', d = '01', h = '00', mi = '00', s = '00', sign, oh = '00', om = '00'] =
      pdf;
    const utc = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s));
    const off =
      sign === '+' || sign === '-' ? (Number(oh) * 60 + Number(om)) * (sign === '+' ? 1 : -1) : 0;
    return Number.isNaN(utc) ? null : utc - off * 60_000;
  }
  // ISO 8601. Without a zone, read it as UTC so results don't depend on this device's zone.
  const iso =
    /[zZ]|[+-]\d{2}:?\d{2}$/.test(raw.trim()) || raw.length <= 10 ? raw.trim() : `${raw.trim()}Z`;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : t;
}

/** "2 days 3 hours", "5 minutes", "40 seconds". */
export function formatGap(ms: number): string {
  const s = Math.round(Math.abs(ms) / 1000);
  const units: [number, string][] = [
    [86_400 * 365, 'year'],
    [86_400, 'day'],
    [3_600, 'hour'],
    [60, 'minute'],
    [1, 'second'],
  ];
  const parts: string[] = [];
  let rest = s;
  for (const [size, name] of units) {
    const n = Math.floor(rest / size);
    if (n > 0) parts.push(plural(n, name));
    rest -= n * size;
    if (parts.length === 3) break;
  }
  return parts.length ? parts.join(' ') : '0 seconds';
}

/** UTC display of a date: 2025-03-04 09:15 UTC. */
export function showDate(ms: number): string {
  return `${new Date(ms).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}

const sameTool = (a: string, b: string) =>
  a.trim().replace(/\s+/g, ' ').toLowerCase() === b.trim().replace(/\s+/g, ' ').toLowerCase();

/** Gaps up to this long count as the same moment (writers round and set dates a little apart). */
export const SAME_TIME_MS = 60_000;

export function metadataSignals(m: MetadataSummary): EditSignal[] {
  const out: EditSignal[] = [];
  const { info, xmp } = m;

  if (info.producer && xmp?.producer && !sameTool(info.producer, xmp.producer)) {
    out.push({
      kind: 'metadata-mismatch',
      strength: 'check',
      title: `The document properties say it was last written by “${info.producer}”, but the XMP metadata says “${xmp.producer}”.`,
      detail:
        'A PDF keeps two copies of this information. When they disagree, a program updated one copy and not the other, which usually means the file was saved again by a different program.',
      where: 'Info dictionary /Producer and XMP pdf:Producer',
    });
  }
  if (info.creator && xmp?.creatorTool && !sameTool(info.creator, xmp.creatorTool)) {
    out.push({
      kind: 'metadata-mismatch',
      strength: 'check',
      title: `The document properties say it was created with “${info.creator}”, but the XMP metadata says “${xmp.creatorTool}”.`,
      detail: 'The two copies of the creating program disagree, so one was rewritten.',
      where: 'Info dictionary /Creator and XMP xmp:CreatorTool',
    });
  }

  const created = parseAnyDate(info.created);
  const modified = parseAnyDate(info.modified);
  if (created !== null && modified !== null) {
    const gap = modified - created;
    if (gap > SAME_TIME_MS) {
      out.push({
        kind: 'dates',
        strength: 'check',
        title: `The modification date is ${formatGap(gap)} after the creation date (created ${showDate(created)}, modified ${showDate(modified)}).`,
        detail:
          'Something saved the file after it was made. That can be an edit, or an innocent re-save: opening and saving in a viewer, compressing, signing, or filling in a form.',
        where: 'Info dictionary /CreationDate and /ModDate',
      });
    } else if (gap < -SAME_TIME_MS) {
      out.push({
        kind: 'dates',
        strength: 'check',
        title: `The modification date is ${formatGap(gap)} before the creation date.`,
        detail:
          'A file can’t be changed before it was made, so one of the dates was set by hand or by a program with a wrong clock.',
        where: 'Info dictionary /CreationDate and /ModDate',
      });
    }
  }
  if (xmp) {
    const pairs: [string, string | null, string | null, string][] = [
      ['creation', info.created, xmp.createDate, '/CreationDate and xmp:CreateDate'],
      ['modification', info.modified, xmp.modifyDate, '/ModDate and xmp:ModifyDate'],
    ];
    for (const [label, a, b, where] of pairs) {
      const x = parseAnyDate(a);
      const y = parseAnyDate(b);
      if (x !== null && y !== null && Math.abs(x - y) > SAME_TIME_MS) {
        out.push({
          kind: 'metadata-mismatch',
          strength: 'check',
          title: `The ${label} dates disagree: ${showDate(x)} in the document properties, ${showDate(y)} in the XMP metadata (${formatGap(x - y)} apart).`,
          detail: 'One copy of the date was updated and the other was not.',
          where: `Info dictionary ${where.split(' and ')[0]} and XMP ${where.split(' and ')[1]}`,
        });
      }
    }
    const h = xmp.history;
    if (h.length > 0) {
      const first = h[0]?.softwareAgent ?? null;
      const other = h
        .slice(1)
        .find((e) => e.softwareAgent && first && !sameTool(e.softwareAgent, first));
      const lines = h.map(
        (e) =>
          `${e.action ?? 'event'}${e.softwareAgent ? ` by ${e.softwareAgent}` : ''}${e.when ? ` at ${e.when}` : ''}`,
      );
      out.push({
        kind: 'xmp-history',
        strength: other ? 'check' : 'common',
        title: other
          ? `The XMP history lists ${plural(h.length, 'event')}, and a later one names different software (“${other.softwareAgent}”) from the first (“${first}”).`
          : `The XMP history lists ${plural(h.length, 'event')}.`,
        detail: `Programs that keep this history add an entry each time they save or convert the file. Entries: ${lines.join('; ')}.`,
        where: 'XMP xmpMM:History',
      });
    }
  }

  if (m.id && m.id[0].toLowerCase() !== m.id[1].toLowerCase()) {
    out.push({
      kind: 'file-id',
      strength: 'check',
      title: 'The two file ID strings differ.',
      detail:
        'Under the PDF specification, the first ID stays the same for the life of a document and the second changes when the file is updated. Different values mean it was most likely saved again after it was first made. Some programs write two different values from the start.',
      where: `Trailer /ID [<${m.id[0].slice(0, 16)}${m.id[0].length > 16 ? '…' : ''}> <${m.id[1].slice(0, 16)}${m.id[1].length > 16 ? '…' : ''}>]`,
    });
  }

  const producer = info.producer ?? xmp?.producer ?? null;
  const creator = info.creator ?? xmp?.creatorTool ?? null;
  if (producer && creator && !sameTool(producer, creator)) {
    out.push({
      kind: 'producer-creator',
      strength: 'common',
      title: `Producer says it was last written by “${producer}”, but the document was created with “${creator}”.`,
      detail:
        'Very common: the program you write in (Creator) often hands the document to a separate PDF writer (Producer). It also happens when a file is opened and saved in another program.',
      where: info.producer
        ? 'Info dictionary /Producer and /Creator'
        : 'XMP pdf:Producer and xmp:CreatorTool',
    });
  }
  return out;
}

// ---- fonts ----

export interface PageFont {
  page: number;
  name: string;
  embedded: boolean;
  /** Object number of the font dictionary, when indirect. */
  ref: number | null;
}

const SUBSET = /^([A-Z]{6})\+(.+)$/;

/** Family for comparing embedded and non-embedded fonts: "Arial,Bold" and "ArialMT" → "Arial". */
export function fontFamily(name: string): string {
  const base = SUBSET.exec(name)?.[2] ?? name;
  return base
    .replace(/[,-].*$/, '')
    .replace(/(PS)?MT$/, '')
    .toLowerCase();
}

export function fontSignals(
  fonts: readonly PageFont[],
  addedIn: ReadonlyMap<number, number>,
): EditSignal[] {
  const out: EditSignal[] = [];
  const pages = [...new Set(fonts.map((f) => f.page))].sort((a, b) => a - b);
  /** base font → prefixes seen on any page */
  const docPrefixes = new Map<string, Set<string>>();
  const flaggedBases = new Set<string>();
  for (const p of pages) {
    const onPage = fonts.filter((f) => f.page === p);
    const byBase = new Map<string, PageFont[]>();
    for (const f of onPage) {
      const m = SUBSET.exec(f.name);
      if (!m) continue;
      const base = m[2] as string;
      byBase.set(base, [...(byBase.get(base) ?? []), f]);
      docPrefixes.set(base, (docPrefixes.get(base) ?? new Set()).add(m[1] as string));
    }
    for (const [base, list] of byBase) {
      const names = [...new Set(list.map((f) => f.name))];
      if (names.length < 2) continue;
      flaggedBases.add(base);
      const later = list
        .map((f) => (f.ref !== null ? addedIn.get(f.ref) : undefined))
        .filter((r): r is number => r !== undefined && r > 1);
      out.push({
        kind: 'font-subsets',
        strength: later.length ? 'strong' : 'check',
        title: `Page ${p} uses ${base} as ${names.length} separate subsets: ${names.join(', ')}.`,
        detail: `${
          later.length ? `One of them was added in save ${Math.min(...later)}. ` : ''
        }A program normally embeds one subset of a font per document. A second subset of the same font on one page is typical when text was inserted later with an editor; some converters and merged documents do it too.`,
        where: `Page ${p} font resources`,
        page: p,
      });
    }
    const byFamily = new Map<string, PageFont[]>();
    for (const f of onPage)
      byFamily.set(fontFamily(f.name), [...(byFamily.get(fontFamily(f.name)) ?? []), f]);
    for (const [, list] of byFamily) {
      const emb = [...new Set(list.filter((f) => f.embedded).map((f) => f.name))];
      const not = [...new Set(list.filter((f) => !f.embedded).map((f) => f.name))];
      if (emb.length === 0 || not.length === 0) continue;
      out.push({
        kind: 'mixed-embedding',
        strength: 'check',
        title: `Page ${p} mixes embedded and non-embedded versions of the same font: embedded ${emb.join(', ')}; not embedded ${not.join(', ')}.`,
        detail:
          'The program that made the page embeds its fonts. A font of the same family that isn’t embedded is often how an editor adds text when it doesn’t have the original font.',
        where: `Page ${p} font resources`,
        page: p,
      });
    }
  }
  for (const [base, prefixes] of docPrefixes) {
    if (prefixes.size < 2 || flaggedBases.has(base)) continue;
    out.push({
      kind: 'font-subsets',
      strength: 'common',
      title: `${base} is embedded as ${prefixes.size} different subsets on different pages.`,
      detail:
        'Usual in documents merged from several files, or made by programs that embed fonts page by page. No page uses two of them.',
      where: 'Font resources across pages',
    });
  }
  return out;
}

// ---- cover and retype, annotations over text ----

export interface RetypeFinding {
  page: number;
  rect: { x: number; y: number; width: number; height: number };
  colour: string | null;
  /** Text drawn before the box, now under it. */
  hidden: string;
  /** Text drawn after the box, on top of it. */
  drawn: string;
}

const isBlank = (g: Glyph) => g.str.trim() === '';
const round1 = (n: number) => Math.round(n * 10) / 10;
const rectOf = (b: Box) => ({
  x: round1(b.x0),
  y: round1(b.y0),
  width: round1(b.x1 - b.x0),
  height: round1(b.y1 - b.y0),
});

/**
 * Boxes in the page's background colour drawn over text that was already there, with new text
 * drawn on top: what "white-out and type over it" leaves in a PDF. Reuses the redaction check's
 * operator walk, so glyph and box boxes and paint order are the same as there.
 */
export function coverAndRetype(
  page: number,
  size: { width: number; height: number },
  walk: WalkResult,
): RetypeFinding[] {
  const pageArea = size.width * size.height;
  const opaque = (c: Cover) => c.alpha >= OPAQUE_ALPHA && c.blend === 'source-over';
  const text = walk.glyphs.filter((g) => !isBlank(g) && !g.invisible);
  const out: RetypeFinding[] = [];
  for (const c of walk.covers) {
    if (c.kind !== 'box' || c.annotation !== undefined || !opaque(c) || c.fillRatio < 0.85)
      continue;
    const w = c.box.x1 - c.box.x0;
    const h = c.box.y1 - c.box.y0;
    if (w < 3 || h < 3 || area(c.box) >= 0.5 * pageArea) continue;
    // The page colour behind it: a page-sized opaque box drawn earlier, else white paper.
    let backdrop = '#ffffff';
    let backdropOrder = -1;
    for (const b of walk.covers) {
      if (
        b.kind === 'box' &&
        opaque(b) &&
        b.order < c.order &&
        b.order > backdropOrder &&
        area(b.box) >= 0.85 * pageArea
      ) {
        backdrop = b.colour ?? backdrop;
        backdropOrder = b.order;
      }
    }
    if (colourDistance(c.colour, backdrop) > 0.08) continue;
    const under = text.filter(
      (g) => g.order < c.order && overlapRatio(g.box, c.box) >= COVER_THRESHOLD,
    );
    const over = text.filter(
      (g) => g.order > c.order && overlapRatio(g.box, c.box) >= COVER_THRESHOLD,
    );
    if (under.length === 0 || over.length === 0) continue;
    out.push({
      page,
      rect: rectOf(c.box),
      colour: c.colour,
      hidden: joinGlyphs(under),
      drawn: joinGlyphs(over),
    });
  }
  return out;
}

export interface AnnotationOverText {
  page: number;
  subtype: string;
  rect: { x: number; y: number; width: number; height: number };
  /** Page text under the annotation. */
  under: string;
  /** The annotation's own text (/Contents), when it has some. */
  contents: string | null;
}

/** FreeText and Stamp annotations placed on top of page text. */
export function annotationsOverText(
  page: number,
  glyphs: readonly Glyph[],
  marks: readonly (AnnotationMark & { contents?: string | null })[],
): AnnotationOverText[] {
  const out: AnnotationOverText[] = [];
  for (const a of marks) {
    if (a.subtype !== 'FreeText' && a.subtype !== 'Stamp') continue;
    const under = glyphs.filter(
      (g) => !isBlank(g) && !g.invisible && overlapRatio(g.box, a.box) >= COVER_THRESHOLD,
    );
    if (under.length === 0) continue;
    out.push({
      page,
      subtype: a.subtype,
      rect: rectOf(a.box),
      under: joinGlyphs(under),
      contents: a.contents?.trim() || null,
    });
  }
  return out;
}

const quote = (s: string, max = 80) => {
  const one = s.replace(/\s+/g, ' ').trim();
  return `“${one.length > max ? `${one.slice(0, max - 1)}…` : one}”`;
};

export function retypeSignals(
  found: readonly RetypeFinding[],
  contentChangedOn: ReadonlyMap<number, number>,
): EditSignal[] {
  return found.map((f) => {
    const save = contentChangedOn.get(f.page);
    return {
      kind: 'cover-retype' as const,
      strength: save ? ('strong' as const) : ('check' as const),
      title: `On page ${f.page}, a ${f.colour === '#ffffff' ? 'white' : `${f.colour ?? 'page-coloured'}`} box covers the text ${quote(f.hidden)}, and ${quote(f.drawn)} is drawn on top of it.`,
      detail: `${
        save ? `Page ${f.page}'s content was changed in save ${save}. ` : ''
      }Covering text with a box in the page colour and typing over it is how a value is changed without an editor that can edit text. Templates and form generators sometimes do the same when they blank out a placeholder.`,
      where: `Page ${f.page}, box at x ${f.rect.x}, y ${f.rect.y} (${f.rect.width} × ${f.rect.height} pt, from the top left)`,
      page: f.page,
      ...(save ? { revision: save } : {}),
    };
  });
}

export function annotationSignals(found: readonly AnnotationOverText[]): EditSignal[] {
  return found.map((a) => ({
    kind: 'annotation-over-text' as const,
    strength: 'check' as const,
    title: `On page ${a.page}, a ${a.subtype} annotation${a.contents ? ` reading ${quote(a.contents)}` : ''} sits on top of the page text ${quote(a.under)}.`,
    detail:
      'Text added as an annotation can look exactly like page text. Annotations are how comments and stamps are added, so this is often harmless; check whether it changes a value on the page.',
    where: `Page ${a.page}, ${a.subtype} annotation at x ${a.rect.x}, y ${a.rect.y} (${a.rect.width} × ${a.rect.height} pt)`,
    page: a.page,
  }));
}
