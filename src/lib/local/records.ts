/**
 * Records saved on the user's device (PROJECT_PLAN.md §11.10). Field names match the future
 * account tables exactly (snake_case, minus user_id, plus schema: 1), so a later sync can upload
 * them unchanged. Pure: no storage here.
 */

export const SCHEMA = 1;

/** Most records of each kind kept on one device, and the largest single record (its JSON). */
export const CAPS = { presets: 100, receipts: 5000, collections: 50 } as const;
export const MAX_RECORD_BYTES = 64 * 1024;

/** A field value in a saved preset: text, a tick box, or several ticked values. */
export type PresetValue = string | boolean | string[];

export interface PresetRecord {
  schema: 1;
  tool: string;
  name: string;
  /** Option values by field name. */
  data: Record<string, PresetValue>;
  updated_at: string;
}

export interface ReceiptRecord {
  schema: 1;
  id: string;
  tool: string;
  tool_version: string;
  created_at: string;
  /** Lowercase hex. */
  file_sha256: string;
  file_size: number;
  /** Null unless the user chose to include it. */
  file_name: string | null;
  /** Counts and a findings summary. Never extracted text or found values. */
  result: Record<string, unknown>;
}

/** One CSL-JSON item; only `id` and `type` are required by CSL. */
export interface CslRecordItem {
  id: string;
  type: string;
  [key: string]: unknown;
}

export interface CollectionRecord {
  schema: 1;
  id: string;
  name: string;
  csl_json: CslRecordItem[];
  updated_at: string;
}

export interface ExportBundle {
  schema: 1;
  exported_at: string;
  presets: PresetRecord[];
  receipts: ReceiptRecord[];
  collections: CollectionRecord[];
}

/** A cap or size limit was hit; the message is shown to the user as written. */
export class LocalLimitError extends Error {}

/** Size of a record as stored: its JSON in UTF-8 bytes. */
export function recordBytes(record: unknown): number {
  return new TextEncoder().encode(JSON.stringify(record)).byteLength;
}

export function assertRecordSize(record: unknown, what: string): void {
  if (recordBytes(record) > MAX_RECORD_BYTES) {
    throw new LocalLimitError(
      `This ${what} is larger than 64 KB, the most one saved item can hold on this device.`,
    );
  }
}

/** ISO 8601 UTC, e.g. "2026-12-07T10:15:00.000Z". */
export const nowIso = (d = new Date()) => d.toISOString();

export function newId(): string {
  return crypto.randomUUID();
}
