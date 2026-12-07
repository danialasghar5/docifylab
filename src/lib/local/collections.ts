/**
 * Reference collections: named CSL-JSON lists kept on the device. Adding to a collection skips
 * entries it already has (same DOI, else same normalised title and year) and gives every entry an
 * id unique within the collection. Pure apart from the citation-js calls for BibTeX.
 */
import {
  assertRecordSize,
  CAPS,
  type CollectionRecord,
  type CslRecordItem,
  LocalLimitError,
  newId,
  SCHEMA,
} from './records';
import { checkCslItem, NAME_MAX } from './validate';

export function normaliseDoi(doi: unknown): string | null {
  if (typeof doi !== 'string') return null;
  let s = doi.trim();
  try {
    s = decodeURIComponent(s);
  } catch {
    // Not URL-encoded; use as written.
  }
  const m = /10\.\d{4,9}\/\S+/i.exec(s);
  return m ? m[0].replace(/[.,;]+$/, '').toLowerCase() : null;
}

export function normaliseTitle(title: unknown): string {
  if (typeof title !== 'string') return '';
  return title
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/<[^>]+>/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function year(item: CslRecordItem): string {
  const issued = item.issued as
    | { 'date-parts'?: unknown[][]; raw?: string; literal?: string }
    | undefined;
  const y = issued?.['date-parts']?.[0]?.[0];
  if (typeof y === 'number' || (typeof y === 'string' && y !== '')) return String(y);
  const m = /\d{4}/.exec(issued?.raw ?? issued?.literal ?? '');
  return m ? m[0] : '';
}

/** What makes two entries the same work: the DOI, else title and year. Null when neither is known. */
export function entryKey(item: CslRecordItem): string | null {
  const doi = normaliseDoi(item.DOI);
  if (doi) return `doi:${doi}`;
  const t = normaliseTitle(item.title);
  return t ? `title:${t}|${year(item)}` : null;
}

/** True when the entries describe the same work. */
export function sameEntry(a: CslRecordItem, b: CslRecordItem): boolean {
  const da = normaliseDoi(a.DOI);
  const db = normaliseDoi(b.DOI);
  if (da && db) return da === db;
  const ta = normaliseTitle(a.title);
  return ta !== '' && ta === normaliseTitle(b.title) && year(a) === year(b);
}

export interface CslMerge {
  items: CslRecordItem[];
  added: number;
  duplicates: number;
}

/** Appends incoming entries that aren't already present; ids are renumbered when they clash. */
export function mergeCsl(
  existing: readonly CslRecordItem[],
  incoming: readonly CslRecordItem[],
): CslMerge {
  const items = [...existing];
  const ids = new Set(items.map((i) => i.id));
  let added = 0;
  let duplicates = 0;
  let n = items.length;
  for (const raw of incoming) {
    if (items.some((x) => sameEntry(x, raw))) {
      duplicates++;
      continue;
    }
    let id = raw.id;
    while (!id || ids.has(id)) id = `item${++n}`;
    ids.add(id);
    items.push({ ...raw, id });
    added++;
  }
  return { items, added, duplicates };
}

export function cleanCollectionName(raw: string): string {
  const n = raw.replace(/\s+/g, ' ').trim();
  if (n === '') throw new LocalLimitError('Type a name for the collection first.');
  if (n.length > NAME_MAX.collection)
    throw new LocalLimitError(`Use a name of ${NAME_MAX.collection} characters or fewer.`);
  return n;
}

/** Plain CSL-JSON copies of the items (drops citation-js internals and anything not JSON). */
export function toCslRecords(items: readonly unknown[]): CslRecordItem[] {
  const out: CslRecordItem[] = [];
  items.forEach((it, i) => {
    const c = checkCslItem(JSON.parse(JSON.stringify(it ?? null)));
    if (c.ok) out.push(c.value);
    else if (it && typeof it === 'object') {
      // An item without an id (or with a numeric one) still gets in, with a fresh id.
      const fixed = checkCslItem({ ...JSON.parse(JSON.stringify(it)), id: `item${i + 1}` });
      if (fixed.ok) out.push(fixed.value);
    }
  });
  return out;
}

export function newCollection(
  name: string,
  items: readonly CslRecordItem[],
  existingCount: number,
  now = new Date(),
): CollectionRecord {
  if (existingCount >= CAPS.collections)
    throw new LocalLimitError(
      `This device already keeps ${CAPS.collections} collections, the most it can. Delete one on the Saved on this device page first.`,
    );
  const rec: CollectionRecord = {
    schema: SCHEMA,
    id: newId(),
    name: cleanCollectionName(name),
    csl_json: mergeCsl([], items).items,
    updated_at: now.toISOString(),
  };
  assertRecordSize(rec, 'collection');
  return rec;
}

/** The collection with the new entries added (duplicates skipped). Throws LocalLimitError over 64 KB. */
export function addToCollection(
  c: CollectionRecord,
  items: readonly CslRecordItem[],
  now = new Date(),
) {
  const m = mergeCsl(c.csl_json, items);
  const rec: CollectionRecord = {
    ...c,
    csl_json: m.items,
    updated_at: m.added ? now.toISOString() : c.updated_at,
  };
  assertRecordSize(rec, 'collection');
  return { collection: rec, added: m.added, duplicates: m.duplicates };
}

export function renameCollection(
  c: CollectionRecord,
  name: string,
  now = new Date(),
): CollectionRecord {
  return { ...c, name: cleanCollectionName(name), updated_at: now.toISOString() };
}

/** Collections by name, case-insensitively. */
export function findCollectionByName(
  list: readonly CollectionRecord[],
  name: string,
): CollectionRecord | undefined {
  const k = name.replace(/\s+/g, ' ').trim().toLowerCase();
  return list.find((c) => c.name.toLowerCase() === k);
}

// ---------------------------------------------------------------- files

/** A safe download name, e.g. "Thesis chapter 2.bib". */
export function collectionFileName(c: Pick<CollectionRecord, 'name'>, ext: 'json' | 'bib'): string {
  const base = c.name.replace(/[\\/:*?"<>|]+/g, '-').trim() || 'collection';
  return `${base}.${ext}`;
}

export const collectionJson = (c: CollectionRecord) => `${JSON.stringify(c.csl_json, null, 2)}\n`;

/**
 * Reads a .bib file or a CSL-JSON file (an array, or one item) into CSL items. Throws a plain
 * message when the file can't be read. BibTeX goes through citation-js with its type forced, so
 * nothing in the file is ever treated as a URL to fetch.
 */
export async function parseReferenceFile(text: string, fileName = ''): Promise<CslRecordItem[]> {
  const trimmed = text.trim();
  if (trimmed === '') throw new Error('This file is empty.');
  const looksJson = /\.json$/i.test(fileName) || trimmed.startsWith('[') || trimmed.startsWith('{');
  if (looksJson) {
    let raw: unknown;
    try {
      raw = JSON.parse(trimmed);
    } catch {
      throw new Error('This file isn’t valid JSON.');
    }
    const list = Array.isArray(raw) ? raw : [raw];
    const items = toCslRecords(list);
    if (items.length === 0) throw new Error('No CSL-JSON references were found in this file.');
    return items;
  }
  if (!trimmed.includes('@'))
    throw new Error('This doesn’t look like a BibTeX (.bib) or CSL-JSON file.');
  const { Cite } = await import('@citation-js/core');
  await import('@citation-js/plugin-bibtex');
  let data: unknown[];
  try {
    // The bundled types mark every option as required; only these two are needed.
    const options = {
      forceType: '@bibtex/text',
      generateGraph: false,
    } as unknown as ConstructorParameters<typeof Cite>[1];
    data = new Cite(trimmed, options).data as unknown[];
  } catch {
    throw new Error(
      'This BibTeX file couldn’t be read. Check that each entry starts with @ and has matching braces.',
    );
  }
  const items = toCslRecords(data);
  if (items.length === 0) throw new Error('No BibTeX entries were found in this file.');
  return items;
}

/** BibTeX for a collection, via the same writer the reference tools use. */
export async function collectionBibtex(c: CollectionRecord): Promise<string> {
  const { toBibtex } = await import('../research/format');
  return `${toBibtex(c.csl_json as Parameters<typeof toBibtex>[0])}\n`;
}
