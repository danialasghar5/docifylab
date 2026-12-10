import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { compressRequestFrom, resizeOptionsFrom } from './pdf-options';
import { islandOf, isVariant, presetFrom, workspaceSrc } from './preset';

const root = (p: string) => fileURLToPath(new URL(`../../../${p}`, import.meta.url));

interface ToolYaml {
  name: string;
  lede: string;
  status: string;
  workspace?: string;
  preset?: Record<string, string>;
  sections?: { heading: string; body: string }[];
  faq?: { q: string; a: string }[];
  variants?: { label: string; pages: string[] };
}

const tools = new Map<string, ToolYaml>(
  readdirSync(root('src/content/tools'))
    .filter((f) => f.endsWith('.yaml'))
    .map((f) => [
      f.replace('.yaml', ''),
      parse(readFileSync(root(`src/content/tools/${f}`), 'utf8')),
    ]),
);

/**
 * The options form a workspace starts with, read from its .astro markup, with a query string
 * applied the way applyPreset does in the browser: a radio only switches if that value exists.
 */
function formAfterPreset(island: string, search: string): FormData {
  const html = readFileSync(root(`src/tools/${island}.astro`), 'utf8');
  const inputs = [...html.matchAll(/<input\b([^>]*)>/g)].map((m) => {
    const attrs = m[1] ?? '';
    const get = (a: string) => attrs.match(new RegExp(`\\b${a}="([^"]*)"`))?.[1];
    return {
      type: get('type') ?? 'text',
      name: get('name'),
      value: get('value') ?? '',
      checked: /\bchecked\b/.test(attrs),
    };
  });
  const values = new Map<string, string>();
  for (const i of inputs)
    if (i.name && i.type === 'radio' && i.checked) values.set(i.name, i.value);
  for (const [name, value] of presetFrom(search)) {
    const fields = inputs.filter((i) => i.name === name);
    if (fields.some((i) => i.type === 'radio' && i.value === value)) values.set(name, value);
    else if (fields.some((i) => i.type === 'number' || i.type === 'text')) values.set(name, value);
    else throw new Error(`${island} has no option ${name}=${value}`);
  }
  const fd = new FormData();
  for (const [k, v] of values) fd.set(k, v);
  return fd;
}

function words(t: ToolYaml): number {
  const text = [
    t.lede,
    ...(t.sections ?? []).map((s) => s.body),
    ...(t.faq ?? []).flatMap((f) => [f.q, f.a]),
  ];
  return text.join(' ').split(/\s+/).filter(Boolean).length;
}

describe('preset helpers', () => {
  it('builds the iframe src from the workspace and preset', () => {
    expect(workspaceSrc('compress-pdf', {})).toBe('/workspace/compress-pdf');
    expect(
      workspaceSrc('compress-pdf-to-1mb', { workspace: 'compress-pdf', preset: { target: '1' } }),
    ).toBe('/workspace/compress-pdf?target=1');
    expect(
      workspaceSrc('x', {
        workspace: 'compress-pdf',
        preset: { target: 'custom', customMb: '0.1' },
      }),
    ).toBe('/workspace/compress-pdf?target=custom&customMb=0.1');
    expect(islandOf('rotate-pdf', {})).toBe('rotate-pdf');
    expect(isVariant('rotate-pdf', {})).toBe(false);
    expect(isVariant('resize-pdf-to-letter', { workspace: 'resize-pdf-to-a4' })).toBe(true);
  });

  it('parses a query string, keeping the first value and dropping blank names', () => {
    expect([...presetFrom('?target=custom&customMb=0.5&target=1&=x')]).toEqual([
      ['target', 'custom'],
      ['customMb', '0.5'],
    ]);
    expect([...presetFrom('')]).toEqual([]);
    expect([...presetFrom('?size=letter%20')]).toEqual([['size', 'letter ']]);
  });
});

describe('landing pages', () => {
  const landings = [...tools].filter(([slug, t]) => isVariant(slug, t));

  it('each embeds a real workspace and carries a preset', () => {
    expect(landings.length).toBeGreaterThanOrEqual(6);
    for (const [slug, t] of landings) {
      expect(existsSync(root(`src/tools/${islandOf(slug, t)}.astro`)), slug).toBe(true);
      expect(
        existsSync(root(`src/tools/${slug}.astro`)),
        `${slug} should not have its own workspace`,
      ).toBe(false);
      expect(Object.keys(t.preset ?? {}).length, slug).toBeGreaterThan(0);
    }
  });

  it.each([
    ['compress-pdf-to-100kb', 100_000],
    ['compress-pdf-to-200kb', 200_000],
    ['compress-pdf-to-500kb', 500_000],
    ['compress-pdf-to-1mb', 1_000_000],
    ['compress-pdf-to-2mb', 2_000_000],
  ])('%s opens the compress workspace aiming for %i bytes', (slug, bytes) => {
    const t = tools.get(slug)!;
    expect(t.workspace).toBe('compress-pdf');
    const search = workspaceSrc(slug, t).split('?')[1] ?? '';
    const { targetBytes, request } = compressRequestFrom(formAfterPreset('compress-pdf', search));
    expect(targetBytes).toBe(bytes);
    // The preset sets only the target: no lossless-only, no forced rasterising.
    expect(request).toEqual({ quality: 0.75, maxDpi: 150, targetBytes: bytes });
  });

  it('resize-pdf-to-letter opens the resize workspace on US Letter', () => {
    const t = tools.get('resize-pdf-to-letter')!;
    const search = workspaceSrc('resize-pdf-to-letter', t).split('?')[1] ?? '';
    expect(resizeOptionsFrom(formAfterPreset('resize-pdf-to-a4', search))).toEqual({
      size: 'letter',
      fit: 'fit',
      marginMm: 0,
      orientation: 'auto',
    });
    expect(resizeOptionsFrom(formAfterPreset('resize-pdf-to-a4', '')).size).toBe('a4');
  });

  it('pdf-ua-checker opens the accessibility checker in the PDF/UA view', () => {
    const t = tools.get('pdf-ua-checker')!;
    const search = workspaceSrc('pdf-ua-checker', t).split('?')[1] ?? '';
    expect(workspaceSrc('pdf-ua-checker', t)).toBe(
      '/workspace/pdf-accessibility-checker?view=pdfua',
    );
    expect(formAfterPreset('pdf-accessibility-checker', search).get('view')).toBe('pdfua');
    expect(formAfterPreset('pdf-accessibility-checker', '').get('view')).toBe('wcag');
  });

  it('each has at least 300 words of its own copy', () => {
    for (const [slug, t] of landings) expect(words(t), slug).toBeGreaterThanOrEqual(300);
  });

  it('are listed by the tool whose workspace they use', () => {
    for (const [slug, t] of landings) {
      expect(tools.get(islandOf(slug, t))?.variants?.pages, slug).toContain(slug);
    }
    expect(tools.get('compress-pdf')?.variants?.pages).toEqual([
      'compress-pdf-to-100kb',
      'compress-pdf-to-200kb',
      'compress-pdf-to-500kb',
      'compress-pdf-to-1mb',
      'compress-pdf-to-2mb',
    ]);
  });
});
