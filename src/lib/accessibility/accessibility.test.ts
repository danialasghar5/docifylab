import { createRequire } from 'node:module';
import { beforeAll, describe, expect, it } from 'vitest';
import { configurePdfJs } from '../pdf/pdfjs.ts';
import { configureQpdf, protect } from '../pdf/qpdf.ts';
import { textPdf } from '../pdf/test-fixtures.ts';
import { readTextItems } from './content.ts';
import {
  checkDocument,
  type DocumentFacts,
  isLanguageTag,
  readEncryption,
  xmpTitle,
} from './document.ts';
import { checkAccessibility } from './index.ts';
import { CHECKS } from './registry.ts';
import { resolveRole, roleProblems } from './structure.ts';
import { weakAlt } from './structure-checks.ts';
import { type FixtureSpec, GOOD, taggedPdf } from './test-fixtures.ts';
import type { AccessibilityReport, Finding } from './types.ts';

const require = createRequire(import.meta.url);

beforeAll(() => {
  configureQpdf({ wasmUrl: require.resolve('@neslinesli93/qpdf-wasm/dist/qpdf.wasm') });
  configurePdfJs({ load: () => import('pdfjs-dist/legacy/build/pdf.mjs') });
});

const run = async (spec: FixtureSpec) => checkAccessibility(await taggedPdf(spec));
const find = (r: AccessibilityReport, id: string): Finding => {
  const f = r.findings.find((x) => x.id === id);
  if (!f) throw new Error(`no finding ${id}`);
  return f;
};

describe('registry', () => {
  it('has unique ids, a title, a fix and well-formed references for every check', () => {
    expect(CHECKS.length).toBe(34); // the number stated on the tool page
    expect(new Set(CHECKS.map((c) => c.id)).size).toBe(CHECKS.length);
    for (const c of CHECKS) {
      expect(c.title).not.toBe('');
      expect(c.fix.length).toBeGreaterThan(20);
      for (const m of c.matterhorn) expect(m).toMatch(/^\d{2}-\d{3}$/);
      for (const w of c.wcag) expect(w).toMatch(/^[1-4]\.\d\.\d+$/);
    }
  });
});

describe('pure helpers', () => {
  it('validates BCP 47 language tags by shape', () => {
    for (const t of ['en', 'en-US', 'de-CH', 'zh-Hant-TW', 'es-419', 'sr-Latn-RS', 'x-klingon'])
      expect(isLanguageTag(t), t).toBe(true);
    for (const t of ['english', 'en_US', 'e', 'en-', '', 'en-US-'])
      expect(isLanguageTag(t), t).toBe(false);
  });

  it('resolves role maps and reports unmapped and circular types', () => {
    const map = new Map([
      ['Heading', 'H1'],
      ['Chain', 'Heading'],
      ['A', 'B'],
      ['B', 'A'],
      ['P', 'Span'],
    ]);
    expect(resolveRole('Chain', map)).toBe('H1');
    expect(resolveRole('A', map)).toBeNull();
    const problems = roleProblems(map, ['Chain', 'A', 'Orphan', 'P']);
    expect(problems.map((p) => `${p.type}:${p.kind}`).sort()).toEqual([
      'A:circular',
      'Orphan:unmapped',
      'P:standard-remapped',
    ]);
  });

  it('flags file names and generic words as weak alternate text', () => {
    for (const a of ['IMG_1234.jpg', 'image', 'Picture 3', 'DSC00012', 'logo.png', 'graphic'])
      expect(weakAlt(a), a).toBe(true);
    for (const a of [
      'Bar chart of income by year',
      'Company logo: DocifyLab',
      'Photo of the team at the 2026 retreat',
    ])
      expect(weakAlt(a), a).toBe(false);
  });

  it('reads dc:title from XMP', () => {
    expect(
      xmpTitle(
        '<dc:title><rdf:Alt><rdf:li xml:lang="x-default">A &amp; B</rdf:li></rdf:Alt></dc:title>',
      ),
    ).toBe('A & B');
    expect(xmpTitle('<dc:creator/>')).toBeNull();
  });

  it('reads /P from an inline or referenced encryption dictionary', () => {
    const enc = (s: string) => new TextEncoder().encode(s);
    expect(readEncryption(enc('trailer << /Encrypt << /Filter /Standard /P -3904 >> >>'))).toEqual({
      hasP: true,
      p: -3904,
    });
    expect(
      readEncryption(
        enc('7 0 obj << /Filter /Standard /R 3 /P -1028 >> endobj trailer << /Encrypt 7 0 R >>'),
      ),
    ).toEqual({ hasP: true, p: -1028 });
    expect(
      readEncryption(
        enc('7 0 obj << /Filter /Standard /R 3 >> endobj trailer << /Encrypt 7 0 R >>'),
      ),
    ).toEqual({ hasP: false, p: null });
  });

  it('fails encryption when bit 10 of /P is off, passes when it is on', () => {
    const base: DocumentFacts = {
      pageCount: 1,
      marked: true,
      suspects: false,
      hasStructTreeRoot: true,
      lang: 'en',
      displayDocTitle: true,
      hasXmp: true,
      xmpTitle: 'T',
      infoTitle: 'T',
      pdfuaPart: null,
      outlineItems: 0,
      encryption: null,
      pagesWithText: 1,
    };
    // -1028 = all bits set except bits 3 and 11; bit 10 (512) is on.
    expect(
      checkDocument({ ...base, encryption: { hasP: true, p: -1028 } }).encryption?.result,
    ).toBe('passed');
    expect(
      checkDocument({ ...base, encryption: { hasP: true, p: -1028 & ~512 } }).encryption?.result,
    ).toBe('failed');
    expect(
      checkDocument({ ...base, encryption: { hasP: false, p: null } }).encryption?.result,
    ).toBe('failed');
  });

  it('finds text outside marked content and artifacts nested in tagged content', () => {
    const facts = readTextItems([
      { type: 'beginMarkedContentProps', tag: 'P', id: 'p3R_mc0' },
      { str: 'Tagged' },
      { type: 'beginMarkedContent', tag: 'Artifact' },
      { str: 'x' },
      { type: 'endMarkedContent' },
      { type: 'endMarkedContent' },
      { str: 'Loose text' },
      { str: '�' },
    ]);
    expect(facts.mcText[0]).toBe('Tagged');
    expect(facts.untaggedChars).toBe(11);
    expect(facts.untaggedSample).toMatch(/^Loose text/);
    expect(facts.artifactInTagged).toBe(1);
    expect(facts.replacementChars).toBe(1);
    expect(facts.privateUseChars).toBe(1);
  });
});

describe('checkAccessibility', () => {
  it('reports an untagged file as failed and skips the structure checks', async () => {
    const r = await checkAccessibility(
      await textPdf(['Hello world', 'Second page'], { title: 'Plain' }),
    );
    expect(r.tagged).toBe(false);
    expect(find(r, 'tagged').result).toBe('failed');
    expect(find(r, 'figure-alt').result).toBe('na');
    expect(find(r, 'untagged-content').result).toBe('na');
    expect(find(r, 'headings-present').result).toBe('review');
    expect(find(r, 'reading-order').result).toBe('review');
    expect(r.readingOrder).toEqual([]);
    // pdf-lib's standard Helvetica is never embedded.
    expect(find(r, 'fonts-embedded').result).toBe('failed');
    expect(find(r, 'fonts-embedded').items[0]).toMatch(/^Helvetica \(Type1\)/);
  });

  it('passes the document-level checks on a well-made tagged file', async () => {
    const r = await run({ ...GOOD, pdfua: true });
    for (const id of [
      'tagged',
      'suspects',
      'title-metadata',
      'display-title',
      'language',
      'encryption',
      'pdfua-id',
      'fonts-embedded',
      'unicode',
      'scanned',
      'untagged-content',
      'artifact-nesting',
      'role-map',
      'headings-present',
      'heading-first',
      'heading-skip',
      'figure-alt',
      'link-tagged',
      'link-alt',
      'tab-order',
      'contrast',
    ])
      expect(find(r, id).result, id).toBe('passed');
    expect(find(r, 'alt-quality').result).toBe('review');
    expect(find(r, 'reading-order').result).toBe('review');
    expect(find(r, 'bookmarks').result).toBe('na');
    expect(r.counts.failed).toBe(0);
    expect(r.readingOrder.map((e) => `${e.type}: ${e.text}`)).toEqual([
      'H1: Annual report 2026',
      'P: Our year in numbers.',
      'Figure: [alternate text] Bar chart: income rose from 2 to 3 million.',
      'H2: Income',
      'P: Income rose by half.',
    ]);
  });

  it('fails a missing language, title and DisplayDocTitle', async () => {
    const r = await run({ ...GOOD, lang: null, title: null, displayDocTitle: null });
    expect(find(r, 'language').result).toBe('failed');
    expect(find(r, 'title-metadata').result).toBe('failed');
    expect(find(r, 'title-metadata').detail).toBe('The document has no title and no XMP metadata.');
    expect(find(r, 'display-title').result).toBe('failed');
    const bad = await run({ ...GOOD, lang: 'English', displayDocTitle: false });
    expect(find(bad, 'language').detail).toContain('“English” is not a valid language tag');
    expect(find(bad, 'display-title').detail).toMatch(/set to false/);
  });

  it('lists each figure without alternate text with its page, and weak alt text for review', async () => {
    const r = await run({
      pages: [
        {
          content: [
            { s: 'H1', text: 'Photos' },
            { s: 'Figure', graphic: true },
          ],
        },
        {
          content: [
            { s: 'Figure', graphic: true, alt: 'IMG_1234.jpg' },
            { s: 'Figure', graphic: true },
          ],
        },
      ],
    });
    const f = find(r, 'figure-alt');
    expect(f.result).toBe('failed');
    expect(f.count).toBe(2);
    expect(f.pages).toEqual([1, 2]);
    expect(f.items).toEqual([
      'Page 1: Figure with no alternate text',
      'Page 2: Figure with no alternate text',
    ]);
    const q = find(r, 'alt-quality');
    expect(q.result).toBe('review');
    expect(q.items).toEqual([
      'Page 2: alternate text “IMG_1234.jpg” looks like a file name or a generic word',
    ]);
  });

  it('fails a heading that skips a level and a first heading that is not H1', async () => {
    const r = await run({
      pages: [
        {
          content: [
            { s: 'H2', text: 'Start' },
            { s: 'H4', text: 'Too deep' },
            { s: 'P', text: 'Body' },
          ],
        },
      ],
    });
    expect(find(r, 'heading-first').result).toBe('failed');
    const skip = find(r, 'heading-skip');
    expect(skip.result).toBe('failed');
    expect(skip.items).toEqual(['Page 1: H2 “Start” is followed by H4 “Too deep”']);
  });

  it('resolves role-mapped headings and fails circular maps', async () => {
    const r = await run({
      roleMap: { Title: 'H1', Loop: 'Loop2', Loop2: 'Loop' },
      pages: [
        {
          content: [
            { s: 'Title', text: 'Mapped heading' },
            { s: 'Loop', text: 'Odd' },
          ],
        },
      ],
    });
    expect(find(r, 'heading-first').result).toBe('passed');
    const rm = find(r, 'role-map');
    expect(rm.result).toBe('failed');
    expect(rm.items[0]).toContain('“Loop” maps in a loop');
    expect(r.readingOrder[0]?.type).toBe('Title (H1)');
  });

  it('fails a table without header cells, and one without Scope', async () => {
    const row = (cells: string[], s = 'TD') => ({
      s: 'TR',
      kids: cells.map((t) => ({ s, text: t })),
    });
    const r = await run({
      pages: [
        {
          content: [
            { s: 'H1', text: 'Tables' },
            { s: 'Table', kids: [row(['a', 'b']), row(['c', 'd'])] },
            { s: 'Table', kids: [row(['Name', 'Age'], 'TH'), row(['Ann', '40'])] },
            {
              s: 'Table',
              kids: [
                { s: 'TR', kids: [{ s: 'TH', text: 'Year', scope: 'Column' }] },
                row(['2026']),
              ],
            },
          ],
        },
      ],
    });
    const h = find(r, 'table-headers');
    expect(h.result).toBe('failed');
    expect(h.items).toEqual(['Page 1: table 1 has no header cells (TH)']);
    const sc = find(r, 'table-scope');
    expect(sc.result).toBe('failed');
    expect(sc.items).toEqual(['Page 1: table 2: 2 of 2 header cells without Scope']);
    expect(find(r, 'table-structure').result).toBe('passed');
  });

  it('fails a table whose cells are not in rows, and a broken list', async () => {
    const r = await run({
      pages: [
        {
          content: [
            { s: 'Table', kids: [{ s: 'TD', text: 'loose cell' }] },
            {
              s: 'L',
              kids: [
                { s: 'P', text: 'not an item' },
                {
                  s: 'LI',
                  kids: [
                    { s: 'Lbl', text: '1.' },
                    { s: 'LBody', text: 'ok' },
                  ],
                },
              ],
            },
          ],
        },
      ],
    });
    expect(find(r, 'table-structure').result).toBe('failed');
    const l = find(r, 'list-structure');
    expect(l.result).toBe('failed');
    expect(l.items).toEqual(['Page 1: list contains P instead of LI']);
  });

  it('fails a link with no Link tag and no description', async () => {
    const r = await run({
      pages: [{ content: [{ s: 'P', text: 'See the site.' }], annots: [{ subtype: 'Link' }] }],
    });
    expect(find(r, 'link-tagged').result).toBe('failed');
    expect(find(r, 'link-tagged').items).toEqual(['Page 1: link not in the structure tree']);
    expect(find(r, 'link-alt').result).toBe('failed');
  });

  it('fails form fields without a tooltip or a Form tag, and pages without /Tabs /S', async () => {
    const r = await run({
      pages: [
        {
          content: [
            { s: 'Form', annot: { subtype: 'Widget', tu: 'Your name' } },
            { s: 'Form', annot: { subtype: 'Widget' } },
          ],
          annots: [{ subtype: 'Widget', tu: 'Email' }],
          tabs: null,
        },
      ],
    });
    const tu = find(r, 'widget-tu');
    expect(tu.result).toBe('failed');
    expect(tu.count).toBe(1);
    expect(tu.items).toEqual(['Page 1: form field “field2” with no tooltip (TU)']);
    expect(find(r, 'widget-tagged').count).toBe(1);
    expect(find(r, 'tab-order').result).toBe('failed');
    expect(find(r, 'tab-order').items).toEqual(['Page 1: no tab order set']);
  });

  it('ignores hidden annotations', async () => {
    const r = await run({
      ...GOOD,
      pages: [{ ...(GOOD.pages[0] as object), annots: [{ subtype: 'Text', hidden: true }] }],
    });
    expect(find(r, 'annot-tagged').result).toBe('na');
  });

  it('fails a non-embedded font', async () => {
    const r = await run({ ...GOOD, embedFont: false });
    const f = find(r, 'fonts-embedded');
    expect(f.result).toBe('failed');
    expect(f.items).toEqual(['Helvetica (Type1), page 1']);
    expect(find(r, 'unicode').result).toBe('passed');
  });

  it('fails a scanned page with no text layer', async () => {
    const r = await run({ pages: [{ content: [{ s: 'H1', text: 'Cover' }] }, { image: true }] });
    const f = find(r, 'scanned');
    expect(f.result).toBe('failed');
    expect(f.pages).toEqual([2]);
    expect(f.detail).toContain('These pages need OCR first');
  });

  it('does not count an image page described by a Figure as a scan', async () => {
    const r = await run({
      pages: [
        { image: true, content: [{ s: 'Figure', graphic: true, alt: 'Site map of the campus' }] },
      ],
    });
    expect(find(r, 'scanned').result).toBe('passed');
  });

  it('fails text outside the structure tree on a tagged file', async () => {
    const r = await run({
      pages: [{ content: [{ s: 'P', text: 'Tagged' }], untagged: ['Stray footer'] }],
    });
    const f = find(r, 'untagged-content');
    expect(f.result).toBe('failed');
    expect(f.items).toEqual(['Page 1: 11 characters, starting “Stray footer”']);
  });

  it('fails suspect tags', async () => {
    const r = await run({ ...GOOD, suspects: true });
    expect(find(r, 'suspects').result).toBe('failed');
  });

  it('fails a document over 20 pages without bookmarks, and passes it with them', async () => {
    const pages = Array.from({ length: 21 }, (_, i) => ({
      content: [{ s: 'P', text: `Page text ${i + 1}` }],
    }));
    const r = await run({ pages });
    expect(find(r, 'bookmarks').result).toBe('failed');
    expect(find(r, 'bookmarks').detail).toBe(
      '21 pages and no bookmarks. Over 20 pages, bookmarks are the way to move around the document.',
    );
    const withOutline = await run({ pages, outline: 3 });
    expect(find(withOutline, 'bookmarks').result).toBe('passed');
    const short = await run({ pages: pages.slice(0, 20) });
    expect(find(short, 'bookmarks').result).toBe('na');
  });

  it('flags light grey text on white for review with the measured ratio', async () => {
    const r = await run({
      pages: [
        {
          content: [
            { s: 'H1', text: 'Contrast' },
            { s: 'P', text: 'Light grey text', color: [0.67, 0.67, 0.67] },
            { s: 'P', text: 'Large grey heading text', color: [0.55, 0.55, 0.55], size: 20 },
          ],
        },
      ],
    });
    const c = find(r, 'contrast');
    expect(c.result).toBe('review');
    expect(c.count).toBe(1);
    // #ababab on white: (1 + 0.05) / (0.4072 + 0.05) = 2.29
    expect(c.items).toEqual([
      'Page 1: 2.29:1, needs 4.5:1 (#ababab on #ffffff, 12 pt) “Light grey text”',
    ]);
  });

  it('measures text on a coloured background box', async () => {
    const r = await run({
      pages: [
        {
          background: [0, 0, 0.5],
          content: [{ s: 'P', text: 'Dark on navy', color: [0.2, 0.2, 0.2] }],
        },
      ],
    });
    expect(find(r, 'contrast').items[0]).toMatch(
      /^Page 1: 1\.\d\d:1, needs 4\.5:1 \(#333333 on #000080/,
    );
  });

  it('reads an encrypted file with the password, and its permissions', async () => {
    const plain = await taggedPdf(GOOD);
    const locked = await protect(plain, {
      userPassword: 'open',
      ownerPassword: 'owner',
      permissions: { modify: false },
    });
    await expect(checkAccessibility(locked.slice())).rejects.toMatchObject({
      code: 'PASSWORD_REQUIRED',
    });
    const r = await checkAccessibility(locked, { password: 'open' });
    expect(find(r, 'encryption').result).toBe('passed');
    expect(find(r, 'figure-alt').result).toBe('passed');
    expect(r.readingOrder[0]?.text).toBe('Annual report 2026');
  });
});
