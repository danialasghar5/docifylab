/**
 * Verification receipts: a record that a checking tool looked at a file (identified by its SHA-256
 * and size) and what it reported, as counts. The file name is only kept when the user asks, and
 * the result never holds extracted text, found values or page text. Pure apart from the hash.
 */
import { assertRecordSize, newId, type ReceiptRecord, SCHEMA } from './records';

declare const __DOCIFYLAB_VERSION__: string | undefined;

/** Short git commit of the build ("dev" outside a git build). Set in astro.config.mjs. */
export const TOOL_VERSION: string =
  typeof __DOCIFYLAB_VERSION__ === 'string' && __DOCIFYLAB_VERSION__
    ? __DOCIFYLAB_VERSION__
    : 'dev';

export async function sha256Hex(bytes: Uint8Array | ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export interface ReceiptInput {
  tool: string;
  bytes: Uint8Array | ArrayBuffer;
  fileName: string;
  /** Keep the file name in the receipt (off by default: names can be sensitive). */
  includeName?: boolean;
  result: Record<string, unknown>;
  now?: Date;
  id?: string;
  toolVersion?: string;
}

export async function buildReceipt(input: ReceiptInput): Promise<ReceiptRecord> {
  const size = input.bytes instanceof Uint8Array ? input.bytes.byteLength : input.bytes.byteLength;
  const rec: ReceiptRecord = {
    schema: SCHEMA,
    id: input.id ?? newId(),
    tool: input.tool,
    tool_version: input.toolVersion ?? TOOL_VERSION,
    created_at: (input.now ?? new Date()).toISOString(),
    file_sha256: await sha256Hex(input.bytes),
    file_size: size,
    file_name: input.includeName ? input.fileName.slice(0, 255) : null,
    result: JSON.parse(JSON.stringify(input.result)) as Record<string, unknown>,
  };
  assertRecordSize(rec, 'receipt');
  return rec;
}

/** Receipt with a new file-name choice (the hash and result stay the same). */
export function withFileName(r: ReceiptRecord, fileName: string | null): ReceiptRecord {
  return { ...r, file_name: fileName === null ? null : fileName.slice(0, 255) };
}

// ---------------------------------------------------------------- reading a receipt

/** Display names for tools that make receipts; other slugs are shown as written. */
export const RECEIPT_TOOLS: Record<string, string> = {
  'check-pdf-redaction': 'Check PDF redaction',
  'find-personal-data-in-pdf': 'Find personal data in PDF',
  'redact-image': 'Redact image',
  'check-if-pdf-was-edited': 'Check if PDF was edited',
  'bank-statement-checker': 'Bank statement checker',
  'verify-pdf-signature': 'Verify PDF signature',
  'pdf-accessibility-checker': 'PDF accessibility checker',
  'pdf-inspector': 'PDF Inspector',
};

export const toolName = (slug: string) => RECEIPT_TOOLS[slug] ?? slug;

const label = (key: string) => {
  const s = key.replace(/_/g, ' ').trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
};

function valueText(v: unknown): string {
  if (v === null || v === undefined) return 'none';
  if (typeof v === 'boolean') return v ? 'yes' : 'no';
  if (typeof v === 'number') return v.toLocaleString('en');
  if (typeof v === 'string') return v;
  if (Array.isArray(v)) return v.length ? v.map(valueText).join(', ') : 'none';
  if (typeof v === 'object') {
    const e = Object.entries(v as Record<string, unknown>);
    return e.length ? e.map(([k, x]) => `${k} ${valueText(x)}`).join(', ') : 'none';
  }
  return String(v);
}

/** One plain line per result field, e.g. "Pages checked: 3". Used on screen and in the PDF. */
export function resultLines(result: Record<string, unknown>): string[] {
  return Object.entries(result).map(([k, v]) => `${label(k)}: ${valueText(v)}`);
}

/** "12 Dec 2026, 14:05 UTC" */
export function utcLabel(iso: string): string {
  const d = new Date(iso);
  const months = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ];
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCDate()} ${months[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())} UTC`;
}

export const receiptJson = (r: ReceiptRecord) => `${JSON.stringify(r, null, 2)}\n`;

/** "check-pdf-redaction-receipt-2026-12-07-1a2b3c4d.json" */
export function receiptFileName(r: ReceiptRecord, ext: 'json' | 'pdf'): string {
  return `${r.tool}-receipt-${r.created_at.slice(0, 10)}-${r.file_sha256.slice(0, 8)}.${ext}`;
}

export const RECEIPT_FOOTER =
  'Made on your device by DocifyLab. This receipt records what the tool reported; it is not a legal record.';
