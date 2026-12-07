import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { EditReport, EditSignal } from '../pdf';
import {
  headline,
  LIMIT_NOTE,
  metadataRows,
  reportText,
  revisionLines,
  revisionTitle,
  savesSentence,
  signatureLines,
  strengthCounts,
} from './edit-report';

const signal = (strength: EditSignal['strength'], title = 'Something.'): EditSignal => ({
  kind: 'dates',
  strength,
  title,
  detail: 'Detail.',
  where: 'Info dictionary',
});

const report = (over: Partial<EditReport> = {}): EditReport => ({
  fileSize: 2125,
  pageCount: 1,
  linearized: false,
  encrypted: false,
  revisions: [
    {
      index: 1,
      start: 0,
      end: 1222,
      xref: 'table',
      fromHeaders: false,
      objects: [],
      deleted: [],
      content: [],
      pagesBefore: null,
      pagesAfter: 1,
      changes: [],
    },
  ],
  signatures: [],
  metadata: {
    info: {
      producer: 'W',
      creator: 'W',
      created: 'D:20250303090000Z',
      modified: 'D:20250305143000Z',
    },
    xmp: null,
    id: ['aa', 'bb'],
  },
  signals: [],
  retype: [],
  annotationsOverText: [],
  noTextLayer: false,
  notes: [],
  ...over,
});

/** Words the page must never use as a verdict (PROJECT_PLAN.md §11.9). */
const BANNED = /\b(fake|forged?|forgery|genuine|authentic(ity)?|safe(ly)?|tamper(ed|ing)?)\b/i;

describe('headline', () => {
  it('says no edit signals found, with the save count', () => {
    const h = headline(report());
    expect(h).toEqual({
      tone: 'clear',
      headline: 'No edit signals found.',
      details: ['The file was saved once, with no later saves added to it.'],
    });
  });
  it('counts signals by strength, strongest first', () => {
    const h = headline(
      report({ signals: [signal('common'), signal('strong'), signal('check'), signal('strong')] }),
    );
    expect(h.tone).toBe('strong');
    expect(h.headline).toBe(
      '4 signals found: 2 strong, 1 worth checking, 1 common and usually innocent.',
    );
    expect(headline(report({ signals: [signal('common')] })).tone).toBe('clear');
    expect(strengthCounts([signal('check')])).toBe('1 worth checking');
  });
  it('mentions linearization and files with no text layer', () => {
    expect(savesSentence(report({ linearized: true }))).toMatch(/linearized \(fast web view\)/);
    expect(headline(report({ noTextLayer: true })).details[1]).toMatch(/No page has a text layer/);
    expect(savesSentence(report({ revisions: [] }))).toMatch(/couldn’t be read/);
  });
});

describe('saves and metadata', () => {
  it('titles each save with its byte range', () => {
    const r = report();
    const [first] = r.revisions;
    if (!first) throw new Error('no save');
    expect(revisionTitle(first, 2)).toBe(
      'Save 1 of 2, when the file was made: bytes 0–1,222 (cross-reference table)',
    );
    const later = { ...first, index: 2, start: 1222, end: 2125, xref: 'stream' as const };
    expect(revisionTitle(later, 2)).toBe(
      'Save 2 of 2: bytes 1,222–2,125, 903 bytes added (cross-reference stream)',
    );
    expect(revisionLines(later)).toEqual(['No objects found in this save.']);
  });
  it('lists metadata with the date gap', () => {
    expect(metadataRows(report())).toEqual([
      ['Producer (Info)', 'W'],
      ['Creator (Info)', 'W'],
      ['Created (Info)', '2025-03-03 09:00 UTC (D:20250303090000Z)'],
      ['Modified (Info)', '2025-03-05 14:30 UTC (D:20250305143000Z)'],
      ['Gap', '2 days 5 hours 30 minutes'],
      ['File ID', 'aa / bb (different)'],
    ]);
  });
  it('describes signatures by byte range', () => {
    const r = report({
      signatures: [
        {
          index: 1,
          name: 'A. Signer',
          signedAt: null,
          timestamp: false,
          end: 1592,
          revision: 2,
          laterRevisions: [3],
          malformed: false,
        },
      ],
    });
    expect(signatureLines(r)).toEqual([
      'Signature 1, A. Signer: covers bytes up to 1,592; 1 save came after it (3).',
    ]);
  });
});

describe('reportText', () => {
  it('includes the file, every signal with where it came from, and the limit note', () => {
    const t = reportText(
      report({ signals: [signal('strong', 'Save 2 changed what page 1 draws.')] }),
      'statement.pdf',
      new Date('2025-03-07T10:00:00Z'),
    );
    expect(t).toContain('File: statement.pdf');
    expect(t).toContain('Size: 2,125 bytes');
    expect(t).toContain('Checked: 2025-03-07 10:00 UTC, in the browser (nothing uploaded)');
    expect(t).toContain('Strong: Save 2 changed what page 1 draws.\n  Where: Info dictionary');
    expect(t).toContain(LIMIT_NOTE);
  });
});

describe('wording', () => {
  it('never uses verdict words in the report or the page', () => {
    const t = reportText(report({ signals: [signal('strong')] }), 'x.pdf', new Date(0));
    expect(t).not.toMatch(BANNED);
    const sources = [
      '../pdf/edit-signals.ts',
      '../pdf/edit-check.ts',
      './edit-report.ts',
      '../../content/tools/check-if-pdf-was-edited.yaml',
      '../../tools/check-if-pdf-was-edited.astro',
    ].map((p) => readFileSync(new URL(p, import.meta.url), 'utf8'));
    for (const s of sources) expect(s).not.toMatch(BANNED);
  });
  it('says no signals is not proof, names innocent causes and the original source', () => {
    expect(LIMIT_NOTE).toMatch(/No signals is not proof/);
    expect(LIMIT_NOTE).toMatch(
      /compressing, merging, filling in a form, signing, printing to PDF or re-saving in a viewer/,
    );
    expect(LIMIT_NOTE).toMatch(/original download from its source/);
  });
});
