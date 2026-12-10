/**
 * The accessibility checker's PDF/UA view (view=pdfua, used by /pdf-ua-checker): the same 34
 * checks and results, grouped by Matterhorn Protocol 1.1 checkpoint (PDF/UA-1, ISO 14289-1), each
 * with the failure conditions it is reported against and whether those are machine-checkable or
 * need human review, followed by the conditions this tool does not test. Pure, so it is unit-tested.
 *
 * Like the default view, it never gives a verdict: no "conforms", "compliant" or "passes PDF/UA".
 */
import {
  CHECKPOINTS,
  type Checkpoint,
  CONDITION_BY_ID,
  CONDITIONS,
  type Condition,
  checkpointOf,
  conditionsOf,
  KIND_LABEL,
} from '../accessibility/matterhorn';
import { CHECKS } from '../accessibility/registry';
import type { AccessibilityReport, CheckMeta, Finding, Outcome } from '../accessibility/types';
import { type CsvCell, toCsv } from '../statements/csv';
import { findingLine, GROUP_LABEL, stamp, summary } from './accessibility-report';

/** Shown with every PDF/UA view result, in place of the default view's note. */
export const PDFUA_NOTE =
  'PDF/UA conformance needs a full manual review; this tool covers the machine-checkable Matterhorn conditions listed below.';

/**
 * Corrections to the registry's Matterhorn ids, applied in this view only. The registry reports the
 * Suspects flag as 08-003, which is not a Matterhorn 1.1 condition (checkpoint 08 has 08-001 and
 * 08-002, both about OCR); the protocol lists "Suspects entry has a value of true" as 01-007.
 */
const CORRECTIONS: Record<string, string[]> = { suspects: ['01-007'] };

/** The Matterhorn 1.1 failure conditions a check is reported against in this view. */
export function conditionIds(meta: Pick<CheckMeta, 'id' | 'matterhorn'>): string[] {
  return CORRECTIONS[meta.id] ?? meta.matterhorn;
}

const TESTED = new Set(CHECKS.flatMap((c) => conditionIds(c)));

/** What this tool tests of Matterhorn 1.1, independent of any file. */
export function coverage(): {
  tested: Condition[];
  untested: Condition[];
  testedMachine: number;
  testedHuman: number;
} {
  const tested = CONDITIONS.filter((c) => TESTED.has(c.id));
  return {
    tested,
    untested: CONDITIONS.filter((c) => !TESTED.has(c.id)),
    testedMachine: tested.filter((c) => c.kind === 'machine').length,
    testedHuman: tested.filter((c) => c.kind === 'human').length,
  };
}

const n = (x: number) => x.toLocaleString('en');

/** "Matterhorn 1.1 coverage: 38 of 137 failure conditions tested (33 machine-checkable, 5 human review); 99 not tested." */
export function coverageLine(): string {
  const c = coverage();
  return `Matterhorn 1.1 coverage: ${n(c.tested.length)} of ${n(CONDITIONS.length)} failure conditions tested (${n(c.testedMachine)} machine-checkable, ${n(c.testedHuman)} human review); ${n(c.untested.length)} not tested.`;
}

/** "Failed", "Needs human review", "Passed", "Not applicable". */
export function resultLabel(f: Pick<Finding, 'result'>): string {
  return f.result === 'na' ? 'Not applicable' : GROUP_LABEL[f.result].replace(/ \(.*\)$/, '');
}

/** "13-004 (machine-checkable): Figure tag alternative or replacement text missing." */
export function conditionLine(c: Condition): string {
  return `${c.id} (${KIND_LABEL[c.kind]}): ${c.text}`;
}

export interface CheckpointGroup {
  checkpoint: Checkpoint;
  /** Checks reported against this checkpoint, each with its conditions in this checkpoint. */
  findings: { finding: Finding; conditions: Condition[] }[];
  /** Conditions of this checkpoint that no check here tests. */
  untested: Condition[];
  /** How many of the checkpoint's conditions are tested. */
  tested: number;
  total: number;
}

export interface PdfuaView {
  /** Checkpoints with at least one tested condition, in protocol order. */
  checkpoints: CheckpointGroup[];
  /** Checks with no Matterhorn condition (WCAG only), in report order. */
  other: Finding[];
  /** Checkpoints none of whose conditions this tool tests. */
  untestedCheckpoints: { checkpoint: Checkpoint; conditions: Condition[] }[];
}

export function pdfuaView(r: AccessibilityReport): PdfuaView {
  const checkpoints: CheckpointGroup[] = [];
  const untestedCheckpoints: PdfuaView['untestedCheckpoints'] = [];
  for (const cp of CHECKPOINTS) {
    const all = conditionsOf(cp.id);
    const findings = r.findings.flatMap((finding) => {
      const conditions = conditionIds(finding)
        .filter((id) => checkpointOf(id) === cp.id)
        .map((id) => CONDITION_BY_ID.get(id))
        .filter((c): c is Condition => c !== undefined);
      return conditions.length > 0 ? [{ finding, conditions }] : [];
    });
    const untested = all.filter((c) => !TESTED.has(c.id));
    if (findings.length === 0) untestedCheckpoints.push({ checkpoint: cp, conditions: all });
    else
      checkpoints.push({
        checkpoint: cp,
        findings,
        untested,
        tested: all.length - untested.length,
        total: all.length,
      });
  }
  const other = r.findings.filter((f) => conditionIds(f).length === 0);
  return { checkpoints, other, untestedCheckpoints };
}

const OUTCOME_WORD: Record<Outcome, [string, string]> = {
  failed: ['failed', 'failed'],
  review: ['needs review', 'need review'],
  passed: ['passed', 'passed'],
  na: ['not applicable', 'not applicable'],
};

/** "1 failed, 2 passed": the checkpoint's checks by result, failed first. */
export function tally(findings: readonly Finding[]): string {
  const parts: string[] = [];
  for (const o of ['failed', 'review', 'passed', 'na'] as const) {
    const k = findings.filter((f) => f.result === o).length;
    if (k > 0) parts.push(`${n(k)} ${OUTCOME_WORD[o][k === 1 ? 0 : 1]}`);
  }
  return parts.join(', ');
}

/** "Checkpoint 14, Headings: 1 failed, 2 passed (3 of 7 failure conditions tested)" */
export function checkpointHeading(g: CheckpointGroup): string {
  return `Checkpoint ${g.checkpoint.id}, ${g.checkpoint.name}: ${tally(g.findings.map((x) => x.finding))} (${g.tested} of ${g.total} failure condition${g.total === 1 ? '' : 's'} tested)`;
}

/** "Not tested here: 14-004 (human review), 14-005 (human review)" */
export function notTestedHere(g: CheckpointGroup): string {
  return `Not tested here: ${g.untested.map((c) => `${c.id} (${KIND_LABEL[c.kind]})`).join(', ')}`;
}

export function pdfuaReportText(r: AccessibilityReport, fileName: string, when: Date): string {
  const v = pdfuaView(r);
  const lines: string[] = [
    'PDF/UA check (Matterhorn Protocol 1.1)',
    '======================================',
    '',
    `File:    ${fileName}`,
    `Checked: ${stamp(when)}`,
    'Tool:    DocifyLab PDF/UA view of the accessibility checker (runs in the browser; the file was not uploaded)',
    `Pages:   ${r.pageCount}`,
    `Tagged:  ${r.tagged ? 'yes' : 'no'}`,
    '',
    `Summary: ${summary(r)}`,
    PDFUA_NOTE,
    coverageLine(),
  ];
  for (const g of v.checkpoints) {
    const h = checkpointHeading(g);
    lines.push('', h, '-'.repeat(h.length));
    g.findings.forEach(({ finding: f, conditions }, i) => {
      lines.push(`${i + 1}. ${findingLine(f)}`);
      for (const it of f.items) lines.push(`   - ${it}`);
      for (const c of conditions) lines.push(`   ${conditionLine(c)}`);
      if (f.result === 'failed' || f.result === 'review') lines.push(`   How to fix: ${f.fix}`);
    });
    if (g.untested.length > 0) lines.push(notTestedHere(g));
  }
  if (v.other.length > 0) {
    const h = `Other checks, with no Matterhorn failure condition (${v.other.length})`;
    lines.push('', h, '-'.repeat(h.length));
    v.other.forEach((f, i) => {
      lines.push(`${i + 1}. ${findingLine(f)}`);
      for (const it of f.items) lines.push(`   - ${it}`);
      if (f.wcag.length > 0) lines.push(`   WCAG 2.1 SC ${f.wcag.join(', ')}`);
      if (f.result === 'failed' || f.result === 'review') lines.push(`   How to fix: ${f.fix}`);
    });
  }
  const h = `Matterhorn checkpoints this tool does not test (${v.untestedCheckpoints.length})`;
  lines.push('', h, '-'.repeat(h.length));
  for (const { checkpoint, conditions } of v.untestedCheckpoints) {
    lines.push(`Checkpoint ${checkpoint.id}, ${checkpoint.name}:`);
    for (const c of conditions) lines.push(`   ${conditionLine(c)}`);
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

const RANK: Record<Outcome, number> = { failed: 3, review: 2, passed: 1, na: 0 };

/** One row per Matterhorn 1.1 failure condition, tested or not, in protocol order. */
export function pdfuaCsv(r: AccessibilityReport): string {
  const rows: CsvCell[][] = [
    ['Condition', 'Checkpoint', 'Type', 'Failure condition', 'Result', 'Checks', 'Pages'],
  ];
  const names = new Map(CHECKPOINTS.map((c) => [c.id, c.name]));
  for (const c of CONDITIONS) {
    const fs = r.findings.filter((f) => conditionIds(f).includes(c.id));
    let result = 'Not tested by this tool';
    if (fs.length > 0) {
      const worst = fs.reduce((a, b) => (RANK[b.result] > RANK[a.result] ? b : a)).result;
      result = worst === 'na' ? 'Not applicable' : GROUP_LABEL[worst];
    }
    const pages = [...new Set(fs.flatMap((f) => f.pages))].sort((a, b) => a - b);
    rows.push([
      c.id,
      `${checkpointOf(c.id)} ${names.get(checkpointOf(c.id))}`,
      KIND_LABEL[c.kind],
      c.text,
      result,
      fs.map((f) => f.id).join(' '),
      pages.join(' '),
    ]);
  }
  return toCsv(rows);
}
