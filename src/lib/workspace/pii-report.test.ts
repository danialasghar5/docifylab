import { describe, expect, it } from 'vitest';
import type { PositionedText } from '../pdf/text';
import { DETECTOR_IDS } from '../pii/detectors';
import { PRESETS, type PresetId } from '../pii/presets';
import { scanPage, scanPages } from '../pii/scan';
import { csvReport, findingsText, gaps, headline, mask } from './pii-report';

const run = (str: string, y: number): PositionedText => ({
  str,
  x: 50,
  y,
  width: str.length * 5,
  size: 10,
});
const page = (n: number, lines: string[]) => ({
  page: n,
  width: 612,
  height: 792,
  items: lines.map((l, i) => run(l, 100 + i * 14)),
});

describe('mask', () => {
  it('keeps the last four letters or digits and the punctuation', () => {
    expect(mask('4111 1111 1111 1111')).toBe('•••• •••• •••• 1111');
    expect(mask('alex@example.com')).toBe('••••@••••••e.com');
    expect(mask('AB 12 34 56 C')).toBe('•• •• •4 56 C');
    expect(mask('abc')).toBe('abc');
  });
});

describe('headline', () => {
  it('counts items and pages', () => {
    const r = scanPages(
      [page(1, ['alex@example.com']), page(2, ['nothing here']), page(3, [])],
      DETECTOR_IDS,
    );
    const h = headline(r);
    expect(h.tone).toBe('found');
    expect(h.text).toBe('Found 1 likely personal data item on 1 of 2 checked pages.');
    expect(h.details[0]).toContain('1 page has no text layer (page 3)');
  });
  it('never claims the document has no personal data', () => {
    const r = scanPages([page(1, ['Nothing to see'])], DETECTOR_IDS);
    const h = headline(r);
    expect(h.text).toBe('No items of the checked types were found.');
    const text = findingsText(r, 'all', false, true);
    expect(text).not.toMatch(/no personal data|safe|clean|compliant|anonymi[sz]ed/i);
    expect(text).toContain('Not detected by this check:');
    expect(text).toContain('Names');
  });
  it('says when every page is a scan', () => {
    expect(headline(scanPages([page(1, []), page(2, [])], DETECTOR_IDS)).text).toBe(
      'No text layer to check: all 2 pages are images.',
    );
  });
});

describe('gaps', () => {
  it('lists the HIPAA identifiers the tool cannot detect', () => {
    const g = gaps('hipaa', false);
    const ids = g.notDetected.map((c) => c.identifier);
    expect(ids).toContain('(A) Names');
    expect(ids).toContain('(Q) Full-face photographs and comparable images');
    expect(ids).toContain('(B) Geographic subdivisions smaller than a state');
    expect(gaps('hipaa', true).partial.map((c) => c.identifier)).toContain(
      '(B) Geographic subdivisions smaller than a state',
    );
  });
  it('covers all 18 Safe Harbor identifiers', () => {
    expect(PRESETS.hipaa.coverage(false)).toHaveLength(18);
  });
  it('gives every preset a names gap', () => {
    for (const id of Object.keys(PRESETS) as PresetId[])
      expect(gaps(id, true).notDetected.some((c) => /names/i.test(c.identifier))).toBe(true);
  });
});

describe('csvReport', () => {
  const r = scanPages([page(1, ['Card 4111 1111 1111 1111', '=cmd@example.com'])], DETECTOR_IDS);
  it('masks values by default', () => {
    const csv = csvReport(r, { full: false });
    expect(csv.split('\r\n')[0]).toBe(
      '﻿Page,Type,Value (masked),Validation,Reason,Also fits,X (pt),Y (pt)',
    );
    expect(csv).toContain('•••• •••• •••• 1111');
    expect(csv).not.toContain('4111 1111 1111 1111');
    expect(csv).toContain('Format + checksum valid');
  });
  it('writes full values on request, guarded against formulas', () => {
    const csv = csvReport(r, { full: true });
    expect(csv).toContain('4111 1111 1111 1111');
    // The email starts after "=", so it is not at the cell start; a value starting with = would be guarded.
    expect(csv).toContain('cmd@example.com');
    const guarded = csvReport(
      {
        ...r,
        pages: [{ ...r.pages[0]!, findings: [{ ...r.pages[0]!.findings[0]!, value: '=1+1' }] }],
      },
      { full: true },
    );
    expect(guarded).toContain("'=1+1");
  });
});

describe('scanPage positions', () => {
  it('reports approximate positions', () => {
    const p = scanPage(page(1, ['alex@example.com']), DETECTOR_IDS);
    expect(p.findings[0]?.rect).toEqual({ x: 50, y: 92, width: 80, height: 10 });
  });
});
