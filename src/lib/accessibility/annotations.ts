/**
 * Annotation facts (links, form fields, comments) read with pdf-lib, and the checks on them:
 * each annotation's structure element (through OBJR), its description, form field tooltips and
 * the page tab order.
 */
import { type PDFContext, PDFDict, type PDFPage, PDFRef } from 'pdf-lib';
import { dict, has, name, num, refKey, text } from './objects.ts';
import type { StructNode } from './structure.ts';
import type { CheckResult } from './types.ts';

export interface AnnotFacts {
  page: number;
  subtype: string;
  /** Hidden flag (bit 2) set. */
  hidden: boolean;
  /** refKey of the annotation object, or null when it's a direct object. */
  ref: string | null;
  contents: string | null;
  /** Widgets: /TU on the widget or an ancestor field. */
  tooltip: string | null;
  /** Widgets: field name, for listing. */
  field: string | null;
}

export interface PageAnnotFacts {
  page: number;
  tabs: string | null;
  annots: AnnotFacts[];
}

export function readAnnotations(ctx: PDFContext, pages: PDFPage[]): PageAnnotFacts[] {
  return pages.map((p, i) => {
    const node = p.node;
    const raw = node.Annots()?.asArray() ?? [];
    const annots: AnnotFacts[] = [];
    for (const a of raw) {
      const d = a instanceof PDFRef ? ctx.lookup(a) : a;
      if (!(d instanceof PDFDict)) continue;
      const subtype = name(ctx, d, 'Subtype') ?? '';
      let tooltip: string | null = null;
      let field: string | null = null;
      if (subtype === 'Widget') {
        const seen = new Set<PDFDict>();
        for (let f: PDFDict | undefined = d; f && !seen.has(f); f = dict(ctx, f, 'Parent')) {
          seen.add(f);
          tooltip ??= text(ctx, f, 'TU');
          field ??= text(ctx, f, 'T');
        }
      }
      annots.push({
        page: i + 1,
        subtype,
        hidden: ((num(ctx, d, 'F') ?? 0) & 2) !== 0,
        ref: a instanceof PDFRef ? refKey(a) : null,
        contents: text(ctx, d, 'Contents'),
        tooltip,
        field,
      });
    }
    const tabs = has(node, 'Tabs') ? name(ctx, node, 'Tabs') : null;
    return { page: i + 1, tabs, annots };
  });
}

const blank = (s: string | null) => s === null || s.trim() === '';
/** "The link is" / "All 3 links are". */
const allOf = (n: number, one: string, many: string) =>
  n === 1 ? `The ${one}` : `All ${n} ${many}`;
const LIST_MAX = 50;

function result(
  bad: { page: number; label: string }[],
  total: number,
  noun: string,
  failText: (n: number) => string,
  passText: string,
  outcome: 'failed' | 'review' = 'failed',
): CheckResult {
  if (total === 0)
    return { result: 'na', detail: `No ${noun} in the document.`, pages: [], count: 0, items: [] };
  if (bad.length === 0)
    return { result: 'passed', detail: passText, pages: [], count: 0, items: [] };
  const pages = [...new Set(bad.map((b) => b.page))].sort((a, b) => a - b);
  return {
    result: outcome,
    detail: failText(bad.length),
    pages,
    count: bad.length,
    items: bad.slice(0, LIST_MAX).map((b) => `Page ${b.page}: ${b.label}`),
  };
}

/** Annotation subtypes that are never content: popups belong to their parent, printer marks are artifacts. */
const SKIP = new Set(['Popup', 'PrinterMark']);

export function checkAnnotations(
  pages: PageAnnotFacts[],
  nodes: StructNode[],
  tagged: boolean,
): Record<string, CheckResult> {
  const owner = new Map<string, StructNode>();
  for (const n of nodes) for (const o of n.objects) owner.set(o, n);
  const all = pages.flatMap((p) => p.annots).filter((a) => !SKIP.has(a.subtype));
  const visible = all.filter((a) => !a.hidden);
  const links = visible.filter((a) => a.subtype === 'Link');
  const widgets = visible.filter((a) => a.subtype === 'Widget');
  const others = visible.filter((a) => a.subtype !== 'Link' && a.subtype !== 'Widget');
  const roleOf = (a: AnnotFacts) => (a.ref ? (owner.get(a.ref)?.role ?? null) : null);
  const label = (a: AnnotFacts) =>
    a.subtype === 'Widget'
      ? `form field${a.field ? ` “${a.field}”` : ''}`
      : `${a.subtype} annotation`;
  const out: Record<string, CheckResult> = {};
  const untaggedNote = tagged ? '' : ' The document has no tags at all.';

  out['link-tagged'] = result(
    links
      .filter((a) => roleOf(a) !== 'Link')
      .map((a) => ({
        page: a.page,
        label:
          a.ref && owner.has(a.ref)
            ? `link inside a ${owner.get(a.ref)?.type} tag, not Link`
            : 'link not in the structure tree',
      })),
    links.length,
    'links',
    (n) =>
      `${n} of ${links.length} link${links.length === 1 ? '' : 's'} ${n === 1 ? 'is' : 'are'} not inside a Link tag, so a screen reader can’t announce ${n === 1 ? 'it' : 'them'} with the link text.${untaggedNote}`,
    `${allOf(links.length, 'link is', 'links are')} inside Link tags.`,
  );
  out['link-alt'] = result(
    links
      .filter((a) => blank(a.contents))
      .map((a) => ({ page: a.page, label: 'link with no description (Contents)' })),
    links.length,
    'links',
    (n) =>
      `${n} of ${links.length} link${links.length === 1 ? '' : 's'} ${n === 1 ? 'has' : 'have'} no description in Contents.`,
    `${allOf(links.length, 'link has a description', 'links have descriptions')}.`,
  );
  out['annot-tagged'] = result(
    others
      .filter((a) => roleOf(a) !== 'Annot')
      .map((a) => ({ page: a.page, label: `${label(a)} not inside an Annot tag` })),
    others.length,
    'other annotations (comments, stamps, drawings)',
    (n) => `${n} annotation${n === 1 ? ' is' : 's are'} not inside an Annot tag.${untaggedNote}`,
    `${allOf(others.length, 'annotation is', 'other annotations are')} inside Annot tags.`,
  );
  out['annot-alt'] = result(
    others
      .filter((a) => blank(a.contents) && blank(a.ref ? (owner.get(a.ref)?.alt ?? null) : null))
      .map((a) => ({ page: a.page, label: `${label(a)} with no description` })),
    others.length,
    'other annotations (comments, stamps, drawings)',
    (n) =>
      `${n} annotation${n === 1 ? ' has' : 's have'} neither comment text (Contents) nor alternate text on its tag.`,
    `${allOf(others.length, 'annotation has a description', 'other annotations have descriptions')}.`,
  );
  out['widget-tagged'] = result(
    widgets
      .filter((a) => roleOf(a) !== 'Form')
      .map((a) => ({ page: a.page, label: `${label(a)} not inside a Form tag` })),
    widgets.length,
    'form fields',
    (n) =>
      `${n} of ${widgets.length} form field${widgets.length === 1 ? '' : 's'} ${n === 1 ? 'is' : 'are'} not inside a Form tag.${untaggedNote}`,
    `${allOf(widgets.length, 'form field is', 'form fields are')} inside Form tags.`,
  );
  out['widget-tu'] = result(
    widgets
      .filter((a) => blank(a.tooltip) && blank(a.ref ? (owner.get(a.ref)?.alt ?? null) : null))
      .map((a) => ({ page: a.page, label: `${label(a)} with no tooltip (TU)` })),
    widgets.length,
    'form fields',
    (n) =>
      `${n} of ${widgets.length} form field${widgets.length === 1 ? '' : 's'} ${n === 1 ? 'has' : 'have'} no tooltip, so a screen reader has no name to announce.`,
    `${allOf(widgets.length, 'form field has a tooltip', 'form fields have tooltips')}.`,
  );
  const withAnnots = pages.filter((p) => p.annots.some((a) => !SKIP.has(a.subtype)));
  out['tab-order'] = result(
    withAnnots
      .filter((p) => p.tabs !== 'S')
      .map((p) => ({
        page: p.page,
        label: p.tabs === null ? 'no tab order set' : `tab order is ${p.tabs}, not structure (S)`,
      })),
    withAnnots.length,
    'pages with links, fields or other annotations',
    (n) =>
      `${n} page${n === 1 ? '' : 's'} with links or fields ${n === 1 ? 'doesn’t' : 'don’t'} set the tab order to follow the structure (/Tabs /S).`,
    `${allOf(withAnnots.length, 'page with annotations uses', 'pages with annotations use')} the structure for tab order.`,
  );
  return out;
}
