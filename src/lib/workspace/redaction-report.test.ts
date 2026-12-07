import { describe, expect, it } from 'vitest';
import type { PageRedaction, RedactionFinding, RedactionReport } from '../pdf';
import {
  findingLabel,
  findingReason,
  LIMIT_NOTE,
  position,
  reportText,
  verdict,
} from './redaction-report';

const finding = (over: Partial<RedactionFinding> = {}): RedactionFinding => ({
  page: 1,
  reason: 'under-box',
  rect: { x: 18, y: 88, width: 60, height: 16 },
  colour: '#000000',
  text: 'Jane Doe',
  invisibleText: false,
  ...over,
});

const page = (n: number, over: Partial<PageRedaction> = {}): PageRedaction => ({
  page: n,
  width: 300,
  height: 400,
  charCount: 20,
  imageCount: 0,
  imageOnly: false,
  boxes: 0,
  findings: [],
  invisibleChars: 0,
  invisibleSample: '',
  offPageChars: 0,
  offPageSample: '',
  ...over,
});

const report = (over: Partial<RedactionReport> = {}): RedactionReport => ({
  pageCount: 1,
  pages: [page(1)],
  boxes: 0,
  recoverable: 0,
  backgroundText: 0,
  unappliedRedactions: 0,
  pagesWithFindings: [],
  pagesWithoutText: [],
  noTextLayer: false,
  other: [],
  ...over,
});

const banned = /\b(safe|safely|compliant|compliance|clean|secure|guarantee)/i;

describe('verdict', () => {
  it('states findings with counts', () => {
    const v = verdict(
      report({ boxes: 14, recoverable: 3, pagesWithFindings: [2, 5], pageCount: 9 }),
    );
    expect(v.headline).toBe('Recoverable text found under 3 of 14 boxes on 2 pages.');
    expect(v.tone).toBe('found');
  });

  it('states what was checked when nothing is found, never that the file is safe', () => {
    const v = verdict(report({ boxes: 14 }));
    expect(v.headline).toBe('No recoverable text found under the 14 boxes we detected.');
    expect(v.tone).toBe('clear');
    expect(verdict(report({ boxes: 1 })).headline).toBe(
      'No recoverable text found under the 1 box we detected.',
    );
    for (const r of [report({ boxes: 14 }), report(), report({ noTextLayer: true })]) {
      const v2 = verdict(r);
      expect(`${v2.headline} ${v2.details.join(' ')} ${LIMIT_NOTE}`).not.toMatch(banned);
    }
  });

  it('reports text in the background colour separately from boxes', () => {
    const bg = finding({ reason: 'background-colour', colour: '#ffffff', text: 'Hidden' });
    const alone = verdict(
      report({
        boxes: 2,
        backgroundText: 1,
        pages: [page(1, { findings: [bg] })],
        pagesWithFindings: [1],
      }),
    );
    expect(alone.tone).toBe('found');
    expect(alone.headline).toBe('Text drawn in the background colour found in 1 place on 1 page.');
    expect(alone.details.join(' ')).toMatch(/No recoverable text found under the 2 boxes/);
    const both = verdict(
      report({
        boxes: 2,
        recoverable: 1,
        backgroundText: 1,
        pages: [page(1, { findings: [finding(), bg] })],
        pagesWithFindings: [1],
      }),
    );
    expect(both.headline).toBe('Recoverable text found under 1 of 2 boxes on 1 page.');
    expect(both.details.join(' ')).toMatch(
      /background colour \(invisible\) found in 1 place on 1 page \(page 1\)/,
    );
    for (const v of [alone, both])
      expect(`${v.headline} ${v.details.join(' ')}`).not.toMatch(banned);
  });

  it('explains a PDF with no text layer', () => {
    const v = verdict(report({ noTextLayer: true, pageCount: 3, pagesWithoutText: [1, 2, 3] }));
    expect(v.tone).toBe('none');
    expect(v.headline).toBe('No text layer to check: all 3 pages are images.');
  });

  it('adds notes for unapplied marks, image pages and invisible text', () => {
    const v = verdict(
      report({
        pageCount: 3,
        pages: [
          page(1, { findings: [finding({ reason: 'redact-unapplied', text: '' })] }),
          page(2, { charCount: 0, imageOnly: true }),
          page(3, { invisibleChars: 40 }),
        ],
        boxes: 1,
        unappliedRedactions: 1,
        pagesWithoutText: [2],
      }),
    );
    expect(v.tone).toBe('found');
    expect(v.details.join(' ')).toMatch(/marked for redaction but the redaction was never applied/);
    expect(v.details.join(' ')).toMatch(/1 page has no text layer \(page 2\)/);
    expect(v.details.join(' ')).toMatch(/Invisible text is present on 1 page \(page 3\)/);
  });
});

describe('finding wording', () => {
  it('labels boxes by colour and other covers by kind', () => {
    expect(findingLabel(finding())).toBe('Black box (#000000)');
    expect(findingLabel(finding({ colour: '#ffffff' }))).toBe('White box (#ffffff)');
    expect(findingLabel(finding({ reason: 'under-image', colour: null }))).toBe('Image');
    expect(findingLabel(finding({ reason: 'under-stroke' }))).toBe('Black lines (#000000)');
    expect(findingLabel(finding({ reason: 'background-colour', colour: '#ffffff' }))).toBe(
      'Text in the background colour (#ffffff)',
    );
    expect(findingReason(finding({ reason: 'background-colour' }))).toMatch(
      /drawn in the background colour \(invisible\)/,
    );
    expect(findingLabel(finding({ reason: 'under-annotation', annotation: 'Ink' }))).toBe(
      'Ink annotation',
    );
  });

  it('gives a reason for each kind without safety language', () => {
    for (const reason of [
      'under-box',
      'under-stroke',
      'background-colour',
      'under-image',
      'same-colour',
      'redact-unapplied',
      'under-annotation',
    ] as const) {
      const text = findingReason(finding({ reason }));
      expect(text.length).toBeGreaterThan(20);
      expect(text).not.toMatch(banned);
    }
  });

  it('describes position in words and points', () => {
    expect(position(finding(), { width: 300, height: 400 })).toBe(
      'top left, 18 × 88 pt from the top-left, 60 × 16 pt',
    );
    expect(
      position(finding({ rect: { x: 140, y: 190, width: 20, height: 20 } }), {
        width: 300,
        height: 400,
      }),
    ).toMatch(/^centre,/);
  });
});

describe('reportText', () => {
  it('has the file, date, counts, findings and the limit', () => {
    const r = report({
      pages: [page(1, { findings: [finding({ text: 'Jane Doe\nAccount 123' })] })],
      boxes: 2,
      recoverable: 1,
      pagesWithFindings: [1],
      other: [{ label: 'Document properties', detail: 'Author: J. Smith' }],
    });
    const out = reportText(r, 'filing.pdf', new Date(2026, 11, 7, 9, 5));
    expect(out).toContain('File:    filing.pdf');
    expect(out).toMatch(/Checked: 2026-12-07 09:05 \(UTC[+-]\d\d:\d\d\)/);
    expect(out).toContain('Boxes and marks detected:            2');
    expect(out).toContain('Result: Recoverable text found under 1 of 2 boxes on 1 page.');
    expect(out).toContain('1. Page 1: Black box (#000000), top left');
    expect(out).toContain('     Jane Doe\n     Account 123');
    expect(out).toContain(LIMIT_NOTE);
    expect(out).toContain('Document properties: Author: J. Smith');
    expect(out).not.toMatch(banned);
  });

  it('says None when there are no findings', () => {
    expect(reportText(report(), 'a.pdf', new Date())).toContain('Findings\n--------\nNone.');
  });
});
