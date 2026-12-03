/**
 * Retraction, correction and expression-of-concern detection from Crossref metadata.
 *
 * Field shapes (Crossref REST API, checked against crossref.org docs 2026-12-03):
 * - `updated-by`: on the original work; lists notices that update it.
 *   Each item: { DOI, type, label?, source?, updated?: { 'date-parts', 'date-time', timestamp }, 'record-id'? }.
 * - `update-to`: on the notice itself; points at the work it updates (same item shape).
 * - `source`: "publisher" (Crossmark deposit) or "retraction-watch" (Crossref's Retraction Watch data).
 * - Crossmark update types: addendum, clarification, correction, corrigendum, erratum,
 *   expression_of_concern, new_edition, new_version, partial_retraction, removal, retraction, withdrawal.
 *   Retraction Watch adds natures such as "Reinstatement"; types are normalized case- and separator-insensitively.
 *
 * Assumptions (not confirmed by the docs page, handled defensively):
 * - `label`, `record-id` and the `updated` date may be absent.
 * - `relation` may carry update-like keys (e.g. "is-retracted-by", "has-correction"); any key matching
 *   retract/withdraw/concern/correct/errat/corrig is treated as an update, using `id` when `id-type` is "doi".
 * - OpenAlex `is_retracted: true` is used as a secondary signal when no Crossref record is available.
 */
import type { RetractionInfo, UpdateKind, UpdateNotice } from './types';

interface CrossrefUpdate {
  DOI?: string;
  type?: string;
  label?: string;
  source?: string;
  'record-id'?: string | number;
  updated?: { 'date-parts'?: number[][]; 'date-time'?: string; timestamp?: number };
}

interface CrossrefRelationItem {
  id?: string;
  'id-type'?: string;
  'asserted-by'?: string;
}

export interface CrossrefUpdateFields {
  'updated-by'?: CrossrefUpdate[];
  'update-to'?: CrossrefUpdate[];
  relation?: Record<string, CrossrefRelationItem[] | CrossrefRelationItem>;
}

export function classifyUpdateType(type: string): UpdateKind {
  const t = type.toLowerCase().replace(/[\s-]+/g, '_');
  if (/^(partial_)?retraction$|^withdrawal$|^removal$|retract|withdraw/.test(t))
    return 'retraction';
  if (/expression_of_concern|concern/.test(t)) return 'expression-of-concern';
  if (/reinstat/.test(t)) return 'reinstatement';
  if (/^(correction|corrigendum|erratum|addendum|clarification)$|correct|errat|corrig/.test(t))
    return 'correction';
  return 'other';
}

function updateDate(u: CrossrefUpdate): string | undefined {
  const parts = u.updated?.['date-parts']?.[0];
  if (parts?.length) {
    return parts.map((p, i) => (i === 0 ? String(p) : String(p).padStart(2, '0'))).join('-');
  }
  return u.updated?.['date-time']?.slice(0, 10);
}

function fromUpdate(u: CrossrefUpdate, direction: 'updated-by' | 'update-to'): UpdateNotice {
  const type = u.type ?? 'unknown';
  const n: UpdateNotice = { direction, kind: classifyUpdateType(type), type };
  if (u.DOI) n.doi = u.DOI.toLowerCase();
  if (u.label) n.label = u.label;
  const date = updateDate(u);
  if (date) n.date = date;
  if (u.source) n.source = u.source;
  if (u['record-id'] !== undefined) n.recordId = String(u['record-id']);
  return n;
}

/** All update notices found on a Crossref work record. Duplicates (same DOI + kind) are merged, keeping the first. */
export function detectUpdates(work: CrossrefUpdateFields | null | undefined): UpdateNotice[] {
  if (!work) return [];
  const out: UpdateNotice[] = [];
  for (const u of work['updated-by'] ?? []) out.push(fromUpdate(u, 'updated-by'));
  for (const u of work['update-to'] ?? []) out.push(fromUpdate(u, 'update-to'));
  for (const [key, val] of Object.entries(work.relation ?? {})) {
    if (!/retract|withdraw|concern|correct|errat|corrig/i.test(key)) continue;
    for (const item of Array.isArray(val) ? val : [val]) {
      const n: UpdateNotice = { direction: 'relation', kind: classifyUpdateType(key), type: key };
      if (item?.id && (item['id-type'] ?? 'doi').toLowerCase() === 'doi')
        n.doi = item.id.toLowerCase();
      out.push(n);
    }
  }
  const seen = new Set<string>();
  return out.filter((n) => {
    const k = `${n.direction === 'update-to' ? 'to' : 'by'}|${n.kind}|${n.doi ?? ''}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

const fmt = (n: UpdateNotice) => {
  const bits = [n.date ? `on ${n.date}` : '', n.doi ? `(notice DOI ${n.doi})` : '']
    .filter(Boolean)
    .join(' ');
  return bits ? ` ${bits}` : '';
};

/**
 * Summarize notices into one status. A retraction outranks an expression of concern, which outranks a correction.
 * A reinstatement dated after the latest retraction clears the retraction.
 */
export function summarizeUpdates(notices: UpdateNotice[]): RetractionInfo {
  const incoming = notices.filter((n) => n.direction !== 'update-to');
  const outgoing = notices.filter((n) => n.direction === 'update-to');
  const of = (k: UpdateKind) => incoming.filter((n) => n.kind === k);

  const retractions = of('retraction');
  const reinstatements = of('reinstatement');
  const latest = (ns: UpdateNotice[]) =>
    ns
      .map((n) => n.date ?? '')
      .sort()
      .at(-1) ?? '';
  const reinstated =
    retractions.length > 0 &&
    reinstatements.length > 0 &&
    latest(reinstatements) > latest(retractions);

  if (retractions.length > 0 && !reinstated) {
    const r = retractions[0] as UpdateNotice;
    const partial = /partial/i.test(r.type);
    const via = r.source === 'retraction-watch' ? ' Source: Retraction Watch via Crossref.' : '';
    return {
      status: 'retracted',
      notices,
      message: `${partial ? 'Partially retracted' : /withdraw/i.test(r.type) ? 'Withdrawn' : 'Retracted'}${fmt(r)}. Check the notice before citing this work.${via}`,
    };
  }
  const eoc = of('expression-of-concern');
  if (eoc.length > 0) {
    return {
      status: 'expression-of-concern',
      notices,
      message: `Expression of concern published${fmt(eoc[0] as UpdateNotice)}.`,
    };
  }
  const corr = of('correction');
  if (corr.length > 0 || reinstated) {
    const msg = reinstated
      ? 'Retracted and later reinstated. Check the notices.'
      : `Correction published${fmt(corr[0] as UpdateNotice)}. Check whether it affects what you cite.`;
    return { status: 'corrected', notices, message: msg };
  }
  if (outgoing.length > 0) {
    const o = outgoing[0] as UpdateNotice;
    return {
      status: 'is-notice',
      notices,
      message: `This DOI is a ${o.type.replace(/_/g, ' ')} notice${o.doi ? ` for ${o.doi}` : ''}, not the original work.`,
    };
  }
  return { status: 'none', notices, message: '' };
}

/** Convenience: detect and summarize in one call. */
export function checkRetraction(
  work: CrossrefUpdateFields | null | undefined,
  openAlexIsRetracted = false,
): RetractionInfo {
  const notices = detectUpdates(work);
  if (openAlexIsRetracted && !notices.some((n) => n.kind === 'retraction')) {
    notices.push({
      direction: 'openalex',
      kind: 'retraction',
      type: 'retraction',
      source: 'openalex',
    });
  }
  return summarizeUpdates(notices);
}
