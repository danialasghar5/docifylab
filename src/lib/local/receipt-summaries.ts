/**
 * The `result` part of a receipt for each checking tool: counts and fixed labels only. Nothing
 * here copies text from the file, a found value, a name, a date or a metadata value; tests check
 * this for each tool. Keys are snake_case and read as plain labels ("pages_checked" → "Pages checked").
 */
import type { AccessibilityReport } from '../accessibility/types';
import type { MetadataSummary as ImageMetadata } from '../image/exif';
import type { RegionCheck } from '../image/redact';
import type { CheckSummary } from '../image/report';
import type { EditReport } from '../pdf/edit-check';
import type { SpecimenReport } from '../pdf/inspect';
import type { RedactionReport } from '../pdf/redaction';
import type { StatementCheck } from '../pdf/statement-check';
import type { PresetId } from '../pii/presets';
import type { ScanReport } from '../pii/scan';
import type { SignatureReport } from '../signature/verify';

const nonSpace = (s: string) => s.replace(/\s+/g, '').length;

export function redactionReceipt(r: RedactionReport): Record<string, unknown> {
  const findings = r.pages.flatMap((p) => p.findings);
  return {
    pages_checked: r.pageCount,
    pages_without_text: r.pagesWithoutText.length,
    boxes_and_marks: r.boxes,
    boxes_with_recoverable_text: r.recoverable,
    characters_recoverable: findings.reduce((n, f) => n + nonSpace(f.text), 0),
    pages_with_recoverable_text: r.pagesWithFindings.length,
    background_colour_text: r.backgroundText,
    unapplied_redaction_marks: r.unappliedRedactions,
    invisible_characters: r.pages.reduce((n, p) => n + p.invisibleChars, 0),
    off_page_characters: r.pages.reduce((n, p) => n + p.offPageChars, 0),
    other_places_listed: r.other.length,
  };
}

const PRESET_LABEL: Record<PresetId, string> = {
  all: 'All checks',
  hipaa: 'HIPAA Safe Harbor',
  'uk-gdpr': 'UK GDPR subject access request',
};

/** Counts per detector type (by its fixed label); never the values found. */
export function personalDataReceipt(
  r: ScanReport,
  preset: PresetId,
  addresses: boolean,
): Record<string, unknown> {
  const byType: Record<string, number> = {};
  const checksum: Record<string, number> = {};
  for (const t of r.byLabel) {
    byType[t.label] = t.count;
    if (t.checksum > 0) checksum[t.label] = t.checksum;
  }
  return {
    preset: PRESET_LABEL[preset],
    partial_addresses_included: addresses,
    pages_checked: r.pageCount - r.scannedPages.length,
    pages_without_text: r.scannedPages.length,
    items_found: r.total,
    items_by_type: byType,
    passed_a_checksum: checksum,
    detectors_run: r.detectors.length,
  };
}

const METADATA_KINDS = (s: ImageMetadata): string[] => {
  const out: string[] = [];
  if (s.exif) out.push('EXIF');
  if (s.exif?.gps === 'location') out.push('GPS location');
  else if (s.exif?.gps === 'fields') out.push('GPS fields');
  if (s.exif?.thumbnail) out.push('thumbnail');
  if (s.xmp) out.push('XMP');
  if (s.iptc) out.push('IPTC');
  if (s.comment) out.push('comment');
  if (s.textKeys.length) out.push('text entries');
  if (s.modifiedTime) out.push('modified time');
  if (s.extraImages) out.push('extra images');
  if (s.iccProfile) out.push('colour profile');
  return out;
};

export interface RedactImageFacts {
  regions: number;
  checks: RegionCheck[];
  summary: Pick<CheckSummary, 'tone'>;
  /** Metadata kinds found in the saved copy (expected: none). */
  savedMetadata: string[];
  original: ImageMetadata;
  format: 'jpeg' | 'png';
  /** Which file the receipt's hash is of. */
  hashed: 'redacted copy' | 'original';
}

export function redactImageReceipt(f: RedactImageFacts): Record<string, unknown> {
  const checked = f.checks.filter((c) => c.status !== 'too-small').length;
  return {
    file_hashed: f.hashed,
    regions: f.regions,
    regions_checked: checked,
    regions_failed: f.checks.filter((c) => c.status === 'mismatch').length,
    self_check:
      f.summary.tone === 'pass'
        ? 'passed'
        : f.summary.tone === 'partial'
          ? 'passed, some regions too thin to check'
          : 'failed',
    metadata_removed: METADATA_KINDS(f.original),
    metadata_in_saved_copy: f.savedMetadata.length ? f.savedMetadata.slice(0, 10) : 'none found',
    saved_as: f.format === 'jpeg' ? 'JPG' : 'PNG',
  };
}

export function editCheckReceipt(r: EditReport): Record<string, unknown> {
  const by = (s: string) => r.signals.filter((x) => x.strength === s).length;
  return {
    pages: r.pageCount,
    saves: r.revisions.length,
    signals: r.signals.length,
    signals_strong: by('strong'),
    signals_worth_checking: by('check'),
    signals_common: by('common'),
    signatures: r.signatures.length,
    text_layer: !r.noTextLayer,
    unreadable_parts: r.notes.length,
  };
}

export function signatureReceipt(r: SignatureReport): Record<string, unknown> {
  const n = (s: string) => r.signatures.filter((x) => x.status === s).length;
  const changed = r.signatures.some((s) => s.coverage && !s.coverage.wholeFile);
  const pageChanged = r.signatures.some((s) =>
    s.coverage?.later.some((c) => c.pageContent.length > 0 || c.pagesAdded > 0),
  );
  return {
    signatures: r.signatures.length,
    intact: n('intact'),
    broken: n('broken'),
    could_not_verify: n('unverified'),
    changed_after_signing: changed,
    page_content_changed_after_signing: pageChanged,
    unsigned_signature_fields: r.emptyFields.length,
    revisions: r.revisions,
  };
}

export function accessibilityReceipt(r: AccessibilityReport): Record<string, unknown> {
  return {
    pages: r.pageCount,
    tagged: r.tagged,
    failed: r.counts.failed,
    to_review: r.counts.review,
    passed: r.counts.passed,
    not_applicable: r.counts.na,
    failed_checks: r.findings.filter((f) => f.result === 'failed').map((f) => f.id),
  };
}

/**
 * The accessibility checker's PDF/UA view (view=pdfua): the same counts as the default view, plus
 * the view and how many Matterhorn 1.1 failure conditions the tool tests. Counts only.
 */
export function pdfuaReceipt(
  r: AccessibilityReport,
  matterhorn: { tested: number; listed: number },
): Record<string, unknown> {
  return {
    view: 'PDF/UA (Matterhorn 1.1)',
    ...accessibilityReceipt(r),
    matterhorn_conditions_tested: matterhorn.tested,
    matterhorn_conditions_listed: matterhorn.listed,
  };
}

/**
 * Bank statement checker: rows checked, balance mismatches and signals by strength. Never an
 * amount, a description, a date or an account number.
 */
export function statementCheckReceipt(c: StatementCheck): Record<string, unknown> {
  const rec = c.statement.reconciliation;
  const by = (s: string) => c.signals.filter((x) => x.strength === s).length;
  const status =
    c.statement.status === 'scanned'
      ? 'no text found'
      : c.statement.status === 'no-table'
        ? 'no transactions found'
        : rec.ran
          ? 'running balance checked'
          : 'no printed balances to check';
  return {
    pages: c.edits.pageCount,
    balance_check: status,
    transactions_read: c.statement.transactions.length,
    rows_checked: rec.checked,
    balance_mismatches: rec.flagged,
    closing_balance_checked: rec.closingCheck !== null,
    closing_balance_mismatch: rec.closingCheck !== null && !rec.closingCheck.ok,
    saves: c.edits.revisions.length,
    signals: c.signals.length,
    signals_strong: by('strong'),
    signals_worth_checking: by('check'),
    signals_common: by('common'),
    text_layer: !c.edits.noTextLayer,
  };
}

/**
 * PDF Inspector: structural counts only. Never the title, author, dates, font names or any text.
 */
export function inspectReceipt(r: SpecimenReport): Record<string, unknown> {
  return {
    pdf_version: r.pdfVersion,
    encrypted: r.encrypted,
    needs_password: r.needsPassword,
    pages: r.pageCount,
    pages_without_text: r.pagesWithoutText.length,
    pages_likely_scanned: r.pages.filter((p) => p.likelyScanned).length,
    fonts: r.fonts?.length ?? null,
    fonts_not_embedded: r.fonts ? r.fonts.filter((f) => !f.embedded).length : null,
    images: r.imageCount,
    pdfa_claim: r.pdfa ? `${r.pdfa.part}${r.pdfa.conformance ?? ''}` : null,
    form_fields: r.hasForms,
    signature_fields: r.hasSignatures,
  };
}
