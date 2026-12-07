import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { checkAccessibility } from '../accessibility/index';
import { CHECKS } from '../accessibility/registry';
import { EXAMPLE, taggedPdf } from '../accessibility/test-fixtures';
import type { AccessibilityReport, Finding } from '../accessibility/types';
import { configurePdfJs } from '../pdf/pdfjs';
import {
  csvReport,
  findingLine,
  pagesLabel,
  references,
  reportText,
  SUMMARY_NOTE,
  summary,
} from './accessibility-report';

const root = (p: string) => fileURLToPath(new URL(`../../../${p}`, import.meta.url));

interface ToolYaml {
  steps: string[];
  sections: { heading: string; body: string; formula?: string[]; after?: string }[];
  faq: { q: string; a: string }[];
  related: string[];
}
const page = parse(
  readFileSync(root('src/content/tools/pdf-accessibility-checker.yaml'), 'utf8'),
) as ToolYaml;
const section = (heading: string) => {
  const s = page.sections.find((x) => x.heading === heading);
  if (!s) throw new Error(`no section ${heading}`);
  return s;
};

beforeAll(() => {
  configurePdfJs({ load: () => import('pdfjs-dist/legacy/build/pdf.mjs') });
});

describe('worked example on the tool page', () => {
  let r: AccessibilityReport;
  beforeAll(async () => {
    r = await checkAccessibility(await taggedPdf(EXAMPLE));
  });
  const byId = (id: string) => r.findings.find((f) => f.id === id) as Finding;

  it('produces the exact lines quoted in the YAML', () => {
    const quoted = section('Worked example').formula ?? [];
    const produced = [
      summary(r),
      '',
      findingLine(byId('display-title')),
      findingLine(byId('language')),
      findingLine(byId('heading-skip')),
      `  ${byId('heading-skip').items[0]}`,
      findingLine(byId('figure-alt')),
      findingLine(byId('contrast')),
      `  ${byId('contrast').items[0]}`,
    ];
    expect(quoted).toEqual(produced);
    expect(summary(r)).toBe('4 machine checks failed; 12 passed; 3 items need human review.');
    expect(r.findings.filter((f) => f.result === 'failed').map((f) => f.id)).toEqual([
      'display-title',
      'language',
      'heading-skip',
      'figure-alt',
    ]);
    expect(r.findings.filter((f) => f.result === 'review').map((f) => f.id)).toEqual([
      'pdfua-id',
      'reading-order',
      'contrast',
    ]);
    expect(r.readingOrder).toHaveLength(4);
  });

  it('writes a text report grouped failed, review, passed, with the note and the evidence', () => {
    const text = reportText(r, 'annual-report.pdf', new Date(2026, 11, 7, 10, 0));
    expect(text).toContain(`Summary: ${summary(r)}\n${SUMMARY_NOTE}`);
    const at = (s: string) => text.indexOf(s);
    expect(at('Failed (machine-verified) (4)')).toBeGreaterThan(0);
    expect(at('Needs human review (3)')).toBeGreaterThan(at('Failed (machine-verified) (4)'));
    expect(at('Passed (machine-verified) (12)')).toBeGreaterThan(at('Needs human review (3)'));
    expect(text).toContain('   Matterhorn 13-004 · WCAG 2.1 SC 1.1.1');
    expect(text).toContain('   How to fix: In Word: right-click the picture > View Alt Text.');
    expect(text).toContain('2. Figure, page 1: “[no alternate text]”');
    expect(text).not.toMatch(/\b(compliant|passes ADA|passes WCAG)\b/i);
    expect(text.replace(SUMMARY_NOTE, '')).not.toMatch(/\bis accessible\b/i);
  });

  it('writes one CSV row per check', () => {
    const csv = csvReport(r).replace(/^﻿/, '').trim().split(/\r?\n/);
    expect(csv[0]).toBe(
      'Check,Result,Title,Pages,Count,Matterhorn 1.1,WCAG 2.1 SC,Detail,Items,How to fix',
    );
    expect(csv).toHaveLength(CHECKS.length + 1);
    expect(csv.find((l) => l.startsWith('figure-alt,'))).toMatch(
      /^figure-alt,Failed \(machine-verified\),Figures have alternate text,1,1,13-004,1\.1\.1,/,
    );
  });
});

describe('wording helpers', () => {
  it('labels pages and references', () => {
    expect(pagesLabel([])).toBe('Whole document');
    expect(pagesLabel([3])).toBe('Page 3');
    expect(pagesLabel([1, 2, 5])).toBe('Pages 1, 2, 5');
    expect(references({ matterhorn: [], wcag: ['1.4.3'] })).toBe(
      'Matterhorn: no checkpoint · WCAG 2.1 SC 1.4.3',
    );
    expect(references({ matterhorn: ['31-009'], wcag: [] })).toBe(
      'Matterhorn 31-009 · WCAG: no direct criterion (PDF/UA)',
    );
  });

  it('counts singular and plural in the summary', () => {
    const r = { counts: { failed: 1, passed: 0, review: 1, na: 0 } } as AccessibilityReport;
    expect(summary(r)).toBe('1 machine check failed; 0 passed; 1 item needs human review.');
  });
});

describe('tool page content', () => {
  it('has at least 1,200 words of steps, sections and answers', () => {
    const text = [
      ...page.steps,
      ...page.sections.flatMap((s) => [s.body, s.after ?? '']),
      ...page.faq.map((f) => f.a),
    ].join(' ');
    expect(text.split(/\s+/).filter(Boolean).length).toBeGreaterThanOrEqual(1200);
  });

  it('has 6 to 8 FAQ items and links only to tools that exist', () => {
    expect(page.faq.length).toBeGreaterThanOrEqual(6);
    expect(page.faq.length).toBeLessThanOrEqual(8);
    for (const slug of page.related)
      expect(existsSync(root(`src/content/tools/${slug}.yaml`)), slug).toBe(true);
  });

  it('has a mapping table that matches the registry', () => {
    const table = (section('Matterhorn and WCAG mapping').formula ?? []).slice(1);
    expect(table).toHaveLength(CHECKS.length);
    CHECKS.forEach((c, i) => {
      const row = table[i] ?? '';
      expect(row, c.id).toContain(c.matterhorn.length ? c.matterhorn.join(', ') : '–');
      expect(
        row.trimEnd().endsWith(c.wcag.length ? c.wcag.join(', ') : '–'),
        `${c.id}: ${row}`,
      ).toBe(true);
    });
  });

  it('states the bookmark threshold the code uses, and never promises compliance', async () => {
    const { BOOKMARK_PAGES } = await import('../accessibility/registry');
    expect(section('Machine checks and human review').formula).toContain(
      `Bookmarks: failed when pages > ${BOOKMARK_PAGES} and the outline is empty;`,
    );
    const all = JSON.stringify(page);
    expect(all).not.toMatch(/passes (ADA|WCAG)/i);
    expect(all).not.toMatch(/\bis (ADA )?compliant\b/i);
  });
});
