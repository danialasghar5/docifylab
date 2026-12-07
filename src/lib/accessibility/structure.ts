/**
 * Reads the structure tree (StructTreeRoot > K …) with pdf-lib's object model into a flat list of
 * elements in structure (depth-first) order, resolving role-mapped types to standard ones.
 */
import {
  PDFArray,
  type PDFContext,
  PDFDict,
  PDFName,
  PDFNumber,
  type PDFObject,
  PDFRef,
} from 'pdf-lib';
import { arr, dict, get, name, nameOf, refKey, resolve, text } from './objects.ts';

/** Standard structure types of PDF 1.7 (ISO 32000-1, 14.8.4). */
export const STANDARD_TYPES = new Set([
  'Document',
  'Part',
  'Art',
  'Sect',
  'Div',
  'BlockQuote',
  'Caption',
  'TOC',
  'TOCI',
  'Index',
  'NonStruct',
  'Private',
  'P',
  'H',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'L',
  'LI',
  'Lbl',
  'LBody',
  'Table',
  'TR',
  'TH',
  'TD',
  'THead',
  'TBody',
  'TFoot',
  'Span',
  'Quote',
  'Note',
  'Reference',
  'BibEntry',
  'Code',
  'Link',
  'Annot',
  'Ruby',
  'RB',
  'RT',
  'RP',
  'Warichu',
  'WT',
  'WP',
  'Figure',
  'Formula',
  'Form',
]);

export interface RoleProblem {
  type: string;
  kind: 'unmapped' | 'circular' | 'standard-remapped';
  /** The chain followed, e.g. ["Heading", "Title", "Heading"]. */
  chain: string[];
}

/**
 * The standard type a structure type stands for. Standard types are themselves (PDF/UA forbids
 * remapping them, reported separately). null when the chain ends at a non-standard type or loops.
 */
export function resolveRole(type: string, roleMap: ReadonlyMap<string, string>): string | null {
  const seen = new Set<string>();
  let t = type;
  while (!STANDARD_TYPES.has(t)) {
    if (seen.has(t)) return null;
    seen.add(t);
    const next = roleMap.get(t);
    if (next === undefined) return null;
    t = next;
  }
  return t;
}

export function roleProblems(
  roleMap: ReadonlyMap<string, string>,
  usedTypes: Iterable<string>,
): RoleProblem[] {
  const out: RoleProblem[] = [];
  for (const [from] of roleMap) {
    if (STANDARD_TYPES.has(from))
      out.push({ type: from, kind: 'standard-remapped', chain: [from] });
  }
  const checked = new Set<string>();
  for (const type of usedTypes) {
    if (STANDARD_TYPES.has(type) || checked.has(type)) continue;
    checked.add(type);
    const chain = [type];
    const seen = new Set([type]);
    let t = type;
    let kind: RoleProblem['kind'] | null = null;
    for (;;) {
      const next = roleMap.get(t);
      if (next === undefined) {
        kind = 'unmapped';
        break;
      }
      chain.push(next);
      if (STANDARD_TYPES.has(next)) break;
      if (seen.has(next)) {
        kind = 'circular';
        break;
      }
      seen.add(next);
      t = next;
    }
    if (kind) out.push({ type, kind, chain });
  }
  return out;
}

export interface McRef {
  page: number;
  mcid: number;
}

export interface StructNode {
  /** Index in structure order. */
  index: number;
  /** Type as written (/S). */
  type: string;
  /** Standard type after role mapping; null when it can't be resolved. */
  role: string | null;
  depth: number;
  parent: number | null;
  children: number[];
  /** Page from /Pg (own or inherited), 1-based. */
  page: number | null;
  alt: string | null;
  actualText: string | null;
  /** /ID, for Headers references. */
  id: string | null;
  /** Table attributes found in /A. */
  scope: string | null;
  headers: boolean;
  rowSpan: number;
  colSpan: number;
  /** Marked-content sequences directly in this element, in order. */
  mcids: McRef[];
  /** Annotations (or other objects) referenced through OBJR, as refKey strings. */
  objects: string[];
}

export interface StructureFacts {
  hasRoot: boolean;
  roleMap: Map<string, string>;
  nodes: StructNode[];
  /** Stopped early because the tree was very large or malformed. */
  truncated: boolean;
}

const MAX_NODES = 100_000;
const K = PDFName.of('K');
const PG = PDFName.of('Pg');
const OBJ = PDFName.of('Obj');

function attributes(ctx: PDFContext, el: PDFDict): PDFDict[] {
  const a = get(ctx, el, 'A');
  if (a instanceof PDFDict) return [a];
  if (a instanceof PDFArray) {
    return a
      .asArray()
      .map((x) => resolve(ctx, x))
      .filter((x): x is PDFDict => x instanceof PDFDict);
  }
  return [];
}

export function readStructure(
  ctx: PDFContext,
  catalog: PDFDict,
  pageOf: (ref: PDFRef) => number | null,
): StructureFacts {
  const root = dict(ctx, catalog, 'StructTreeRoot');
  const roleMap = new Map<string, string>();
  const nodes: StructNode[] = [];
  if (!root) return { hasRoot: false, roleMap, nodes, truncated: false };
  const rm = dict(ctx, root, 'RoleMap');
  if (rm) {
    for (const [k, v] of rm.entries()) {
      const to = nameOf(resolve(ctx, v));
      const from = nameOf(k);
      if (from && to) roleMap.set(from, to);
    }
  }
  const visited = new Set<PDFObject>();
  let truncated = false;

  const pageFrom = (d: PDFDict): number | null => {
    const pg = d.get(PG);
    return pg instanceof PDFRef ? pageOf(pg) : null;
  };

  const walkKids = (
    k: PDFObject | undefined,
    parent: StructNode | null,
    depth: number,
    page: number | null,
  ) => {
    if (k === undefined) return;
    const v = resolve(ctx, k);
    if (v === undefined) return;
    if (v instanceof PDFArray) {
      for (const x of v.asArray()) walkKids(x, parent, depth, page);
      return;
    }
    if (v instanceof PDFNumber) {
      if (parent && page !== null) parent.mcids.push({ page, mcid: v.asNumber() });
      return;
    }
    if (!(v instanceof PDFDict)) return;
    if (visited.has(v)) return;
    visited.add(v);
    const t = name(ctx, v, 'Type');
    if (t === 'MCR') {
      const mcid = get(ctx, v, 'MCID');
      const p = pageFrom(v) ?? page;
      if (parent && p !== null && mcid instanceof PDFNumber)
        parent.mcids.push({ page: p, mcid: mcid.asNumber() });
      return;
    }
    if (t === 'OBJR') {
      const obj = v.get(OBJ);
      if (parent && obj instanceof PDFRef) parent.objects.push(refKey(obj));
      return;
    }
    const s = name(ctx, v, 'S');
    if (s === null) return;
    if (nodes.length >= MAX_NODES) {
      truncated = true;
      return;
    }
    let scope: string | null = null;
    let headers = false;
    let rowSpan = 1;
    let colSpan = 1;
    for (const a of attributes(ctx, v)) {
      scope = name(ctx, a, 'Scope') ?? scope;
      if (arr(ctx, a, 'Headers')?.length) headers = true;
      const rs = get(ctx, a, 'RowSpan');
      const cs = get(ctx, a, 'ColSpan');
      if (rs instanceof PDFNumber) rowSpan = rs.asNumber();
      if (cs instanceof PDFNumber) colSpan = cs.asNumber();
    }
    const own = pageFrom(v) ?? page;
    const node: StructNode = {
      index: nodes.length,
      type: s,
      role: resolveRole(s, roleMap),
      depth,
      parent: parent?.index ?? null,
      children: [],
      page: own,
      alt: text(ctx, v, 'Alt'),
      actualText: text(ctx, v, 'ActualText'),
      id: text(ctx, v, 'ID'),
      scope,
      headers,
      rowSpan,
      colSpan,
      mcids: [],
      objects: [],
    };
    nodes.push(node);
    parent?.children.push(node.index);
    walkKids(v.get(K), node, depth + 1, own);
    // An element with no /Pg of its own takes the page of its first content.
    if (node.page === null) {
      node.page = node.mcids[0]?.page ?? nodes[node.children[0] ?? -1]?.page ?? null;
    }
  };

  walkKids(root.get(K), null, 0, null);
  return { hasRoot: true, roleMap, nodes, truncated };
}
