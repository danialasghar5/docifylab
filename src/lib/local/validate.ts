/**
 * Strict checks for records read back from storage or imported from a backup file. Imported JSON
 * is never trusted: each record is rebuilt from its known fields only, with every type checked,
 * and anything with an unknown schema version or over the size limit is rejected.
 */
import {
  type CollectionRecord,
  type CslRecordItem,
  type ExportBundle,
  MAX_RECORD_BYTES,
  type PresetRecord,
  type PresetValue,
  type ReceiptRecord,
  recordBytes,
  SCHEMA,
} from './records';

export type Checked<T> = { ok: true; value: T } | { ok: false; error: string };

const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });

export const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' &&
  v !== null &&
  !Array.isArray(v) &&
  Object.getPrototypeOf(v) === Object.prototype;

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
export const isIsoUtc = (v: unknown): v is string =>
  typeof v === 'string' && ISO.test(v) && Number.isFinite(Date.parse(v));

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);

/** Tool slugs as used in URLs, e.g. "check-pdf-redaction". */
const SLUG = /^[a-z0-9][a-z0-9-]{0,79}$/;
export const isToolSlug = (v: unknown): v is string => typeof v === 'string' && SLUG.test(v);

const text = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max;
const name = (v: unknown, max: number): v is string =>
  text(v, max) && v.trim() !== '' && v === v.trim();

export const NAME_MAX = { preset: 60, collection: 80, fileName: 255 } as const;

function sized<T>(value: T, what: string): Checked<T> {
  return recordBytes(value) > MAX_RECORD_BYTES
    ? fail(`${what} is larger than 64 KB`)
    : { ok: true, value };
}

function schemaOk(r: Record<string, unknown>): string | null {
  if (r.schema === SCHEMA) return null;
  return typeof r.schema === 'number' ? `schema ${r.schema} is not supported` : 'schema is missing';
}

function presetValue(v: unknown): v is PresetValue {
  if (typeof v === 'boolean') return true;
  if (typeof v === 'string') return v.length <= 2000;
  return (
    Array.isArray(v) && v.length <= 100 && v.every((x) => typeof x === 'string' && x.length <= 2000)
  );
}

export function checkPreset(raw: unknown): Checked<PresetRecord> {
  if (!isPlainObject(raw)) return fail('a preset is not an object');
  const bad = schemaOk(raw);
  if (bad) return fail(`preset: ${bad}`);
  if (!isToolSlug(raw.tool)) return fail('preset: tool is not a tool name');
  if (!name(raw.name, NAME_MAX.preset)) return fail('preset: name is missing or too long');
  if (!isPlainObject(raw.data)) return fail('preset: data is not an object');
  const entries = Object.entries(raw.data);
  if (entries.length > 200) return fail('preset: too many fields');
  const data: Record<string, PresetValue> = {};
  for (const [k, v] of entries) {
    if (k === '' || k.length > 100 || !presetValue(v))
      return fail(`preset: field "${k.slice(0, 40)}" has the wrong type`);
    data[k] = Array.isArray(v) ? [...v] : v;
  }
  if (!isIsoUtc(raw.updated_at)) return fail('preset: updated_at is not an ISO date');
  return sized(
    { schema: SCHEMA, tool: raw.tool, name: raw.name, data, updated_at: raw.updated_at },
    'a preset',
  );
}

/** Result values: numbers, short strings, booleans, null, and arrays or objects of those, 4 levels deep. */
function resultValue(v: unknown, depth: number): boolean {
  if (v === null || typeof v === 'boolean') return true;
  if (typeof v === 'number') return Number.isFinite(v);
  if (typeof v === 'string') return v.length <= 500;
  if (depth >= 4) return false;
  if (Array.isArray(v)) return v.length <= 500 && v.every((x) => resultValue(x, depth + 1));
  if (isPlainObject(v)) {
    const e = Object.entries(v);
    return e.length <= 200 && e.every(([k, x]) => k.length <= 100 && resultValue(x, depth + 1));
  }
  return false;
}

export function checkReceipt(raw: unknown): Checked<ReceiptRecord> {
  if (!isPlainObject(raw)) return fail('a receipt is not an object');
  const bad = schemaOk(raw);
  if (bad) return fail(`receipt: ${bad}`);
  if (!isUuid(raw.id)) return fail('receipt: id is not a UUID');
  if (!isToolSlug(raw.tool)) return fail('receipt: tool is not a tool name');
  if (!name(raw.tool_version, 40)) return fail('receipt: tool_version is missing');
  if (!isIsoUtc(raw.created_at)) return fail('receipt: created_at is not an ISO date');
  if (typeof raw.file_sha256 !== 'string' || !/^[0-9a-f]{64}$/i.test(raw.file_sha256))
    return fail('receipt: file_sha256 is not a SHA-256 hash');
  if (
    typeof raw.file_size !== 'number' ||
    !Number.isSafeInteger(raw.file_size) ||
    raw.file_size < 0
  )
    return fail('receipt: file_size is not a whole number of bytes');
  if (raw.file_name !== null && !name(raw.file_name, NAME_MAX.fileName))
    return fail('receipt: file_name is not text or null');
  if (!isPlainObject(raw.result) || !resultValue(raw.result, 0))
    return fail('receipt: result has the wrong shape');
  return sized(
    {
      schema: SCHEMA,
      id: raw.id.toLowerCase(),
      tool: raw.tool,
      tool_version: raw.tool_version,
      created_at: raw.created_at,
      file_sha256: raw.file_sha256.toLowerCase(),
      file_size: raw.file_size,
      file_name: raw.file_name,
      result: structuredClone(raw.result),
    },
    'a receipt',
  );
}

/** One CSL-JSON item: an object with a text id and type; other fields are kept as they are. */
export function checkCslItem(raw: unknown): Checked<CslRecordItem> {
  if (!isPlainObject(raw)) return fail('a reference is not an object');
  if (typeof raw.id !== 'string' && typeof raw.id !== 'number')
    return fail('a reference has no id');
  if (!text(raw.type, 60) || raw.type === '') return fail('a reference has no type');
  if (raw.title !== undefined && typeof raw.title !== 'string')
    return fail('a reference title is not text');
  const out: CslRecordItem = { id: String(raw.id), type: raw.type };
  for (const [k, v] of Object.entries(raw)) {
    // Skip citation-js internals such as _graph.
    if (k === 'id' || k === 'type' || k.startsWith('_')) continue;
    out[k] = structuredClone(v);
  }
  return { ok: true, value: out };
}

export function checkCollection(raw: unknown): Checked<CollectionRecord> {
  if (!isPlainObject(raw)) return fail('a collection is not an object');
  const bad = schemaOk(raw);
  if (bad) return fail(`collection: ${bad}`);
  if (!isUuid(raw.id)) return fail('collection: id is not a UUID');
  if (!name(raw.name, NAME_MAX.collection)) return fail('collection: name is missing or too long');
  if (!Array.isArray(raw.csl_json)) return fail('collection: csl_json is not a list');
  const items: CslRecordItem[] = [];
  for (const it of raw.csl_json) {
    const c = checkCslItem(it);
    if (!c.ok) return fail(`collection: ${c.error}`);
    items.push(c.value);
  }
  if (!isIsoUtc(raw.updated_at)) return fail('collection: updated_at is not an ISO date');
  return sized(
    {
      schema: SCHEMA,
      id: raw.id.toLowerCase(),
      name: raw.name,
      csl_json: items,
      updated_at: raw.updated_at,
    },
    'a collection',
  );
}

export interface ParsedBundle {
  presets: PresetRecord[];
  receipts: ReceiptRecord[];
  collections: CollectionRecord[];
  /** One line per record that was left out, e.g. "receipt: id is not a UUID". */
  rejected: string[];
}

/**
 * Reads a backup file made by exportBundle. Throws a plain message when the file as a whole can't
 * be used (not JSON, not a DocifyLab backup, a newer schema); single bad records are left out and
 * listed in `rejected`.
 */
export function parseBundle(textIn: string): ParsedBundle {
  let raw: unknown;
  try {
    raw = JSON.parse(textIn);
  } catch {
    throw new Error('This file isn’t valid JSON, so it can’t be a DocifyLab backup.');
  }
  if (!isPlainObject(raw) || !('presets' in raw || 'receipts' in raw || 'collections' in raw))
    throw new Error('This JSON file isn’t a DocifyLab backup.');
  if (raw.schema !== SCHEMA)
    throw new Error(
      typeof raw.schema === 'number' && raw.schema > SCHEMA
        ? 'This backup was made by a newer version of DocifyLab and can’t be read here.'
        : 'This backup has no schema version DocifyLab recognises.',
    );
  const out: ParsedBundle = { presets: [], receipts: [], collections: [], rejected: [] };
  const take = <T>(key: string, check: (r: unknown) => Checked<T>, into: T[]) => {
    const list = raw[key as keyof typeof raw];
    if (list === undefined) return;
    if (!Array.isArray(list)) throw new Error(`This backup’s ${key} section isn’t a list.`);
    for (const r of list) {
      const c = check(r);
      if (c.ok) into.push(c.value);
      else out.rejected.push(c.error);
    }
  };
  take('presets', checkPreset, out.presets);
  take('receipts', checkReceipt, out.receipts);
  take('collections', checkCollection, out.collections);
  return out;
}

export function makeBundle(
  parts: Pick<ExportBundle, 'presets' | 'receipts' | 'collections'>,
  now = new Date(),
): ExportBundle {
  return {
    schema: SCHEMA,
    exported_at: now.toISOString(),
    presets: parts.presets,
    receipts: parts.receipts,
    collections: parts.collections,
  };
}
