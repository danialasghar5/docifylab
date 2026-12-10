import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { checkAccessibility } from '../accessibility/index';
import {
  CHECKPOINTS,
  CONDITION_BY_ID,
  CONDITIONS,
  checkpointOf,
  conditionsOf,
} from '../accessibility/matterhorn';
import { CHECKS } from '../accessibility/registry';
import { EXAMPLE, GOOD, taggedPdf } from '../accessibility/test-fixtures';
import type { AccessibilityReport } from '../accessibility/types';
import { pdfuaReceipt } from '../local/receipt-summaries';
import { configurePdfJs } from '../pdf/pdfjs';
import { reportText, summary } from './accessibility-report';
import {
  conditionIds,
  coverage,
  coverageLine,
  PDFUA_NOTE,
  pdfuaCsv,
  pdfuaReportText,
  pdfuaView,
} from './pdfua-report';

const root = (p: string) => fileURLToPath(new URL(`../../../${p}`, import.meta.url));

interface ToolYaml {
  title: string;
  description: string;
  category: string;
  network: string;
  workspace?: string;
  preset?: Record<string, string>;
  steps: string[];
  sections: { heading: string; body: string; formula?: string[]; after?: string }[];
  faq: { q: string; a: string }[];
  related: string[];
}
const yaml = (slug: string) =>
  parse(readFileSync(root(`src/content/tools/${slug}.yaml`), 'utf8')) as ToolYaml;
const page = yaml('pdf-ua-checker');
const section = (heading: string) => {
  const s = page.sections.find((x) => x.heading === heading);
  if (!s) throw new Error(`no section ${heading}`);
  return s;
};

/** Verdicts the PDF/UA view must never give. */
const VERDICTS = [
  /\bcompliant\b/i,
  /\bconforms\b/i,
  /\bconformant\b/i,
  /passes PDF\/UA/i,
  /PDF\/UA[- ]certified/i,
  /\b(is|are) (now |fully )?accessible\b/i,
];

beforeAll(() => {
  configurePdfJs({ load: () => import('pdfjs-dist/legacy/build/pdf.mjs') });
});

describe('Matterhorn Protocol 1.1 catalogue', () => {
  it('has 31 checkpoints and 137 failure conditions: 87 machine, 48 human, 2 with no test', () => {
    expect(CHECKPOINTS).toHaveLength(31);
    expect(CHECKPOINTS.map((c) => Number(c.id))).toEqual(
      Array.from({ length: 31 }, (_, i) => i + 1),
    );
    expect(CONDITIONS).toHaveLength(137);
    expect(new Set(CONDITIONS.map((c) => c.id)).size).toBe(137);
    const kinds = { machine: 0, human: 0, none: 0 };
    for (const c of CONDITIONS) kinds[c.kind]++;
    expect(kinds).toEqual({ machine: 87, human: 48, none: 2 });
    expect(CONDITIONS.filter((c) => c.kind === 'none').map((c) => c.id)).toEqual([
      '23-001',
      '27-001',
    ]);
    // 13-008 is the condition version 1.1 added; the introduction's 136 predates it.
    expect(CONDITION_BY_ID.get('13-008')?.kind).toBe('human');
  });

  it('numbers conditions in order within each checkpoint', () => {
    for (const cp of CHECKPOINTS) {
      const ids = conditionsOf(cp.id).map((c) => c.id);
      expect(ids.length, cp.id).toBeGreaterThan(0);
      expect(ids, cp.id).toEqual(ids.map((_, i) => `${cp.id}-${String(i + 1).padStart(3, '0')}`));
    }
    expect(CONDITIONS.map((c) => c.id)).toEqual(
      CHECKPOINTS.flatMap((cp) => conditionsOf(cp.id).map((c) => c.id)),
    );
  });

  it('knows every condition a check is reported against in this view', () => {
    for (const c of CHECKS)
      for (const id of conditionIds(c)) expect(CONDITION_BY_ID.has(id), `${c.id} ${id}`).toBe(true);
    // The registry's one id that is not a Matterhorn 1.1 condition, corrected in this view only.
    const unknown = CHECKS.flatMap((c) => c.matterhorn).filter((id) => !CONDITION_BY_ID.has(id));
    expect(unknown).toEqual(['08-003']);
    expect(conditionIds(CHECKS.find((c) => c.id === 'suspects')!)).toEqual(['01-007']);
  });

  it('tests 38 conditions (33 machine, 5 human) and leaves 99 untested', () => {
    const c = coverage();
    expect([c.tested.length, c.testedMachine, c.testedHuman, c.untested.length]).toEqual([
      38, 33, 5, 99,
    ]);
    expect(coverageLine()).toBe(
      'Matterhorn 1.1 coverage: 38 of 137 failure conditions tested (33 machine-checkable, 5 human review); 99 not tested.',
    );
  });
});

describe('worked example in the PDF/UA view', () => {
  let r: AccessibilityReport;
  let text: string;
  beforeAll(async () => {
    r = await checkAccessibility(await taggedPdf(EXAMPLE));
    text = pdfuaReportText(r, 'annual-report.pdf', new Date(2026, 11, 7, 10, 0));
  });

  it('produces the exact lines quoted in the YAML, in report order', () => {
    const quoted = section('Worked example').formula ?? [];
    expect(quoted.slice(0, 3)).toEqual([summary(r), PDFUA_NOTE, coverageLine()]);
    const lines = text.split('\n');
    let at = -1;
    for (const q of quoted.slice(3)) {
      if (q === '') continue;
      const next = lines.indexOf(q, at + 1);
      expect(next, q).toBeGreaterThan(at);
      at = next;
    }
    expect(summary(r)).toBe('4 machine checks failed; 12 passed; 3 items need human review.');
  });

  it('is quoted word for word in the page content', () => {
    const all = JSON.stringify(page);
    const lines = text.split('\n');
    const produced = [
      summary(r),
      PDFUA_NOTE,
      coverageLine(),
      ...lines.filter((l) => /^Checkpoint (07|11|13|14),/.test(l)),
      ...lines.filter((l) => /^ {3}(07-001|07-002|11-001|13-004|14-003) /.test(l)),
    ];
    expect(produced).toHaveLength(12);
    for (const l of produced) expect(all, l).toContain(JSON.stringify(l).slice(1, -1));
  });

  it('groups by checkpoint, notes what is not tested, and lists untested checkpoints', () => {
    const v = pdfuaView(r);
    expect(v.checkpoints.map((g) => g.checkpoint.id)).toEqual([
      '01',
      '02',
      '06',
      '07',
      '09',
      '10',
      '11',
      '13',
      '14',
      '15',
      '17',
      '26',
      '28',
      '31',
    ]);
    expect(v.other.map((f) => f.id)).toEqual(['bookmarks', 'scanned', 'alt-quality', 'contrast']);
    expect(v.untestedCheckpoints.map((g) => g.checkpoint.id)).toEqual([
      '03',
      '04',
      '05',
      '08',
      '12',
      '16',
      '18',
      '19',
      '20',
      '21',
      '22',
      '23',
      '24',
      '25',
      '27',
      '29',
      '30',
    ]);
    expect(text).toContain('Matterhorn checkpoints this tool does not test (17)');
    expect(text).toContain(
      'Not tested here: 13-001 (human review), 13-002 (human review), 13-003 (human review), 13-005 (human review), 13-006 (human review), 13-007 (human review), 13-008 (human review)',
    );
    expect(text).toContain(
      '   23-001 (no test in the protocol): No test specific to digital signatures; the provisions for form fields apply.',
    );
    expect(text).toContain('   01-007 (machine-checkable): Suspects entry has a value of true.');
    expect(text).not.toContain('08-003');
    expect(text).toContain('2. Figure, page 1: “[no alternate text]”');
  });

  it('writes one CSV row per failure condition', () => {
    const csv = pdfuaCsv(r).replace(/^﻿/, '').trim().split(/\r?\n/);
    expect(csv[0]).toBe('Condition,Checkpoint,Type,Failure condition,Result,Checks,Pages');
    expect(csv).toHaveLength(CONDITIONS.length + 1);
    expect(csv.find((l) => l.startsWith('13-004,'))).toBe(
      '13-004,13 Graphics,machine-checkable,Figure tag alternative or replacement text missing.,Failed (machine-verified),figure-alt,1',
    );
    expect(csv.find((l) => l.startsWith('03-001,'))).toMatch(/,Not tested by this tool,,$/);
    expect(csv.find((l) => l.startsWith('01-005,'))).toMatch(
      /,Passed \(machine-verified\),tagged untagged-content,$/,
    );
  });

  it('leaves the default view alone', () => {
    const plain = reportText(r, 'annual-report.pdf', new Date(2026, 11, 7, 10, 0));
    expect(plain).not.toContain(PDFUA_NOTE);
    expect(plain).toContain('   Matterhorn 08-003 · WCAG 2.1 SC 1.3.1');
  });
});

describe('wording', () => {
  it('never gives a verdict in the PDF/UA report', async () => {
    for (const spec of [EXAMPLE, GOOD]) {
      const r = await checkAccessibility(await taggedPdf(spec));
      const text = pdfuaReportText(r, 'a.pdf', new Date(2026, 11, 7, 10, 0));
      for (const v of VERDICTS) expect(text, String(v)).not.toMatch(v);
      // "accessible" appears only inside condition 13-007 and the PDF/UA identifier's caveat.
      const rest = text
        .replace(CONDITION_BY_ID.get('13-007')!.text, '')
        .replace('it says nothing about how accessible the content is', '');
      expect(rest).not.toMatch(/\baccessible\b/i);
      expect(text).toContain(PDFUA_NOTE);
    }
  });

  it('keeps the receipt to counts and fixed labels', async () => {
    const r = await checkAccessibility(await taggedPdf(EXAMPLE));
    const s = pdfuaReceipt(r, { tested: coverage().tested.length, listed: CONDITIONS.length });
    expect(s).toEqual({
      view: 'PDF/UA (Matterhorn 1.1)',
      pages: 1,
      tagged: true,
      failed: 4,
      to_review: 3,
      passed: 12,
      not_applicable: r.counts.na,
      failed_checks: ['display-title', 'language', 'heading-skip', 'figure-alt'],
      matterhorn_conditions_tested: 38,
      matterhorn_conditions_listed: 137,
    });
    expect(JSON.stringify(s)).not.toMatch(/Annual report|Income/);
  });
});

describe('page content', () => {
  it('is a sealed verify page on the accessibility workspace in the PDF/UA view', () => {
    expect(page.title.length).toBeLessThanOrEqual(60);
    expect(page.title.endsWith(' | DocifyLab')).toBe(true);
    expect(page.description.length).toBeLessThanOrEqual(160);
    expect(page.category).toBe('verify');
    expect(page.network).toBe('sealed');
    expect(page.workspace).toBe('pdf-accessibility-checker');
    expect(page.preset).toEqual({ view: 'pdfua' });
    const form = readFileSync(root('src/tools/pdf-accessibility-checker.astro'), 'utf8');
    expect(form).toContain('<input type="radio" name="view" value="wcag" checked />');
    expect(form).toContain('<input type="radio" name="view" value="pdfua" />');
  });

  it('has at least 1,200 words of steps, sections and answers', () => {
    const text = [
      ...page.steps,
      ...page.sections.flatMap((s) => [s.body, s.after ?? '']),
      ...page.faq.map((f) => f.a),
    ].join(' ');
    expect(text.split(/\s+/).filter(Boolean).length).toBeGreaterThanOrEqual(1200);
  });

  it('has 6 to 8 FAQ items and links to tools that exist, both ways', () => {
    expect(page.faq.length).toBeGreaterThanOrEqual(6);
    expect(page.faq.length).toBeLessThanOrEqual(8);
    expect(page.related).toContain('pdf-accessibility-checker');
    for (const slug of page.related)
      expect(existsSync(root(`src/content/tools/${slug}.yaml`)), slug).toBe(true);
    expect(yaml('pdf-accessibility-checker').related).toContain('pdf-ua-checker');
  });

  it('has a coverage table that matches the catalogue and the checks', () => {
    const rows = (section('Matterhorn 1.1 coverage by checkpoint').formula ?? []).slice(1);
    const tested = new Set(coverage().tested.map((c) => c.id));
    expect(rows).toHaveLength(CHECKPOINTS.length + 1);
    CHECKPOINTS.forEach((cp, i) => {
      const all = conditionsOf(cp.id);
      const nums = [
        all.length,
        all.filter((c) => c.kind === 'machine').length,
        all.filter((c) => c.kind === 'human').length,
        all.filter((c) => tested.has(c.id)).length,
      ];
      const row = rows[i] ?? '';
      expect(row.startsWith(`${cp.id} ${cp.name} `), row).toBe(true);
      expect(row.slice(30).trim().split(/\s+/).map(Number), row).toEqual(nums);
    });
    expect(rows.at(-1)?.split(/\s+/)).toEqual(['Total', '137', '87', '48', '38']);
    expect(CONDITIONS.every((c) => CHECKPOINTS.some((cp) => cp.id === checkpointOf(c.id)))).toBe(
      true,
    );
  });

  it('states the coverage the code computes in the methodology', () => {
    expect(section('How the PDF/UA view is built').formula).toContain(
      '         = 38 / 137  (33 machine-checkable, 5 human review)',
    );
    expect(CHECKS.filter((c) => conditionIds(c).length === 0)).toHaveLength(4);
    expect(CHECKS).toHaveLength(34);
  });

  it('cites only WCAG criteria that keep their number in WCAG 2.2', () => {
    expect(CHECKS.flatMap((c) => c.wcag)).not.toContain('4.1.1');
  });

  it('never gives a verdict', () => {
    const all = JSON.stringify(page);
    for (const v of VERDICTS) expect(all, String(v)).not.toMatch(v);
    expect(all).not.toMatch(/\baccessible\b/i);
  });
});
