/**
 * Wording for the PDF accessibility checker: the summary, each finding's references and pages, and
 * the text and CSV reports. Pure, so it is unit-tested. It never calls a document accessible or
 * compliant: results are split into failed and passed machine checks and items for human review.
 */
import type { AccessibilityReport, Finding, Outcome } from '../accessibility/types';
import { type CsvCell, toCsv } from '../statements/csv';

/** Shown with every result. */
export const SUMMARY_NOTE =
  "Automated checks can't show a PDF is accessible; a person has to review reading order, alt text quality and meaning.";

export const GROUP_LABEL: Record<Exclude<Outcome, 'na'>, string> = {
  failed: 'Failed (machine-verified)',
  review: 'Needs human review',
  passed: 'Passed (machine-verified)',
};

const s = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString('en')} ${n === 1 ? one : many}`;

/** "3 machine checks failed; 19 passed; 4 items need human review." */
export function summary(r: AccessibilityReport): string {
  const { failed, passed, review } = r.counts;
  return `${s(failed, 'machine check')} failed; ${passed.toLocaleString('en')} passed; ${s(review, 'item needs', 'items need')} human review.`;
}

/** "Matterhorn 13-004 · WCAG 2.1 SC 1.1.1" */
export function references(f: Pick<Finding, 'matterhorn' | 'wcag'>): string {
  const m =
    f.matterhorn.length > 0 ? `Matterhorn ${f.matterhorn.join(', ')}` : 'Matterhorn: no checkpoint';
  const w =
    f.wcag.length > 0 ? `WCAG 2.1 SC ${f.wcag.join(', ')}` : 'WCAG: no direct criterion (PDF/UA)';
  return `${m} · ${w}`;
}

/** "Page 3", "Pages 1, 2, 5", "Whole document". */
export function pagesLabel(pages: readonly number[]): string {
  if (pages.length === 0) return 'Whole document';
  const shown = pages.slice(0, 15).join(', ');
  return `${pages.length === 1 ? 'Page' : 'Pages'} ${shown}${pages.length > 15 ? `, … (${pages.length} pages)` : ''}`;
}

/** The one-line form used in the text report and the worked example. */
export function findingLine(f: Finding): string {
  const label =
    f.result === 'na' ? 'Not applicable' : GROUP_LABEL[f.result].replace(/ \(.*\)$/, '');
  return `${label}: ${f.title} (${pagesLabel(f.pages)}). ${f.detail}`;
}

export function groups(
  r: AccessibilityReport,
): { outcome: Exclude<Outcome, 'na'>; findings: Finding[] }[] {
  return (['failed', 'review', 'passed'] as const).map((outcome) => ({
    outcome,
    findings: r.findings.filter((f) => f.result === outcome),
  }));
}

export function stamp(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())} (UTC${sign}${p(Math.floor(Math.abs(off) / 60))}:${p(Math.abs(off) % 60)})`;
}

export function reportText(r: AccessibilityReport, fileName: string, when: Date): string {
  const lines: string[] = [
    'PDF accessibility check',
    '=======================',
    '',
    `File:    ${fileName}`,
    `Checked: ${stamp(when)}`,
    'Tool:    DocifyLab PDF accessibility checker (runs in the browser; the file was not uploaded)',
    `Pages:   ${r.pageCount}`,
    `Tagged:  ${r.tagged ? 'yes' : 'no'}`,
    '',
    `Summary: ${summary(r)}`,
    SUMMARY_NOTE,
  ];
  for (const g of groups(r)) {
    const h = `${GROUP_LABEL[g.outcome]} (${g.findings.length})`;
    lines.push('', h, '-'.repeat(h.length));
    if (g.findings.length === 0) lines.push('None.');
    g.findings.forEach((f, i) => {
      lines.push(`${i + 1}. ${f.title} (${pagesLabel(f.pages)})`, `   ${f.detail}`);
      for (const it of f.items) lines.push(`   - ${it}`);
      lines.push(`   ${references(f)}`);
      if (f.result !== 'passed') lines.push(`   How to fix: ${f.fix}`);
      lines.push('');
    });
  }
  const na = r.findings.filter((f) => f.result === 'na');
  if (na.length > 0) {
    lines.push('', 'Not applicable to this file', '---------------------------');
    for (const f of na) lines.push(`- ${f.title}: ${f.detail}`);
  }
  lines.push(
    '',
    'Reading order evidence (structure order)',
    '----------------------------------------',
  );
  if (r.readingOrder.length === 0) lines.push('No tagged content to list.');
  for (const e of r.readingOrder) {
    lines.push(
      `${e.n}. ${e.type}${e.page !== null ? `, page ${e.page}` : ''}: ${e.text === '' ? '(no text)' : `“${e.text}”`}`,
    );
  }
  return `${lines.join('\n').replace(/\n{3,}/g, '\n\n')}\n`;
}

/** One row per check, in report order. */
export function csvReport(r: AccessibilityReport): string {
  const rows: CsvCell[][] = [
    [
      'Check',
      'Result',
      'Title',
      'Pages',
      'Count',
      'Matterhorn 1.1',
      'WCAG 2.1 SC',
      'Detail',
      'Items',
      'How to fix',
    ],
  ];
  for (const f of r.findings) {
    rows.push([
      f.id,
      f.result === 'na' ? 'Not applicable' : GROUP_LABEL[f.result],
      f.title,
      f.pages.join(' '),
      { number: String(f.count) },
      f.matterhorn.join(' '),
      f.wcag.join(' '),
      f.detail,
      f.items.join('; '),
      f.fix,
    ]);
  }
  return toCsv(rows);
}
