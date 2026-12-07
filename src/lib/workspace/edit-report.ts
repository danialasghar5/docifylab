/**
 * Wording for "Check if a PDF was edited": the headline, each signal's lines, the save history
 * and the plain-text report. Pure, so it is unit-tested. It states the signals found and where
 * they came from; it never calls a file original, altered or anything in between.
 */
import type { EditReport, EditSignal, RevisionSummary, Strength } from '../pdf';
import { formatGap, parseAnyDate, STRENGTH_LABEL, showDate } from '../pdf/edit-signals';

const count = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString('en')} ${n === 1 ? one : many}`;

/** Shown with every result. */
export const LIMIT_NOTE =
  'No signals is not proof that a file is original, and a signal is not proof that it was changed. Innocent actions such as compressing, merging, filling in a form, signing, printing to PDF or re-saving in a viewer create or remove signals. For a document that matters, ask the sender for the original download from its source, such as the bank portal or payroll system.';

export interface Headline {
  /** strong: at least one strong signal; check: worth-checking ones; clear: none, or only common ones. */
  tone: 'strong' | 'check' | 'clear';
  headline: string;
  details: string[];
}

const ORDER: Strength[] = ['strong', 'check', 'common'];

export function strengthCounts(signals: readonly EditSignal[]): string {
  return ORDER.map((s) => [s, signals.filter((x) => x.strength === s).length] as const)
    .filter(([, n]) => n > 0)
    .map(([s, n]) => `${n} ${STRENGTH_LABEL[s].toLowerCase()}`)
    .join(', ');
}

/** "The file was saved 2 times: …" */
export function savesSentence(r: EditReport): string {
  const n = r.revisions.length;
  const lin = r.linearized
    ? ' It is linearized (fast web view), so its first two cross-reference sections are counted as one save.'
    : '';
  if (n === 0) return 'The save history couldn’t be read (see the notes below).';
  if (n === 1) return `The file was saved once, with no later saves added to it.${lin}`;
  return `The file was saved ${n} times: once when it was made, then ${count(n - 1, 'more time')}, each added to the end of the file.${lin}`;
}

export function headline(r: EditReport): Headline {
  const details: string[] = [savesSentence(r)];
  if (r.noTextLayer)
    details.push(
      'No page has a text layer (a scan, a photo or a flattened print), so there was no text to check for cover-ups or font changes. Such files carry little or no editing history.',
    );
  const n = r.signals.length;
  if (n === 0) return { tone: 'clear', headline: 'No edit signals found.', details };
  const tone = r.signals.some((s) => s.strength === 'strong')
    ? 'strong'
    : r.signals.some((s) => s.strength === 'check')
      ? 'check'
      : 'clear';
  return { tone, headline: `${count(n, 'signal')} found: ${strengthCounts(r.signals)}.`, details };
}

/** "Strong: Save 2 changed what page 1 draws." */
export function signalLine(s: EditSignal): string {
  return `${STRENGTH_LABEL[s.strength]}: ${s.title}`;
}

export function revisionTitle(rev: RevisionSummary, total: number): string {
  const range = `bytes ${rev.start.toLocaleString('en')}–${rev.end.toLocaleString('en')}`;
  const xref =
    rev.xref === 'table'
      ? 'cross-reference table'
      : rev.xref === 'stream'
        ? 'cross-reference stream'
        : rev.xref === 'hybrid'
          ? 'cross-reference table and stream'
          : 'cross-reference unreadable';
  if (rev.index === 1) return `Save 1 of ${total}, when the file was made: ${range} (${xref})`;
  return `Save ${rev.index} of ${total}: ${range}, ${count(rev.end - rev.start, 'byte')} added (${xref})`;
}

/** What a later save added or replaced; empty for the first. */
export function revisionLines(rev: RevisionSummary): string[] {
  if (rev.index === 1) return [];
  if (rev.changes.length === 0) return ['No objects found in this save.'];
  return rev.changes.map((c) => c.text);
}

/**
 * The short summary quoted in the page guide's worked example: the headline, each signal, and
 * what each later save changed.
 */
export function summaryLines(r: EditReport): string[] {
  const out = [headline(r).headline];
  for (const s of r.signals) out.push(signalLine(s));
  for (const rev of r.revisions.slice(1))
    for (const line of revisionLines(rev)) out.push(`Save ${rev.index}: ${line}`);
  return out;
}

export function metadataRows(r: EditReport): [string, string][] {
  const m = r.metadata;
  const rows: [string, string | null][] = [
    ['Producer (Info)', m.info.producer],
    ['Creator (Info)', m.info.creator],
    ['Created (Info)', dateText(m.info.created)],
    ['Modified (Info)', dateText(m.info.modified)],
    ['Producer (XMP)', m.xmp?.producer ?? null],
    ['Creator tool (XMP)', m.xmp?.creatorTool ?? null],
    ['Created (XMP)', dateText(m.xmp?.createDate ?? null)],
    ['Modified (XMP)', dateText(m.xmp?.modifyDate ?? null)],
    [
      'File ID',
      m.id
        ? `${m.id[0]} / ${m.id[1]}${m.id[0] === m.id[1] ? ' (the same)' : ' (different)'}`
        : null,
    ],
  ];
  const created = parseAnyDate(m.info.created);
  const modified = parseAnyDate(m.info.modified);
  if (created !== null && modified !== null && modified !== created)
    rows.splice(4, 0, [
      'Gap',
      `${formatGap(modified - created)}${modified < created ? ' (modified before created)' : ''}`,
    ]);
  return rows.filter((x): x is [string, string] => x[1] !== null);
}

function dateText(raw: string | null): string | null {
  if (!raw) return null;
  const t = parseAnyDate(raw);
  return t === null ? raw : `${showDate(t)} (${raw})`;
}

export function signatureLines(r: EditReport): string[] {
  return r.signatures.map((s) => {
    const who = `${s.timestamp ? 'Document time stamp' : 'Signature'} ${s.index}${s.name ? `, ${s.name}` : ''}`;
    const when = s.signedAt ? `, signed ${dateText(s.signedAt)}` : '';
    if (s.malformed) return `${who}${when}: its byte range doesn't fit this file.`;
    const after =
      s.laterRevisions.length === 0
        ? 'covers the whole file'
        : `covers bytes up to ${s.end.toLocaleString('en')}; ${count(s.laterRevisions.length, 'save')} came after it (${s.laterRevisions.join(', ')})`;
    return `${who}${when}: ${after}.`;
  });
}

/** Plain-text report for download. */
export function reportText(r: EditReport, fileName: string, when: Date): string {
  const h = headline(r);
  const L: string[] = [];
  L.push('PDF edit check', '');
  L.push(`File: ${fileName}`);
  L.push(`Size: ${count(r.fileSize, 'byte')}`);
  L.push(`Pages: ${r.pageCount.toLocaleString('en')}`);
  L.push(
    `Checked: ${when.toISOString().replace('T', ' ').slice(0, 16)} UTC, in the browser (nothing uploaded)`,
  );
  L.push('', h.headline, ...h.details, '');
  if (r.signals.length) {
    L.push('Signals, strongest first', '');
    for (const s of r.signals) {
      L.push(signalLine(s), `  Where: ${s.where}`, `  ${s.detail}`, '');
    }
  }
  L.push('Saves', '');
  for (const rev of r.revisions) {
    L.push(revisionTitle(rev, r.revisions.length));
    for (const line of revisionLines(rev)) L.push(`  ${line}`);
  }
  L.push('');
  if (r.signatures.length) {
    L.push('Signatures (byte ranges only; the certificate and hash are not checked here)', '');
    L.push(...signatureLines(r), '');
  }
  const meta = metadataRows(r);
  if (meta.length) {
    L.push('Metadata', '');
    for (const [k, v] of meta) L.push(`${k}: ${v}`);
    const hist = r.metadata.xmp?.history ?? [];
    for (const [i, e] of hist.entries())
      L.push(
        `XMP history ${i + 1}: ${e.action ?? 'event'}${e.softwareAgent ? `, ${e.softwareAgent}` : ''}${e.when ? `, ${e.when}` : ''}`,
      );
    L.push('');
  }
  if (r.notes.length) {
    L.push('What couldn’t be read', '', ...r.notes, '');
  }
  L.push(LIMIT_NOTE, '');
  return L.join('\n');
}
