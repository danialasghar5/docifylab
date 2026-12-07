import { describe, expect, it } from 'vitest';
import {
  annotationsOverText,
  coverAndRetype,
  describeChanges,
  fontFamily,
  fontSignals,
  formatGap,
  type MetadataSummary,
  metadataSignals,
  parseAnyDate,
  parseXmp,
  type RevisionSummary,
  RULES,
  revisionStrength,
  ruleLines,
  SAME_TIME_MS,
  signatureSignals,
  summarizeSignatures,
} from './edit-signals.ts';
import { COVER_THRESHOLD, type Cover, type Glyph, type WalkResult } from './redaction.ts';

const glyph = (str: string, x: number, order: number, over: Partial<Glyph> = {}): Glyph => ({
  str,
  box: { x0: x, y0: 100, x1: x + 6, y1: 112 },
  order,
  size: 12,
  u0: x,
  u1: x + 6,
  v: 110,
  colour: '#000000',
  invisible: false,
  ...over,
});

const box = (x0: number, x1: number, order: number, over: Partial<Cover> = {}): Cover => ({
  kind: 'box',
  box: { x0, y0: 98, x1, y1: 114 },
  order,
  colour: '#ffffff',
  fillRatio: 1,
  alpha: 1,
  blend: 'source-over',
  ...over,
});

const walk = (glyphs: Glyph[], covers: Cover[]): WalkResult => ({ glyphs, covers, imageCount: 0 });
const size = { width: 300, height: 200 };

const meta = (
  over: Partial<MetadataSummary['info']> = {},
  rest: Partial<MetadataSummary> = {},
): MetadataSummary => ({
  info: {
    producer: 'A',
    creator: 'A',
    created: 'D:20250101000000Z',
    modified: 'D:20250101000000Z',
    ...over,
  },
  xmp: null,
  id: null,
  ...rest,
});

const rev = (index: number, over: Partial<RevisionSummary> = {}): RevisionSummary => ({
  index,
  start: 0,
  end: 10,
  xref: 'table',
  fromHeaders: false,
  objects: [],
  deleted: [],
  content: [],
  pagesBefore: 1,
  pagesAfter: 1,
  changes: [],
  ...over,
});

describe('rule table', () => {
  it('has one line per rule, ending in its strength', () => {
    expect(ruleLines()).toHaveLength(RULES.length);
    expect(ruleLines()[0]).toBe(
      'Later save: a save after the first replaced or added a page content stream, or added a page → strong',
    );
  });
});

describe('coverAndRetype', () => {
  const old = [glyph('1', 100, 1), glyph('2', 106, 2)];
  it('finds a white box over earlier text with new text on top', () => {
    const found = coverAndRetype(1, size, walk([...old, glyph('9', 100, 4)], [box(98, 114, 3)]));
    expect(found).toEqual([
      {
        page: 1,
        rect: { x: 98, y: 98, width: 16, height: 16 },
        colour: '#ffffff',
        hidden: '12',
        drawn: '9',
      },
    ]);
  });
  it('ignores a box with nothing drawn on top (a plain cover-up)', () => {
    expect(coverAndRetype(1, size, walk(old, [box(98, 114, 3)]))).toEqual([]);
  });
  it('ignores a box drawn before any text (a background panel)', () => {
    expect(coverAndRetype(1, size, walk([glyph('9', 100, 4)], [box(98, 114, 0)]))).toEqual([]);
  });
  it('ignores a black box and a see-through one', () => {
    const g = [...old, glyph('9', 100, 4)];
    expect(coverAndRetype(1, size, walk(g, [box(98, 114, 3, { colour: '#000000' })]))).toEqual([]);
    expect(coverAndRetype(1, size, walk(g, [box(98, 114, 3, { alpha: 0.5 })]))).toEqual([]);
  });
  it('uses a page-sized background as the page colour', () => {
    const bg = box(0, 300, 0, { colour: '#ffffcc', box: { x0: 0, y0: 0, x1: 300, y1: 200 } });
    const g = [...old, glyph('9', 100, 4)];
    expect(
      coverAndRetype(1, size, walk(g, [bg, box(98, 114, 3, { colour: '#ffffcc' })])),
    ).toHaveLength(1);
    expect(coverAndRetype(1, size, walk(g, [bg, box(98, 114, 3)]))).toEqual([]);
  });
  it('needs at least half of a character covered', () => {
    expect(COVER_THRESHOLD).toBe(0.5);
    // Covers 2 of the 6 points of the glyph at 100–106.
    const g = [glyph('1', 100, 1), glyph('9', 104, 4)];
    expect(coverAndRetype(1, size, walk(g, [box(104, 120, 3)]))).toEqual([]);
  });
});

describe('annotationsOverText', () => {
  it('lists FreeText and Stamp annotations on text, not other kinds or empty areas', () => {
    const g = [glyph('1', 100, 1)];
    const marks = [
      {
        subtype: 'FreeText',
        box: { x0: 98, y0: 98, x1: 110, y1: 114 },
        colour: null,
        contents: ' 9 ',
      },
      { subtype: 'Text', box: { x0: 98, y0: 98, x1: 110, y1: 114 }, colour: null },
      { subtype: 'Stamp', box: { x0: 200, y0: 0, x1: 250, y1: 50 }, colour: null },
    ];
    expect(annotationsOverText(2, g, marks)).toEqual([
      {
        page: 2,
        subtype: 'FreeText',
        rect: { x: 98, y: 98, width: 12, height: 16 },
        under: '1',
        contents: '9',
      },
    ]);
  });
});

describe('metadata', () => {
  it('parses XMP in attribute and element form, with history', () => {
    const x =
      parseXmp(`<rdf:Description pdf:Producer="P &amp; Q" xmp:CreateDate="2025-01-01T00:00:00Z">
      <xmp:CreatorTool><rdf:Alt><rdf:li xml:lang="x-default">Writer</rdf:li></rdf:Alt></xmp:CreatorTool>
      <xmpMM:History><rdf:Seq>
        <rdf:li stEvt:action="converted" stEvt:softwareAgent="A"/>
        <rdf:li><stEvt:action>saved</stEvt:action><stEvt:when>2025-01-02T00:00:00Z</stEvt:when></rdf:li>
      </rdf:Seq></xmpMM:History></rdf:Description>`);
    expect(x.producer).toBe('P & Q');
    expect(x.creatorTool).toBe('Writer');
    expect(x.createDate).toBe('2025-01-01T00:00:00Z');
    expect(x.history).toEqual([
      { action: 'converted', softwareAgent: 'A', when: null, changed: null },
      { action: 'saved', softwareAgent: null, when: '2025-01-02T00:00:00Z', changed: null },
    ]);
  });

  it('reads PDF and ISO dates with time zones', () => {
    expect(parseAnyDate("D:20250303090000+05'30'")).toBe(Date.UTC(2025, 2, 3, 3, 30));
    expect(parseAnyDate('2025-03-03T09:00:00+01:00')).toBe(Date.UTC(2025, 2, 3, 8));
    expect(parseAnyDate('2025-03-03T09:00:00')).toBe(Date.UTC(2025, 2, 3, 9));
    expect(parseAnyDate('nonsense')).toBeNull();
    expect(formatGap(2 * 86_400_000 + 5.5 * 3_600_000)).toBe('2 days 5 hours 30 minutes');
    expect(formatGap(40_000)).toBe('40 seconds');
  });

  it('finds nothing when the copies agree and the dates match', () => {
    expect(metadataSignals(meta())).toEqual([]);
    expect(metadataSignals(meta({}, { id: ['ab', 'AB'] }))).toEqual([]);
  });

  it('treats dates up to a minute apart as the same moment', () => {
    expect(SAME_TIME_MS).toBe(60_000);
    expect(metadataSignals(meta({ modified: 'D:20250101000100Z' }))).toEqual([]);
    const later = metadataSignals(meta({ modified: 'D:20250101000101Z' }));
    expect(later.map((s) => `${s.kind}:${s.strength}`)).toEqual(['dates:check']);
    const before = metadataSignals(meta({ modified: 'D:20241231000000Z' }));
    expect(before[0]?.title).toBe('The modification date is 1 day before the creation date.');
  });

  it('compares Info with XMP and reports Producer and Creator neutrally', () => {
    const s = metadataSignals(
      meta(
        { producer: 'Editor 2', creator: 'Writer 1' },
        {
          xmp: {
            producer: 'Writer 1',
            creatorTool: 'Writer 1',
            createDate: null,
            modifyDate: null,
            history: [],
          },
          id: ['aa', 'bb'],
        },
      ),
    );
    expect(s.map((x) => `${x.kind}:${x.strength}`)).toEqual([
      'metadata-mismatch:check',
      'file-id:check',
      'producer-creator:common',
    ]);
    expect(s[2]?.title).toBe(
      'Producer says it was last written by “Editor 2”, but the document was created with “Writer 1”.',
    );
  });

  it('rates XMP history from one program as common', () => {
    const history = [
      { action: 'created', softwareAgent: 'A', when: null, changed: null },
      { action: 'saved', softwareAgent: 'a', when: null, changed: null },
    ];
    const s = metadataSignals(
      meta(
        {},
        { xmp: { producer: null, creatorTool: null, createDate: null, modifyDate: null, history } },
      ),
    );
    expect(s.map((x) => `${x.kind}:${x.strength}`)).toEqual(['xmp-history:common']);
  });
});

describe('fontSignals', () => {
  const f = (page: number, name: string, embedded = true, ref: number | null = null) => ({
    page,
    name,
    embedded,
    ref,
  });
  it('flags two subsets of one font on a page, strong when one came in a later save', () => {
    const fonts = [f(1, 'ABCDEF+Arial', true, 5), f(1, 'GHIJKL+Arial', true, 9)];
    expect(fontSignals(fonts, new Map()).map((s) => s.strength)).toEqual(['check']);
    const later = fontSignals(fonts, new Map([[9, 2]]));
    expect(later.map((s) => s.strength)).toEqual(['strong']);
    expect(later[0]?.detail).toMatch(/^One of them was added in save 2\./);
  });
  it('rates subsets split across pages as common', () => {
    const s = fontSignals([f(1, 'ABCDEF+Arial'), f(2, 'GHIJKL+Arial')], new Map());
    expect(s.map((x) => `${x.kind}:${x.strength}`)).toEqual(['font-subsets:common']);
  });
  it('flags embedded and non-embedded versions of a family on one page', () => {
    expect(fontFamily('ABCDEF+Arial,Bold')).toBe('arial');
    expect(fontFamily('ArialMT')).toBe('arial');
    const s = fontSignals([f(3, 'ABCDEF+ArialMT'), f(3, 'Arial', false)], new Map());
    expect(s.map((x) => `${x.kind}:${x.strength}:${x.page}`)).toEqual(['mixed-embedding:check:3']);
  });
  it('finds nothing in one subset per font', () => {
    expect(
      fontSignals([f(1, 'ABCDEF+Arial'), f(2, 'ABCDEF+Arial'), f(1, 'QWERTY+Times')], new Map()),
    ).toEqual([]);
  });
});

describe('saves', () => {
  it('rates saves by what they changed', () => {
    expect(
      revisionStrength(rev(2, { content: [{ page: 1, how: 'replaced', before: 1, after: 1 }] })),
    ).toBe('strong');
    expect(
      revisionStrength(rev(2, { objects: [{ num: 4, added: true, kind: 'images', pages: [1] }] })),
    ).toBe('check');
    expect(
      revisionStrength(
        rev(2, { objects: [{ num: 4, added: true, kind: 'form-fields', pages: [1] }] }),
      ),
    ).toBe('common');
  });
  it('describes changes in plain lines', () => {
    const lines = describeChanges(
      [
        { num: 4, added: true, kind: 'annotations', pages: [1], detail: 'Highlight' },
        { num: 5, added: true, kind: 'annotations', pages: [2], detail: 'Highlight' },
        { num: 6, added: false, kind: 'form-fields', pages: [], detail: 'Name' },
      ],
      [{ page: 3, how: 'new-page', before: 0, after: 1 }],
      2,
      3,
      [8],
    ).map((l) => l.text);
    expect(lines).toEqual([
      'Page content: page 3 is a new page',
      'Annotations: 2 × Highlight added on pages 1, 2',
      'Form fields: 1 field (Name) replaced',
      'Deleted: 1 object marked as free',
    ]);
  });
});

describe('signatures', () => {
  const span = (end: number) => ({
    byteRange: [0, 10, 20, end - 20] as [number, number, number, number],
    end,
    name: 'S',
    signedAt: null,
    timestamp: false,
  });
  const revs = [
    { index: 1, start: 0, end: 100 },
    { index: 2, start: 100, end: 200 },
    { index: 3, start: 200, end: 300 },
  ];
  it('finds the saves after a signature', () => {
    const [s] = summarizeSignatures([span(200)], revs, 300, () => false);
    expect(s).toMatchObject({ revision: 2, laterRevisions: [3], malformed: false });
    const [whole] = summarizeSignatures([span(300)], revs, 300, () => true);
    expect(whole?.laterRevisions).toEqual([]);
    const [bad] = summarizeSignatures([span(400)], revs, 300, () => false);
    expect(bad?.malformed).toBe(true);
  });
  it('rates what came after signing', () => {
    const [s] = summarizeSignatures([span(200)], revs, 300, () => false);
    const content = rev(3, { content: [{ page: 1, how: 'appended', before: 1, after: 2 }] });
    const form = rev(3, { objects: [{ num: 9, added: false, kind: 'form-fields', pages: [1] }] });
    const font = rev(3, { objects: [{ num: 9, added: true, kind: 'other', pages: [] }] });
    const strength = (r: RevisionSummary) =>
      signatureSignals(s ? [s] : [], [rev(1), rev(2), r])[0]?.strength;
    expect(strength(content)).toBe('strong');
    expect(strength(form)).toBe('common');
    expect(strength(font)).toBe('check');
  });
});
